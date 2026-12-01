/**
 * @license
 * Copyright 2026 Aglyn LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// Firestore rules matrix for the org tenancy model (AGL-235/238). Runs
// inside the emulator via `npm run test:rules` (firebase emulators:exec
// sets FIRESTORE_EMULATOR_HOST). Covers the member/non-member/wrong-org/
// viewer/editor/suspended/staff axes for orgs and hosts, plus the staff
// RBAC key-diff guards that moved here from the retired tenants rules.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, before, beforeEach, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing'
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  collectionGroup,
  deleteDoc,
  deleteField,
  doc,
  documentId,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'

import { judgeRulesArtifact } from '../../tools/scripts/lib/rules-deploy-artifact.mjs'

const here = dirname(fileURLToPath(import.meta.url))

/** The documented source: what the structural parsers below read. */
const RULES_SOURCE = readFileSync(
  join(here, '..', 'firebase-firestore.rules'),
  'utf8',
)

/**
 * What deploys, and so what the emulator loads (AGL-3544): the source without
 * its comments. Every assertion below therefore runs against the deployed
 * bytes, and the first test proves those are the source's.
 */
const RULES_DEPLOYED = readFileSync(
  join(here, '..', 'firebase-firestore.deploy.rules'),
  'utf8',
)

describe('the deploy artifact (AGL-3544)', () => {
  it('is the documented source without its comments, regenerated since the last edit', () => {
    const judgement = judgeRulesArtifact({ source: RULES_SOURCE, artifact: RULES_DEPLOYED })
    assert.equal(
      judgement.verdict,
      'fresh',
      `cloud/firebase-firestore.deploy.rules is stale from line ${judgement.firstDifferentLine}: ` +
        'this suite would be testing the OLD rules. Run `npm run generate:rules-deploy`.',
    )
  })

  it('keeps the source line numbering, so an emulator error points at the source', () => {
    const lineOf = (text, pick) => pick(text.split('\n').map((line) => line.trim()))
    const service = (lines) => lines.findIndex((line) => line.startsWith('service cloud.firestore'))
    const lastClose = (lines) => lines.lastIndexOf('}')
    assert.ok(lineOf(RULES_SOURCE, service) > 0, 'no `service cloud.firestore` line in the source')
    assert.equal(lineOf(RULES_DEPLOYED, service), lineOf(RULES_SOURCE, service))
    assert.equal(lineOf(RULES_DEPLOYED, lastClose), lineOf(RULES_SOURCE, lastClose))
  })
})

/**
 * Strip comments with ONE left-to-right scan, so whichever delimiter appears
 * first wins (AGL-2004, and its second instance AGL-2002).
 *
 * The two-regex form this replaces — block comments removed first, then line
 * comments — is the bug `fcb8dbd45` fixed in
 * `libs/aglyn/src/lib/foundation/definitions/write-deny-coverage.util.ts`.
 * That fix did not reach here, and this file had the identical defect: the
 * rules carry a LINE comment that quotes a wildcard path,
 *
 *   // the name, so `hosts/{hostId}/datasets/*` stayed a client-writable
 *
 * whose `/*` opened a phantom block comment that ran 551 lines to the next
 * closing delimiter, deleting real rule text on the way. The host catch-all's
 * three exclusion lists were inside the swallowed region, so
 * `hostServerOnlySubcollections()` threw at module load and took every one
 * of this file's 124 assertions with it — a suite that had never run in any
 * workflow, so nothing reported the red.
 *
 * Scanning once fixes it in both directions: `/*` inside a line comment is
 * just text, and `//` inside a block comment cannot eat the terminator.
 * Kept as a local copy rather than an import because `cloud/` is not an nx
 * project and this is plain ESM run by `node --test`; it cannot reach the
 * TypeScript source of the canonical helper. `RULES_PARSE_SELF_TEST` below
 * pins the two implementations to the same behaviour.
 */
const stripComments = (source) => {
  let out = ''
  let index = 0
  while (index < source.length) {
    const pair = source.slice(index, index + 2)
    if (pair === '/*') {
      const end = source.indexOf('*/', index + 2)
      index = end < 0 ? source.length : end + 2
      continue
    }
    if (pair === '//') {
      const end = source.indexOf('\n', index + 2)
      if (end < 0) break
      // Keep the newline: line numbers and statement separation survive.
      out += '\n'
      index = end + 1
      continue
    }
    out += source[index]
    index += 1
  }
  return out
}

/** Comments out, path variables to angle brackets so braces alone give depth. */
const normalizeRules = (source) =>
  stripComments(source).replace(
    /\{([A-Za-z_][A-Za-z0-9_]*(?:=\*\*)?)\}/g,
    '<$1>',
  )

/**
 * Run once, cache, and — the point — run LAZILY, inside a test (AGL-2002).
 *
 * These parsers used to run at module scope. When AGL-2004's phantom comment
 * made one of them throw, the throw happened during import: node:test reported
 * one anonymous failing "test at …test.mjs:1:1" and not one of the real
 * assertions below ever ran. A suite that covers ~124 cases went to zero and
 * said so only as a stack trace.
 *
 * Deferring the parse to first use puts any future parse failure inside a
 * NAMED test, next to the parser guards below that explain what a parse
 * failure means — while the rest of the file still runs and still reports.
 */
const memoize = (compute) => {
  let cached
  return () => {
    if (!cached) cached = { value: compute() }
    return cached.value
  }
}

/**
 * The org-admin deny list, parsed out of the rules rather than retyped
 * (AGL-1355). Retyping it would make this suite a copy of the thing it is
 * testing: both would drift together and agree the whole way down.
 *
 * Comments go first — the org block's own prose names all four keys AGL-1354
 * closed, so parsing with it in place would read the explanation as the rule.
 * Path variables become angle brackets so block depth can be counted by
 * braces alone.
 */
const orgAdminDenied = memoize(() => {
  const rules = normalizeRules(RULES_SOURCE)
  const header = 'match /orgs/<orgId> {'
  const at = rules.indexOf(header)
  assert.ok(at >= 0, 'no `match /orgs/{orgId}` block in the rules')
  let depth = 1
  let body = ''
  for (let index = at + header.length; index < rules.length; index += 1) {
    const character = rules[index]
    if (character === '{') depth += 1
    else if (character === '}') {
      depth -= 1
      if (depth === 0) break
    } else if (depth === 1) body += character
  }
  assert.equal(depth, 0, 'the org rules block never closes')
  const updates = body
    .split(';')
    .filter((statement) => /\ballow\b[^:]*\bupdate\b/.test(statement))
  assert.equal(
    updates.length,
    1,
    'expected exactly one `allow … update` under match /orgs/{orgId}',
  )
  // The member branch: the one that asks each changed field's key through
  // `mayChangeOrgFields` (AGL-4047; it asked `canManageOrg()` before).
  const branches = updates[0]
    .split('||')
    .filter((branch) => branch.includes('mayChangeOrgFields('))
  assert.equal(branches.length, 1, 'expected one mayChangeOrgFields() update branch')
  const list = branches[0].match(/hasAny\(\s*\[([^\]]*)\]/)
  assert.ok(list, 'the mayChangeOrgFields() branch has no hasAny([…]) key diff')
  return [...list[1].matchAll(/'([^']+)'/g)].map((entry) => entry[1])
})

/**
 * The host subcollections that are denied to the client OUTRIGHT — parsed
 * out of the catch-all's three exclusion lists rather than retyped (AGL-1367).
 *
 * A name has to appear in ALL THREE lists to be here, and must have no
 * dedicated `match` block of its own inside `match /hosts/{hostId}`. Both
 * halves matter, and each one is a bug this repo has already shipped:
 *
 *  - Appearing in one list is not denial. `variables` is create-excluded and
 *    freely updatable. A guard that read one list would call it closed.
 *    `webhooks` was the same shape and was NOT deliberate: AGL-1881 found an
 *    `author` repointing a webhook it was refused a read on, and moved the
 *    name into all three lists with a dedicated block re-granting
 *    update/delete to admin/editor — the second bullet's pattern, used on
 *    purpose.
 *  - A dedicated block RE-GRANTS. Rules OR their allows and the LOOSER one
 *    wins, so `screens`, `layouts` and `collections` sit in all three lists
 *    and are still editor-writable through the blocks above the catch-all.
 *    That is why a dedicated `allow write: if false` block would not have
 *    closed AGL-1367, and why this set is computed by subtracting them.
 */
const hostCatchAllRules = memoize(() => {
  const rules = normalizeRules(RULES_SOURCE)

  const hostHeader = 'match /hosts/<hostId> {'
  const hostAt = rules.indexOf(hostHeader)
  assert.ok(hostAt >= 0, 'no `match /hosts/{hostId}` block in the rules')
  let depth = 1
  let hostBlock = ''
  for (let index = hostAt + hostHeader.length; index < rules.length; index += 1) {
    const character = rules[index]
    if (character === '{') depth += 1
    else if (character === '}') {
      depth -= 1
      if (depth === 0) break
    }
    hostBlock += character
  }
  assert.equal(depth, 0, 'the hosts rules block never closes')

  // The catch-all, by its own header. The extra `{subcollection}` segment is
  // what keeps a bare `{document=**}` off the host doc itself (AGL-235), so
  // the header is stable and unique.
  const catchAllHeader = 'match /<subcollection>/<document=**> {'
  const occurrences = hostBlock.split(catchAllHeader).length - 1
  assert.equal(
    occurrences,
    1,
    `expected exactly one \`${catchAllHeader}\` under match /hosts/{hostId}, ` +
      `found ${occurrences}. A second one would OR another set of allows onto ` +
      `every subcollection and this parse would be reading half the answer.`,
  )
  const catchAllAt = hostBlock.indexOf(catchAllHeader)
  depth = 1
  let catchAll = ''
  for (
    let index = catchAllAt + catchAllHeader.length;
    index < hostBlock.length;
    index += 1
  ) {
    const character = hostBlock[index]
    if (character === '{') depth += 1
    else if (character === '}') {
      depth -= 1
      if (depth === 0) break
    }
    catchAll += character
  }
  assert.equal(depth, 0, 'the host catch-all block never closes')

  const exclusionList = (operation) => {
    const statement = catchAll
      .split(';')
      .find((entry) => new RegExp(`\\ballow\\b[^:]*\\b${operation}\\b`).test(entry))
    assert.ok(statement, `no \`allow … ${operation}\` in the host catch-all`)
    const list = statement.match(/subcollection\s+in\s+\[([^\]]*)\]/)
    assert.ok(
      list,
      `the host catch-all's \`allow ${operation}\` has no ` +
        `\`subcollection in […]\` exclusion list — it has been restructured, ` +
        `so re-read it before trusting this parse.`,
    )
    return [...list[1].matchAll(/'([^']+)'/g)].map((entry) => entry[1])
  }

  const create = exclusionList('create')
  const update = exclusionList('update')
  const remove = exclusionList('delete')

  // Dedicated blocks, by name. `match /<subcollection>/…` and the nested
  // `match /<sub>/…` start with an angle bracket after normalization, so a
  // leading letter is exactly what distinguishes a named collection block.
  const dedicated = new Set(
    [...hostBlock.matchAll(/match\s+\/([A-Za-z][A-Za-z0-9]*)\//g)].map(
      (entry) => entry[1],
    ),
  )

  return { create, update, delete: remove, dedicated: [...dedicated] }
})

/**
 * The three lists as they are WRITTEN, before the subtraction above.
 *
 * `hostServerOnlySubcollections()` answers "denied outright", which is the
 * right question for a collection nothing client-side may touch and the wrong
 * one for a collection that is excluded so a dedicated block can narrow it —
 * `media` (AGL-1881), `collections` (AGL-978), `templates` (AGL-666). Those
 * names are absent from the outright set BY DESIGN, so a test that only ever
 * asked the subtracted question could not tell "excluded, and re-granted with
 * a freeze" from "never excluded at all", which are the fix and the bug.
 */
const hostSubcollectionExclusions = () => hostCatchAllRules()

const hostServerOnlySubcollections = memoize(() => {
  const { create, update, delete: remove, dedicated } = hostCatchAllRules()
  return create.filter(
    (name) =>
      update.includes(name) &&
      remove.includes(name) &&
      !dedicated.includes(name),
  )
})

/**
 * The parser's own guard (AGL-2002).
 *
 * Everything above reads the rules file, and the two failures that matter are
 * both about the READ, not the rules:
 *
 *  - The strip eats too much. That is AGL-2004: a line comment quoting `/*`
 *    swallowed 551 lines here and the host catch-all's exclusion lists went
 *    with it. It happened to throw, but truncation does not have to — a
 *    shorter bite leaves the lists parseable and merely SMALLER, and every
 *    `for (const name of …)` below then loops over a set with the interesting
 *    names missing. Green, testing less.
 *  - The strip eats too little, and prose gets read as rules.
 *
 * These run without the emulator, before any of it, so a parse regression
 * reads as a parse regression rather than as a rules failure.
 */
describe('the rules parser reads the whole file (AGL-2002)', () => {
  it('strips a line comment that quotes a wildcard path, without eating the file', () => {
    // The literal line that caused AGL-2004. AGL-3027's comment trim took it
    // out of the rules; any new note that quotes a wildcard path recreates it.
    //
    // The trailing block comment is load-bearing, not scenery: the phantom
    // comment a block-first strip opens at `datasets/*` runs to the NEXT
    // closing delimiter, so without one downstream the buggy strip finds no
    // match, removes nothing, and this test passes under the very defect it
    // exists to catch. Checked by injecting that defect — with the block
    // comment present it fails, without it it does not.
    const source = [
      'match /a/<id> {',
      '  // the name, so `hosts/{hostId}/datasets/*` stayed a client-writable',
      "  allow read: if keep in ['sentinel'];",
      '  /* an ordinary block comment, further down the file */',
      '}',
    ].join('\n')
    const stripped = stripComments(source)
    assert.ok(
      stripped.includes('sentinel'),
      'a line comment quoting `/*` opened a phantom block comment and ate ' +
        'the rule under it — this is AGL-2004 returning.',
    )
    assert.ok(
      !stripped.includes('client-writable'),
      'the line comment survived the strip',
    )
  })

  it('does not let a `//` inside a block comment eat the block terminator', () => {
    const source = ['/* prose with // inside */', "allow read: if x in ['kept'];"].join(
      '\n',
    )
    const stripped = stripComments(source)
    assert.ok(stripped.includes('kept'), 'the block comment swallowed the rule')
    assert.ok(!stripped.includes('prose'), 'the block comment survived the strip')
  })

  it('reads the real rules file whole, not a truncated prefix', () => {
    // A cheap, order-of-magnitude floor. The AGL-2004 strip returned 1045
    // lines where the correct one returns 1596, so anything near the true
    // size proves the phantom-comment bite is not happening. Deliberately
    // NOT derived from the file's own length after stripping — that would be
    // the tautology this issue is about.
    const lines = stripComments(RULES_SOURCE).split('\n').length
    assert.ok(
      lines > 1400,
      `the comment strip returned ${lines} lines of rules; the file has ` +
        `${RULES_SOURCE.split('\n').length}. Something is eating the source, ` +
        `and every list parsed off it above is reading a truncated file.`,
    )
  })

  it('strips to a brace-balanced document (AGL-1983)', () => {
    // Came in on `c14fc5c38` as a module-scope block. Kept, but moved INSIDE a
    // test: at module scope a throw here dies at import and takes all ~124
    // assertions with it, which is the exact failure AGL-2002 exists to stop.
    //
    // The parse is only trustworthy if what it parsed is balanced. A stray
    // delimiter that ate half the file leaves braces uneven, so this is the
    // cheap check that the two extractions above read the real document.
    const stripped = stripComments(RULES_SOURCE)
    const opens = (stripped.match(/\{/g) ?? []).length
    const closes = (stripped.match(/\}/g) ?? []).length
    assert.equal(
      opens,
      closes,
      `the rules source does not have balanced braces after comment stripping ` +
        `(${opens} open, ${closes} close). Something is eating real rules — the ` +
        `block-depth parsers above are reading a corrupted document and every ` +
        `guard built on them is meaningless until this is fixed.`,
    )
  })

  it('parses non-empty lists off the rules (the vacuous-pass floor)', () => {
    // Without this, a strip that truncated JUST enough to leave the lists
    // syntactically valid but empty would make every loop below iterate
    // nothing and the suite would pass having asserted on no collection at
    // all. The per-name floors further down catch a specific name going
    // missing; this catches the whole set going missing.
    assert.ok(
      hostServerOnlySubcollections().length > 0,
      'no server-only host subcollections parsed — every `for (const name ' +
        'of hostServerOnlySubcollections())` below is a no-op',
    )
    assert.ok(
      orgAdminDenied().length > 0,
      'no org-admin denied keys parsed — the org key-diff loops are no-ops',
    )
  })
})

/** @type {import('@firebase/rules-unit-testing').RulesTestEnvironment} */
let env

const ORG = 'org-acme'
const OTHER_ORG = 'org-other'
const SUSPENDED_ORG = 'org-suspended'
const HOST = 'host-a'
const SUSPENDED_HOST = 'host-suspended'
// A host suspended at HOST scope, inside a perfectly healthy org (AGL-1965).
// The distinction is the whole test: SUSPENDED_HOST is frozen because its ORG
// is, and every rule below has read the org's flag since AGL-238. This one is
// the scope a support person actually reaches for when one site is the problem
// and the customer's other sites are innocent.
const LOCKED_HOST = 'host-locked'
// The AGL-1981 pair. Both are suspended at HOST scope inside the healthy org,
// and differ ONLY in which side of `request.time` their `suspendedUntilMs`
// falls — which is the entire question. Held apart from LOCKED_HOST because
// that one carries no expiry at all: an indefinite suspension must keep
// freezing writes forever, and a fix that read a missing expiry as "expired"
// would lift every takedown on the platform.
const EXPIRED_HOST = 'host-expired'
const TIMED_HOST = 'host-timed'
// The org arm of the same pair. AGL-1981's bar is that both arms move
// together, so the org scope gets the identical two cases — a fix applied to
// `hostSuspended()` alone leaves `orgSuspendedById()` saying the opposite
// thing about the same field, and only these two can tell.
const EXPIRED_ORG = 'org-expired'
const EXPIRED_ORG_HOST = 'host-in-expired-org'
const TIMED_ORG = 'org-timed'
const TIMED_ORG_HOST = 'host-in-timed-org'

/** Comfortably outside any clock skew between this process and the emulator. */
const AN_HOUR = 3_600_000

const OWNER = 'uid-owner'
const EDITOR = 'uid-editor' // hostAccess: HOST=editor
// The AGL-2334 role: hostAccess HOST=author — edits content, never publishes.
// Seeded with the org role `viewer` and `allHosts: false` because that is
// exactly what `grantHostAccess` writes for a site collaborator; an author
// can only ever arrive through an explicit `hostAccess` entry, since
// `hostRoleFor` maps an `allHosts` member to their ORG role and there is no
// org-level author.
const AUTHOR = 'uid-author'
const VIEWER = 'uid-viewer' // allHosts viewer
const LEGACY = 'uid-legacy' // only in the retired host admins map
const OUTSIDER = 'uid-outsider'
const STAFF = 'uid-staff'

/**
 * A signed-in principal, VERIFIED unless a case says otherwise (AGL-2589).
 *
 * `createMockUserToken` stamps no `email_verified` at all, so before this
 * default every context in this file read as unverified — which is not what
 * any of these suites are about, and would have turned a rule about
 * unverified accounts into a rewrite of two thousand assertions. A member of
 * an org is a verified account in production: nothing can enter a `members`
 * collection or a `memberRoles` map without having verified, which is the
 * very property AGL-2589 wrote down instead of inheriting.
 *
 * Spread AFTER the default, so a case that means to test the unverified side
 * says `authed(OWNER, { email_verified: false })` and gets it.
 */
const authed = (uid, tokens) =>
  env.authenticatedContext(uid, { email_verified: true, ...tokens }).firestore()
const anon = () => env.unauthenticatedContext().firestore()

/**
 * `assertFails`, but the failure NAMES the path (AGL-1367).
 *
 * These suites drive a list, so a bare `assertFails` reports only "expected
 * request to fail" and leaves whoever broke it to work out which of a dozen
 * collections it was. The per-key mutation proof this issue is held to —
 * remove one name from one exclusion list, watch the suite go red naming that
 * name — needs the name in the message.
 */
const mustDeny = async (label, operation) => {
  try {
    await assertFails(operation)
  } catch (error) {
    assert.fail(
      `${label} was NOT denied — the client SDK write went through. ` +
        `(${error?.message ?? error})`,
    )
  }
}

/** The positive-control twin: a legitimate write that must still land. */
const mustAllow = async (label, operation) => {
  try {
    await assertSucceeds(operation)
  } catch (error) {
    assert.fail(
      `${label} was denied, but it is a legitimate write. A deny that breaks ` +
        `the product is worse than the hole it closes. (${error?.message ?? error})`,
    )
  }
}

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-rules-check',
    firestore: {
      rules: RULES_DEPLOYED,
    },
  })
})
after(async () => {
  await env?.cleanup()
})

beforeEach(async () => {
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore()
    await setDoc(doc(db, 'orgs', ORG), {
      name: 'Acme', slug: 'acme', ownerUid: OWNER,
      hosts: { [HOST]: true }, plan: 'pro',
    })
    // `scopeTokens` mirrors what syncOrgAuthProjections writes (AGL-1038):
    // org-wide members get ['org']; a scoped collaborator gets 'org' plus
    // one token per granted host.
    await setDoc(doc(db, 'orgs', ORG, 'members', OWNER), {
      role: 'owner', allHosts: true, scopeTokens: ['org'],
    })
    await setDoc(doc(db, 'orgs', ORG, 'members', EDITOR), {
      role: 'editor', allHosts: false, hostAccess: { [HOST]: 'editor' },
      scopeTokens: ['org', `host:${HOST}`],
    })
    await setDoc(doc(db, 'orgs', ORG, 'members', AUTHOR), {
      role: 'viewer', allHosts: false, hostAccess: { [HOST]: 'author' },
      scopeTokens: ['org', `host:${HOST}`],
    })
    await setDoc(doc(db, 'orgs', ORG, 'members', VIEWER), {
      role: 'viewer', allHosts: true, scopeTokens: ['org'],
    })
    await setDoc(doc(db, 'orgs', ORG, 'invites', 'invite-1'), {
      email: 'new@acme.test', role: 'editor', acceptedAt: null,
    })
    await setDoc(doc(db, 'orgs', OTHER_ORG), {
      name: 'Other', slug: 'other', ownerUid: OUTSIDER, hosts: {},
    })
    await setDoc(doc(db, 'orgs', OTHER_ORG, 'members', OUTSIDER), {
      role: 'owner', allHosts: true,
    })
    await setDoc(doc(db, 'orgSlugs', 'acme'), { orgId: ORG })
    await setDoc(doc(db, 'hostIndex', HOST), { orgId: ORG })
    await setDoc(doc(db, 'users', OWNER, 'orgs', ORG), {
      role: 'owner', orgName: 'Acme', slug: 'acme',
    })
    await setDoc(doc(db, 'hosts', HOST), {
      displayName: 'Site A', orgId: ORG,
      admins: { [LEGACY]: true }, // retired map — must NOT authorize
      memberRoles: {
        [OWNER]: 'admin', [EDITOR]: 'editor', [AUTHOR]: 'author',
        [VIEWER]: 'viewer',
      },
      // The routing map, with one page already live. AGL-2334's sharpest
      // assertion is about THIS key: registering a path here is what makes a
      // page reachable, so an author must not be able to add, change or
      // remove an entry — while an editor still must.
      screens: { 'screen-1': '/home' },
    })
    // `publishedAt` and `publishSchedule` are seeded SET, deliberately: a
    // `deleteField()` on a field that was never there affects NO keys, so
    // `diff().affectedKeys().hasAny([...])` is empty and the write is allowed
    // for reasons that have nothing to do with the rule. Both "the author
    // clears it" assertions below passed against an unseeded screen and were
    // asserting nothing at all — found by running this against the emulator.
    await setDoc(doc(db, 'hosts', HOST, 'screens', 'screen-1'), {
      name: 'Home', slug: 'home', versionId: 'v1',
      publishedAt: new Date(),
      publishSchedule: {
        action: 'publish', versionId: 'v1',
        publishAt: new Date(Date.now() + 24 * AN_HOUR),
        status: 'pending', createdAt: new Date(),
      },
    })
    // The other four publish shapes (AGL-2334), seeded so both halves of the
    // author role can be asserted against real documents: a layout and a
    // component each carry a live `versionId` pointer, and a collection has
    // one published entry and one draft.
    await setDoc(doc(db, 'hosts', HOST, 'layouts', 'layout-1'), {
      name: 'Main', versionId: 'lv1',
    })
    await setDoc(
      doc(db, 'hosts', HOST, 'layouts', 'layout-1', 'versions', 'lv1'),
      { nodes: { root: {} } },
    )
    await setDoc(doc(db, 'hosts', HOST, 'components', 'comp-1'), {
      name: 'Hero', versionId: 'cv1',
    })
    await setDoc(
      doc(db, 'hosts', HOST, 'components', 'comp-1', 'versions', 'cv1'),
      { nodes: { root: {} } },
    )
    await setDoc(doc(db, 'hosts', HOST, 'collections', 'col-1'), {
      slug: 'posts', kind: 'blog',
    })
    await setDoc(
      doc(db, 'hosts', HOST, 'collections', 'col-1', 'entries', 'entry-live'),
      { title: 'Live post', status: 'published', body: 'x' },
    )
    await setDoc(
      doc(db, 'hosts', HOST, 'collections', 'col-1', 'entries', 'entry-draft'),
      { title: 'Draft post', status: 'draft', body: 'x' },
    )
    // One order, so the PII read gate has a document to refuse rather than
    // proving only that a missing document is unreadable.
    await setDoc(doc(db, 'hosts', HOST, 'orders', 'order-1'), {
      status: 'paid', totals: { grandTotal: 1000 },
      shipping: { address1: '1 Main St' },
    })
    // An EXISTING version doc, so the AGL-1369 create/update split can be told
    // apart: creating one more version is the paid `versioning` feature and is
    // API-only, while saving the canvas — a merge-set onto this doc — is an
    // UPDATE and has to keep working on every plan.
    await setDoc(doc(db, 'hosts', HOST, 'screens', 'screen-1', 'versions', 'v1'), {
      screenId: 'screen-1', nodes: { root: {} },
    })
    await setDoc(doc(db, 'hosts', HOST, 'variables', 'var-1'), { name: 'v', value: '1' })
    // A booking service a draft writer made (AGL-3616), so activating it on
    // the Bookings page can be told apart from creating one.
    await setDoc(doc(db, 'hosts', HOST, 'services', 'svc-draft'), {
      name: 'Estimate visit', durationMinutes: 60, status: 'draft',
    })
    // An existing webhook, so the AGL-1360 create/update split can be told
    // apart: create is API-only, update (the soft delete) stays client-side.
    await setDoc(doc(db, 'hosts', HOST, 'webhooks', 'wh1'), {
      name: 'Ship', direction: 'outbound', url: 'https://hook.example',
    })
    await setDoc(doc(db, 'hosts', HOST, 'templates', 'tpl-1'), {
      kind: 'page', displayName: 'Hero page',
      source: { type: 'marketplace', listingId: 'listing-1', version: 2 },
    })
    // The server-owned meters (AGL-1367), seeded the way the Admin SDK
    // leaves them. `counters/media.bytes` is the storagePerHostMb wall;
    // the month-keyed docs are the other four quota gates; `analytics/{day}
    // .total` is the page-view arm of the metered invoice. `members` is the
    // roster the seat cap counts.
    await setDoc(doc(db, 'hosts', HOST, 'counters', 'media'), {
      bytes: 249_000_000, count: 812,
    })
    await setDoc(doc(db, 'hosts', HOST, 'counters', 'formSubmissions'), {
      '2026-08': 100,
    })
    await setDoc(doc(db, 'hosts', HOST, 'counters', 'emailSends'), { '2026-08': 500 })
    await setDoc(doc(db, 'hosts', HOST, 'counters', 'workflowRuns'), { '2026-08': 1000 })
    await setDoc(doc(db, 'hosts', HOST, 'counters', 'actionRuns'), { '2026-08': 1000 })
    // The workspace's run counters (AGL-3472): the figure both run bands are
    // enforced against, as the run meter's seed leaves them.
    for (const counter of ['workflowRuns', 'actionRuns']) {
      await setDoc(doc(db, 'orgs', ORG, 'counters', counter), {
        '2026-08': 1000, seededFrom: '2026-08',
      })
    }
    await setDoc(doc(db, 'hosts', HOST, 'analytics', '2026-08-01'), { total: 900_000 })
    await setDoc(doc(db, 'hosts', HOST, 'members', 'm-collab'), {
      email: 'collab@acme.test', role: 'editor', status: 'active',
      uid: 'uid-collab',
    })
    // Suspension write-block (AGL-238): host owned by a suspended org.
    await setDoc(doc(db, 'orgs', SUSPENDED_ORG), {
      name: 'Frozen', slug: 'frozen', ownerUid: OWNER,
      plan: 'pro', suspendedAt: new Date(),
    })
    await setDoc(doc(db, 'hosts', SUSPENDED_HOST), {
      displayName: 'Suspended', orgId: SUSPENDED_ORG,
      memberRoles: { [OWNER]: 'admin', [EDITOR]: 'editor' },
    })
    await setDoc(doc(db, 'hosts', SUSPENDED_HOST, 'screens', 's1'), { name: 'X' })
    // Host-scope lockdown (AGL-1965), seeded exactly as /api/admin/lockdown
    // leaves it: the flags land on the HOST document and the org is untouched.
    // `suspendedMode: 'read-only'` is the harder of the two modes — the site
    // keeps serving, so nothing else in the stack is refusing anything, and
    // rules are the only thing standing between a suspended site and a fresh
    // publish.
    await setDoc(doc(db, 'hosts', LOCKED_HOST), {
      displayName: 'Locked', orgId: ORG,
      memberRoles: { [OWNER]: 'admin', [EDITOR]: 'editor' },
      screens: { 's1': { versionId: 'v1', path: '/' } },
      suspendedAt: new Date(), suspendedReasonCode: 'abuse',
      suspendedMessage: 'Suspended pending review',
      suspendedMode: 'read-only',
    })
    await setDoc(doc(db, 'hosts', LOCKED_HOST, 'screens', 's1'), { name: 'Home' })
    await setDoc(doc(db, 'hosts', LOCKED_HOST, 'screens', 's1', 'versions', 'v1'), {
      screenId: 's1', nodes: { root: {} },
    })
    await setDoc(doc(db, 'hosts', LOCKED_HOST, 'variables', 'var-1'), {
      name: 'v', value: '1',
    })
    await setDoc(doc(db, 'hosts', LOCKED_HOST, 'collections', 'col-1'), {
      slug: 'posts', kind: 'blog',
    })
    await setDoc(
      doc(db, 'hosts', LOCKED_HOST, 'collections', 'col-1', 'entries', 'e1'),
      { title: 'Post' },
    )
    await setDoc(doc(db, 'hosts', LOCKED_HOST, 'templates', 'tpl-1'), {
      kind: 'page', displayName: 'Hero',
    })

    /*
     * AGL-1981 fixtures — a TIMED suspension on each side of its expiry.
     *
     * Seeded exactly as `/api/admin/lockdown` leaves a timed takedown: the
     * same `suspended*` family as LOCKED_HOST plus a numeric
     * `suspendedUntilMs`. The server-side helpers
     * (`isLockdownActive` in `libs/aglyn/.../lockdown.ts`) have honoured that
     * field since AGL-1512; rules never read it, so the site came back and the
     * editor stayed locked out of it.
     *
     * Both live in the HEALTHY org, so nothing `hostOrgSuspended()` reads is
     * set and the host arm is the only thing that can be deciding.
     */
    await setDoc(doc(db, 'hosts', EXPIRED_HOST), {
      displayName: 'Sentence served', orgId: ORG,
      memberRoles: { [OWNER]: 'admin', [EDITOR]: 'editor' },
      screens: { 's1': { versionId: 'v1', path: '/' } },
      suspendedAt: new Date(Date.now() - 48 * AN_HOUR),
      suspendedReasonCode: 'abuse',
      suspendedMessage: 'Suspended pending review',
      suspendedUntilMs: Date.now() - AN_HOUR,
    })
    await setDoc(doc(db, 'hosts', EXPIRED_HOST, 'screens', 's1'), { name: 'Home' })
    await setDoc(
      doc(db, 'hosts', EXPIRED_HOST, 'screens', 's1', 'versions', 'v1'),
      { screenId: 's1', nodes: { root: {} } },
    )
    await setDoc(doc(db, 'hosts', TIMED_HOST), {
      displayName: 'Still serving it', orgId: ORG,
      memberRoles: { [OWNER]: 'admin', [EDITOR]: 'editor' },
      screens: { 's1': { versionId: 'v1', path: '/' } },
      suspendedAt: new Date(),
      suspendedReasonCode: 'abuse',
      suspendedMessage: 'Suspended pending review',
      suspendedUntilMs: Date.now() + 48 * AN_HOUR,
    })
    await setDoc(doc(db, 'hosts', TIMED_HOST, 'screens', 's1'), { name: 'Home' })
    await setDoc(
      doc(db, 'hosts', TIMED_HOST, 'screens', 's1', 'versions', 'v1'),
      { screenId: 's1', nodes: { root: {} } },
    )

    // The org arm of the same pair (AGL-210/238's `orgSuspendedById`).
    await setDoc(doc(db, 'orgs', EXPIRED_ORG), {
      name: 'Thawed', slug: 'thawed', ownerUid: OWNER, plan: 'pro',
      suspendedAt: new Date(Date.now() - 48 * AN_HOUR),
      suspendedUntilMs: Date.now() - AN_HOUR,
    })
    await setDoc(doc(db, 'hosts', EXPIRED_ORG_HOST), {
      displayName: 'Thawed site', orgId: EXPIRED_ORG,
      memberRoles: { [OWNER]: 'admin', [EDITOR]: 'editor' },
    })
    await setDoc(doc(db, 'hosts', EXPIRED_ORG_HOST, 'screens', 's1'), {
      name: 'Home',
    })
    await setDoc(doc(db, 'orgs', TIMED_ORG), {
      name: 'Frozen till Friday', slug: 'frozen-friday', ownerUid: OWNER,
      plan: 'pro',
      suspendedAt: new Date(),
      suspendedUntilMs: Date.now() + 48 * AN_HOUR,
    })
    await setDoc(doc(db, 'hosts', TIMED_ORG_HOST), {
      displayName: 'Frozen site', orgId: TIMED_ORG,
      memberRoles: { [OWNER]: 'admin', [EDITOR]: 'editor' },
    })
    await setDoc(doc(db, 'hosts', TIMED_ORG_HOST, 'screens', 's1'), {
      name: 'Home',
    })
  })
})

describe('org docs', () => {
  it('members and staff read; outsiders and anon do not', async () => {
    await assertSucceeds(getDoc(doc(authed(VIEWER), 'orgs', ORG)))
    await assertSucceeds(getDoc(doc(authed(STAFF, { staff: true }), 'orgs', ORG)))
    await assertFails(getDoc(doc(authed(OUTSIDER), 'orgs', ORG)))
    await assertFails(getDoc(doc(anon(), 'orgs', ORG)))
  })

  it('admins rename; editors cannot; billing keys are locked', async () => {
    await assertSucceeds(
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { name: 'Acme Inc' }),
    )
    await assertFails(
      updateDoc(doc(authed(EDITOR), 'orgs', ORG), { name: 'Nope' }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { plan: 'enterprise' }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { slug: 'stolen' }),
    )
    await assertFails(setDoc(doc(authed(OWNER), 'orgs', 'org-new'), { name: 'X' }))
  })

  /**
   * Compress images on upload (AGL-4259). Its only writer is
   * /api/orgs/settings, which asks the PERMISSIONS `org.settings` and
   * `org.uploadUncompressedMedia`; no client may set it directly, so an owner
   * cannot route around the permission check and a member lacking it cannot
   * write it at all.
   */
  it('the compression setting is server-only, for an owner as for a member (AGL-4259)', async () => {
    await assertFails(
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { compressImagesOnUpload: false }),
    )
    await assertFails(
      updateDoc(doc(authed(EDITOR), 'orgs', ORG), { compressImagesOnUpload: false }),
    )
    await assertFails(
      updateDoc(doc(authed(VIEWER), 'orgs', ORG), { compressImagesOnUpload: false }),
    )
    // Denying the key must not deny the branch: an owner still renames.
    await assertSucceeds(
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { name: 'Acme Co' }),
    )
  })

  /**
   * The entitlement-bearing keys the org doc carries besides `plan` and
   * `entitlements` (AGL-1354). Each is written ONLY by an Admin-SDK route
   * that checks something first, and each was missing from the key diff
   * above — so an org admin with nothing but the Firebase client SDK could
   * set them on any plan:
   *
   *  - `brandingProfile` — the input `resolveBrandingProfile` reads behind
   *    the `whiteLabel` entitlement, and the field AGL-1099 will route the
   *    custom console domain on;
   *  - `sso` — decides which GCIP tenant signs the org in (`sso-lookup`,
   *    `sso-jit`), gated on `ssoEnabled` by /api/orgs/sso;
   *  - `discount` / `enterprise` — staff-set commercial markers that decide
   *    what the MRR and plan surfaces report.
   *
   * The console writes all four through server routes, so denying them
   * client-side costs the product nothing.
   */
  it('entitlement-bearing keys are server-only (AGL-1354)', async () => {
    await assertFails(
      updateDoc(doc(authed(OWNER), 'orgs', ORG), {
        brandingProfile: {
          productName: 'Acme Cloud',
          customConsoleDomain: 'app.acme.test',
        },
      }),
    )
    // A nested field path is the same top-level diff and must not slip past.
    await assertFails(
      updateDoc(doc(authed(OWNER), 'orgs', ORG), {
        'brandingProfile.productName': 'Acme Cloud',
      }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'orgs', ORG), {
        sso: { status: 'active', tenantId: 'tenant-attacker' },
      }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'orgs', ORG), {
        discount: { percentOff: 100 },
      }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { enterprise: true }),
    )
    // Denying the keys must not deny the branch — an admin still renames.
    await assertSucceeds(
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { name: 'Acme Cloud Inc' }),
    )
  })

  /**
   * Positive control for the legitimate path (AGL-1354): /api/orgs/settings
   * `update-branding` writes through the Admin SDK after
   * `checkEntitlement(org, 'whiteLabel')`, and the Admin SDK is not subject
   * to rules — `withSecurityRulesDisabled` is that path in the emulator. The
   * new key diff closes the client door without closing the server one, and
   * every member still READS the profile the console chrome renders from.
   */
  it('the server branding path still writes, and members read it (AGL-1354)', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'orgs', ORG), {
        brandingProfile: { productName: 'Acme Cloud' },
      })
    })
    const snapshot = await getDoc(doc(authed(VIEWER), 'orgs', ORG))
    assert.equal(snapshot.data().brandingProfile.productName, 'Acme Cloud')
  })

  /**
   * Every key on the org-admin deny list is ENFORCED, one emulator write per
   * key, driven off the list parsed out of the rules (AGL-1355).
   *
   * The tests above name their keys, which means they can only fail for a key
   * somebody already remembered — the exact shape of the gap AGL-1354 left
   * behind. This one cannot go stale: adding a key to the rules adds a case
   * here on the same commit, and a key that is listed but not actually denied
   * (mis-scoped branch, typo, a looser sibling rule OR'ing it back open) fails
   * by name.
   *
   * The static companion is
   * `libs/aglyn/src/lib/foundation/definitions/org-write-deny-coverage.spec.ts`,
   * which asks the other half of the question: whether the list is COMPLETE.
   * A complete list nothing enforces and an enforced list that is missing four
   * keys are the same bug, and neither test finds the other's version of it.
   */
  it('every key on the parsed deny list is actually denied (AGL-1355)', async () => {
    assert.ok(
      orgAdminDenied().length >= 15,
      `Parsed only ${orgAdminDenied().length} keys off the org-update rule; ` +
        `the parser has rotted and this test is proving nothing.`,
    )
    for (const key of orgAdminDenied()) {
      await assertFails(
        updateDoc(doc(authed(OWNER), 'orgs', ORG), { [key]: 'agl-1355-probe' }),
      )
    }
    // The branch itself still works — a rule that denies everything would
    // pass every line above and break the product.
    await assertSucceeds(
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { name: 'Acme Renamed' }),
    )
  })

  it('suspended members cannot rename', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(
        doc(context.firestore(), 'orgs', ORG, 'members', OWNER),
        { orgSuspended: true },
      )
    })
    await assertFails(
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { name: 'Still here' }),
    )
  })

  it('roster reads are org-wide; writes are API-only; invites are manager-only', async () => {
    await assertSucceeds(getDoc(doc(authed(VIEWER), 'orgs', ORG, 'members', OWNER)))
    await assertFails(getDoc(doc(authed(OUTSIDER), 'orgs', ORG, 'members', OWNER)))
    await assertFails(
      setDoc(doc(authed(OWNER), 'orgs', ORG, 'members', 'uid-sneak'), {
        role: 'admin',
      }),
    )
    await assertSucceeds(getDoc(doc(authed(OWNER), 'orgs', ORG, 'invites', 'invite-1')))
    await assertFails(getDoc(doc(authed(EDITOR), 'orgs', ORG, 'invites', 'invite-1')))
  })

  it("a member cannot confirm, add or read an address of their own — the server does (AGL-2975)", async () => {
    const aliasesOf = (db, uid) => doc(db, 'orgs', ORG, 'memberEmailAliases', uid)
    const pending = {
      uid: OWNER,
      aliases: [{ address: 'owner@outbound.example', addedAtMs: 1 }],
      updatedAtMs: 1,
    }
    // The CONTROL: the server's own write lands and reads back, so every
    // refusal below is the rules speaking, not a path that cannot exist.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(aliasesOf(context.firestore(), OWNER), pending)
      const stored = await getDoc(aliasesOf(context.firestore(), OWNER))
      assert.equal(stored.exists(), true)
    })
    // Marking their own pending address confirmed — the forgery the whole
    // collection exists to refuse — by update, by overwrite, and by batch.
    const owner = authed(OWNER)
    await assertFails(
      updateDoc(aliasesOf(owner, OWNER), {
        aliases: [{ address: 'owner@outbound.example', addedAtMs: 1, verifiedAtMs: 2 }],
      }),
    )
    await assertFails(
      setDoc(aliasesOf(owner, OWNER), {
        ...pending,
        aliases: [{ address: 'owner@outbound.example', addedAtMs: 1, verifiedAtMs: 2 }],
      }),
    )
    const batch = writeBatch(owner)
    batch.set(aliasesOf(owner, OWNER), {
      uid: OWNER,
      aliases: [{ address: 'prospect@customer.example', addedAtMs: 3, verifiedAtMs: 4 }],
      updatedAtMs: 4,
    })
    await assertFails(batch.commit())
    // Creating a confirmed address from nothing, and deleting the list.
    await assertFails(
      setDoc(aliasesOf(authed(EDITOR), EDITOR), {
        uid: EDITOR,
        aliases: [{ address: 'editor@outbound.example', addedAtMs: 1, verifiedAtMs: 1 }],
        updatedAtMs: 1,
      }),
    )
    await assertFails(deleteDoc(aliasesOf(authed(OWNER), OWNER)))
    // Reads are the route's too: not their own, not a manager's, not staff's.
    await assertFails(getDoc(aliasesOf(authed(OWNER), OWNER)))
    await assertFails(getDoc(aliasesOf(authed(VIEWER), OWNER)))
    await assertFails(getDocs(collection(authed(OWNER), 'orgs', ORG, 'memberEmailAliases')))
    await assertFails(getDoc(aliasesOf(authed(STAFF, { staff: true }), OWNER)))
    await assertFails(getDoc(aliasesOf(authed(OUTSIDER), OWNER)))
    // Nothing above moved the stored document.
    await env.withSecurityRulesDisabled(async (context) => {
      const stored = await getDoc(aliasesOf(context.firestore(), OWNER))
      assert.deepEqual(stored.data(), pending)
    })
  })
})

describe('resolution collections', () => {
  it('orgSlugs read publicly, never written', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'orgSlugs', 'acme')))
    await assertFails(setDoc(doc(authed(OWNER), 'orgSlugs', 'grab'), { orgId: ORG }))
  })

  it('hostIndex is signed-in read, API-write', async () => {
    await assertSucceeds(getDoc(doc(authed(OUTSIDER), 'hostIndex', HOST)))
    await assertFails(getDoc(doc(anon(), 'hostIndex', HOST)))
    await assertFails(setDoc(doc(authed(OWNER), 'hostIndex', 'h2'), { orgId: ORG }))
  })

  it('reverse index readable only by its user', async () => {
    await assertSucceeds(getDoc(doc(authed(OWNER), 'users', OWNER, 'orgs', ORG)))
    await assertFails(getDoc(doc(authed(EDITOR), 'users', OWNER, 'orgs', ORG)))
    await assertFails(
      setDoc(doc(authed(OWNER), 'users', OWNER, 'orgs', 'org-fake'), {
        role: 'owner',
      }),
    )
  })
})

describe('hosts', () => {
  it('memberRoles grant reads to every role, writes to editor+', async () => {
    await assertSucceeds(getDoc(doc(authed(VIEWER), 'hosts', HOST)))
    await assertSucceeds(getDoc(doc(authed(VIEWER), 'hosts', HOST, 'screens', 'screen-1')))
    await assertFails(
      updateDoc(doc(authed(VIEWER), 'hosts', HOST, 'screens', 'screen-1'), { updatedBy: VIEWER, updatedVia: null, name: 'No' }),
    )
    // Screen/layout DOC creates are API-only (AGL-473) — even editors
    // cannot create directly; updates/deletes on existing docs still work.
    await assertFails(
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'screen-2'), { updatedBy: EDITOR, updatedVia: null, name: 'New' }),
    )
    await assertFails(
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'layouts', 'layout-2'), { updatedBy: EDITOR, updatedVia: null, name: 'New' }),
    )
    await assertSucceeds(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'screen-1'), { updatedBy: EDITOR, updatedVia: null, name: 'Yes' }),
    )
    await assertSucceeds(
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'screen-1')),
    )
    // Versions (and other screen subcollections) stay editor-writable —
    // they aren't quota-governed.
    await assertSucceeds(
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'screen-1', 'versions', 'v1'), { updatedBy: EDITOR, updatedVia: null, nodes: {} }),
    )
    // Quota-governed logic collections are API-create-only too (AGL-473):
    // editors cannot create, but can update/delete existing docs.
    await assertFails(
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'variables', 'var-new'), { name: 'v' }),
    )
    await assertFails(
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'functions', 'fn-new'), { name: 'f' }),
    )
    await assertFails(
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'workflows', 'wf-new'), { name: 'w' }),
    )
    await assertSucceeds(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'variables', 'var-1'), { value: '2' }),
    )
    // Commerce/bookings/redirects/reusable-components/registers collections
    // are API-create-only too (registers gate the posRegisters cap).
    for (const coll of ['services', 'redirects', 'locations', 'products', 'components', 'registers', 'templates']) {
      await assertFails(
        setDoc(doc(authed(EDITOR), 'hosts', HOST, coll, 'new-doc'), { name: 'x' }),
      )
    }
    // A draft service is activated, and sent back to draft, by an editor on
    // the Bookings page (AGL-3616): one field on a service that exists. A
    // viewer may do neither, and a draft still cannot be created directly —
    // the writer that makes one runs on the Admin SDK, inside its allowance.
    await assertSucceeds(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'services', 'svc-draft'), { status: 'active' }),
    )
    await assertSucceeds(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'services', 'svc-draft'), { status: 'draft' }),
    )
    await assertFails(
      updateDoc(doc(authed(VIEWER), 'hosts', HOST, 'services', 'svc-draft'), { status: 'active' }),
    )
    await assertFails(
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'services', 'svc-new'), {
        name: 'x', durationMinutes: 30, status: 'draft',
      }),
    )
    // Webhooks joined the API-only creates (AGL-1360). WEBHOOK_MAX_PER_HOST
    // was enforced ONLY by the console counting the rows its Firestore
    // listener held; with `persistentLocalCache` that count could be
    // arbitrarily stale and low, so the cap did not survive a stale session.
    // /api/hosts/resources counts the live webhooks with the Admin SDK.
    await assertFails(
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'webhooks', 'wh-new'), {
        name: 'w', direction: 'outbound', url: 'https://hook.example',
      }),
    )
    // The webhooks block above this one grants READ only, so it cannot
    // re-grant the create the catch-all just denied — but update/delete must
    // still work: delete is a soft delete (`deletedAt`), which is how a
    // capped site frees a slot.
    await assertSucceeds(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'webhooks', 'wh1'), {
        deletedAt: new Date(),
      }),
    )
    // Deleting a COLLECTION doc is API-only (AGL-947): it owns `entries`,
    // which Firestore won't cascade into. Single entries stay deletable —
    // the dedicated entries block re-grants what the name-based exclusion
    // in the catch-all would otherwise take with it.
    // Collection CREATE is API-only (AGL-978): the slug is the public address
    // and is claimed transactionally by /api/hosts/collections.
    await assertFails(
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'collections', 'blog2'), {
        name: 'Blog 2', slug: 'blog-2', kind: 'content',
      }),
    )
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'hosts', HOST, 'collections', 'blog'), {
        displayName: 'Blog', slug: 'blog', kind: 'content',
        // Seeded SET, so the clear below is a real diff. `deleteField()` on a
        // field the document does not have produces no affected key at all,
        // and rules would allow it — correctly, since it changes nothing, but
        // an assertion written against an absent field proves nothing either.
        listScreenId: 'screen-9',
        entryScreenId: 'screen-9',
        templateScreenId: 'screen-9',
      })
    })
    // Editors still manage the rest of the doc client-side — the category
    // taxonomy is what the Content page writes here, and it stays direct.
    await assertSucceeds(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'collections', 'blog'), {
        categories: [{ id: 'c1', name: 'News' }],
      }),
    )
    // ...but not the two identity keys.
    await assertFails(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'collections', 'blog'), {
        slug: 'stolen',
      }),
    )
    await assertFails(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'collections', 'blog'), {
        kind: 'catalog',
      }),
    )
    // The three template pointers are a POSITIVE control again (AGL-1400).
    //
    // They were denied between AGL-1390 and AGL-1400, because they were then an
    // INPUT TO A PAID LIMIT: pointing `entryScreenId` at a live screen took it
    // off `screensPerHost`, a create spent the freed slot, and clearing it
    // handed the screen back — a loop a create-time gate cannot see. AGL-1400
    // moved the fact onto the screen (`kind: 'template'`, denied to the client
    // in the screens block above), so setting or clearing a pointer changes no
    // count at all and there is nothing left to launder. A rule kept after its
    // reason has gone is a rule nobody can reason about, so it went with it.
    //
    // The entitlement half is asserted where it now lives: `kind` on
    // `screens/{screenId}` is denied in 'the fields the screen cap counts on
    // are not the client's to write' (AGL-1383).
    for (const field of ['listScreenId', 'entryScreenId', 'templateScreenId']) {
      await assertSucceeds(
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'collections', 'blog'), {
          [field]: 'screen-1',
        }),
      )
      await assertSucceeds(
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'collections', 'blog'), {
          [field]: deleteField(),
        }),
      )
    }
    // Entries are a separate resource underneath. CREATE became API-only in
    // AGL-2266 — it was the last client-direct document class with no cap on
    // any plan — while update and delete stay client-side, which is what keeps
    // the entry editor working: its save is a merge-set, so only the FIRST
    // save of a new entry is a create.
    await mustDeny(
      'creating a collection entry client-direct',
      setDoc(
        doc(authed(EDITOR), 'hosts', HOST, 'collections', 'blog', 'entries', 'e1'),
        { title: 'Hello' },
      ),
    )
    // Seeded through the admin context, as /api/hosts/resources would.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', HOST, 'collections', 'blog', 'entries', 'e1'),
        { title: 'Hello', status: 'draft' },
      )
    })
    await assertSucceeds(
      updateDoc(
        doc(authed(EDITOR), 'hosts', HOST, 'collections', 'blog', 'entries', 'e1'),
        { title: 'Hello again' },
      ),
    )
    await assertFails(
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'collections', 'blog')),
    )
    await assertSucceeds(
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'collections', 'blog', 'entries', 'e1')),
    )
    await assertSucceeds(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), { displayName: 'Renamed' }),
    )
    // The subdomain is the site's public address, so it is server-only
    // (AGL-642) — a client write could take a reserved name or collide with
    // another org's site. Closed even to the site admin; renames go through
    // /api/hosts/rename, which claims uniqueness transactionally.
    await assertFails(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), { subdomain: 'grabbed' }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'hosts', HOST), { subdomain: 'grabbed' }),
    )
    // `cname` is the site's OTHER public address and was never given the same
    // protection (AGL-1272). /api/domains/attach claims it transactionally and
    // only after DNS verification; a client write skips both, which is how one
    // org could end up served on another org's domain — and now also how a
    // forged domain could redirect `{sub}.aglyn.app` at a host that serves
    // nothing, taking down the site's last working address.
    await assertFails(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), {
        cname: 'someone-elses.example',
      }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'hosts', HOST), {
        cname: 'someone-elses.example',
      }),
    )
    // Denying `cname` alone was not enough (AGL-1364). `liveCustomDomain`
    // refuses the redirect on three conditions, and two of them were
    // client-writable: `cnameAttachmentPending` is set when the Vercel attach
    // never landed, so it is what stops `{sub}.aglyn.app` sending visitors to
    // a domain that serves nothing. An editor able to CLEAR it reaches the
    // same takedown the `cname` deny exists to prevent.
    await assertFails(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), {
        cnameAttachmentPending: false,
      }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'hosts', HOST), {
        cnameDetachmentPending: false,
      }),
    )
    // The `www.`/apex twin is a name claimed for the site in the same
    // transaction as `cname` (AGL-3961); a forged one reserves another
    // site's address, and clearing its retry flag strands the redirect.
    await assertFails(
      updateDoc(doc(authed(OWNER), 'hosts', HOST), {
        cnameTwin: 'www.someone-elses.example',
      }),
    )
    await assertFails(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), {
        cnameTwinPending: false,
      }),
    )
    // Theme provenance is written by the install route; a client rewrite
    // makes `isOverrideForCurrentTheme()` lie about which theme an override
    // belongs to. The Enterprise project pointers have no client writer.
    await assertFails(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), {
        themeInstalledFrom: { listingId: 'mine', sha256: 'forged' },
      }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'hosts', HOST), { projectId: 'other-proj' }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'hosts', HOST), { projectNumber: 42 }),
    )
    // What the site was created with (AGL-4049): its style and how it was
    // started, recorded by the create and starter routes so preferences can
    // be counted. Not the owner's, not an editor's, to rewrite.
    await assertFails(
      updateDoc(doc(authed(OWNER), 'hosts', HOST), {
        starterChoice: { listingId: null, version: null, kind: 'trades', mode: 'base', start: 'starter' },
      }),
    )
    await assertFails(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), { 'starterChoice.kind': 'yoga' }),
    )
    // Authoring is untouched: the fields the editor legitimately owns still
    // write, including the theme override the setup page saves wholesale.
    await assertSucceeds(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), {
        maintenance: true,
        themeOverride: { palette: { mode: 'dark' } },
        seo: { title: 'Site A' },
      }),
    )
    await assertFails(deleteDoc(doc(authed(EDITOR), 'hosts', HOST)))
    await assertSucceeds(deleteDoc(doc(authed(OWNER), 'hosts', HOST)))
  })

  /**
   * AGL-553. `authScreens` designates the screen rendered at `/signin`,
   * `/signup` and `/recover`. It was persisted, written by the console and
   * read by the tenant loader while appearing in NO deny-list and on NO
   * TypeScript interface, so it fell through every tier: any site member who
   * could write content could repoint the address a site's members type
   * their password into.
   *
   * It is the sharper twin of `enabledPlugins`, which sits in this same
   * admin tier for deciding whether those three addresses exist at all. And
   * unlike every other live-content surface it does not go through the
   * `screens` routing map — the loader resolves the slot straight to a
   * screen document — so freezing that map for an `author` in AGL-2334 never
   * reached it.
   *
   * THE DOTTED PATH IS THE TEST. The console writes
   * `authScreens.signinScreenId`, not a whole `authScreens` map, and a rule
   * naming the top-level key only bites here because `affectedKeys()` reports
   * the top-level key for a dotted merge. Asserting against a whole-map write
   * would prove the rule fires on a shape the product never sends.
   */
  it('only a site admin may designate the sign-in screen (AGL-553)', async () => {
    // The fixture reaches the tier under test only if these are the roles the
    // projection really writes. A deny proved against an invented role name
    // proves the rule rejects nonsense and nothing more.
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      const roles = (await getDoc(doc(db, 'hosts', HOST))).data().memberRoles
      assert.equal(
        roles[AUTHOR], 'author',
        'the AUTHOR principal is no longer projected as `author` on the ' +
          'host, so this test can no longer reproduce the hole it covers.',
      )
      assert.equal(
        roles[EDITOR], 'editor',
        'the EDITOR principal is no longer projected as `editor`, so the ' +
          'middle tier this test exists to pin is no longer being exercised.',
      )
      assert.equal(
        roles[OWNER], 'admin',
        'the OWNER principal is no longer projected as `admin`, so the ' +
          'positive control below would pass for the wrong reason.',
      )
    })

    // ── The hole itself ────────────────────────────────────────────────────
    await mustDeny(
      'an AUTHOR repointing /signin — the role sold as "edit content but ' +
        'not publish", putting a screen on the site\'s sign-in address',
      updateDoc(doc(authed(AUTHOR), 'hosts', HOST), {
        'authScreens.signinScreenId': 'screen-forged',
      }),
    )
    await mustDeny(
      'an EDITOR repointing /signin — an editor may publish pages, but ' +
        '/signin is the address visitors trust with a password, and the ' +
        'switch that opens it is admin-only one tier down',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), {
        'authScreens.signinScreenId': 'screen-forged',
      }),
    )
    await mustDeny(
      'an EDITOR repointing /recover, the slot that mails a reset link',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), {
        'authScreens.recoveryScreenId': 'screen-forged',
      }),
    )
    // A whole-map overwrite is the other spelling of the same act, and it
    // must not be the way around the dotted-path deny.
    await mustDeny(
      'an EDITOR replacing the whole authScreens map at once',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), {
        authScreens: { signinScreenId: 'screen-forged' },
      }),
    )

    // ── The controls ───────────────────────────────────────────────────────
    // A deny that also refuses the admin is not a tier, it is an outage: the
    // console card writes this key from Admin -> Plugins and has to keep
    // working.
    await mustAllow(
      'a site ADMIN designating the sign-in screen, which is what the ' +
        'Sign-in & sign-up pages card does',
      updateDoc(doc(authed(OWNER), 'hosts', HOST), {
        'authScreens.signinScreenId': 'screen-designed',
      }),
    )
    // The sibling slot stays authoring, so this deny must not have widened
    // into `errorScreens`: that one binds screens the editor already owns and
    // serves only their own visitors.
    await mustAllow(
      'an EDITOR designating a 404 screen — errorScreens is authoring and ' +
        'is deliberately NOT in the admin tier',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), {
        'errorScreens.notFound': 'screen-404',
      }),
    )
  })

  /**
   * AGL-1050. Datasets moved to the org in AGL-237, and the ORG block has
   * enforced API-only create/delete since AGL-473/945 so the per-plan
   * `datasets` quota has somewhere to be checked. The host catch-all never
   * learned the name, so `hosts/{hostId}/datasets/*` stayed a fully
   * client-writable path for the same resource — an editor could create
   * datasets and records there all day and no quota was ever consulted.
   *
   * Production holds nothing under these paths (AGL-1061 counted 0 for
   * every host) and the client fallback that addressed them is gone, so the
   * whole subtree is denied: `records` too, since the exclusion is by name
   * and `{document=**}` spans them. Nothing re-grants underneath, which is
   * the difference between this and `collections`/`entries` (AGL-947).
   *
   * The `variables` assertions at the end are the control: they prove the
   * catch-all still GRANTS what it is supposed to, so a passing test here
   * cannot be a rules file that denies everything.
   */
  it('host datasets are denied outright — the org path is the only one (AGL-1050)', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', HOST, 'datasets', 'ds-host'),
        { name: 'Smuggled' },
      )
      await setDoc(
        doc(context.firestore(), 'hosts', HOST, 'datasets', 'ds-host', 'records', 'r1'),
        { a: 1 },
      )
      // The org-path counterpart, for the control at the end. Seeded here
      // rather than leaned on from the AGL-237 describe, whose beforeEach
      // does not run for this block — and an absent doc would make the
      // control pass for the wrong reason.
      await setDoc(
        doc(context.firestore(), 'orgs', ORG, 'datasets', 'ds1'),
        { name: 'Team', visibleTo: ['org'] },
      )
    })
    // Create: the quota bypass this issue is about.
    await assertFails(
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'datasets', 'ds-new'), {
        name: 'Free dataset',
      }),
    )
    await assertFails(
      setDoc(
        doc(authed(EDITOR), 'hosts', HOST, 'datasets', 'ds-host', 'records', 'r2'),
        { a: 2 },
      ),
    )
    // Update and delete, on docs that already exist — otherwise a create
    // denial is all this proves.
    await assertFails(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'datasets', 'ds-host'), {
        name: 'Renamed',
      }),
    )
    await assertFails(
      updateDoc(
        doc(authed(EDITOR), 'hosts', HOST, 'datasets', 'ds-host', 'records', 'r1'),
        { a: 3 },
      ),
    )
    await assertFails(
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'datasets', 'ds-host', 'records', 'r1')),
    )
    await assertFails(
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'datasets', 'ds-host')),
    )
    // A site ADMIN is no different — this is a path question, not a role one.
    await assertFails(
      setDoc(doc(authed(OWNER), 'hosts', HOST, 'datasets', 'ds-owner'), {
        name: 'Still no',
      }),
    )
    // Control: the same editor, through the same catch-all, on a collection
    // that is only create-excluded. If these fail, the test above is
    // measuring a broken rules file rather than the exclusion.
    await assertSucceeds(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'variables', 'var-1'), {
        value: 'still-writable',
      }),
    )
    // And the org path — the one datasets are supposed to live on — still
    // reads for a member, so "denied" here means the host path only.
    await assertSucceeds(
      getDoc(doc(authed(EDITOR), 'orgs', ORG, 'datasets', 'ds1')),
    )
  })

  /**
   * AGL-1367. The catch-all's exclusion lists are the ONLY thing standing
   * between an editor and these documents, so this asserts the two halves
   * separately: that the parsed set still names what it must (nothing was
   * quietly dropped from a list), and that every name in it is genuinely
   * denied against a live emulator (nothing looser OR'd it back open).
   *
   * The floor is what makes the per-key mutation proof work. Without it,
   * deleting `counters` from any one exclusion list would drop it out of the
   * parsed intersection and this suite would go green testing three
   * collections instead of four — the exact shape of AGL-1354, where the test
   * could only fail for a key somebody had already remembered.
   */
  it('the host catch-all still denies every server-owned subcollection (AGL-1367)', () => {
    // `registers` and `mediaTombstones` joined this floor in AGL-2002, and
    // `registers` is the reason. The floor named four collections while the
    // parse yields six, so the two it omitted could be dropped from an
    // exclusion list and this suite would not notice: the parsed intersection
    // simply gets shorter and every loop below covers one collection less,
    // green the whole way. Proven by making the exact edit the rules file's
    // own comment says has already happened TWICE from stale worktrees —
    // deleting `registers` from the `allow update` list — and watching all
    // nine AGL-1367 tests pass. They now fail.
    //
    // `registers` is the POS add-on pool the org is billed for;
    // `mediaTombstones` is what makes a DAM delete restorable.
    for (const name of [
      'counters',
      'analytics',
      'members',
      'datasets',
      'registers',
      'mediaTombstones',
      // AGL-2038. `screenAnalytics` is the same beacon as `analytics` one
      // document finer, and was in NONE of the three lists — not because
      // anyone decided it, but because the catch-all grants by default and
      // nobody typed the name when AGL-151 created the collection.
      'screenAnalytics',
      // AGL-2042. Six collections with no client-SDK writer at all, closed
      // together. They belong on the floor for the `registers` reason above:
      // the loops below derive their set from the rules, so dropping one of
      // these from an exclusion list would shorten the parse and leave the
      // suite green having tested one collection fewer. Named here, that edit
      // fails instead.
      'carts',
      'checkouts',
      'giftCards',
      'stripeTaxRates',
      'restockAlerts',
      'inventoryReconciliation',
      // AGL-2356. The release index for the stock a live checkout has
      // reserved. Server-only, like the six above, and on the money path: an
      // editor who could delete one would strand a merchant's units until the
      // hold's TTL lapsed, and one who could forge one would have the webhook
      // release reservations it does not own.
      'stockHolds',
      // AGL-1302. The previous theme, kept verbatim so "Go back to the
      // previous theme" can restore it. Written only by `install-theme.ts` on
      // the Admin SDK, and read by nothing on the tenant render path — which
      // is why it moves out of the host document at all. A client that could
      // forge one would be choosing the CSS a publisher's revert restores:
      // arbitrary styling pushed onto a live site from the narrowest role we
      // sell, arriving disguised as the site's own history.
      'themeHistory',
      // One document per email SEND. Every field is server-written — the send
      // route stamps the audience and the consent and suppression
      // populations, the Resend webhook and the unsubscribe handler increment
      // `stats` — so an editor who could write one would author the campaign
      // report and the compliance record of who the send was allowed to
      // reach. Named here for the `registers` reason above: the loops derive
      // their set from the rules, so dropping the name from one exclusion
      // list would shorten the parse and leave the suite green having tested
      // one collection fewer.
      'campaigns',
      // One document per ORDER, recording which campaign the sale was
      // credited to and how much of it has since come back. Written only by
      // `email-revenue-attribution.ts` on the Admin SDK, and every operation
      // is load-bearing: the CREATE is what makes crediting an order
      // idempotent, so a client that could `set` one would credit a campaign
      // twice for one sale, and one that could DELETE one would leave a
      // refund with nothing to reverse — a revenue figure that can only ever
      // go up. Named here for the `registers` reason above.
      'emailAttributions',
      // One document per CONVERSION — a form submission, a lead, a contact or
      // a booking — naming the campaign the visitor came from and carrying
      // `personKey`, the address hash an erasure joins on. Written only by
      // `campaign-conversion-attribution.ts` on the Admin SDK. A client that
      // could create one would credit a campaign for a conversion that never
      // happened and forge a claim about where somebody else came from; one
      // that could delete one would remove the record an erasure is meant to
      // be the only remover of. Named here for the `registers` reason above.
      'campaignAttributions',
      // One document per campaign CONTAINER, counting what the sequences in
      // it produced (AGL-3254). Written only by the Outreach runtime on the
      // Admin SDK; a client that could write one would author the numbers a
      // campaign is judged by. Named here for the `registers` reason above.
      'campaignSequenceReports',
      // The campaign CONTAINER's old site location. Containers belong to the
      // org (`orgs/{orgId}/emailCampaigns`, AGL-3273) and nothing writes the
      // site copy; a stale tab that could still create one would mint a
      // campaign no console lists. Named here for the `registers` reason above.
      'emailCampaigns',
      // A site member's password hash (AGL-3308). Written and read only by
      // the commerce membership routes on the Admin SDK; a client that could
      // write one would sign in as the member, and one that could read one
      // would hold a hash to crack offline. Named here for the `registers`
      // reason above.
      'siteMemberCredentials',
      // A register's cloud receipt printers and their print queue (AGL-3619).
      // A forged printer row rewrites the device a poll URL accepts; a forged
      // job prints whatever its author likes or pops a cash drawer open. Only
      // `/api/commerce/printers` and the printers' poll routes write either.
      'printers',
      'printJobs',
      // A register member's PIN hash and lockout counter (AGL-3609). Only
      // /api/commerce/pos-staff-pin reads or writes one: a read hands out a
      // short PIN's hash to crack offline, a write plants a PIN or lifts a
      // lockout. Named here for the `registers` reason above.
      'posStaffPins',
      // The offline register's sync record (AGL-3625), created with the order
      // it names by /api/commerce/pos-offline-sync. A client delete would let
      // one offline cash sale record a second order; a client create would
      // block a real sale from syncing. Named here for the `registers` reason
      // above.
      'posOfflineSales',
      // A site's shopping-channel feeds and connections (AGL-3637). A feed
      // document holds the token that is the catalog feed's only lock, and a
      // connection a sealed channel OAuth token; only the sales-channels
      // routes read or write either.
      'salesChannels',
      // A site's declared plugin connections (AGL-4193): a sealed OAuth grant
      // and a pending connect's single-use state; only the marketplace's
      // plugin-connections routes read or write either.
      'pluginConnections',
      // The hashed review links (AGL-3736). Only the review-request sweep
      // mints one and only /api/commerce/reviews spends one; a client that
      // could write a row could mint a "verified buyer" review.
      'reviewTokens',
      // Who is due at the window today and who checked them in (AGL-4043).
      // Only /api/commerce/pos-check-in writes either; a client write would
      // check a customer in, or take a check-in back, with nobody there.
      'checkIns',
      'checkInDays',
      // Each waiver's title and status, mirrored for the Besigner's waiver
      // picker (AGL-4042). Only the waivers routes write it; a client write
      // would list a waiver that does not exist or hide one that does.
      'waiverTitles',
    ]) {
      assert.ok(
        hostServerOnlySubcollections().includes(name),
        `\`${name}\` is no longer denied outright under hosts/{hostId}. It ` +
          `must appear in ALL THREE \`subcollection in […]\` exclusion lists ` +
          `of the host catch-all AND have no dedicated match block re-granting ` +
          `it. Removing it from one list is enough to reopen the hole: ` +
          `AGL-1367 was an editor rewriting counters/media.bytes to 0 for ` +
          `unbounded storage on a Free plan, and lowering the same documents ` +
          `to lower a live metered Stripe invoice.`,
      )
    }
  })

  it('every parsed server-only host subcollection is create/update/delete denied (AGL-1367)', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const name of hostServerOnlySubcollections()) {
        await setDoc(doc(db, 'hosts', HOST, name, 'agl1367-seed'), { total: 7 })
      }
    })
    // Both roles: this is a PATH question, not a role one. A site admin has
    // the same billing incentive as an editor and no more right to the meter.
    for (const uid of [EDITOR, OWNER]) {
      for (const name of hostServerOnlySubcollections()) {
        const at = `hosts/{hostId}/${name} as ${uid}`
        await mustDeny(
          `create ${at}`,
          setDoc(doc(authed(uid), 'hosts', HOST, name, 'agl1367-new'), {
            total: 0,
          }),
        )
        await mustDeny(
          `update ${at}`,
          updateDoc(doc(authed(uid), 'hosts', HOST, name, 'agl1367-seed'), {
            total: 0,
          }),
        )
        await mustDeny(
          `delete ${at}`,
          deleteDoc(doc(authed(uid), 'hosts', HOST, name, 'agl1367-seed')),
        )
        // `{document=**}` spans deeper paths and nothing re-grants under
        // these names, so the whole subtree goes with them.
        await mustDeny(
          `create ${at}/agl1367-seed/nested`,
          setDoc(
            doc(authed(uid), 'hosts', HOST, name, 'agl1367-seed', 'nested', 'n1'),
            { total: 0 },
          ),
        )
      }
    }
  })

  /**
   * The named exploits, spelled out. The loop above proves the property; this
   * proves the specific writes AGL-1367 reported, so a future reader can see
   * what was actually reachable rather than inferring it from a list.
   */
  it('an editor cannot move the five quota counters or the invoice inputs (AGL-1367)', async () => {
    // storagePerHostMb: `counters/media.bytes` IS the wall. Zeroing it is
    // unbounded Firebase Storage against a Free plan's 250 MB — real
    // infrastructure cost, and the storage arm of the metered invoice.
    await mustDeny(
      'zeroing counters/media.bytes',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'counters', 'media'), {
        bytes: 0,
        count: 0,
      }),
    )
    // The four month-keyed gates, all read-compare-proceed on `[YYYY-MM]`.
    for (const counter of [
      'formSubmissions',
      'emailSends',
      'workflowRuns',
      'actionRuns',
    ]) {
      await mustDeny(
        `zeroing counters/${counter}[month]`,
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'counters', counter), {
          '2026-08': 0,
        }),
      )
    }
    // Deleting the doc is the same bypass by another route — the readers all
    // default a missing counter to 0.
    await mustDeny(
      'deleting counters/media outright',
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'counters', 'media')),
    )
    // The bandwidth arm of the invoice (AGL-1280 turned the metered
    // pass-through on for every paid plan, so this is money).
    await mustDeny(
      'zeroing analytics/{day}.total',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'analytics', '2026-08-01'), {
        total: 0,
      }),
    )
    await mustDeny(
      'deleting an analytics day',
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'analytics', '2026-08-01')),
    )
  })

  /**
   * AGL-3472. The run bands are the WORKSPACE's, enforced against
   * `orgs/{orgId}/counters/{workflowRuns|actionRuns}`, so that document is
   * the wall the host counters above used to be: an owner who could lower it
   * would lift the band for every site at once. The Automation page's run
   * line reads it on every site, so a site collaborator — a member of the
   * org — reads it too.
   */
  it('the workspace run counters are member-readable and server-written (AGL-3472)', async () => {
    for (const counter of ['workflowRuns', 'actionRuns']) {
      await assertSucceeds(getDoc(doc(authed(EDITOR), 'orgs', ORG, 'counters', counter)))
      await assertFails(getDoc(doc(authed(OUTSIDER), 'orgs', ORG, 'counters', counter)))
      await mustDeny(
        `zeroing orgs/{orgId}/counters/${counter}[month]`,
        updateDoc(doc(authed(OWNER), 'orgs', ORG, 'counters', counter), {
          '2026-08': 0,
        }),
      )
      await mustDeny(
        `unseeding orgs/{orgId}/counters/${counter}`,
        updateDoc(doc(authed(OWNER), 'orgs', ORG, 'counters', counter), {
          seededFrom: '2099-01',
        }),
      )
      await mustDeny(
        `deleting orgs/{orgId}/counters/${counter}`,
        deleteDoc(doc(authed(OWNER), 'orgs', ORG, 'counters', counter)),
      )
    }
  })

  /**
   * AGL-2038, spelled out the same way. The loop above already covers
   * `screenAnalytics` because it derives its set from the rules — which is the
   * point of deriving it — but the named writes are what a future reader needs
   * in order to see what was actually reachable.
   *
   * Not the same severity as the counters above, and the comment should not
   * pretend otherwise: nothing invoices off `screenAnalytics`.
   * /api/billing/report-usage computes `pageViews` from `analytics` alone, so
   * falsifying these rows lowers no bill. What it corrupts is the per-screen
   * history behind the Pro+ panel — a record the customer consumes rather than
   * authors, whose only writer is /api/analytics/collect through the Admin SDK.
   *
   * The reason it was reachable at all is the finding: the catch-all grants
   * every host subcollection to editors unless a name appears in three lists,
   * so a collection added later is open until somebody remembers it. The
   * commit-time half of that is `host-subcollection-write-deny-coverage`.
   */
  it('an editor cannot falsify the per-screen traffic history (AGL-2038)', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', HOST, 'screenAnalytics', 'screen-1:2026-08-01'),
        { screenId: 'screen-1', day: '2026-08-01', total: 4_120 },
      )
    })
    await mustDeny(
      'inflating screenAnalytics/{screenId}:{day}.total',
      updateDoc(
        doc(authed(EDITOR), 'hosts', HOST, 'screenAnalytics', 'screen-1:2026-08-01'),
        { total: 9_999_999 },
      ),
    )
    await mustDeny(
      'forging a screenAnalytics day for a screen that never ran',
      setDoc(
        doc(authed(EDITOR), 'hosts', HOST, 'screenAnalytics', 'screen-9:2026-08-02'),
        { screenId: 'screen-9', day: '2026-08-02', total: 1 },
      ),
    )
    await mustDeny(
      'deleting a screenAnalytics day',
      deleteDoc(
        doc(authed(EDITOR), 'hosts', HOST, 'screenAnalytics', 'screen-1:2026-08-01'),
      ),
    )
    // The read is the product and survives: the Pro+ panel and the screens
    // table both read this collection with the client SDK, and the entitlement
    // — not the rules — is what gates the display.
    await assertSucceeds(
      getDoc(
        doc(authed(EDITOR), 'hosts', HOST, 'screenAnalytics', 'screen-1:2026-08-01'),
      ),
    )
  })

  /**
   * AGL-2042 — the six with no client writer, each named.
   *
   * The parametrized loop above already denies all six, because it derives its
   * set from the rules. This block exists for the reason the AGL-2038 one
   * gives: a derived loop proves the rule, and a named write proves what was
   * actually reachable. Somebody deciding later whether to reopen one of these
   * needs to see the write, not a collection name in an array.
   *
   * The severities differ and the assertions say so rather than treating six
   * collections as one fact. `giftCards` is stored value; the rest are
   * integrity or PII.
   *
   * Every one of these was reachable for the same structural reason, which is
   * the actual finding and not a per-collection oversight: the host catch-all
   * grants create/update/delete to any editor unless the name appears in three
   * separate lists, so every collection added since is open until somebody
   * types it. The commit-time half is host-subcollection-write-deny-coverage,
   * whose SERVER_WRITTEN_NOT_YET_DENIED list is empty as of this change.
   */
  it('an editor cannot mint gift-card balance (AGL-2042)', async () => {
    // The one with money in it. Issued and redeemed by cart-checkout.ts and
    // the commerce billing webhook, both Admin SDK.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', HOST, 'giftCards', 'GC-REAL-1'),
        { code: 'GC-REAL-1', balanceCents: 500, currency: 'usd' },
      )
    })
    await mustDeny(
      'topping up an existing gift card',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'giftCards', 'GC-REAL-1'), {
        balanceCents: 5_000_000,
      }),
    )
    await mustDeny(
      'issuing a gift card that nobody paid for',
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'giftCards', 'GC-FORGED'), {
        code: 'GC-FORGED',
        balanceCents: 100_000,
        currency: 'usd',
      }),
    )
    await mustDeny(
      'destroying the record of a redeemed card',
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'giftCards', 'GC-REAL-1')),
    )
    // An OWNER too: this is a path question, not a role one — a site admin
    // has the same incentive and no more right to mint balance.
    await mustDeny(
      'topping up as a site owner',
      updateDoc(doc(authed(OWNER), 'hosts', HOST, 'giftCards', 'GC-REAL-1'), {
        balanceCents: 5_000_000,
      }),
    )
    // The READ is the product and survives: gift-cards-card.component.tsx
    // queries this collection with the client SDK to render the console panel.
    await assertSucceeds(
      getDoc(doc(authed(EDITOR), 'hosts', HOST, 'giftCards', 'GC-REAL-1')),
    )
  })

  it('an editor cannot rewrite the stock-reconciliation marker (AGL-2042)', async () => {
    // `inventoryReconciliation/{orderId}` is what stops one order's stock
    // decrement being applied twice (AGL-2358), written only by
    // reconcile-stock.ts. Deleting a marker replays a decrement; forging one
    // makes a decrement that never happened look done, so stock the store
    // does not have stays sellable.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(
          context.firestore(),
          'hosts',
          HOST,
          'inventoryReconciliation',
          'order-1',
        ),
        { orderId: 'order-1', appliedAt: 1, units: 3 },
      )
    })
    await mustDeny(
      'forging a reconciliation marker for an unreconciled order',
      setDoc(
        doc(
          authed(EDITOR),
          'hosts',
          HOST,
          'inventoryReconciliation',
          'order-99',
        ),
        { orderId: 'order-99', appliedAt: 1, units: 0 },
      ),
    )
    await mustDeny(
      'rewriting an existing marker',
      updateDoc(
        doc(
          authed(EDITOR),
          'hosts',
          HOST,
          'inventoryReconciliation',
          'order-1',
        ),
        { units: 0 },
      ),
    )
    await mustDeny(
      'deleting a marker to replay the decrement',
      deleteDoc(
        doc(
          authed(EDITOR),
          'hosts',
          HOST,
          'inventoryReconciliation',
          'order-1',
        ),
      ),
    )
  })

  it('an editor cannot write shopper PII captured anonymously (AGL-2042)', async () => {
    // `restockAlerts` holds email addresses typed by shoppers into an
    // UNAUTHENTICATED storefront endpoint (notify-restock.ts, Admin SDK).
    // Third-party contact data a site editor has no reason to author.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', HOST, 'restockAlerts', 'alert-1'),
        { email: 'shopper@example.com', productId: 'p-1' },
      )
    })
    await mustDeny(
      'planting an address on the restock list',
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'restockAlerts', 'alert-2'), {
        email: 'someone-else@example.com',
        productId: 'p-1',
      }),
    )
    await mustDeny(
      'rewriting a shopper address',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'restockAlerts', 'alert-1'), {
        email: 'attacker@example.com',
      }),
    )
    await mustDeny(
      'deleting a restock alert',
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'restockAlerts', 'alert-1')),
    )
    // recovery-queue-card.component.tsx queries this client-side.
    await assertSucceeds(
      getDoc(doc(authed(EDITOR), 'hosts', HOST, 'restockAlerts', 'alert-1')),
    )
  })

  it('an editor cannot author pre-purchase state or the tax cache (AGL-2042)', async () => {
    // `carts` and `checkouts` are read back by cart-checkout.ts to decide what
    // was bought and for how much; `stripeTaxRates` caches Stripe rate ids, so
    // a forged id is a wrong tax rate applied to a real order. All three are
    // written exclusively by commerce server routes.
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'hosts', HOST, 'carts', 'cart-1'), { total: 4200 })
      await setDoc(doc(db, 'hosts', HOST, 'checkouts', 'cs_1'), {
        amountTotal: 4200,
      })
      await setDoc(doc(db, 'hosts', HOST, 'stripeTaxRates', 'us-ca'), {
        rateId: 'txr_real',
      })
    })
    await mustDeny(
      'rewriting a cart total',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'carts', 'cart-1'), {
        total: 1,
      }),
    )
    await mustDeny(
      'rewriting a checkout amount',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'checkouts', 'cs_1'), {
        amountTotal: 1,
      }),
    )
    await mustDeny(
      'pointing the tax cache at another rate id',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'stripeTaxRates', 'us-ca'), {
        rateId: 'txr_forged',
      }),
    )
    await mustDeny(
      'deleting an abandoned checkout out of the recovery queue',
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'checkouts', 'cs_1')),
    )
    // The recovery-queue panel reads `checkouts` client-side and keeps working.
    await assertSucceeds(
      getDoc(doc(authed(EDITOR), 'hosts', HOST, 'checkouts', 'cs_1')),
    )
  })

  it('an editor cannot forge or drop a stock reservation (AGL-2356)', async () => {
    // `stockHolds/{holdKey}` names the products a live Checkout Session has
    // reserved units on. `billing-webhook.ts` reads it by id on
    // `checkout.session.expired` and at settlement and releases exactly what it
    // names, so a forged entry releases another shopper's reservation and a
    // deleted one strands a merchant's units until the TTL lapses. Written
    // exclusively by `stock-hold.ts`, in the same transaction as the holds.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', HOST, 'stockHolds', 'hold-1'),
        { productIds: ['product-1'], expiresAtMs: 1, createdAtMs: 0 },
      )
    })
    await mustDeny(
      'pointing a reservation at another product',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'stockHolds', 'hold-1'), {
        productIds: ['product-2'],
      }),
    )
    await mustDeny(
      'forging a reservation index',
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'stockHolds', 'hold-forged'), {
        productIds: ['product-1'],
      }),
    )
    await mustDeny(
      'dropping a reservation so its units are never released',
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'stockHolds', 'hold-1')),
    )
  })

  /**
   * `campaigns` — one document per email SEND, and every field on it is
   * server-written.
   *
   * `campaign-send.ts` creates the document on the Admin SDK and stamps the
   * audience, the send-time consent population and the suppression population
   * onto it; `email-events.ts` increments the `stats` map from the Resend
   * webhook as mail is delivered, opened, clicked, bounced or complained
   * about; the unsubscribe handler in the email plugin's server module
   * increments it too. No client-SDK writer exists anywhere in `apps` or
   * `libs` — every reference is a `collection(...)`/`doc(...)` listen.
   *
   * The collection was in NONE of the three exclusion lists, so the catch-all
   * granted an editor create, update and delete on `canWriteHostContent` —
   * the `screenAnalytics` shape, a subcollection open because nobody typed
   * the name. What that bought is not a vanity metric: `stats` is the
   * campaign report the customer reads, and the consent and suppression
   * populations are the evidence of who a marketing send was allowed to
   * reach. Both are exactly the documents that must not be author-writable.
   *
   * `{document=**}` spans the nested `reports/links` rollup as well, so the
   * per-link click breakdown was reachable by the same grant and is asserted
   * separately below — a name-based exclusion that stopped at the top level
   * would leave the deeper document open and this suite green.
   */
  it("an editor cannot forge a campaign's delivery record", async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'hosts', HOST, 'campaigns', 'send-1'), {
        subject: 'A real send',
        stats: { delivered: 10, opened: 2, clicked: 1, bounced: 0 },
        consentedRecipients: 10,
        suppressedRecipients: 3,
      })
      await setDoc(
        doc(db, 'hosts', HOST, 'campaigns', 'send-1', 'reports', 'links'),
        { links: { 'https://example.com': 1 } },
      )
    })
    await mustDeny(
      'inflating the open and click counts on a real send',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'campaigns', 'send-1'), {
        stats: { delivered: 10, opened: 10, clicked: 10, bounced: 0 },
      }),
    )
    await mustDeny(
      'rewriting the send-time consent and suppression populations',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'campaigns', 'send-1'), {
        consentedRecipients: 5000,
        suppressedRecipients: 0,
      }),
    )
    await mustDeny(
      'forging a send that never happened',
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'campaigns', 'send-forged'), {
        subject: 'Never sent',
        stats: { delivered: 5000, opened: 4000, clicked: 3000, bounced: 0 },
      }),
    )
    await mustDeny(
      'destroying the record of a send that did happen',
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'campaigns', 'send-1')),
    )
    // An OWNER too: this is a path question rather than a role one. A site
    // admin has the same incentive to improve their own report and no more
    // right to write the counters the webhook owns.
    await mustDeny(
      'inflating the counts as a site owner',
      updateDoc(doc(authed(OWNER), 'hosts', HOST, 'campaigns', 'send-1'), {
        stats: { delivered: 10, opened: 10, clicked: 10, bounced: 0 },
      }),
    )

    // THE NESTED ROLLUP. `{document=**}` spans it, so it was granted by the
    // same catch-all and is denied by the same exclusion — asserted by write
    // because "the name is in the list" says nothing about a deeper path.
    await mustDeny(
      'rewriting the per-link click rollup',
      updateDoc(
        doc(
          authed(EDITOR),
          'hosts',
          HOST,
          'campaigns',
          'send-1',
          'reports',
          'links',
        ),
        { links: { 'https://example.com': 9999 } },
      ),
    )
    await mustDeny(
      'forging a click rollup for a campaign with none',
      setDoc(
        doc(
          authed(EDITOR),
          'hosts',
          HOST,
          'campaigns',
          'send-forged',
          'reports',
          'links',
        ),
        { links: { 'https://example.com': 9999 } },
      ),
    )
    await mustDeny(
      'deleting the per-link click rollup',
      deleteDoc(
        doc(
          authed(EDITOR),
          'hosts',
          HOST,
          'campaigns',
          'send-1',
          'reports',
          'links',
        ),
      ),
    )

    // THE READ IS THE PRODUCT and survives, at both depths. The report screen
    // (`campaign-report-card.tsx`) listens to the campaign document and to
    // `reports/links` beside it with the client SDK, and `email-detail.tsx`
    // does the same — a fix that denied these would blank the report screen,
    // which is worse than the hole it closed.
    await assertSucceeds(
      getDoc(doc(authed(EDITOR), 'hosts', HOST, 'campaigns', 'send-1')),
    )
    await assertSucceeds(
      getDoc(
        doc(
          authed(EDITOR),
          'hosts',
          HOST,
          'campaigns',
          'send-1',
          'reports',
          'links',
        ),
      ),
    )
    // A VIEWER too — the narrowest host member the console renders for. Read
    // is `isHostMember`, and `campaigns` is not in the read exclusion list
    // that `webhooks`/`orders`/`mediaTombstones` share.
    await assertSucceeds(
      getDoc(doc(authed(VIEWER), 'hosts', HOST, 'campaigns', 'send-1')),
    )
    await assertSucceeds(
      getDoc(
        doc(
          authed(VIEWER),
          'hosts',
          HOST,
          'campaigns',
          'send-1',
          'reports',
          'links',
        ),
      ),
    )
  })

  /**
   * The negative control for the fix itself (AGL-2038), and the reason the
   * rules were NOT flipped to deny-by-default.
   *
   * Inverting the host catch-all — deny everything, allow-list what editors
   * may write — was considered and rejected because ~51 subcollections hang
   * off `hosts/{hostId}` and roughly twenty of them are plugin content
   * authored client-side. A name missing from that allow-list would not fail a
   * build; it would fail a customer's save, in a plugin surface no test drives.
   *
   * So this is the assertion that would have caught such a flip. Every name
   * below is absent from all three exclusion lists, i.e. governed by the
   * catch-all and nothing else, and is written client-side by a real console
   * or plugin surface. Ordinary authoring has to keep working — screens,
   * layouts, collections and datasets are covered by the `hosts` suite above;
   * this is the long tail that a narrowing change would silently take out.
   */
  it('ordinary authoring still works for every catch-all collection (AGL-2038)', async () => {
    // `actions` LEFT this list in AGL-2266, for the `inventoryAdjustments`
    // reason one operation over: its CREATE is now API-only, so it fails the
    // create leg below by design, while update and delete stay client-side
    // (the actions card toggles `enabled`; both surfaces retire one by
    // stamping `deletedAt`). The three legs are asserted separately in
    // `an editor cannot create an action client-direct (AGL-2266)`.
    const AUTHORING = [
      'overlays', 'experiments', 'emailTemplates',
      'coupons', 'discounts',
      'suppliers', 'events', 'bookings', 'activity',
      'settings', 'media', 'mediaFolders',
      'licenseKeys', 'reservations', 'resources', 'productCategories',
      // `suppressions` JOINS this list in AGL-2042 rather than being denied
      // with the other six. AGL-2042's description names it as server-written,
      // and that stopped being true on AGL-2410: the Emails console page's
      // Suppressions tab removes an entry with a plain client `deleteDoc`,
      // which is the only way to undo a suppression a link prescanner caused
      // (AGL-2408). Denying it would have broken a shipped surface, and this
      // is the assertion that would catch the next attempt.
      'suppressions',
    ]
    // `subscriptions` LEFT this list in AGL-4191: only the billing webhook
    // writes one (Admin SDK), no console or app surface ever did, and a
    // client-written one would be an unpaid subscription the members-only
    // gate honors. Its reads follow the order book's permission. Both are
    // asserted in `returns, order webhooks and the event outbox are the
    // server’s`.
    //
    // `reviews` LEFT this list in AGL-3736: only `/api/commerce/reviews`
    // creates one (it alone decides `verified`), no client deletes one, and
    // an update may touch only the moderation fields. All of it is asserted
    // in `storefront reviews: verified and status are the server's`.
    //
    // `siteMembers` LEFT this list in AGL-3308: no client creates one, an
    // update may flip `suspended` and nothing else, and a delete is refused
    // once the member has a credential document. All of it is asserted in
    // `a site member's password hash is no client's (AGL-3308)`.
    //
    // `emailCampaigns` LEFT this list in AGL-3273: the campaign container
    // belongs to the org now, and its site location is denied outright with
    // the send collection beside it. Both org collections are asserted in
    // `campaigns and their sends belong to the org (AGL-3273)`.
    //
    // `memberPosts` LEFT this list in AGL-2372: create and update are now
    // denied outright and delete is decided by a dedicated block, so it fails
    // the create leg below by design. All three of its legs are asserted in
    // `an author cannot create or delete a member post (AGL-2372)` and its
    // two siblings, beside the regression guard that keeps the console
    // card's Delete button working.
    //
    // `leads` LEFT this list in AGL-2801: its create, update and — since
    // AGL-2790 — delete are excluded from the catch-all and re-granted by a
    // dedicated block that also asks the plan for the CRM suite. All three
    // legs, on a plan with the suite and on Free, are asserted in `the CRM
    // suite collections answer to the plan (AGL-2801)`.
    //
    // `inventoryAdjustments` LEFT this list in AGL-2269 and is not an
    // oversight: it is now append-only, so it fails the update/delete legs
    // below by design. Its create leg — the products hub's manual adjustment
    // row, the one client write it really has — is asserted in the dedicated
    // describe above, beside the denials that are the point of the change.
    for (const name of AUTHORING) {
      // Absent from every exclusion list, so the catch-all is the only thing
      // granting these. If a future narrowing takes one out, this names it.
      assert.ok(
        !hostServerOnlySubcollections().includes(name),
        `\`${name}\` is now denied outright under hosts/{hostId}, but it is ` +
          `authored CLIENT-SIDE by a console or plugin surface. Denying it ` +
          `breaks that surface for every customer with no build failure to ` +
          `warn anyone — which is exactly why AGL-2038 closed the ` +
          `permissive-by-default hole at COMMIT time (the ` +
          `host-subcollection-write-deny-coverage spec) rather than by ` +
          `flipping these rules to deny-by-default.`,
      )
      await assertSucceeds(
        setDoc(doc(authed(EDITOR), 'hosts', HOST, name, 'agl2038-new'), {
          name: 'authored',
        }),
      )
      await assertSucceeds(
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, name, 'agl2038-new'), {
          name: 'edited',
        }),
      )
      await assertSucceeds(
        deleteDoc(doc(authed(EDITOR), 'hosts', HOST, name, 'agl2038-new')),
      )
    }
  })

  /**
   * `actions`, the split AGL-2266 made (create denied, update/delete open).
   *
   * The collection was in NONE of the three exclusion lists, so the catch-all
   * granted an editor unbounded client creates on any plan — the AGL-1360
   * shape, uncapped infrastructure behind a $0 subscription — and the import
   * route's own table had already written down that nothing counted them.
   * /api/hosts/resources now owns the create and holds `ACTIONS_MAX_PER_HOST`.
   *
   * Both halves, because one list is not denial and denial of all three would
   * have broken every surface that edits one: the actions card toggles
   * `enabled`, and both it and the besigner's interactions provider retire an
   * action by stamping `deletedAt`, which is an UPDATE. The cap counts live
   * rows, so that soft delete frees a slot — which is what makes leaving
   * update open safe rather than merely convenient.
   */
  it('an editor cannot create an action client-direct (AGL-2266)', async () => {
    await mustDeny(
      'creating a hosts/{hostId}/actions document',
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'actions', 'agl2266-new'), {
        name: 'Minted from the browser',
      }),
    )
    // The server path — /api/hosts/resources uses the Admin SDK — still lands.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', HOST, 'actions', 'agl2266-new'),
        { name: 'Created by the route' },
      )
    })
    // And the two operations the console really makes stay client-side.
    await assertSucceeds(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'actions', 'agl2266-new'), {
        enabled: false,
      }),
    )
    await assertSucceeds(
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'actions', 'agl2266-new')),
    )
  })

  /**
   * `authors` — the same split, one collection over (AGL-2486).
   *
   * Custom content authors are a NEW host subcollection, and a new
   * subcollection the browser can create is the AGL-1360 / AGL-2266 hole
   * freshly dug: unbounded Firestore documents against a $0 subscription.
   * /api/hosts/resources owns the create and counts live rows against
   * `AUTHORS_MAX_PER_HOST`.
   *
   * Update and delete stay open, and that is the decision rather than an
   * omission: the Authors tab edits a record in place and removes one
   * outright, neither operation creates a document, and the delete frees a
   * slot under the cap. A deleted author does not orphan its posts —
   * `resolveEntryAuthor` falls through a dangling `authorId` to the entry's
   * own `authorName` and then to the site's publisher entity.
   */
  it('an editor cannot create an author client-direct (AGL-2486)', async () => {
    await mustDeny(
      'creating a hosts/{hostId}/authors document',
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'authors', 'agl2486-new'), {
        name: 'Minted from the browser',
      }),
    )
    // The server path — /api/hosts/resources uses the Admin SDK — still lands.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', HOST, 'authors', 'agl2486-new'),
        { name: 'Created by the route' },
      )
    })
    // And the two operations the Authors tab really makes stay client-side.
    await assertSucceeds(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'authors', 'agl2486-new'), {
        jobTitle: 'Staff writer',
      }),
    )
    await assertSucceeds(
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'authors', 'agl2486-new')),
    )
  })

  /**
   * `memberPosts` — the DATABASE half of the AGL-2372 route fix (f78705249).
   *
   * That commit made `member-post.ts` refuse an `author`, swapping the
   * `!role || role === 'viewer'` denylist for the `admin | editor` allowlist
   * the route always meant. It closed the front door only. `memberPosts`
   * appeared in NONE of the three exclusion lists above, so the catch-all
   * granted it on `canWriteHostContent`, which since AGL-2334 includes
   * `author` — the refused role could `addDoc` the post straight from the
   * browser and land the same document the route had just denied it. The
   * post is what paying subscribers read; only the subscriber email is lost,
   * because that lives on the route.
   *
   * The split is written from the call sites, and the call sites are
   * unanimous: the ONLY client-SDK write to this collection anywhere in
   * `apps` or `libs` is `deleteDoc` at `member-posts-card.component.tsx:166`.
   *
   *  - CREATE is denied. /api/commerce/member-post owns it on the Admin SDK
   *    and is now the single door, so the route's allowlist is the whole
   *    policy rather than half of it.
   *  - UPDATE is denied. No client updates one — there is no edit control on
   *    the card — so denying it costs nothing and closes the variant where an
   *    author rewrites a live post's title and body in place.
   *  - DELETE is excluded and RE-GRANTED by the dedicated block, on
   *    `canPublishHostContent` rather than `canWriteHostContent`. Excluding
   *    it wholesale would break the card's Delete button for the admins and
   *    editors who are entitled to it; leaving it in the catch-all would let
   *    an author destroy content paying subscribers read. AGL-2334 already
   *    decided this exact question for `components`: taking live content down
   *    is the same act as publishing in the other direction.
   *
   * ⚠️ The exclusion is the MECHANISM for the delete leg, not an extra.
   * Sibling matches are OR'd and the LOOSER one wins, so the dedicated
   * block's narrower delete decides nothing while the catch-all still grants
   * the same operation — the shape that left `components` author-publishable
   * for as long as it did. Drop `memberPosts` from the delete list and the
   * author-delete row below goes green while the rule reads correct.
   */
  it('an author cannot create or delete a member post (AGL-2372)', async () => {
    // The fixture the naive fix passes by accident: `author` is a role the
    // projection really writes (`memberRoles[AUTHOR] === 'author'`, seeded
    // above from what `grantHostAccess` produces), not a string invented for
    // a test. A gate proved only against `'manager'`/`'contributor'` proves
    // it rejects nonsense and nothing more — the M9 survivor on this issue.
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      assert.equal(
        (await getDoc(doc(db, 'hosts', HOST))).data().memberRoles[AUTHOR],
        'author',
        'the AUTHOR principal is no longer projected as `author` on the ' +
          'host, so this test can no longer reproduce the hole it exists ' +
          'to cover.',
      )
      // A post that already exists, so the delete legs refuse a real
      // document rather than proving only that a missing one is undeletable.
      await setDoc(doc(db, 'hosts', HOST, 'memberPosts', 'agl2372-existing'), {
        title: 'Published by the route',
        body: 'Subscribers-only',
        createdAtMs: Date.now(),
      })
    })

    // ── The hole itself ────────────────────────────────────────────────────
    await mustDeny(
      'an AUTHOR creating a hosts/{hostId}/memberPosts document, which is ' +
        'the write member-post.ts refuses at the route (f78705249)',
      setDoc(doc(authed(AUTHOR), 'hosts', HOST, 'memberPosts', 'agl2372-new'), {
        title: 'Published from the browser',
        body: 'The route said no',
        createdAtMs: Date.now(),
      }),
    )
    await mustDeny(
      'an AUTHOR rewriting a live member post in place',
      updateDoc(
        doc(authed(AUTHOR), 'hosts', HOST, 'memberPosts', 'agl2372-existing'),
        { body: 'Replaced without the route' },
      ),
    )
    await mustDeny(
      'an AUTHOR deleting a member post — taking live content down is the ' +
        'AGL-2334 `components` act in the other direction',
      deleteDoc(
        doc(authed(AUTHOR), 'hosts', HOST, 'memberPosts', 'agl2372-existing'),
      ),
    )

    // ── An unrelated principal ─────────────────────────────────────────────
    await mustDeny(
      'an OUTSIDER creating a member post on a host in another org',
      setDoc(
        doc(authed(OUTSIDER), 'hosts', HOST, 'memberPosts', 'agl2372-outside'),
        { title: 'Not my site' },
      ),
    )
    await mustDeny(
      'an OUTSIDER deleting a member post',
      deleteDoc(
        doc(authed(OUTSIDER), 'hosts', HOST, 'memberPosts', 'agl2372-existing'),
      ),
    )

    // ── An ABSENT role ─────────────────────────────────────────────────────
    // `hostMemberRole` returns `null` for a uid with no `memberRoles` entry,
    // and rules have their own null semantics — `null in [...]` is false, so
    // an absent role must refuse by the rule's own shape. LEGACY is the
    // sharpest version of the case available: it is a signed-in principal
    // present in the RETIRED `admins` uid-map and absent from `memberRoles`,
    // so a rule that fell back to the old map, or read a missing role as
    // permissive, would admit it here.
    await mustDeny(
      'a signed-in principal with NO memberRoles entry creating a member post',
      setDoc(
        doc(authed(LEGACY), 'hosts', HOST, 'memberPosts', 'agl2372-legacy'),
        { title: 'No role at all' },
      ),
    )
    await mustDeny(
      'a signed-in principal with NO memberRoles entry deleting a member post',
      deleteDoc(
        doc(authed(LEGACY), 'hosts', HOST, 'memberPosts', 'agl2372-existing'),
      ),
    )
    // A VIEWER is the role that already existed and must stay refused, so the
    // change cannot be read as having merely renamed the bottom of the scale.
    await mustDeny(
      'a VIEWER deleting a member post',
      deleteDoc(
        doc(authed(VIEWER), 'hosts', HOST, 'memberPosts', 'agl2372-existing'),
      ),
    )
  })

  /**
   * The regression guard, and the half that makes the deny above worth
   * having. A deny that breaks the product is worse than the hole it closes,
   * and the previous pass on AGL-2372 stopped precisely here: excluding this
   * collection wholesale breaks the console card's Delete button.
   */
  it('the member posts card still publishes and deletes (AGL-2372)', async () => {
    // The route. /api/commerce/member-post runs on the Admin SDK, which these
    // rules do not govern — the same bypass `withSecurityRulesDisabled` is.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', HOST, 'memberPosts', 'agl2372-card'),
        { title: 'Published by the route', createdAtMs: Date.now() },
      )
    })
    // The card lists posts client-side; the deny must not touch the read.
    await mustAllow(
      'an EDITOR listing member posts, which is what the card renders',
      getDocs(
        query(collection(authed(EDITOR), 'hosts', HOST, 'memberPosts'), limit(50)),
      ),
    )
    await mustAllow(
      'an AUTHOR listing member posts — the card is not role-gated and a ' +
        'read refusal would render it as an empty list with no error',
      getDocs(
        query(collection(authed(AUTHOR), 'hosts', HOST, 'memberPosts'), limit(50)),
      ),
    )
    // The Delete button, `deleteDoc` at member-posts-card.component.tsx:166,
    // for both roles the route's own allowlist admits.
    await mustAllow(
      'an EDITOR deleting a member post from the card',
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'memberPosts', 'agl2372-card')),
    )
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', HOST, 'memberPosts', 'agl2372-card2'),
        { title: 'Published by the route', createdAtMs: Date.now() },
      )
    })
    await mustAllow(
      'a host ADMIN deleting a member post from the card',
      deleteDoc(doc(authed(OWNER), 'hosts', HOST, 'memberPosts', 'agl2372-card2')),
    )
  })

  /**
   * The structural half, stated by NAME beside the behavioural proof.
   *
   * A dedicated block that narrows an operation the catch-all still grants is
   * dead text, because Firestore ORs its allows and the looser branch wins.
   * That failure is invisible in a diff and invisible in a green behavioural
   * run of the ALLOW legs, so the lists are asserted directly.
   */
  it('`memberPosts` is denied create and update, with delete re-granted (AGL-2372)', () => {
    const lists = hostSubcollectionExclusions()
    assert.ok(
      lists.create.includes('memberPosts'),
      '`memberPosts` has fallen out of the host catch-all CREATE exclusion ' +
        'list, so an `author` refused by member-post.ts can addDoc the post ' +
        'straight from the browser — the f78705249 route fix is half a fix ' +
        'again.',
    )
    assert.ok(
      lists.update.includes('memberPosts'),
      '`memberPosts` has fallen out of the host catch-all UPDATE exclusion ' +
        'list. No client updates one, so this costs the product nothing and ' +
        'closes the in-place rewrite of a live post.',
    )
    assert.ok(
      lists.delete.includes('memberPosts'),
      '`memberPosts` has fallen out of the host catch-all DELETE exclusion ' +
        'list, so the dedicated block s `canPublishHostContent` delete gate ' +
        'no longer decides anything — sibling matches are OR d and the ' +
        'looser one wins. The AGL-2334 `components` shape.',
    )
    assert.ok(
      lists.dedicated.includes('memberPosts'),
      'the dedicated `match /memberPosts/{postId}` block is gone, so the ' +
        'delete exclusion above is now an outright denial and the console ' +
        'card s Delete button is broken for every customer.',
    )
    assert.ok(
      !hostServerOnlySubcollections().includes('memberPosts'),
      '`memberPosts` now reads as denied OUTRIGHT, which it is not — the ' +
        'dedicated block re-grants delete. If this fires, the block has been ' +
        'removed rather than the lists changed.',
    )
  })

  /**
   * URL redirects (AGL-1881) — the highest-ranked finding of the pre-launch
   * review, reported 2026-08-20.
   *
   * `redirects` was on the CREATE exclusion list and on neither of the other
   * two, and had no dedicated block. For this collection that ordering is
   * backwards: the console's create rides /api/hosts/resources, so the one
   * operation the exclusion covered was the one no client performs, while the
   * two that decide what a rule DOES — the editor's `setDoc(..., {merge})`
   * and the Delete button's `deletedAt` stamp — resolved on the catch-all's
   * `canWriteHostContent`, which has admitted `author` since AGL-2334.
   *
   * A redirect is evaluated before route resolution on every path of every
   * render; a regex rule's `source` can match every path at once, and its
   * `destination` may be an absolute URL. So one update to one document by
   * the narrowest role we sell decided what an entire site served, with no
   * publish step and no version pointer in the way.
   *
   * ⚠️ The exclusions are the MECHANISM. Drop `redirects` from either list and
   * the dedicated block below stops deciding anything at all, because sibling
   * matches are OR'd and the looser one wins — the `components` shape again.
   */
  it('an author cannot write a site-wide redirect (AGL-1881)', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      assert.equal(
        (await getDoc(doc(db, 'hosts', HOST))).data().memberRoles[AUTHOR],
        'author',
        'the AUTHOR principal is no longer projected as `author` on the ' +
          'host, so this test can no longer reproduce the hole it exists ' +
          'to cover.',
      )
      // A rule a publisher created, which is what the update leg re-points.
      await setDoc(doc(db, 'hosts', HOST, 'redirects', 'agl1881-existing'), {
        source: '/old-page', destination: '/new-page',
        statusCode: 301, kind: 'exact', enabled: true,
      })
    })

    // ── The reported hole ──────────────────────────────────────────────────
    // Re-pointing an existing rule at an off-platform destination, widened to
    // every path. This is the whole finding, in one write.
    await mustDeny(
      'an AUTHOR re-pointing a redirect at an external destination — the ' +
        'traffic-hijack write AGL-1881 reported',
      updateDoc(
        doc(authed(AUTHOR), 'hosts', HOST, 'redirects', 'agl1881-existing'),
        { source: '/(.*)', kind: 'regex', destination: 'https://elsewhere.example/$1' },
      ),
    )
    // The same write as a `setDoc(..., {merge: true})`, which is the shape the
    // console's editor actually sends — a deny proved only against
    // `updateDoc` would leave the real call site open.
    await mustDeny(
      'an AUTHOR merge-writing the same hijack, the console editor s shape',
      setDoc(
        doc(authed(AUTHOR), 'hosts', HOST, 'redirects', 'agl1881-existing'),
        { destination: 'https://elsewhere.example' },
        { merge: true },
      ),
    )
    // An INTERNAL destination is refused too. The gate is the role, not the
    // destination: a rule that sends every path to `/` is the same routing
    // decision, and an author owning it would still be publishing.
    await mustDeny(
      'an AUTHOR re-pointing a redirect at an internal path',
      updateDoc(
        doc(authed(AUTHOR), 'hosts', HOST, 'redirects', 'agl1881-existing'),
        { destination: '/somewhere-else' },
      ),
    )
    await mustDeny(
      'an AUTHOR toggling a redirect on, which is the row switch',
      updateDoc(
        doc(authed(AUTHOR), 'hosts', HOST, 'redirects', 'agl1881-existing'),
        { enabled: false },
      ),
    )
    await mustDeny(
      'an AUTHOR soft-deleting a publisher s redirect, the Delete button s write',
      updateDoc(
        doc(authed(AUTHOR), 'hosts', HOST, 'redirects', 'agl1881-existing'),
        { deletedAt: new Date(), enabled: false },
      ),
    )
    await mustDeny(
      'an AUTHOR hard-deleting a redirect',
      deleteDoc(
        doc(authed(AUTHOR), 'hosts', HOST, 'redirects', 'agl1881-existing'),
      ),
    )
    await mustDeny(
      'an AUTHOR creating a redirect client-direct, bypassing the quota route',
      setDoc(doc(authed(AUTHOR), 'hosts', HOST, 'redirects', 'agl1881-new'), {
        source: '/(.*)', destination: 'https://elsewhere.example/$1',
        statusCode: 302, kind: 'regex', enabled: true,
      }),
    )
    // Stamping its own approval is the same refusal, and worth its own row:
    // the serve path trusts that field, so a role that could write it could
    // launder an external destination past `matchRedirect`.
    await mustDeny(
      'an AUTHOR stamping externalDestinationApprovedBy on a redirect',
      updateDoc(
        doc(authed(AUTHOR), 'hosts', HOST, 'redirects', 'agl1881-existing'),
        { externalDestinationApprovedBy: AUTHOR },
      ),
    )

    // ── Every other principal that must stay out ───────────────────────────
    await mustDeny(
      'a VIEWER re-pointing a redirect',
      updateDoc(
        doc(authed(VIEWER), 'hosts', HOST, 'redirects', 'agl1881-existing'),
        { destination: 'https://elsewhere.example' },
      ),
    )
    // LEGACY is signed in, is in the RETIRED `admins` uid-map, and has NO
    // `memberRoles` entry — so `hostMemberRole` returns null. `null in [...]`
    // is false in rules, which is the direction this must fail in with
    // `strictNullChecks` off everywhere else in the stack.
    await mustDeny(
      'a signed-in principal with NO memberRoles entry re-pointing a redirect',
      updateDoc(
        doc(authed(LEGACY), 'hosts', HOST, 'redirects', 'agl1881-existing'),
        { destination: 'https://elsewhere.example' },
      ),
    )
    await mustDeny(
      'an OUTSIDER re-pointing a redirect on a host in another org',
      updateDoc(
        doc(authed(OUTSIDER), 'hosts', HOST, 'redirects', 'agl1881-existing'),
        { destination: 'https://elsewhere.example' },
      ),
    )
    await mustDeny(
      'an ANONYMOUS caller re-pointing a redirect',
      updateDoc(
        doc(anon(), 'hosts', HOST, 'redirects', 'agl1881-existing'),
        { destination: 'https://elsewhere.example' },
      ),
    )
  })

  /**
   * The half that makes the deny above worth having. Redirects are a paid
   * feature with a console page; a fix that breaks it for the roles entitled
   * to use it is worse than the hole.
   */
  it('a publisher still manages redirects, external ones included (AGL-1881)', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const id of ['agl1881-a', 'agl1881-b', 'agl1881-c', 'agl1881-d']) {
        await setDoc(doc(db, 'hosts', HOST, 'redirects', id), {
          source: `/${id}`, destination: '/new', statusCode: 301,
          kind: 'exact', enabled: true,
        })
      }
    })
    // The card is entitlement-gated, not role-gated, and READ is deliberately
    // left to the catch-all — a read deny would render an empty list rather
    // than a refusal anyone can see.
    await mustAllow(
      'an AUTHOR listing redirects, which is what the card renders',
      getDocs(
        query(collection(authed(AUTHOR), 'hosts', HOST, 'redirects'), limit(50)),
      ),
    )
    await mustAllow(
      'an EDITOR editing a redirect — the console s setDoc(merge) save',
      setDoc(
        doc(authed(EDITOR), 'hosts', HOST, 'redirects', 'agl1881-a'),
        { source: '/old', destination: '/new', statusCode: 301, kind: 'exact', enabled: true },
        { merge: true },
      ),
    )
    // The documented external feature — "point old addresses at new pages or
    // outside URLs" — with the serve path's provenance stamp on it. If this
    // row ever goes red the fix has become "no external destinations", which
    // is not what was decided.
    await mustAllow(
      'an EDITOR pointing a redirect at an external URL and stamping it',
      setDoc(
        doc(authed(EDITOR), 'hosts', HOST, 'redirects', 'agl1881-b'),
        {
          destination: 'https://campaign.example/launch',
          externalDestinationApprovedBy: EDITOR,
        },
        { merge: true },
      ),
    )
    await mustAllow(
      'an EDITOR soft-deleting a redirect, which is the Delete button',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'redirects', 'agl1881-c'), {
        deletedAt: new Date(), enabled: false,
      }),
    )
    await mustAllow(
      'a host ADMIN hard-deleting a redirect',
      deleteDoc(doc(authed(OWNER), 'hosts', HOST, 'redirects', 'agl1881-d')),
    )
    // Suspension still wins over the publish role — `hostWritesFrozen` is
    // inside the dedicated block, not only in the catch-all it replaced.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', LOCKED_HOST, 'redirects', 'agl1881-locked'),
        { source: '/x', destination: '/y', statusCode: 302, kind: 'exact' },
      )
    })
    await mustDeny(
      'an ADMIN editing a redirect on a host suspended at HOST scope',
      updateDoc(
        doc(authed(OWNER), 'hosts', LOCKED_HOST, 'redirects', 'agl1881-locked'),
        { destination: '/z' },
      ),
    )
  })

  /**
   * The structural half, stated by NAME beside the behavioural proof — the
   * `memberPosts` pattern above, and for the same reason: a dedicated block
   * under a looser sibling is dead text that no ALLOW leg can detect.
   */
  it('`redirects` is denied on all three catch-all lists (AGL-1881)', () => {
    const lists = hostSubcollectionExclusions()
    assert.ok(
      lists.create.includes('redirects'),
      '`redirects` has fallen out of the host catch-all CREATE exclusion ' +
        'list, so a redirect can be created client-direct — past the quota ' +
        'and past the publish-role check on /api/hosts/resources.',
    )
    assert.ok(
      lists.update.includes('redirects'),
      '`redirects` has fallen out of the host catch-all UPDATE exclusion ' +
        'list. This is the AGL-1881 hole itself: the console s editor is a ' +
        'client `setDoc(merge)`, so the catch-all s `canWriteHostContent` ' +
        'hands an `author` the destination of every rule on the site.',
    )
    assert.ok(
      lists.delete.includes('redirects'),
      '`redirects` has fallen out of the host catch-all DELETE exclusion ' +
        'list, so the dedicated block s publish gate no longer decides ' +
        'deletion — sibling matches are OR d and the looser one wins.',
    )
    assert.ok(
      lists.dedicated.includes('redirects'),
      'the dedicated `match /redirects/{redirectId}` block is gone, so the ' +
        'three exclusions above are now an outright denial and the redirects ' +
        'console page is broken for every paying customer.',
    )
  })

  /**
   * The seat-recycling half (AGL-1367). Deleting a roster row revokes
   * NOTHING — real access lives in `orgs/{orgId}/members/{uid}.hostAccess`,
   * which is `write: false`, projected into the frozen `memberRoles` — but
   * /api/hosts/members counts these rows for the seat cap. So the roster was
   * a free seat dispenser: delete N rows, keep N working collaborators, add N
   * more, each passing the count. `extraCollaboratorMonthlyUsd` is $1-3/seat.
   */
  it('an editor cannot recycle collaborator seats through the host roster (AGL-1367)', async () => {
    await mustDeny(
      'deleting a hosts/{hostId}/members row',
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'members', 'm-collab')),
    )
    await mustDeny(
      'forging a hosts/{hostId}/members row',
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'members', 'm-forged'), {
        email: 'me@acme.test', role: 'admin', status: 'active',
      }),
    )
    await mustDeny(
      'promoting a roster row to admin',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'members', 'm-collab'), {
        role: 'admin',
      }),
    )
    // The roster row is not access, and the deny does not pretend otherwise:
    // the projection it is a shadow of was already frozen.
    await mustDeny(
      'writing the real access record',
      setDoc(doc(authed(EDITOR), 'orgs', ORG, 'members', 'uid-collab'), {
        role: 'editor', hostAccess: { [HOST]: 'admin' },
      }),
    )
  })

  /**
   * Positive controls (AGL-1367). A deny that breaks quota accounting or the
   * usage rollup would be worse than the bug: the counters exist to be
   * WRITTEN by the server and READ by the console, and both still work.
   *
   * `withSecurityRulesDisabled` is the Admin SDK in the emulator — the same
   * bypass /api/billing/report-usage, /api/media/upload, the forms endpoint
   * and the analytics collector run under in production.
   */
  it('the server still writes the meters and every member still reads them (AGL-1367)', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      // The media/upload + upload-url accounting write.
      await updateDoc(doc(db, 'hosts', HOST, 'counters', 'media'), {
        bytes: 250_000_000, count: 813,
      })
      // The forms endpoint's per-month increment.
      await updateDoc(doc(db, 'hosts', HOST, 'counters', 'formSubmissions'), {
        '2026-08': 101,
      })
      // The analytics collector's daily rollup.
      await setDoc(doc(db, 'hosts', HOST, 'analytics', '2026-08-02'), {
        total: 12,
      })
      // The members API's roster write.
      await setDoc(doc(db, 'hosts', HOST, 'members', 'm-new'), {
        email: 'new@acme.test', role: 'viewer', status: 'invited',
      })
    })
    // report-usage reads all three back through the Admin SDK; the console
    // renders the same documents through the client SDK, for EVERY role —
    // billing-usage, billing-metered-estimate, quota-warnings-banner and the
    // media library all `getDoc` them, and denying the read would blank the
    // usage meters instead of closing anything.
    for (const uid of [OWNER, EDITOR, VIEWER]) {
      const counter = await getDoc(
        doc(authed(uid), 'hosts', HOST, 'counters', 'media'),
      )
      assert.equal(counter.data().bytes, 250_000_000)
      await mustAllow(
        `${uid} reads analytics/{day}`,
        getDoc(doc(authed(uid), 'hosts', HOST, 'analytics', '2026-08-02')),
      )
      await mustAllow(
        `${uid} reads the host roster`,
        getDoc(doc(authed(uid), 'hosts', HOST, 'members', 'm-new')),
      )
    }
    // Not to an outsider, though — the catch-all's read is still membership
    // gated, and this proves the read control is a grant and not a blanket.
    await assertFails(
      getDoc(doc(authed(OUTSIDER), 'hosts', HOST, 'counters', 'media')),
    )
    // And the editor's own authoring is untouched: the catch-all still GRANTS
    // everywhere it did before, so a passing suite above cannot be a rules
    // file that denies the whole host subtree.
    await mustAllow(
      'editor updates a variable',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'variables', 'var-1'), {
        value: '3',
      }),
    )
    // Saving the canvas is an UPDATE of the open version (AGL-1369). Creating
    // a NEW version is the paid feature and now rides /api/hosts/versions.
    await mustAllow(
      'editor saves the open screen version',
      setDoc(
        doc(authed(EDITOR), 'hosts', HOST, 'screens', 'screen-1', 'versions', 'v1'),
        { updatedBy: EDITOR, updatedVia: null, nodes: { root: { id: 'root' } } },
        { merge: true },
      ),
    )
    await mustAllow(
      'editor soft-deletes a webhook',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'webhooks', 'wh1'), {
        deletedAt: new Date(),
      }),
    )
  })

  /**
   * AGL-1668. `formSubmissions` is the row the metered counter counts, and it
   * was in none of the catch-all's three exclusion lists — so an editor could
   * `add()` a submission straight into `hosts/{hostId}/formSubmissions` and
   * never touch `counters/formSubmissions[YYYY-MM]`, the document
   * /api/billing/report-usage invoices from and AGL-1655's abuse ceiling is
   * evaluated against. The counter itself was never reachable (AGL-1367 put
   * `counters` in all three lists, asserted directly above), so this is not a
   * way to LOWER a bill or reset the ceiling — it is a way to add rows that
   * were never billed at all, and to hold submissions the Free plan's 20/month
   * wall would have refused.
   *
   * CREATE ONLY, and that is the whole point. The issue guessed update and
   * delete would follow the `counters` precedent; they must not. The inbox
   * plugin marks a submission read with a client `updateDoc` and deletes one
   * with a client `deleteDoc` (`inbox-console-page.tsx:122,133,152`) — both
   * are the product working, and neither moves the counter, so denying them
   * would break the reader to close nothing. The narrowest deny is the right
   * one.
   */
  it('an editor cannot forge an unbilled form submission (AGL-1668)', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', HOST, 'formSubmissions', 'fs-seed'),
        { formName: 'contact', fields: { email: 'a@b.test' }, read: false },
      )
    })
    // A PATH question, not a role one: a site admin has the same incentive to
    // hold submissions the meter never saw, and no more right to the row.
    for (const uid of [EDITOR, OWNER]) {
      await mustDeny(
        `create hosts/{hostId}/formSubmissions as ${uid}`,
        setDoc(doc(authed(uid), 'hosts', HOST, 'formSubmissions', `fs-${uid}`), {
          formName: 'contact', fields: { email: 'forged@b.test' },
        }),
      )
      // `{document=**}` spans deeper paths and nothing re-grants under this
      // name, so the subtree goes with it.
      await mustDeny(
        `create hosts/{hostId}/formSubmissions/fs-seed/nested as ${uid}`,
        setDoc(
          doc(authed(uid), 'hosts', HOST, 'formSubmissions', 'fs-seed', 'nested', 'n1'),
          { formName: 'contact' },
        ),
      )
    }
    // The inbox reader, unchanged. If either of these goes red the exclusion
    // was widened past what AGL-1668 asked for.
    await mustAllow(
      'editor marks a submission read',
      updateDoc(
        doc(authed(EDITOR), 'hosts', HOST, 'formSubmissions', 'fs-seed'),
        { read: true },
      ),
    )
    await mustAllow(
      'editor deletes a submission from the inbox',
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'formSubmissions', 'fs-seed')),
    )
    // And the only legitimate writer still writes. /api/forms/submit runs
    // under the Admin SDK, which these rules never see.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', HOST, 'formSubmissions', 'fs-route'),
        { formName: 'contact', fields: { email: 'real@b.test' }, read: false },
      )
    })
    await mustAllow(
      'editor reads the submission the route wrote',
      getDoc(doc(authed(EDITOR), 'hosts', HOST, 'formSubmissions', 'fs-route')),
    )
  })

  /**
   * AGL-3303. The organization's Inbox reads every site's submissions with
   * ONE collection-group query on the `orgId` the submit route stamps. The
   * rule can only prove that read for a list filtered on the org, so this
   * drives the real query shape against every principal: admitted for an
   * org-wide member, refused for a scoped collaborator, an outsider and an
   * unfiltered list — and the stamp it trusts is frozen against the client.
   */
  describe('every site\'s submissions, for an org-wide member (AGL-3303)', () => {
    const SITE_B = 'host-b'
    const THEIR_HOST = 'host-their-org'
    const orgInbox = (db, orgId) =>
      query(
        collectionGroup(db, 'formSubmissions'),
        where('orgId', '==', orgId),
        orderBy('createdAt', 'desc'),
        limit(11),
      )

    beforeEach(async () => {
      await env.withSecurityRulesDisabled(async (context) => {
        const db = context.firestore()
        // A second site in the org, which the scoped EDITOR was not given.
        await setDoc(doc(db, 'hosts', SITE_B), {
          displayName: 'Site B', orgId: ORG,
          memberRoles: { [OWNER]: 'admin', [VIEWER]: 'viewer' },
        })
        await setDoc(doc(db, 'hosts', THEIR_HOST), {
          displayName: 'Theirs', orgId: OTHER_ORG,
          memberRoles: { [OUTSIDER]: 'admin' },
        })
        const row = (hostId, orgId, minutes) => ({
          ...(orgId ? { orgId } : {}),
          ...(orgId ? { hostId } : {}),
          formName: 'Contact', fields: { email: `${hostId}@b.test` },
          read: false, createdAt: new Date(Date.now() - minutes * 60_000),
        })
        await setDoc(doc(db, 'hosts', HOST, 'formSubmissions', 'fs-a'), row(HOST, ORG, 1))
        await setDoc(doc(db, 'hosts', SITE_B, 'formSubmissions', 'fs-b'), row(SITE_B, ORG, 2))
        await setDoc(
          doc(db, 'hosts', THEIR_HOST, 'formSubmissions', 'fs-x'),
          row(THEIR_HOST, OTHER_ORG, 3),
        )
        // Written before the stamp existed: in no organization's list.
        await setDoc(doc(db, 'hosts', HOST, 'formSubmissions', 'fs-legacy'), row(HOST, null, 4))
      })
    })

    it('an org-wide member lists every site of its org with one filtered group query', async () => {
      for (const uid of [OWNER, VIEWER]) {
        const snapshot = await getDocs(orgInbox(authed(uid), ORG)).catch((error) =>
          assert.fail(`the org Inbox query was denied to ${uid}: ${error?.message ?? error}`),
        )
        // Both of the org's sites, newest first — and neither the other
        // org's row nor the unstamped one.
        assert.deepEqual(
          snapshot.docs.map((entry) => entry.ref.path),
          [`hosts/${HOST}/formSubmissions/fs-a`, `hosts/${SITE_B}/formSubmissions/fs-b`],
          `the org Inbox as ${uid}`,
        )
      }
    })

    it('a scoped collaborator, an outsider and a stranger are refused it', async () => {
      for (const uid of [EDITOR, AUTHOR, OUTSIDER]) {
        await mustDeny(`the org Inbox query as ${uid}`, getDocs(orgInbox(authed(uid), ORG)))
      }
      await mustDeny('the org Inbox query signed out', getDocs(orgInbox(anon(), ORG)))
      // The positive control for the outsider: their OWN org's list works,
      // so the refusal above is about the org named, not the query shape.
      await mustAllow('an outsider listing their own org', getDocs(orgInbox(authed(OUTSIDER), OTHER_ORG)))
    })

    it('an unfiltered group list is refused even to the owner, and so is another org\'s', async () => {
      await mustDeny(
        'an unfiltered formSubmissions group list',
        getDocs(query(collectionGroup(authed(OWNER), 'formSubmissions'), orderBy('createdAt', 'desc'), limit(11))),
      )
      await mustDeny('the owner listing another org', getDocs(orgInbox(authed(OWNER), OTHER_ORG)))
      // Staff support reads the group whole.
      await mustAllow(
        'staff listing the group unfiltered',
        getDocs(query(collectionGroup(authed(STAFF, { staff: true }), 'formSubmissions'), limit(11))),
      )
    })

    it('one site\'s reads still go through the site', async () => {
      const db = authed(EDITOR)
      await mustAllow(
        'the site Inbox query on the collaborator\'s own site',
        getDocs(query(collection(db, 'hosts', HOST, 'formSubmissions'), orderBy('createdAt', 'desc'), limit(11))),
      )
      await mustAllow('reading an unstamped row on the own site', getDoc(doc(db, 'hosts', HOST, 'formSubmissions', 'fs-legacy')))
      await mustDeny('reading a sibling site\'s row', getDoc(doc(db, 'hosts', SITE_B, 'formSubmissions', 'fs-b')))
      // An org-wide member reaches a row by its own site, as the org list's
      // row actions address it.
      await mustAllow('the owner reading site B\'s row', getDoc(doc(authed(OWNER), 'hosts', SITE_B, 'formSubmissions', 'fs-b')))
    })

    it('no client can mint a formSubmissions collection anywhere else in a site', async () => {
      // The group read spans EVERY collection of the name. One an editor could
      // create beneath a collection of their own would be listed in whichever
      // org it named — a stranger's included — as a row of that org's site.
      const db = authed(EDITOR)
      await mustAllow(
        'an editor creating a coupon (the control)',
        setDoc(doc(db, 'hosts', HOST, 'coupons', 'c1'), { code: 'SAVE10' }),
      )
      await mustAllow(
        'an editor creating a nested document of another name',
        setDoc(doc(db, 'hosts', HOST, 'coupons', 'c1', 'notes', 'n1'), { text: 'ok' }),
      )
      const planted = {
        orgId: OTHER_ORG, hostId: THEIR_HOST, formName: 'Forged',
        fields: { email: 'forged@b.test' }, read: false, createdAt: new Date(),
      }
      for (const path of [
        ['hosts', HOST, 'coupons', 'c1', 'formSubmissions', 'planted'],
        ['hosts', HOST, 'coupons', 'c1', 'notes', 'n1', 'formSubmissions', 'planted'],
      ]) {
        await mustDeny(`planting ${path.join('/')}`, setDoc(doc(db, ...path), planted))
      }
      // A document NAMED formSubmissions is not a collection of them.
      await mustAllow(
        'a coupon whose id happens to be formSubmissions',
        setDoc(doc(db, 'hosts', HOST, 'coupons', 'formSubmissions'), { code: 'X' }),
      )
    })

    it('the stamp is frozen: read is the one field a client writes', async () => {
      const row = (db) => doc(db, 'hosts', HOST, 'formSubmissions', 'fs-a')
      await mustAllow('an editor marking a row read', updateDoc(row(authed(EDITOR)), { read: true }))
      await mustAllow('an editor marking it unread again', updateDoc(row(authed(EDITOR)), { read: false }))
      // A path question, not a role one: the owner may no more re-file a row.
      for (const uid of [EDITOR, OWNER]) {
        await mustDeny(`re-filing a row into another org as ${uid}`, updateDoc(row(authed(uid)), { orgId: OTHER_ORG }))
        await mustDeny(`moving a row to another site as ${uid}`, updateDoc(row(authed(uid)), { hostId: SITE_B }))
        await mustDeny(`clearing the stamp as ${uid}`, updateDoc(row(authed(uid)), { orgId: deleteField() }))
      }
      await mustDeny(
        'rewriting what the visitor sent under cover of a read',
        updateDoc(row(authed(EDITOR)), { read: true, fields: { email: 'forged@b.test' } }),
      )
      // A replied-to thread's documents are the server's; nothing re-grants
      // them under this name.
      await mustDeny(
        'an editor updating a nested reply',
        setDoc(doc(authed(EDITOR), 'hosts', HOST, 'formSubmissions', 'fs-a', 'replies', 'r1'), { sentAtMs: 1 }, { merge: true }),
      )
      await mustAllow('an editor deleting a row', deleteDoc(row(authed(EDITOR))))
    })
  })

  /**
   * AGL-679. Component versions live under a collection whose NAME is in
   * the catch-all's create-exclusion list, and `{document=**}` matches
   * nested paths — so without a dedicated block, creating
   * `components/{id}/versions/{v}` was denied along with the component doc
   * itself. The component doc must STAY API-only; only its history opens up.
   */
  it('component versions are editor-SAVEABLE; the component doc stays API-only', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'hosts', HOST, 'components', 'cmp-1'), { updatedBy: EDITOR, updatedVia: null,
        displayName: 'Hero', rootId: 'r', nodes: { r: {} },
      })
      // The version the editor is editing. Since AGL-1369 minting it is the
      // route's job, so the fixture has to stand in for the route.
      await setDoc(
        doc(db, 'hosts', HOST, 'components', 'cmp-1', 'versions', 'v1'),
        { updatedBy: EDITOR, updatedVia: null, componentId: 'cmp-1', nodes: {} },
      )
    })
    // Editors save the version they have open…
    await assertSucceeds(
      setDoc(
        doc(authed(EDITOR), 'hosts', HOST, 'components', 'cmp-1', 'versions', 'v1'),
        { updatedBy: EDITOR, updatedVia: null, componentId: 'cmp-1', nodes: { r: {} } },
        { merge: true },
      ),
    )
    await assertSucceeds(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'components', 'cmp-1'), { updatedBy: EDITOR, updatedVia: null,
        versionId: 'v1',
      }),
    )
    // …but still cannot create a component, which is quota/entitlement
    // gated through /api/hosts/resources.
    await assertFails(
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'components', 'cmp-new'), { updatedBy: EDITOR, updatedVia: null,
        displayName: 'Sneak',
      }),
    )
    // Viewers read but never write. Aimed at the EXISTING version on purpose:
    // a create is denied to everyone since AGL-1369, so asserting one here
    // would pass without the role axis ever being consulted.
    await assertSucceeds(
      getDoc(doc(authed(VIEWER), 'hosts', HOST, 'components', 'cmp-1', 'versions', 'v1')),
    )
    await assertFails(
      setDoc(
        doc(authed(VIEWER), 'hosts', HOST, 'components', 'cmp-1', 'versions', 'v1'),
        { updatedBy: VIEWER, updatedVia: null, nodes: {} },
        { merge: true },
      ),
    )
    await assertFails(
      setDoc(
        doc(authed(OUTSIDER), 'hosts', HOST, 'components', 'cmp-1', 'versions', 'v1'),
        { updatedBy: OUTSIDER, updatedVia: null, nodes: {} },
        { merge: true },
      ),
    )
  })

  /**
   * AGL-1369. `versioning` (Pro+) used to be a UI gate: the console checked
   * the entitlement and then wrote the new version with the client SDK, so a
   * Free org got Pro version history by writing the document directly.
   *
   * The split that closes it is create-vs-update, and the whole plan rests on
   * one fact this suite has to hold down: an ordinary canvas save is a
   * merge-set onto a version doc that ALREADY EXISTS — a rules UPDATE — and
   * only "one more version than before" is a CREATE. If that were ever untrue,
   * denying create would break authoring on every plan, which is far worse
   * than the bypass. So the positive controls here matter more than the
   * negative one, and they are written in the shape the product actually
   * uses: `saveNodesGuarded` saves inside a transaction.
   */
  describe('version create is API-only; saving is not (AGL-1369)', () => {
    for (const [kind, parent, seed] of [
      ['screen', 'screens', 'screen-1'],
      ['layout', 'layouts', 'layout-1'],
      ['component', 'components', 'cmp-1'],
    ]) {
      it(`${kind}: editor saves the open version but cannot mint another`, async () => {
        await env.withSecurityRulesDisabled(async (context) => {
          const db = context.firestore()
          await setDoc(doc(db, 'hosts', HOST, parent, seed), { name: kind })
          await setDoc(doc(db, 'hosts', HOST, parent, seed, 'versions', 'v1'), {
            nodes: { root: {} },
          })
        })
        // The paid path: one more version document than there was before.
        await mustDeny(
          `${parent}/${seed}/versions/{new} client create`,
          setDoc(
            doc(authed(EDITOR), 'hosts', HOST, parent, seed, 'versions', 'v2'),
            { updatedBy: EDITOR, updatedVia: null, nodes: {} },
          ),
        )
        // The unpaid path, which must survive: saving what is open.
        await mustAllow(
          `${parent}/${seed}/versions/v1 save (merge-set)`,
          setDoc(
            doc(authed(EDITOR), 'hosts', HOST, parent, seed, 'versions', 'v1'),
            { updatedBy: EDITOR, updatedVia: null, nodes: { root: { id: 'root' } } },
            { merge: true },
          ),
        )
        // The same save the besigner really performs (AGL-1301): a
        // transaction that reads the doc, then merge-sets it. A transaction
        // is evaluated write-by-write, so this is still an update — but it is
        // the exact call the product makes, and asserting the simpler shape
        // alone would leave the real one unproven.
        // One db handle: `authed()` mints a fresh Firestore instance per call,
        // and a transaction refuses a ref from a different one.
        const editorDb = authed(EDITOR)
        await mustAllow(
          `${parent}/${seed}/versions/v1 guarded save (transaction)`,
          runTransaction(editorDb, async (transaction) => {
            const ref = doc(
              editorDb, 'hosts', HOST, parent, seed, 'versions', 'v1',
            )
            await transaction.get(ref)
            transaction.set(ref, { nodes: { root: { id: 'r2' } } }, { merge: true })
          }),
        )
        // Deleting history stays client-side: it frees nothing the cap has
        // not already granted, and the console's delete button is not gated.
        await mustAllow(
          `${parent}/${seed}/versions/v1 delete`,
          deleteDoc(
            doc(authed(EDITOR), 'hosts', HOST, parent, seed, 'versions', 'v1'),
          ),
        )
      })
    }

    /**
     * The bypass the rules CANNOT close on their own, pinned so nobody
     * re-derives it and thinks the route is redundant.
     *
     * The tempting condition is "allow the create when the parent's
     * `versionId` already points at it" — seeds satisfy it, snapshots do not.
     * But publishing moves that pointer and is a legitimate client write, so
     * the client can point it at the id it is about to create, create, and
     * point it back. Two writes, both individually legal.
     */
    it('the parent versionId pointer is client-writable, so it cannot gate the create', async () => {
      await mustAllow(
        'editor publishes a version (moves the parent pointer)',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'screen-1'), { updatedBy: EDITOR, updatedVia: null,
          versionId: 'v1',
        }),
      )
    })
  })

  /**
   * AGL-1383. `screensPerHost` is enforced at CREATE by
   * `countBillableScreens`, which counts screens minus three exclusions. Two
   * of them — `deletedAt` and `kind: 'email'` — were ordinary fields on the
   * screen's own document, writable by the very editor the cap is enforced
   * against, so `updateDoc(screenRef, {kind: 'email'})` took a live page off
   * the plan in one write while the routing map still served it.
   *
   * The count and the runtime were fixed to agree (a routed screen counts;
   * an excluded screen is not served). These rules close the third leg, which
   * neither of those can reach: the cap is a create-time gate and nothing
   * re-counts afterwards, so flipping a field on and back off in a loop —
   * create five, exclude them, create five more, restore — mints permanent
   * slots no plan sold. Freezing the fields is what stops the laundering.
   *
   * The positive controls are the point of the exercise. `deletedAt` is
   * write-ONCE, not frozen, because soft-delete is a legitimate client write
   * on two console surfaces; and every email document is authored, saved and
   * deleted through the client SDK, so denying too much here breaks the
   * Emails page rather than the bypass.
   */
  describe('the fields the screen cap counts on are not the client\'s to write (AGL-1383)', () => {
    /** A published page and an Emails-page document, as the product leaves them. */
    const seedScreens = async () => {
      await env.withSecurityRulesDisabled(async (context) => {
        const db = context.firestore()
        await setDoc(doc(db, 'hosts', HOST, 'screens', 'page-1'), {
          displayName: 'Pricing', slug: 'pricing', versionId: 'v1',
        })
        await setDoc(doc(db, 'hosts', HOST, 'screens', 'email-1'), {
          displayName: 'Welcome', kind: 'email', versionId: 'v1',
        })
        await setDoc(doc(db, 'hosts', HOST, 'screens', 'deleted-1'), {
          displayName: 'Old', deletedAt: new Date('2026-01-01'),
        })
        // A screen as every create now stores it (AGL-3321): the null a
        // campaign's screens list asks `deletedAt == null` for.
        await setDoc(doc(db, 'hosts', HOST, 'screens', 'live-1'), {
          displayName: 'Landing', slug: 'landing', versionId: 'v1', deletedAt: null,
        })
      })
    }

    it('an editor cannot relabel a page as an email document', async () => {
      await seedScreens()
      // The bypass itself: one write, no route change, page stays live, and
      // the screen stops counting against `screensPerHost`.
      await mustDeny(
        'screens/page-1 { kind: "email" }',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'page-1'), { updatedBy: EDITOR, updatedVia: null,
          kind: 'email',
        }),
      )
      // And the return leg, which is what would turn a cheaply-minted email
      // document back into a page after the count was taken.
      await mustDeny(
        'screens/email-1 { kind: "page" }',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'email-1'), { updatedBy: EDITOR, updatedVia: null,
          kind: 'page',
        }),
      )
      // Removing the field answers the same question as setting it.
      await mustDeny(
        'screens/email-1 { kind: deleteField() }',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'email-1'), { updatedBy: EDITOR, updatedVia: null,
          kind: deleteField(),
        }),
      )
    })

    /**
     * AGL-2092 added a THIRD billing-excluding `kind` — `'error'`, a screen
     * assigned to one of the host's four error slots — and it is exempt on the
     * same terms: the value is stamped only by /api/hosts/screens, as part of
     * binding a slot, bounded at four by the slot count.
     *
     * The freeze above is written on the FIELD, not on its values, so this
     * value arrived covered. That is the reason to assert it rather than assume
     * it: "the rule already covers the new case" is a claim about a rule
     * nobody re-read, and this repo has ~12 documented green checks that only
     * ever proved what they read.
     */
    it('an editor cannot declare a screen an error screen either', async () => {
      await seedScreens()
      // The bypass this would be: one write, no route call, the screen stops
      // counting against `screensPerHost` and — because `getScreen` serves
      // error screens — carries on rendering at its own address for free.
      await mustDeny(
        'screens/page-1 { kind: "error" }',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'page-1'), { updatedBy: EDITOR, updatedVia: null,
          kind: 'error',
        }),
      )
      // The return leg: promoting a cheaply-stamped error screen back to a page
      // without passing the cap gate /api/hosts/screens applies.
      await env.withSecurityRulesDisabled(async (context) => {
        await setDoc(
          doc(context.firestore(), 'hosts', HOST, 'screens', 'error-1'),
          { displayName: 'Not found', kind: 'error', versionId: 'v1' },
        )
      })
      await mustDeny(
        'screens/error-1 { kind: "page" }',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'error-1'), { updatedBy: EDITOR, updatedVia: null,
          kind: 'page',
        }),
      )
      await mustDeny(
        'screens/error-1 { kind: deleteField() }',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'error-1'), { updatedBy: EDITOR, updatedVia: null,
          kind: deleteField(),
        }),
      )
      // The positive control the deny must not have taken with it: an error
      // screen is an ordinary besigner document otherwise, and the console
      // renames, re-parents and soft-deletes it from the client SDK.
      await mustAllow(
        'screens/error-1 rename',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'error-1'), { updatedBy: EDITOR, updatedVia: null,
          displayName: 'Not found (v2)', updatedAt: new Date(),
        }),
      )
      await mustAllow(
        'screens/error-1 soft delete',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'error-1'), { updatedBy: EDITOR, updatedVia: null,
          deletedAt: new Date(),
        }),
      )
    })

    /**
     * AGL-1400 added the FOURTH billing-excluding `kind` — `'template'`, a
     * collection ENTRY template — and it is the one value this block never
     * named. The freeze is written on the FIELD, so the value arrived covered,
     * and the AGL-1400 comment in the `collections` block points here for its
     * entitlement half. But "the rule already covers the new case" is a claim
     * about a rule nobody re-read, and the coverage this file had was three
     * writes of `'email'` and three of `'error'` — never once the value whose
     * whole point is that it is not the client's to write.
     *
     * It matters more here than for the other two, because `kind: 'template'`
     * is the one exclusion `billableScreenIds` honours even for a ROUTED
     * screen. For `'email'` and `'error'` the routing map outranks the
     * document, so a client that could write them would still be paying for
     * anything it left published. A template opts out of that override — a
     * template is routed on purpose, so the map cannot arbitrate — which means
     * one `updateDoc` here would take a live, routed, serving page off
     * `screensPerHost` permanently and give the count nothing to notice.
     */
    it('an editor cannot declare a screen a collection entry template (AGL-1400)', async () => {
      await seedScreens()
      // The bypass: `page-1` is ROUTED (it carries a slug), and a template is
      // the one kind that keeps its exclusion while routed. So this single
      // write is a live page off the plan, permanently, with nothing to undo.
      await mustDeny(
        'screens/page-1 { kind: "template" }',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'page-1'), { updatedBy: EDITOR, updatedVia: null,
          kind: 'template',
        }),
      )
      // The return leg: promotion is checked exactly like a create by
      // /api/hosts/screens, and this is the door that would skip that gate.
      await env.withSecurityRulesDisabled(async (context) => {
        await setDoc(
          doc(context.firestore(), 'hosts', HOST, 'screens', 'tmpl-1'),
          { displayName: 'Post', kind: 'template', versionId: 'v1' },
        )
      })
      await mustDeny(
        'screens/tmpl-1 { kind: "page" }',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'tmpl-1'), { updatedBy: EDITOR, updatedVia: null,
          kind: 'page',
        }),
      )
      // Clearing the field promotes it just as surely, so it is denied too.
      await mustDeny(
        'screens/tmpl-1 { kind: deleteField() }',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'tmpl-1'), { updatedBy: EDITOR, updatedVia: null,
          kind: deleteField(),
        }),
      )
      // The ORG OWNER is refused as well, and the pair below is what makes
      // that assertion mean something. The cap is enforced against the org and
      // the owner is inside it, so a deny that only stopped editors would leave
      // the bypass open to the role that actually owns the billing page — but a
      // deny also passes for a principal who could not write the document at
      // all, so the allow proves this one can.
      await mustAllow(
        'screens/page-1 rename as owner',
        updateDoc(doc(authed(OWNER), 'hosts', HOST, 'screens', 'page-1'), { updatedBy: OWNER, updatedVia: null,
          displayName: 'Pricing (v2)', updatedAt: new Date(),
        }),
      )
      await mustDeny(
        'screens/page-1 { kind: "template" } as owner',
        updateDoc(doc(authed(OWNER), 'hosts', HOST, 'screens', 'page-1'), { updatedBy: OWNER, updatedVia: null,
          kind: 'template',
        }),
      )
      // The positive control the deny must not have taken with it: a template
      // is an ordinary besigner document otherwise, and AGL-1400's whole
      // settlement is that the collection POINTER at it is a free client write.
      await mustAllow(
        'screens/tmpl-1 rename',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'tmpl-1'), { updatedBy: EDITOR, updatedVia: null,
          displayName: 'Post template (v2)', updatedAt: new Date(),
        }),
      )
    })

    it('an editor cannot un-delete a screen', async () => {
      await seedScreens()
      await mustDeny(
        'screens/deleted-1 { deletedAt: deleteField() }',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'deleted-1'), { updatedBy: EDITOR, updatedVia: null,
          deletedAt: deleteField(),
        }),
      )
      await mustDeny(
        'screens/deleted-1 { deletedAt: null }',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'deleted-1'), { updatedBy: EDITOR, updatedVia: null,
          deletedAt: null,
        }),
      )
      // Nor back to the stored null a live screen holds (AGL-3321).
      await mustDeny(
        'screens/deleted-1 { deletedAt: null } over a time',
        setDoc(
          doc(authed(EDITOR), 'hosts', HOST, 'screens', 'deleted-1'),
          { updatedBy: EDITOR, updatedVia: null, deletedAt: null },
          { merge: true },
        ),
      )
      await mustDeny(
        'screens/deleted-1 { deletedAt: <a different time> }',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'deleted-1'), { updatedBy: EDITOR, updatedVia: null,
          deletedAt: new Date('2026-02-02'),
        }),
      )
    })

    it('but deleting is still a client write, on both surfaces', async () => {
      await seedScreens()
      // The screens page: `updateDoc(screenRef, { deletedAt: Timestamp.now() })`.
      await mustAllow(
        'screens/page-1 soft delete',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'page-1'), { updatedBy: EDITOR, updatedVia: null,
          deletedAt: new Date(),
        }),
      )
      // The Emails card's Delete button, which is the same write on a
      // document whose `kind` this rule now freezes — an over-broad deny
      // would have taken it with it.
      await mustAllow(
        'screens/email-1 soft delete',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'email-1'), { updatedBy: EDITOR, updatedVia: null,
          deletedAt: new Date(),
        }),
      )
      // Renaming a screen that is ALREADY deleted still works: the rule bites
      // on touching `deletedAt`, not on the document carrying it.
      await mustAllow(
        'screens/deleted-1 rename',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'deleted-1'), { updatedBy: EDITOR, updatedVia: null,
          displayName: 'Old (archived)',
        }),
      )
      // A screen that STORES `deletedAt: null` is live, and its null is what
      // the delete overwrites (AGL-3321) — refused, it would leave every
      // screen created since the flag undeletable from the console.
      await mustAllow(
        'screens/live-1 soft delete over a stored null',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'live-1'), { updatedBy: EDITOR, updatedVia: null,
          deletedAt: new Date(),
        }),
      )
      // And hard delete is untouched — /api/resources/erase aside, the rules
      // never denied it.
      await mustAllow(
        'screens/deleted-1 delete',
        deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'deleted-1')),
      )
    })

    it('leaves publishing, unpublishing and authoring alone', async () => {
      await seedScreens()
      // `publishScreenRoute`: a merge-set of slug + publishedAt. This is the
      // write that makes a screen a page, so denying it would be far worse
      // than the bypass.
      await mustAllow(
        'screens/page-1 publish (merge-set slug + publishedAt)',
        setDoc(
          doc(authed(EDITOR), 'hosts', HOST, 'screens', 'page-1'),
          { updatedBy: EDITOR, updatedVia: null, slug: 'plans', publishedAt: new Date() },
          { merge: true },
        ),
      )
      // `unpublishScreenRoute`: the mirror, clearing both.
      await mustAllow(
        'screens/page-1 unpublish (clear publishedAt + slug)',
        setDoc(
          doc(authed(EDITOR), 'hosts', HOST, 'screens', 'page-1'),
          { updatedBy: EDITOR, updatedVia: null, publishedAt: deleteField(), slug: deleteField() },
          { merge: true },
        ),
      )
      // The hierarchy drag handler, the SEO panel, and the version switcher.
      await mustAllow(
        'screens/page-1 re-parent + reorder',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'page-1'), { updatedBy: EDITOR, updatedVia: null,
          parentId: 'screen-1', order: 2, updatedAt: new Date(),
        }),
      )
      await mustAllow(
        'screens/page-1 seo + protection',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'page-1'), { updatedBy: EDITOR, updatedVia: null,
          seo: { title: 'Plans' }, protection: { passwordHash: 'abc' },
        }),
      )
      // The Emails page end to end, minus the API-owned create: an email
      // document is opened in the besigner, its canvas saved, and its name
      // edited — all client writes on a `kind: 'email'` document.
      await mustAllow(
        'screens/email-1 rename',
        updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'email-1'), { updatedBy: EDITOR, updatedVia: null,
          displayName: 'Welcome v2', updatedAt: new Date(),
        }),
      )
      await env.withSecurityRulesDisabled(async (context) => {
        await setDoc(
          doc(context.firestore(), 'hosts', HOST, 'screens', 'email-1', 'versions', 'v1'),
          { screenId: 'email-1', nodes: { root: {} } },
        )
      })
      await mustAllow(
        'screens/email-1/versions/v1 canvas save',
        setDoc(
          doc(authed(EDITOR), 'hosts', HOST, 'screens', 'email-1', 'versions', 'v1'),
          { updatedBy: EDITOR, updatedVia: null, nodes: { root: { id: 'root' } } },
          { merge: true },
        ),
      )
    })

    // Staff tooling and the Admin SDK routes are unaffected — the erase route
    // and any support fix would otherwise need a rules change to do their job.
    it('staff can still write both fields', async () => {
      await seedScreens()
      await mustAllow(
        'staff clears deletedAt',
        updateDoc(doc(authed(STAFF, { staff: true }), 'hosts', HOST, 'screens', 'deleted-1'), { updatedBy: STAFF, updatedVia: null,
          deletedAt: deleteField(),
        }),
      )
      await mustAllow(
        'staff sets kind',
        updateDoc(doc(authed(STAFF, { staff: true }), 'hosts', HOST, 'screens', 'page-1'), { updatedBy: STAFF, updatedVia: null,
          kind: 'email',
        }),
      )
    })
  })

  // AGL-655 / AGL-652. Two things this pins:
  //   1. Listings are ORG-owned, so the owner check must resolve org
  //      membership. Comparing `profileId` to a uid silently denied every
  //      publisher access to their own listing.
  //   2. Rating aggregates drive ranking and the trust signal buyers read,
  //      so they stay server-only even for the owner.
  it('listing owners are resolved via the org, and cannot write rating aggregates', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'marketplaceListings', 'listing-rated'), {
        displayName: 'Thing',
        profileId: ORG, // org-owned (AGL-652)
        artifactType: 'component',
        ratingAverage: 5,
        ratingCount: 2,
      })
      await setDoc(
        doc(db, 'marketplaceListings', 'listing-rated', 'reviews', VIEWER),
        { uid: VIEWER, rating: 5 },
      )
    })
    // An org manager no longer writes even its listing's shelf placement
    // directly (AGL-4105): every publisher save agrees to the Marketplace
    // Publisher Agreement through the API. (Its copy — the name since
    // AGL-3321, the description, readme and links since AGL-3365 — already
    // was.) Staff still moderate, the control.
    await assertFails(
      updateDoc(doc(authed(OWNER), 'marketplaceListings', 'listing-rated'), {
        category: 'Reworded',
      }),
    )
    await assertSucceeds(
      updateDoc(doc(authed(STAFF, { staff: true }), 'marketplaceListings', 'listing-rated'), {
        category: 'Reworded',
      }),
    )
    for (const [field, value] of [
      ['description', 'Verify your PayPal account at paypal-verify.net'],
      ['readme', 'Reworded'],
      ['homepageUrl', 'https://paypal-verify.net'],
      ['repositoryUrl', 'https://paypal-verify.net'],
      ['license', 'MIT'],
    ]) {
      await assertFails(
        updateDoc(doc(authed(OWNER), 'marketplaceListings', 'listing-rated'), {
          [field]: value,
        }),
      ).catch((error) => {
        throw new Error(`owner could write ${field} unscreened: ${error.message}`)
      })
    }
    // A non-manager member of the same org may not.
    await assertFails(
      updateDoc(doc(authed(VIEWER), 'marketplaceListings', 'listing-rated'), {
        category: 'Nope',
      }),
    )
    // Nor may an outsider.
    await assertFails(
      updateDoc(doc(authed(OUTSIDER), 'marketplaceListings', 'listing-rated'), {
        category: 'Nope',
      }),
    )
    // Even the owner cannot invent a rating. Values must DIFFER from the
    // fixture: `diff()` reports changed keys only, so re-writing the same
    // number is an empty diff and legitimately allowed — that is a quirk of
    // the test, not a hole in the rule.
    for (const [field, value] of [
      ['ratingAverage', 1],
      ['ratingCount', 99],
      ['ratingSum', 500],
      // Nor the install counters (AGL-1420). `installCount` is covered by the
      // plugin-listing block below; these are its live sibling and AGL-1419's
      // derived cache, which were denied nowhere until this pass — and the
      // cache matters most, because writing the triple consistently makes
      // `verifiedLivePins` believe it is fresh and stop re-deriving.
      ['activeInstalls', 4242],
      ['pinnedActiveInstalls', 4242],
      ['pinsVerifiedAtMs', 9999999999999],
      ['pinnedVersionInstalls', { '1.0.0': 4242 }],
    ]) {
      await assertFails(
        updateDoc(doc(authed(OWNER), 'marketplaceListings', 'listing-rated'), {
          [field]: value,
        }),
      ).catch((error) => {
        throw new Error(`owner could write ${field}: ${error.message}`)
      })
    }
    // Reviews are world-readable but never client-written — every gate
    // (verified installer, publisher self-review) lives in the API.
    await assertSucceeds(
      getDoc(doc(authed(OUTSIDER), 'marketplaceListings', 'listing-rated', 'reviews', VIEWER)),
    )
    await assertFails(
      setDoc(
        doc(authed(OUTSIDER), 'marketplaceListings', 'listing-rated', 'reviews', OUTSIDER),
        { uid: OUTSIDER, rating: 5, verifiedInstaller: true },
      ),
    )
    // Including overwriting someone else's.
    await assertFails(
      updateDoc(
        doc(authed(OWNER), 'marketplaceListings', 'listing-rated', 'reviews', VIEWER),
        { rating: 1 },
      ),
    )
  })

  // AGL-658. Takedown has to survive the person being taken down.
  it('staff takedown fields and abuse reports are out of owner reach', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'marketplaceListings', 'listing-hidden'), {
        displayName: 'Dodgy', profileId: ORG, artifactType: 'component',
        hiddenAt: new Date(), hiddenBy: STAFF, hiddenReason: 'spam',
      })
      await setDoc(doc(db, 'marketplaceReports', 'report-1'), {
        targetType: 'listing', listingId: 'listing-hidden',
        reporterUid: OUTSIDER, reason: 'spam', status: 'open',
      })
    })
    // The owner edits even ordinary metadata through the API since AGL-4105
    // (it carries the publisher agreement), and staff still may...
    await assertFails(
      updateDoc(doc(authed(OWNER), 'marketplaceListings', 'listing-hidden'), {
        category: 'Reworded',
      }),
    )
    await assertSucceeds(
      updateDoc(doc(authed(STAFF, { staff: true }), 'marketplaceListings', 'listing-hidden'), {
        category: 'Reworded',
      }),
    )
    // ...and the owner cannot un-hide themselves, which would make
    // moderation a suggestion.
    for (const field of ['hiddenAt', 'hiddenBy', 'hiddenReason']) {
      await assertFails(
        updateDoc(doc(authed(OWNER), 'marketplaceListings', 'listing-hidden'), {
          [field]: null,
        }),
      ).catch((error) => {
        throw new Error(`owner could clear ${field}: ${error.message}`)
      })
    }
    // Reports name their reporter, so only staff read them — otherwise a
    // publisher learns exactly who to retaliate against.
    await assertSucceeds(
      getDoc(doc(authed(STAFF, { staff: true }), 'marketplaceReports', 'report-1')),
    )
    await assertFails(getDoc(doc(authed(OWNER), 'marketplaceReports', 'report-1')))
    await assertFails(
      getDoc(doc(authed(OUTSIDER), 'marketplaceReports', 'report-1')),
    )
    // And nobody files one by writing directly — the route stamps the
    // reporter from the verified token.
    await assertFails(
      setDoc(doc(authed(OUTSIDER), 'marketplaceReports', 'forged'), {
        targetType: 'listing', listingId: 'listing-hidden',
        reporterUid: OWNER, reason: 'framed',
      }),
    )
  })

  // AGL-666. `source` says whether a template was authored here, downloaded
  // from the marketplace, or came from a starter — and the library shows that
  // as provenance. A client that can rewrite it can stamp "marketplace" on
  // its own work, so it is frozen even for the editors who own the doc.
  it('template source is frozen; the rest of the doc stays editable', async () => {
    await assertSucceeds(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'templates', 'tpl-1'), {
        displayName: 'Renamed hero',
      }),
    )
    await assertFails(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'templates', 'tpl-1'), {
        source: { type: 'marketplace', listingId: 'not-mine' },
      }),
    )
    // Including clearing it, which would erase provenance just as effectively.
    await assertFails(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'templates', 'tpl-1'), {
        source: { type: 'authored' },
      }),
    )
    await assertSucceeds(
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'templates', 'tpl-1')),
    )
  })

  it('the retired admins map no longer authorizes; outsiders and anon never do', async () => {
    await assertFails(getDoc(doc(authed(LEGACY), 'hosts', HOST)))
    await assertFails(
      setDoc(doc(authed(LEGACY), 'hosts', HOST, 'screens', 'legacy'), { updatedBy: LEGACY, updatedVia: null, name: 'L' }),
    )
    await assertFails(getDoc(doc(authed(OUTSIDER), 'hosts', HOST)))
    await assertFails(getDoc(doc(anon(), 'hosts', HOST, 'screens', 'screen-1')))
    await assertFails(
      setDoc(doc(authed(OUTSIDER), 'hosts', HOST, 'screens', 'attack'), { updatedBy: OUTSIDER, updatedVia: null, x: 1 }),
    )
  })

  it('client host creation is closed; staff reads anything', async () => {
    await assertFails(
      setDoc(doc(authed(OWNER), 'hosts', 'host-new'), {
        admins: { [OWNER]: true },
      }),
    )
    await assertSucceeds(getDoc(doc(authed(STAFF, { staff: true }), 'hosts', HOST)))
  })

  it('suspended orgs keep reads but lose writes', async () => {
    await assertSucceeds(getDoc(doc(authed(EDITOR), 'hosts', SUSPENDED_HOST)))
    await assertFails(
      setDoc(doc(authed(EDITOR), 'hosts', SUSPENDED_HOST, 'screens', 's2'), { updatedBy: EDITOR, updatedVia: null, x: 1 }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'hosts', SUSPENDED_HOST), { displayName: 'N' }),
    )
  })

  /**
   * A CLIENT WRITE NEVER DROPS A LIVE ROUTE AS A SIDE EFFECT (AGL-3463).
   *
   * The routing map is the whole of what the tenant serves. A client write may
   * remove ONE entry, and nothing else in the map may change with it — that is
   * an explicit unpublish or delete of that one page. The only exception is
   * the placeholder home page handing `/` to the first real home page
   * (AGL-3408), which clears `defaultHomeScreenId` in the same write.
   *
   * Every allowed case below is the exact shape a console writer sends
   * (`constants/screen-publishing.ts`); every refused one is a shape that
   * would take a page off the site that nobody pointed at.
   */
  describe('a client write never drops a live route as a side effect (AGL-3463)', () => {
    const LIVE = {
      home: '/',
      company: 'company',
      about: 'company/about',
      team: 'company/about/team',
    }
    const hostRef = (uid = EDITOR) => doc(authed(uid), 'hosts', HOST)
    const screenRef = (id, uid = EDITOR) =>
      doc(authed(uid), 'hosts', HOST, 'screens', id)

    beforeEach(async () => {
      await env.withSecurityRulesDisabled(async (context) => {
        const db = context.firestore()
        await updateDoc(doc(db, 'hosts', HOST), {
          screens: LIVE,
          defaultHomeScreenId: 'home',
        })
        for (const id of [...Object.keys(LIVE), 'draft', 'group-1']) {
          await setDoc(doc(db, 'hosts', HOST, 'screens', id), {
            name: id,
            ...(id in LIVE ? { publishedAt: new Date() } : {}),
            ...(id === 'group-1' ? { kind: 'group' } : {}),
          })
        }
      })
    })

    it('allows a single unpublish — one entry, alone, with its screen', async () => {
      const db = authed(EDITOR)
      const batch = writeBatch(db)
      batch.update(doc(db, 'hosts', HOST), { 'screens.company': deleteField() })
      batch.set(
        doc(db, 'hosts', HOST, 'screens', 'company'),
        { updatedBy: EDITOR, updatedVia: null, publishedAt: deleteField() },
        { merge: true },
      )
      await mustAllow('unpublishScreenRoute', batch.commit())
    })

    it('allows deleting a page — the soft delete plus its one entry', async () => {
      await mustAllow(
        'delete: deletedAt + one routing removal',
        Promise.all([
          updateDoc(screenRef('about'), { updatedBy: EDITOR, updatedVia: null, deletedAt: new Date() }),
          updateDoc(hostRef(), { 'screens.about': deleteField() }),
        ]),
      )
    })

    it('allows a publish, a rename cascade and a move', async () => {
      await mustAllow(
        'publish a draft',
        updateDoc(hostRef(), { 'screens.draft': 'draft' }),
      )
      await mustAllow(
        'rename a live parent: the subtree follows',
        updateDoc(hostRef(), {
          'screens.company': 'firm',
          'screens.about': 'firm/about',
          'screens.team': 'firm/about/team',
        }),
      )
      // Into or out of a group at the same level: the sync rewrites nothing,
      // or rewrites an entry to the value it already holds.
      await mustAllow(
        'move into a group',
        updateDoc(hostRef(), { 'screens.about': 'firm/about' }),
      )
    })

    it('allows dissolving a group — its pages move up, the map is untouched', async () => {
      const db = authed(EDITOR)
      const batch = writeBatch(db)
      batch.update(doc(db, 'hosts', HOST, 'screens', 'draft'), { updatedBy: EDITOR, updatedVia: null,
        parentId: deleteField(),
        order: 0,
      })
      batch.update(doc(db, 'hosts', HOST, 'screens', 'group-1'), { updatedBy: EDITOR, updatedVia: null,
        deletedAt: new Date(),
      })
      await mustAllow('group dissolve batch', batch.commit())
    })

    it('allows the placeholder home handing `/` over, marker and all', async () => {
      await mustAllow(
        'first real home page takes `/` (AGL-3408)',
        updateDoc(hostRef(), {
          'screens.draft': '/',
          'screens.home': deleteField(),
          defaultHomeScreenId: deleteField(),
        }),
      )
    })

    it('allows releasing the placeholder alone (releaseDefaultHomeRoot)', async () => {
      await mustAllow(
        'releaseDefaultHomeRoot',
        updateDoc(hostRef(), {
          'screens.home': deleteField(),
          defaultHomeScreenId: deleteField(),
        }),
      )
    })

    /**
     * The owner publishing the placeholder itself makes it their home page
     * (AGL-3478): `publishScreenRoute` re-registers its route unchanged and
     * clears the marker in the same update. The marker is a publish key, so
     * a role that cannot publish cannot clear it.
     */
    it('allows a publisher to adopt the placeholder — route kept, marker cleared', async () => {
      const db = authed(EDITOR)
      const batch = writeBatch(db)
      batch.update(doc(db, 'hosts', HOST), {
        'screens.home': '/',
        defaultHomeScreenId: deleteField(),
      })
      batch.set(
        doc(db, 'hosts', HOST, 'screens', 'home'),
        { updatedBy: EDITOR, updatedVia: null, slug: '/', publishedAt: new Date(), versionId: 'v-mine' },
        { merge: true },
      )
      await mustAllow('publishScreenRoute on the placeholder', batch.commit())
    })

    it('refuses an author clearing the marker', async () => {
      await mustDeny(
        'an author adopting the placeholder',
        updateDoc(hostRef(AUTHOR), { defaultHomeScreenId: deleteField() }),
      )
    })

    it('still allows a write that does not touch the map', async () => {
      await mustAllow(
        'a settings write',
        updateDoc(hostRef(), { displayName: 'Renamed' }),
      )
    })

    it('refuses removing two routes in one write', async () => {
      await mustDeny(
        'two removals',
        updateDoc(hostRef(), {
          'screens.about': deleteField(),
          'screens.team': deleteField(),
        }),
      )
    })

    it('refuses removing a route while another route changes', async () => {
      await mustDeny(
        'a removal beside a path change',
        updateDoc(hostRef(), {
          'screens.company': deleteField(),
          'screens.about': 'about',
        }),
      )
    })

    it('refuses removing a route while another is added', async () => {
      await mustDeny(
        'a removal beside an add',
        updateDoc(hostRef(), {
          'screens.company': deleteField(),
          'screens.draft': 'draft',
        }),
      )
    })

    it('refuses replacing the map with a smaller one', async () => {
      await mustDeny(
        'a wholesale map that drops entries',
        updateDoc(hostRef(), { screens: { home: '/', company: 'company' } }),
      )
    })

    it('refuses a batch that unpublishes a parent and its children together', async () => {
      const db = authed(EDITOR)
      const batch = writeBatch(db)
      batch.update(doc(db, 'hosts', HOST), {
        'screens.company': deleteField(),
        'screens.about': deleteField(),
        'screens.team': deleteField(),
      })
      await mustDeny('a cascading unpublish', batch.commit())
    })

    it('holds the placeholder exception to the placeholder, with its marker', async () => {
      await mustDeny(
        'a non-placeholder removal dressed as the handover',
        updateDoc(hostRef(), {
          'screens.draft': '/',
          'screens.company': deleteField(),
          defaultHomeScreenId: deleteField(),
        }),
      )
      await mustDeny(
        'the handover without clearing the marker',
        updateDoc(hostRef(), {
          'screens.draft': '/',
          'screens.home': deleteField(),
        }),
      )
    })
  })
})

describe("a site's dataset list (AGL-4047)", () => {
  const OTHER_SITE = 'site-not-theirs'
  const datasets = (uid) => collection(authed(uid), 'orgs', ORG, 'datasets')
  const forSite = (uid, hostId) =>
    query(datasets(uid), where('visibleTo', 'array-contains-any', ['org', `host:${hostId}`]), limit(100))

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'orgs', ORG, 'datasets', 'wide'), { visibleTo: ['org'] })
      await setDoc(doc(db, 'orgs', ORG, 'datasets', 'mine'), { visibleTo: [`host:${HOST}`] })
      await setDoc(doc(db, 'orgs', ORG, 'datasets', 'theirs'), { visibleTo: [`host:${OTHER_SITE}`] })
    })
  })

  it('answers an org-wide member with the site’s and the workspace-wide datasets alone', async () => {
    const snapshot = await assertSucceeds(getDocs(forSite(OWNER, HOST)))
    const ids = snapshot.docs.map((row) => row.id)
    assert.ok(ids.includes('wide') && ids.includes('mine'))
    assert.ok(!ids.includes('theirs'))
    // The control: the same member reads the other site's on the workspace page.
    const everything = await assertSucceeds(getDocs(query(datasets(OWNER), limit(100))))
    assert.ok(everything.docs.some((row) => row.id === 'theirs'))
  })

  it('admits a site collaborator to their own site’s list, and to nothing wider', async () => {
    const snapshot = await assertSucceeds(getDocs(forSite(EDITOR, HOST)))
    assert.ok(!snapshot.docs.some((row) => row.id === 'theirs'))
    // Unprovable lists stay refused: no filter, and another site's tokens.
    await assertFails(getDocs(query(datasets(EDITOR), limit(100))))
    await assertFails(getDocs(forSite(EDITOR, OTHER_SITE)))
  })
})

describe('org-shared data (AGL-237)', () => {
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      // Every org resource carries a scope now (AGL-1041); the rules fail
      // closed without one, exactly as production does post-backfill.
      await setDoc(doc(db, 'orgs', ORG, 'datasets', 'ds1'), {
        name: 'Team', visibleTo: ['org'],
      })
      await setDoc(doc(db, 'orgs', ORG, 'datasets', 'ds1', 'records', 'r1'), { a: 1 })
      await setDoc(doc(db, 'orgs', ORG, 'lists', 'l1'), { name: 'Newsletter' })
      await setDoc(doc(db, 'orgs', ORG, 'lists', 'l1', 'members', 'm1'), { email: 'x@y.z' })
      await setDoc(doc(db, 'orgs', ORG, 'contacts', 'c1'), { email: 'x@y.z' })
      await setDoc(doc(db, 'orgs', ORG, 'media', 'm1'), {
        url: 'u', visibleTo: ['org'],
      })
      await setDoc(doc(db, 'orgs', ORG, 'installs', 'p1'), { version: '1' })
    })
  })

  it('members read; editors write datasets/contacts; viewers stay read-only', async () => {
    await assertSucceeds(getDoc(doc(authed(VIEWER), 'orgs', ORG, 'datasets', 'ds1')))
    await assertSucceeds(getDoc(doc(authed(VIEWER), 'orgs', ORG, 'datasets', 'ds1', 'records', 'r1')))
    // Datasets are content and the CRM is people, so the viewer's read stops
    // at the collection above. Owner reads the same contact two lines down,
    // which is what keeps this a statement about the role.
    await assertFails(getDoc(doc(authed(VIEWER), 'orgs', ORG, 'contacts', 'c1')))
    await assertSucceeds(getDoc(doc(authed(OWNER), 'orgs', ORG, 'contacts', 'c1')))
    await assertFails(getDoc(doc(authed(OUTSIDER), 'orgs', ORG, 'datasets', 'ds1')))
    // Dataset/record CREATES are API-only (AGL-473) — the console route
    // enforces quotas server-side; even editors cannot create directly.
    await assertFails(
      setDoc(doc(authed(EDITOR), 'orgs', ORG, 'datasets', 'ds2'), { name: 'New' }),
    )
    await assertFails(
      setDoc(doc(authed(EDITOR), 'orgs', ORG, 'datasets', 'ds1', 'records', 'r2'), { a: 2 }),
    )
    // Updates and deletes stay editor-writable — they don't consume quota.
    await assertSucceeds(
      setDoc(
        doc(authed(EDITOR), 'orgs', ORG, 'datasets', 'ds1', 'records', 'r1'),
        { a: 3 },
        { merge: true },
      ),
    )
    await assertSucceeds(
      deleteDoc(doc(authed(EDITOR), 'orgs', ORG, 'datasets', 'ds1', 'records', 'r1')),
    )
    // Deleting the DATASET doc is API-only (AGL-945): it owns `records`,
    // and Firestore doesn't cascade, so a client delete would orphan them.
    await assertFails(
      deleteDoc(doc(authed(EDITOR), 'orgs', ORG, 'datasets', 'ds1')),
    )
    // Same for an email LIST and its enrolled `members` (PII) — AGL-946.
    // Org-wide editors still manage the list itself and individual
    // enrollments; EDITOR is scoped to one site, so the CRM is not theirs to
    // write any more than it is theirs to read (AGL-1026).
    await assertSucceeds(
      setDoc(doc(authed(OWNER), 'orgs', ORG, 'lists', 'l1'), { name: 'News' }),
    )
    await assertSucceeds(
      deleteDoc(doc(authed(OWNER), 'orgs', ORG, 'lists', 'l1', 'members', 'm1')),
    )
    await assertFails(deleteDoc(doc(authed(OWNER), 'orgs', ORG, 'lists', 'l1')))
    // A contact is created by the server, never by a client role (AGL-2819):
    // the capture doors and the create route judge the band and dedupe.
    await assertFails(
      setDoc(doc(authed(OWNER), 'orgs', ORG, 'contacts', 'c2'), { email: 'n@y.z' }),
    )
    await assertFails(
      setDoc(doc(authed(VIEWER), 'orgs', ORG, 'contacts', 'c3'), { email: 'v@y.z' }),
    )
  })

  /**
   * Enrolling is API-only; removing is not.
   *
   * A member document carries the consent basis that says why this person may
   * be mailed. A browser that can write one can write `marketingConsent: true`
   * beside an address nothing has checked — no stored opt-in consulted, no
   * suppression list consulted, and nothing afterwards to tell it apart from a
   * basis somebody actually gave. So the CREATE and the UPDATE belong to the
   * route that runs the shared enrollment policy, and only the DELETE is the
   * client's: taking somebody off a list needs no basis.
   *
   * Asserted from the OWNER, who holds every org-wide write there is. A denial
   * proved only against a viewer or a scoped collaborator would be a denial of
   * their role rather than of the operation.
   */
  it('list membership: create/update are API-only, delete is not (AGL-254)', async () => {
    // THE CONTROL. The same account, on the same collection, doing the thing
    // that IS allowed — without it every assertion below passes for an owner
    // who simply cannot reach this path at all.
    await assertSucceeds(
      getDoc(doc(authed(OWNER), 'orgs', ORG, 'lists', 'l1', 'members', 'm1')),
    )

    // A membership minted in the browser, consent field and all.
    await assertFails(
      setDoc(doc(authed(OWNER), 'orgs', ORG, 'lists', 'l1', 'members', 'm2'), {
        email: 'new@y.z',
        marketingConsent: true,
        marketingConsentBasis: 'contact-opt-in',
      }),
    )
    // The same act against a row that already exists: an UPDATE is the other
    // half of the same hole, and a rule that closed only the create would let
    // a client add the consent field to any enrollment it can name.
    await assertFails(
      updateDoc(
        doc(authed(OWNER), 'orgs', ORG, 'lists', 'l1', 'members', 'm1'),
        { marketingConsent: true },
      ),
    )
    await assertFails(
      setDoc(
        doc(authed(OWNER), 'orgs', ORG, 'lists', 'l1', 'members', 'm1'),
        { marketingConsent: true },
        { merge: true },
      ),
    )

    // Removal stays the client's. Console list management is what needs it,
    // and it is not suppression: nothing here writes the list that stops mail.
    await assertSucceeds(
      deleteDoc(doc(authed(OWNER), 'orgs', ORG, 'lists', 'l1', 'members', 'm1')),
    )
  })

  it('media docs and folders are editor-writable (DAM parity); installs stay API-only', async () => {
    await assertSucceeds(getDoc(doc(authed(VIEWER), 'orgs', ORG, 'media', 'm1')))
    await assertSucceeds(getDoc(doc(authed(EDITOR), 'orgs', ORG, 'installs', 'p1')))
    await assertFails(getDoc(doc(authed(OUTSIDER), 'orgs', ORG, 'media', 'm1')))
    await assertSucceeds(
      setDoc(doc(authed(EDITOR), 'orgs', ORG, 'media', 'm1'), { folderId: 'f1' }, { merge: true }),
    )
    await assertSucceeds(
      setDoc(doc(authed(OWNER), 'orgs', ORG, 'mediaFolders', 'f1'), {
        name: 'Brand', visibleTo: ['org'],
      }),
    )
    await assertFails(
      setDoc(doc(authed(VIEWER), 'orgs', ORG, 'mediaFolders', 'f2'), {
        name: 'No', visibleTo: ['org'],
      }),
    )
    await assertFails(
      setDoc(doc(authed(OUTSIDER), 'orgs', ORG, 'media', 'm2'), { url: 'x' }),
    )
    await assertFails(setDoc(doc(authed(OWNER), 'orgs', ORG, 'installs', 'p2'), { version: '2' }))
  })
})

/**
 * A LIST IS METADATA; ITS `members` ARE PEOPLE, and the two reads differ for
 * exactly that reason.
 *
 * An enrollment document carries an address, a name and the consent record
 * that says why this person may be mailed — the basis, the moment it was
 * given, and the console account that attested to it. `isOrgWideMember()` is
 * the ROSTER question and has no role in it, so a rule that asks only that
 * hands every audience the workspace has, and everybody on it, to an org
 * VIEWER — the role whose whole definition is reading and changing nothing.
 * The Emails console admits nobody to that page without `data.manage`, and
 * the rule underneath asks the same thing, which is what makes the page gate
 * defense in depth instead of the only door.
 *
 * The list DOCUMENT keeps the roster-only read on purpose, and the tests below
 * assert the split rather than assuming it: the document holds a name, a kind
 * and a selection rule, it names no human, and four surfaces outside the
 * Emails console read it so a campaign row, a workflow step and the
 * reference-health card can print a name instead of an id.
 */
describe('audience membership is people data; the list document is not', () => {
  // The org-wide shapes the fixtures did not have. EDITOR is `allHosts: false`
  // — a site collaborator — so a denial proved against them proves AGL-1026
  // and says nothing about the ROLE, which is the axis under test here.
  const ORG_ADMIN = 'uid-org-admin'
  const ORG_EDITOR = 'uid-org-editor'
  // Org-wide editors that differ from ORG_EDITOR only in the permission maps
  // `memberResolves` reads: the resolved projection a custom role produces,
  // the raw per-member override it falls back to, a map that never mentions
  // the key, and the pair that proves which of the two leads.
  const CUSTOM_ROLE_EDITOR = 'uid-org-editor-role-revokes-data-manage'
  const REVOKED_EDITOR = 'uid-org-editor-data-manage-revoked'
  const UNRELATED_OVERRIDES_EDITOR = 'uid-org-editor-other-overrides'
  const REGRANTED_EDITOR = 'uid-org-editor-resolved-regrants'

  const enrollment = (uid) =>
    doc(authed(uid), 'orgs', ORG, 'lists', 'l1', 'members', 'm1')
  const enrollments = (uid) =>
    collection(authed(uid), 'orgs', ORG, 'lists', 'l1', 'members')
  const listDoc = (uid) => doc(authed(uid), 'orgs', ORG, 'lists', 'l1')

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'orgs', ORG, 'members', ORG_ADMIN), {
        role: 'admin', allHosts: true, scopeTokens: ['org'],
      })
      await setDoc(doc(db, 'orgs', ORG, 'members', ORG_EDITOR), {
        role: 'editor', allHosts: true, scopeTokens: ['org'],
      })
      // A CUSTOM ROLE's revocation, as `syncOrgAuthProjections` stamps it:
      // the resolver's own output, all three layers already applied.
      await setDoc(doc(db, 'orgs', ORG, 'members', CUSTOM_ROLE_EDITOR), {
        role: 'editor', allHosts: true, scopeTokens: ['org'],
        roleId: 'role-read-only-data',
        resolvedPermissions: { 'data.manage': false, 'plugins.install': true },
      })
      // The per-member override layer, on a member the projection has not
      // reached — the fallback `memberResolves` reads second.
      await setDoc(doc(db, 'orgs', ORG, 'members', REVOKED_EDITOR), {
        role: 'editor', allHosts: true, scopeTokens: ['org'],
        permissions: { 'data.manage': false },
      })
      await setDoc(doc(db, 'orgs', ORG, 'members', UNRELATED_OVERRIDES_EDITOR), {
        role: 'editor', allHosts: true, scopeTokens: ['org'],
        permissions: { 'billing.view': false, 'plugins.install': false },
      })
      // The two maps disagreeing. `resolvedPermissions` is the resolver's
      // ANSWER and has already applied the per-member layer, so it leads —
      // reading the raw override on a member that carries both would report a
      // revocation the resolver did not make.
      await setDoc(doc(db, 'orgs', ORG, 'members', REGRANTED_EDITOR), {
        role: 'editor', allHosts: true, scopeTokens: ['org'],
        permissions: { 'data.manage': false },
        resolvedPermissions: { 'data.manage': true },
      })
      // A dynamic list: a name and a rule, and not one person's details on it.
      await setDoc(doc(db, 'orgs', ORG, 'lists', 'l1'), {
        name: 'Lapsed customers', kind: 'dynamic',
        rule: { sources: ['contacts'], behavior: { noPurchaseForDays: 180 } },
      })
      // An enrollment with the fields the denial is actually about: the
      // address, and an ATTESTATION naming the account answerable for it.
      await setDoc(doc(db, 'orgs', ORG, 'lists', 'l1', 'members', 'm1'), {
        email: 'buyer@example.test', name: 'A Buyer',
        marketingConsent: true,
        consent: {
          basis: 'operator-attested', atMs: 1,
          byUid: OWNER, reason: 'badge scanned at a trade show',
        },
      })
      // A second row so the collection query has something to page over and
      // cannot pass by being empty.
      await setDoc(doc(db, 'orgs', ORG, 'lists', 'l1', 'members', 'm2'), {
        email: 'other@example.test',
      })
      await setDoc(doc(db, 'orgs', ORG, 'contacts', 'c1'), {
        email: 'buyer@example.test', visibleTo: ['org'],
      })
      await setDoc(doc(db, 'orgs', ORG, 'datasets', 'ds1'), {
        name: 'Team', visibleTo: ['org'],
      })
    })
  })

  /**
   * The gap this closes, and the controls that stop it reading as a vacuous
   * pass. The viewer is a full org-wide member: they read the org's contacts,
   * its datasets and the list document itself in the same test, so the denial
   * is about THIS collection and not about an account that cannot reach the
   * org at all.
   */
  it('an org-wide VIEWER is refused an enrollment, and still reads the rest', async () => {
    await mustDeny(
      'an org-wide viewer reading one enrollment',
      getDoc(enrollment(VIEWER)),
    )
    // The shape the console actually uses: the members panel subscribes to
    // the collection and the audiences card counts it. A rule that denied
    // only the document read would leave both working.
    await mustDeny(
      'an org-wide viewer listing a list\'s enrollments',
      getDocs(enrollments(VIEWER)),
    )

    // THE CONTROLS. Same account, same org, two reads that must survive.
    await mustAllow(
      'the same viewer reading the LIST document (the name a campaign row shows)',
      getDoc(listDoc(VIEWER)),
    )
    await mustAllow(
      'the same viewer reading an org dataset',
      getDoc(doc(authed(VIEWER), 'orgs', ORG, 'datasets', 'ds1')),
    )
    // The CRM answers to the same permission this enrollment does, so the
    // viewer is refused there too. Asserted here rather than dropped: the
    // enrollment denial's argument is that a list's PEOPLE are not its name,
    // and a contact sitting readable beside a refused enrollment would have
    // undercut it.
    await mustDeny(
      'the same viewer reading an org contact',
      getDoc(doc(authed(VIEWER), 'orgs', ORG, 'contacts', 'c1')),
    )
  })

  /**
   * The other half of the same rule: everybody the product needs here keeps
   * working. A narrowing that broke the audiences page would be worse than
   * the hole it closed.
   */
  it('owner, admin and an ORG-WIDE editor read and manage enrollments', async () => {
    for (const [label, uid] of [
      ['the owner', OWNER],
      ['an org-wide admin', ORG_ADMIN],
      ['an org-wide editor', ORG_EDITOR],
      ['an org-wide editor whose overrides never mention data.manage',
        UNRELATED_OVERRIDES_EDITOR],
    ]) {
      await mustAllow(`${label} reading one enrollment`, getDoc(enrollment(uid)))
      await mustAllow(`${label} listing enrollments`, getDocs(enrollments(uid)))
    }
    // Removal is the client's, and it is the write that has to follow the
    // read: whoever may see who is on a list may take them off it.
    await mustAllow(
      'an org-wide editor removing an enrollment',
      deleteDoc(enrollment(ORG_EDITOR)),
    )
  })

  /**
   * AGL-1026, unchanged. A collaborator invited to one site is refused the
   * whole audience — the list document as well as its people — because an
   * audience has no per-site slice: it belongs to the org and every host in
   * it may mail the same list.
   */
  it('a site collaborator is still refused the list AND its enrollments', async () => {
    await mustDeny(
      'a scoped editor reading the list document',
      getDoc(listDoc(EDITOR)),
    )
    await mustDeny(
      'a scoped editor reading an enrollment',
      getDoc(enrollment(EDITOR)),
    )
    await mustDeny(
      'a scoped author reading an enrollment',
      getDoc(enrollment(AUTHOR)),
    )
    await mustDeny(
      'an outsider reading an enrollment',
      getDoc(enrollment(OUTSIDER)),
    )
    // THE CONTROL: the collaborator is a real member of this org and reads
    // the org-wide data they were invited for. Without it the three denials
    // above would pass against an account with no membership at all.
    await mustAllow(
      'the same scoped editor reading an org-wide dataset',
      getDoc(doc(authed(EDITOR), 'orgs', ORG, 'datasets', 'ds1')),
    )
  })

  /**
   * The permission layer, which is what makes this rule agree with the Emails
   * console rather than merely resemble it: the page resolves `data.manage`,
   * and a member whose resolved verdict is `false` is refused by both.
   *
   * Both halves of `memberResolves` are exercised — the `resolvedPermissions`
   * projection a custom role produces, and the raw `permissions` override it
   * falls back to on a member the projection has not reached.
   *
   * DEFAULT TRUE is the safety argument, so the controls are the point of the
   * test: no map at all, and a map that names other keys, both still read. An
   * absent key must never read as `false`.
   */
  it('a revoked data.manage is honored on both layers; an absent one is not a denial', async () => {
    await mustDeny(
      'an editor whose CUSTOM ROLE revokes data.manage reading an enrollment',
      getDoc(enrollment(CUSTOM_ROLE_EDITOR)),
    )
    await mustDeny(
      'an org-wide editor whose per-member override revokes it',
      getDoc(enrollment(REVOKED_EDITOR)),
    )
    await mustDeny(
      'the same member removing an enrollment',
      deleteDoc(enrollment(REVOKED_EDITOR)),
    )
    // The projection is the resolver's ANSWER and has already applied the
    // per-member layer, so it leads rather than being ORed with it.
    await mustAllow(
      'an editor whose projection GRANTS what their raw override revokes',
      getDoc(enrollment(REGRANTED_EDITOR)),
    )
    // The override governs the PEOPLE, not the audience's name — the list
    // document is metadata and stays on the roster question.
    await mustAllow(
      'the same member reading the list document',
      getDoc(listDoc(REVOKED_EDITOR)),
    )
    // The two default-true controls.
    await mustAllow(
      'the owner, who carries no permissions map at all',
      getDoc(enrollment(OWNER)),
    )
    await mustAllow(
      'an editor whose permissions map never mentions data.manage',
      getDoc(enrollment(UNRELATED_OVERRIDES_EDITOR)),
    )
  })

  /**
   * Suspension freezes writing, not looking. A workspace that may not read
   * its own audience may not export it either, and winding down is precisely
   * when that is asked for — so the read helper deliberately leaves
   * `orgNotSuspended()` to the write half.
   */
  it('a suspended org still READS its audience and cannot change it', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(
        doc(context.firestore(), 'orgs', ORG, 'members', ORG_EDITOR),
        { orgSuspended: true },
      )
    })
    await mustAllow(
      'a suspended org-wide editor reading an enrollment',
      getDoc(enrollment(ORG_EDITOR)),
    )
    await mustDeny(
      'a suspended org-wide editor removing an enrollment',
      deleteDoc(enrollment(ORG_EDITOR)),
    )
  })
})

/**
 * Site collaborators are org members, and the rules used not to notice
 * (AGL-1026).
 *
 * EDITOR is the scoped shape `grantHostAccess` writes: on the roster, but
 * with `allHosts: false` and a `hostAccess` map naming one site. Before this,
 * `isOrgMember()` was a bare exists(), so that person could read the org's
 * whole CRM, the billing meters, the activity log and every colleague's email.
 */
describe('site collaborators are scoped out of the org (AGL-1026)', () => {
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'orgs', ORG, 'contacts', 'c1'), { email: 'x@y.z' })
      await setDoc(doc(db, 'orgs', ORG, 'contactSegments', 's1'), { name: 'VIPs' })
      await setDoc(doc(db, 'orgs', ORG, 'lists', 'l1'), { name: 'Newsletter' })
      await setDoc(doc(db, 'orgs', ORG, 'lists', 'l1', 'members', 'm1'), { email: 'x@y.z' })
      await setDoc(doc(db, 'orgs', ORG, 'usage', '2026-07'), { pageviews: 1 })
      await setDoc(doc(db, 'orgs', ORG, 'apiUsage', '2026-07'), { requests: 1 })
      // What `recordCrmEmailSend` writes on a delivered one-to-one email: a
      // per-UTC-day counter the billing meter reads (AGL-2611).
      await setDoc(doc(db, 'orgs', ORG, 'crmEmailUsage', '2026-07-02'), {
        count: 3,
        day: '2026-07-02',
      })
      // Exactly what `serve-media-cdn.ts` writes on an origin serve of an
      // ORG-library asset: a day-doc whose `media` map is keyed by asset id.
      await setDoc(doc(db, 'orgs', ORG, 'analytics', '2026-07-02'), {
        media: { 'm1': { serves: 12, bytes: 3400 } },
      })
      await setDoc(doc(db, 'orgs', ORG, 'activity', 'a1'), { action: 'x' })
      await setDoc(doc(db, 'orgs', ORG, 'datasets', 'ds1'), { name: 'Team', visibleTo: ['org'] })
      await setDoc(doc(db, 'orgs', ORG, 'media', 'm1'), { url: 'u', visibleTo: ['org'] })
    })
  })

  it('cannot read the roster, but can always read their own membership', async () => {
    await assertFails(getDoc(doc(authed(EDITOR), 'orgs', ORG, 'members', OWNER)))
    // Their own doc stays readable — it is how the console resolves their
    // role and site access. Denying it would lock them out of their own site.
    await assertSucceeds(getDoc(doc(authed(EDITOR), 'orgs', ORG, 'members', EDITOR)))
    // An org-wide viewer still sees the whole roster.
    await assertSucceeds(getDoc(doc(authed(VIEWER), 'orgs', ORG, 'members', OWNER)))
  })

  it('cannot read the CRM — contacts, segments, lists or enrolled members', async () => {
    await assertFails(getDoc(doc(authed(EDITOR), 'orgs', ORG, 'contacts', 'c1')))
    await assertFails(getDoc(doc(authed(EDITOR), 'orgs', ORG, 'contactSegments', 's1')))
    await assertFails(getDoc(doc(authed(EDITOR), 'orgs', ORG, 'lists', 'l1')))
    await assertFails(getDoc(doc(authed(EDITOR), 'orgs', ORG, 'lists', 'l1', 'members', 'm1')))
  })

  it('cannot WRITE the CRM either — no write-only access to other people\'s customers', async () => {
    await assertFails(
      setDoc(doc(authed(EDITOR), 'orgs', ORG, 'contacts', 'c9'), { email: 'n@y.z' }),
    )
    await assertFails(
      setDoc(doc(authed(EDITOR), 'orgs', ORG, 'lists', 'l1'), { name: 'Mine' }),
    )
    await assertFails(
      deleteDoc(doc(authed(EDITOR), 'orgs', ORG, 'lists', 'l1', 'members', 'm1')),
    )
  })

  it('cannot read billing usage or the org-wide activity log', async () => {
    await assertFails(getDoc(doc(authed(EDITOR), 'orgs', ORG, 'usage', '2026-07')))
    await assertFails(getDoc(doc(authed(EDITOR), 'orgs', ORG, 'apiUsage', '2026-07')))
    await assertFails(getDoc(doc(authed(EDITOR), 'orgs', ORG, 'activity', 'a1')))
    await assertSucceeds(getDoc(doc(authed(VIEWER), 'orgs', ORG, 'usage', '2026-07')))
  })

  /**
   * The one-to-one email counter is a billing meter (AGL-2611): the same
   * three verdicts as `apiUsage` beside it. The org-wide viewer's read is
   * the positive control — the Billing page meter is what the rule exists
   * for, so a rule that denied everyone would pass the two denials and still
   * leave a rep learning the cap by being refused.
   */
  it('the one-to-one email counter reads like apiUsage — org-wide only, never written', async () => {
    const counter = (ctx) => doc(ctx, 'orgs', ORG, 'crmEmailUsage', '2026-07-02')
    await assertFails(getDoc(counter(authed(EDITOR))))
    await assertSucceeds(getDoc(counter(authed(VIEWER))))
    await assertSucceeds(getDoc(counter(authed(OWNER))))
    // Server-written only: the cap is enforced against this number, so a
    // client that could lower it could lift its own cap.
    await assertFails(setDoc(counter(authed(OWNER)), { count: 0 }))
    await assertFails(deleteDoc(counter(authed(OWNER))))
  })

  /**
   * NOBODY reads the org activity log from a client any more (AGL-2444).
   *
   * The rule was `isOrgWideMember()`, which is the ROSTER question and knows
   * nothing about the `org.auditLog` permission — so revoking that permission
   * in a custom role hid the console card and left the collection readable
   * from any Firestore client. `/api/orgs/activity` checks the permission
   * with the Admin SDK, and this denial is what makes that check the access
   * control rather than a second opinion on one.
   *
   * The org-wide VIEWER is the case that matters: they pass every roster
   * check the old rule made, so a rule that still granted them would leave
   * the hole exactly where it was.
   */
  it('and NO org-wide member reads it directly either — the route is the door', async () => {
    await assertFails(getDoc(doc(authed(VIEWER), 'orgs', ORG, 'activity', 'a1')))
    await assertFails(getDoc(doc(authed(OWNER), 'orgs', ORG, 'activity', 'a1')))
    // The paired control: the same reader still gets the org data the rules
    // are genuinely responsible for, so this is a targeted denial rather than
    // an org that stopped being readable.
    await assertSucceeds(getDoc(doc(authed(VIEWER), 'orgs', ORG, 'usage', '2026-07')))
  })

  /**
   * AGL-1143. `orgs/{orgId}/analytics/{day}` reached NO match block at all, so
   * it was denied by default — for every role, staff included, because a path
   * that matches nothing never gets as far as evaluating `isStaff()`.
   *
   * It is not a dead path. `serve-media-cdn.ts` writes it on every origin
   * serve of an org-library asset (`orgs` when `isOrg`, `hosts` otherwise),
   * and `media-library.component.tsx` reads THIRTY day-docs each time the
   * asset drawer opens. The HOST twin has always worked, because
   * `hosts/{hostId}/{subcollection}/{document=**}` grants its read and the
   * AGL-1367 positive control above asserts it; the org block has no
   * catch-all, so only the org half was refused — which is why the common
   * path (a host's DAM) never showed it.
   *
   * Measured in production 2026-08-12 from a live console's Firestore
   * multi-tab state: 75 rejected listen targets on this path and ZERO
   * successful ones, against a `staff: true` account whose every other read
   * in the same minute succeeded. Every other denied shape in that capture
   * had successes too; this one alone never succeeded.
   *
   * Scoped like `usage/{month}` rather than like `counters`: ONE day-doc
   * carries a `media` map keyed by every asset id in the org, so a
   * collaborator entitled to three assets would otherwise read the delivery
   * figures — and the existence — of all of them. Same reasoning as AGL-1026.
   */
  it('org-wide members read the media delivery day-doc; collaborators do not (AGL-1143)', async () => {
    await mustAllow(
      'an org-wide viewer reads analytics/{day}',
      getDoc(doc(authed(VIEWER), 'orgs', ORG, 'analytics', '2026-07-02')),
    )
    await mustAllow(
      'the owner reads analytics/{day}',
      getDoc(doc(authed(OWNER), 'orgs', ORG, 'analytics', '2026-07-02')),
    )
    await mustAllow(
      'staff read analytics/{day}',
      getDoc(doc(authed(STAFF, { staff: true }), 'orgs', ORG, 'analytics', '2026-07-02')),
    )
    // The scoped collaborator and the outsider stay out — this is a grant,
    // not a blanket, and without these two the test above would pass against
    // `allow read: if true`.
    await assertFails(getDoc(doc(authed(EDITOR), 'orgs', ORG, 'analytics', '2026-07-02')))
    await assertFails(getDoc(doc(authed(OUTSIDER), 'orgs', ORG, 'analytics', '2026-07-02')))
    // The day-doc is a metered-billing input on the org side exactly as it is
    // on the host side (AGL-1367): every writer is an Admin-SDK route, so no
    // client writes it, owner included.
    await mustDeny(
      'the owner writing analytics/{day}',
      setDoc(doc(authed(OWNER), 'orgs', ORG, 'analytics', '2026-07-02'), {
        media: { m1: { serves: 0, bytes: 0 } },
      }),
    )
  })

  it('KEEPS what building a site needs: the org doc and ORG-WIDE data', async () => {
    // The org doc still carries the entitlements every console surface
    // gates features on. Datasets and media are readable here because they
    // are org-wide; AGL-1041/1042 below cover the restricted case, which
    // AGL-1026 could not express for lack of a per-site association.
    await assertSucceeds(getDoc(doc(authed(EDITOR), 'orgs', ORG)))
    await assertSucceeds(getDoc(doc(authed(EDITOR), 'orgs', ORG, 'datasets', 'ds1')))
    await assertSucceeds(getDoc(doc(authed(EDITOR), 'orgs', ORG, 'media', 'm1')))
  })
})

/**
 * Campaign containers, their sends and their sequence rollups belong to the
 * org (AGL-3273). A container's `visibleTo` is the set of sites it is placed
 * on, so it answers to the scoped predicates a dataset does; a send is
 * stamped with the one site it is sent as, and is server-written only.
 */
describe('campaigns and their sends belong to the org (AGL-3273)', () => {
  const OTHER_HOST = 'host-other'
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'orgs', ORG, 'emailCampaigns', 'c-org'), {
        name: 'Every site', visibleTo: ['org'],
      })
      await setDoc(doc(db, 'orgs', ORG, 'emailCampaigns', 'c-mine'), {
        name: 'Site A only', visibleTo: [`host:${HOST}`],
      })
      await setDoc(doc(db, 'orgs', ORG, 'emailCampaigns', 'c-theirs'), {
        name: 'Other site', visibleTo: [`host:${OTHER_HOST}`],
      })
      await setDoc(doc(db, 'orgs', ORG, 'campaigns', 's-mine'), {
        subject: 'Hello', hostId: HOST, visibleTo: [`host:${HOST}`],
        stats: { sent: 3 },
      })
      await setDoc(doc(db, 'orgs', ORG, 'campaigns', 's-theirs'), {
        subject: 'Sibling', hostId: OTHER_HOST, visibleTo: [`host:${OTHER_HOST}`],
        stats: { sent: 9 },
      })
      await setDoc(
        doc(db, 'orgs', ORG, 'campaigns', 's-mine', 'reports', 'links'),
        { links: {} },
      )
      await setDoc(
        doc(db, 'orgs', ORG, 'campaigns', 's-theirs', 'reports', 'links'),
        { links: {} },
      )
      await setDoc(doc(db, 'orgs', ORG, 'campaignSequenceReports', 'c-org'), {
        byOutcome: { enrolled: 2 },
      })
      await setDoc(doc(db, 'orgs', ORG, 'campaignSequenceReports', 'c-theirs'), {
        byOutcome: { enrolled: 5 },
      })
      await setDoc(doc(db, 'orgs', ORG, 'campaignVisitReports', 'c-org'), {
        views: 4, firstVisits: 2,
      })
      await setDoc(doc(db, 'orgs', ORG, 'campaignVisitReports', 'c-theirs'), {
        views: 9, firstVisits: 3,
      })
    })
  })

  it('a site collaborator reads every-site and own-site campaigns, not a sibling site\'s', async () => {
    const db = authed(EDITOR)
    await assertSucceeds(getDoc(doc(db, 'orgs', ORG, 'emailCampaigns', 'c-org')))
    await assertSucceeds(getDoc(doc(db, 'orgs', ORG, 'emailCampaigns', 'c-mine')))
    await mustDeny(
      'a collaborator reading a sibling site\'s campaign',
      getDoc(doc(db, 'orgs', ORG, 'emailCampaigns', 'c-theirs')),
    )
    // The site hub's own query: filtered to the tokens the site reads.
    await mustAllow(
      'the site hub listing its campaigns',
      getDocs(
        query(
          collection(db, 'orgs', ORG, 'emailCampaigns'),
          where('visibleTo', 'array-contains-any', ['org', `host:${HOST}`]),
        ),
      ),
    )
    await mustDeny(
      'a collaborator listing every campaign unfiltered',
      getDocs(collection(db, 'orgs', ORG, 'emailCampaigns')),
    )
  })

  it('an org-wide member lists every campaign and every send', async () => {
    const db = authed(OWNER)
    await mustAllow(
      'the org hub listing campaigns',
      getDocs(collection(db, 'orgs', ORG, 'emailCampaigns')),
    )
    await mustAllow(
      'the org hub listing sends',
      getDocs(collection(db, 'orgs', ORG, 'campaigns')),
    )
    await assertSucceeds(
      getDoc(doc(db, 'orgs', ORG, 'campaignSequenceReports', 'c-org')),
    )
    await assertSucceeds(
      getDoc(doc(db, 'orgs', ORG, 'campaignVisitReports', 'c-theirs')),
    )
  })

  it('a collaborator creates a campaign on their own site, and cannot widen or delete one', async () => {
    const db = authed(EDITOR)
    await mustAllow(
      'creating a campaign placed on the collaborator\'s site',
      setDoc(doc(db, 'orgs', ORG, 'emailCampaigns', 'c-new'), {
        name: 'Spring launch', visibleTo: [`host:${HOST}`], listIds: [],
      }),
    )
    await mustAllow(
      'renaming it',
      updateDoc(doc(db, 'orgs', ORG, 'emailCampaigns', 'c-new'), {
        name: 'Spring launch, renamed',
      }),
    )
    await mustDeny(
      'seeding a campaign into a sibling site',
      setDoc(doc(db, 'orgs', ORG, 'emailCampaigns', 'c-forged'), {
        name: 'Forged', visibleTo: [`host:${OTHER_HOST}`],
      }),
    )
    await mustDeny(
      'widening a site campaign to every site',
      updateDoc(doc(db, 'orgs', ORG, 'emailCampaigns', 'c-mine'), {
        visibleTo: ['org'],
      }),
    )
    await mustDeny(
      'deleting a campaign client-direct',
      deleteDoc(doc(db, 'orgs', ORG, 'emailCampaigns', 'c-mine')),
    )
  })

  it('an org-wide member re-scopes a campaign', async () => {
    await mustAllow(
      'placing a campaign on every site',
      updateDoc(doc(authed(OWNER), 'orgs', ORG, 'emailCampaigns', 'c-mine'), {
        visibleTo: ['org'],
      }),
    )
  })

  it('a send is read through the site it is sent as, and written by no client', async () => {
    const db = authed(EDITOR)
    await assertSucceeds(getDoc(doc(db, 'orgs', ORG, 'campaigns', 's-mine')))
    await assertSucceeds(
      getDoc(doc(db, 'orgs', ORG, 'campaigns', 's-mine', 'reports', 'links')),
    )
    await mustDeny(
      'a collaborator reading a sibling site\'s send',
      getDoc(doc(db, 'orgs', ORG, 'campaigns', 's-theirs')),
    )
    await mustDeny(
      'a collaborator reading a sibling site\'s send report',
      getDoc(doc(db, 'orgs', ORG, 'campaigns', 's-theirs', 'reports', 'links')),
    )
    await mustAllow(
      'the site hub listing its sends',
      getDocs(
        query(
          collection(db, 'orgs', ORG, 'campaigns'),
          where('visibleTo', 'array-contains-any', [`host:${HOST}`]),
        ),
      ),
    )
    await mustDeny(
      'a collaborator listing a sibling site\'s sends by hostId',
      getDocs(
        query(
          collection(db, 'orgs', ORG, 'campaigns'),
          where('hostId', '==', OTHER_HOST),
        ),
      ),
    )
    await mustDeny(
      'a collaborator listing every send unfiltered',
      getDocs(collection(db, 'orgs', ORG, 'campaigns')),
    )
    for (const uid of [EDITOR, OWNER]) {
      await mustDeny(
        `forging a send's counters as ${uid}`,
        updateDoc(doc(authed(uid), 'orgs', ORG, 'campaigns', 's-mine'), {
          'stats.sent': 0,
        }),
      )
      await mustDeny(
        `creating a send as ${uid}`,
        setDoc(doc(authed(uid), 'orgs', ORG, 'campaigns', 's-forged'), {
          hostId: HOST, visibleTo: [`host:${HOST}`],
        }),
      )
      await mustDeny(
        `writing a sequence rollup as ${uid}`,
        setDoc(doc(authed(uid), 'orgs', ORG, 'campaignSequenceReports', 'c-org'), {
          byOutcome: { enrolled: 99 },
        }),
      )
      // The visit rollup (AGL-3461) is the collector's alone: a client that
      // could write it would author the reach a campaign is judged by.
      await mustDeny(
        `writing a visit rollup as ${uid}`,
        setDoc(doc(authed(uid), 'orgs', ORG, 'campaignVisitReports', 'c-org'), {
          views: 9999, firstVisits: 9999,
        }),
      )
    }
    // The rollup is read through its campaign's scope: counts on the page
    // of a campaign the collaborator may open, and nothing of a sibling's.
    await assertSucceeds(
      getDoc(doc(db, 'orgs', ORG, 'campaignSequenceReports', 'c-org')),
    )
    await mustDeny(
      'a site collaborator reading a sibling site campaign\'s sequence rollup',
      getDoc(doc(db, 'orgs', ORG, 'campaignSequenceReports', 'c-theirs')),
    )
    // The visit rollup is read the same way.
    await assertSucceeds(
      getDoc(doc(db, 'orgs', ORG, 'campaignVisitReports', 'c-org')),
    )
    await mustDeny(
      'a site collaborator reading a sibling site campaign\'s visit rollup',
      getDoc(doc(db, 'orgs', ORG, 'campaignVisitReports', 'c-theirs')),
    )
  })

  it('an outsider reads nothing', async () => {
    const db = authed(OUTSIDER)
    await mustDeny(
      'an outsider reading an every-site campaign',
      getDoc(doc(db, 'orgs', ORG, 'emailCampaigns', 'c-org')),
    )
    await mustDeny(
      'an outsider reading a send',
      getDoc(doc(db, 'orgs', ORG, 'campaigns', 's-mine')),
    )
  })
})

/**
 * The Marketing lists' queries, each shape exactly as a SITE COLLABORATOR
 * runs it (AGL-3321): the Campaigns list's two kinds, a campaign's emails,
 * the Emails list, and the figures each reads beside them.
 *
 * A send is proven through its `hostId` — an equality, so the lists' search
 * keeps the query's one array clause. A campaign is proven through
 * `visibleTo`, so a site's campaign search is a NAME RANGE beside that
 * clause, never the folded scoped-token search: a query on another array
 * field proves nothing about `visibleTo`, and the rules refuse it.
 */
describe('the Marketing lists as a site collaborator runs them (AGL-3321)', () => {
  const OTHER_HOST = 'host-other'
  const SCOPE = ['org', `host:${HOST}`]
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'orgs', ORG, 'emailCampaigns', 'c-mine'), {
        name: 'Spring launch', nameLower: 'spring launch', nameTokens: ['s', 'sp', 'spr'],
        visibleTo: [`host:${HOST}`], createdAtMs: 2, listIds: [],
      })
      await setDoc(doc(db, 'orgs', ORG, 'emailCampaigns', 'c-theirs'), {
        name: 'Spring sibling', nameLower: 'spring sibling', nameTokens: ['s', 'sp', 'spr'],
        visibleTo: [`host:${OTHER_HOST}`], createdAtMs: 3, listIds: [],
      })
      for (const [id, hostId, emailCampaignId] of [
        ['s-mine', HOST, 'c-mine'],
        ['s-single', HOST, null],
        ['s-theirs', OTHER_HOST, null],
      ]) {
        await setDoc(doc(db, 'orgs', ORG, 'campaigns', id), {
          subject: 'Hello', subjectTokens: ['h', 'he', 'hel'], status: 'sent',
          hostId, visibleTo: [`host:${hostId}`], emailCampaignId, createdAtMs: 1,
        })
      }
    })
  })

  const campaigns = (...constraints) =>
    getDocs(query(collection(authed(EDITOR), 'orgs', ORG, 'emailCampaigns'), ...constraints))
  const sends = (...constraints) =>
    getDocs(query(collection(authed(EDITOR), 'orgs', ORG, 'campaigns'), ...constraints))
  const scoped = () => where('visibleTo', 'array-contains-any', SCOPE)
  const mine = () => where('hostId', '==', HOST)
  const newest = () => orderBy('createdAtMs', 'desc')

  it('pages, filters and searches a site\'s campaigns', async () => {
    await mustAllow('the campaigns page', campaigns(scoped(), newest(), limit(11)))
    await mustAllow(
      'Created on or after',
      campaigns(scoped(), where('createdAtMs', '>=', 1), newest(), limit(11)),
    )
    await mustAllow(
      'the search, as the start of the name',
      campaigns(
        scoped(),
        where('nameLower', '>=', 'spr'),
        where('nameLower', '<=', 'spr'),
        orderBy('nameLower', 'asc'),
        limit(11),
      ),
    )
    await mustDeny(
      'the search folded into scoped tokens, which proves nothing about visibleTo',
      campaigns(
        where('nameScopedTokens', 'array-contains-any', ['org~spr', `host:${HOST}~spr`]),
        newest(),
        limit(11),
      ),
    )
    await mustDeny(
      'a campaign name range with no scope',
      campaigns(where('nameLower', '>=', 'spr'), orderBy('nameLower', 'asc')),
    )
  })

  it('pages, filters and searches the site\'s emails', async () => {
    await mustAllow('the emails page', sends(mine(), newest(), limit(11)))
    await mustAllow(
      'the search',
      sends(mine(), where('subjectTokens', 'array-contains', 'hel'), newest(), limit(11)),
    )
    await mustAllow('Status is', sends(mine(), where('status', '==', 'sent'), newest()))
    await mustAllow(
      'Status is any of',
      sends(mine(), where('status', 'in', ['sent', 'draft']), newest()),
    )
    await mustAllow('Campaign is', sends(mine(), where('emailCampaignId', '==', 'c-mine'), newest()))
    await mustAllow('Campaign is Single send', sends(mine(), where('emailCampaignId', '==', null), newest()))
    await mustAllow(
      'Created on or before',
      sends(mine(), where('createdAtMs', '<', 5), newest(), limit(11)),
    )
    await mustDeny(
      'a sibling site\'s emails',
      sends(where('hostId', '==', OTHER_HOST), newest(), limit(11)),
    )
  })

  it('lists a campaign\'s emails, the single sends, and the figures beside them', async () => {
    await mustAllow(
      'a campaign\'s emails, searched and filtered',
      sends(
        where('emailCampaignId', '==', 'c-mine'),
        mine(),
        where('subjectTokens', 'array-contains', 'hel'),
        where('status', 'in', ['sent']),
        newest(),
        limit(11),
      ),
    )
    await mustAllow(
      'the single sends, searched, in a date range',
      sends(
        where('emailCampaignId', '==', null),
        mine(),
        where('subjectTokens', 'array-contains', 'hel'),
        where('createdAtMs', '>=', 0),
        newest(),
        limit(11),
      ),
    )
    await mustAllow(
      'the figures of the campaigns on a page',
      sends(where('emailCampaignId', 'in', ['c-mine']), mine(), orderBy(documentId()), limit(51)),
    )
    await mustAllow(
      'the figures on a campaign\'s own page',
      sends(
        where('visibleTo', 'array-contains-any', [`host:${HOST}`]),
        where('emailCampaignId', '==', 'c-mine'),
        orderBy(documentId()),
        limit(51),
      ),
    )
  })
})

/**
 * Org automations (AGL-3302): one automation the organization places on the
 * sites it chooses. Read through the scoped predicate a campaign container
 * answers to — an org-wide member reads every one, a site collaborator the
 * ones placed on their site — and written by no client at all: the save and
 * the per-site pause are server routes.
 */
describe('org automations are read by placement and written by no client (AGL-3302)', () => {
  const OTHER_HOST = 'host-other'
  const automation = (visibleTo) => ({
    name: 'Welcome every lead',
    trigger: { event: 'formSubmission', conditions: null, combinator: null },
    steps: [{ type: 'sendEmail', subject: 'Welcome', body: 'Thanks' }],
    enabled: true,
    visibleTo,
    pausedHostIds: [],
    deletedAt: null,
  })
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'orgs', ORG, 'automations', 'a-org'), automation(['org']))
      await setDoc(
        doc(db, 'orgs', ORG, 'automations', 'a-mine'),
        automation([`host:${HOST}`]),
      )
      await setDoc(
        doc(db, 'orgs', ORG, 'automations', 'a-theirs'),
        automation([`host:${OTHER_HOST}`]),
      )
    })
  })

  it('an org-wide member lists every one — the org hub’s read', async () => {
    const db = authed(OWNER)
    await mustAllow(
      'the org hub listing its live automations',
      getDocs(
        query(
          collection(db, 'orgs', ORG, 'automations'),
          where('deletedAt', '==', null),
        ),
      ),
    )
    await assertSucceeds(getDoc(doc(db, 'orgs', ORG, 'automations', 'a-theirs')))
    // An org-wide VIEWER reads them too: reading is not managing.
    await assertSucceeds(
      getDoc(doc(authed(VIEWER), 'orgs', ORG, 'automations', 'a-theirs')),
    )
  })

  it('a site collaborator reads the ones placed on their site, not a sibling’s', async () => {
    const db = authed(EDITOR)
    await assertSucceeds(getDoc(doc(db, 'orgs', ORG, 'automations', 'a-org')))
    await assertSucceeds(getDoc(doc(db, 'orgs', ORG, 'automations', 'a-mine')))
    await mustDeny(
      'a collaborator reading a sibling site’s org automation',
      getDoc(doc(db, 'orgs', ORG, 'automations', 'a-theirs')),
    )
    // The site hub's panel: live, and placed on this site.
    await mustAllow(
      'the site hub listing the org automations that run on it',
      getDocs(
        query(
          collection(db, 'orgs', ORG, 'automations'),
          where('deletedAt', '==', null),
          where('visibleTo', 'array-contains-any', ['org', `host:${HOST}`]),
        ),
      ),
    )
    await mustDeny(
      'a collaborator listing every org automation unfiltered',
      getDocs(collection(db, 'orgs', ORG, 'automations')),
    )
    await mustDeny(
      'a collaborator listing a sibling site’s org automations',
      getDocs(
        query(
          collection(db, 'orgs', ORG, 'automations'),
          where('visibleTo', 'array-contains-any', [`host:${OTHER_HOST}`]),
        ),
      ),
    )
  })

  it('no client writes one — not the owner, not the site’s own editor', async () => {
    for (const uid of [OWNER, EDITOR]) {
      const db = authed(uid)
      await mustDeny(
        `creating an org automation as ${uid}`,
        setDoc(doc(db, 'orgs', ORG, 'automations', 'a-new'), automation(['org'])),
      )
      await mustDeny(
        `editing an org automation's steps as ${uid}`,
        updateDoc(doc(db, 'orgs', ORG, 'automations', 'a-org'), {
          steps: [{ type: 'webhookPost', webhookId: 'hook-1' }],
        }),
      )
      // The host level control is a server route: a client that could write
      // the pause list could pause somebody else's site.
      await mustDeny(
        `pausing an org automation client-direct as ${uid}`,
        updateDoc(doc(db, 'orgs', ORG, 'automations', 'a-org'), {
          pausedHostIds: arrayUnion(HOST),
        }),
      )
      await mustDeny(
        `deleting an org automation client-direct as ${uid}`,
        deleteDoc(doc(db, 'orgs', ORG, 'automations', 'a-mine')),
      )
    }
  })

  it('an outsider reads nothing', async () => {
    await mustDeny(
      'an outsider reading an every-site org automation',
      getDoc(doc(authed(OUTSIDER), 'orgs', ORG, 'automations', 'a-org')),
    )
    await mustDeny(
      'an anonymous caller reading an every-site org automation',
      getDoc(doc(anon(), 'orgs', ORG, 'automations', 'a-org')),
    )
  })
})

describe('scoped datasets, media and folders (AGL-1041/1042)', () => {
  const OTHER_HOST = 'host-other'
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'orgs', ORG, 'datasets', 'ds-org'), {
        name: 'Shared', visibleTo: ['org'],
      })
      await setDoc(doc(db, 'orgs', ORG, 'datasets', 'ds-mine'), {
        name: 'Mine', visibleTo: [`host:${HOST}`],
      })
      await setDoc(doc(db, 'orgs', ORG, 'datasets', 'ds-theirs'), {
        name: 'Internal', visibleTo: [`host:${OTHER_HOST}`],
      })
      await setDoc(doc(db, 'orgs', ORG, 'datasets', 'ds-legacy'), {
        name: 'Unstamped',
      })
      for (const id of ['ds-org', 'ds-mine', 'ds-theirs']) {
        await setDoc(doc(db, 'orgs', ORG, 'datasets', id, 'records', 'r1'), {
          values: { a: '1' },
        })
      }
      // `createdAt` matters: the grid sorts by it, and a list query with
      // no MATCHING candidates is allowed vacuously — which is how an
      // earlier version of the ordered-list test below passed while the
      // real page was denied. Every fixture doc must be a candidate.
      await setDoc(doc(db, 'orgs', ORG, 'media', 'me-theirs'), {
        url: 'u', visibleTo: [`host:${OTHER_HOST}`], createdAt: new Date(),
      })
      await setDoc(doc(db, 'orgs', ORG, 'media', 'me-org'), {
        url: 'u', visibleTo: ['org'], createdAt: new Date(),
      })
      await setDoc(doc(db, 'orgs', ORG, 'mediaFolders', 'f-theirs'), {
        name: 'Internal', visibleTo: [`host:${OTHER_HOST}`],
      })
    })
  })

  it('a collaborator reads org-wide and their OWN site data, not another site\'s', async () => {
    const db = authed(EDITOR)
    await assertSucceeds(getDoc(doc(db, 'orgs', ORG, 'datasets', 'ds-org')))
    await assertSucceeds(getDoc(doc(db, 'orgs', ORG, 'datasets', 'ds-mine')))
    await assertFails(getDoc(doc(db, 'orgs', ORG, 'datasets', 'ds-theirs')))
  })

  it('a collaborator runs the records table’s query on their own site’s dataset, and not another’s (AGL-3321)', async () => {
    // The one query the records table issues: `filterValues` equalities and
    // one `filterKeys` clause under the document-id order. The rule reads the
    // PARENT dataset's scope, so the clauses neither widen nor narrow it.
    const recordsQuery = (datasetId) =>
      query(
        collection(authed(EDITOR), 'orgs', ORG, 'datasets', datasetId, 'records'),
        where('filterValues.status', '==', 'open'),
        where('filterKeys', 'array-contains', 's:ope'),
        orderBy(documentId()),
      )
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'orgs', ORG, 'datasets', 'ds-mine', 'records', 'r2'), {
        values: { status: 'open' },
        filterValues: { status: 'open' },
        filterKeys: ['f:status=open', 's:o', 's:op', 's:ope', 's:open'],
      })
    })
    const snapshot = await assertSucceeds(getDocs(recordsQuery('ds-mine')))
    assert.deepEqual(snapshot.docs.map((entry) => entry.id), ['r2'])
    await assertFails(getDocs(recordsQuery('ds-theirs')))
  })

  it('a doc with NO visibleTo is DENIED — fail closed (AGL-1047)', async () => {
    // Reversed deliberately. Allowing unstamped docs through required an
    // `'visibleTo' in resource.data` check, and that check made the rule
    // unprovable per-document for LIST queries — Firestore then admitted an
    // UNFILTERED list of the whole collection, restricted docs included.
    // The backfill has run and every writer stamps the field, so an absent
    // `visibleTo` is a bug, and denying it is both correct and what keeps
    // the list contract below working.
    await assertFails(
      getDoc(doc(authed(EDITOR), 'orgs', ORG, 'datasets', 'ds-legacy')),
    )
    // An org-wide member still reads it — they short-circuit before the
    // field is consulted, so one unstamped doc cannot lock an owner out.
    await assertSucceeds(
      getDoc(doc(authed(OWNER), 'orgs', ORG, 'datasets', 'ds-legacy')),
    )
  })

  it('an org-wide member still reads everything the org owns', async () => {
    await assertSucceeds(getDoc(doc(authed(OWNER), 'orgs', ORG, 'datasets', 'ds-theirs')))
    await assertSucceeds(getDoc(doc(authed(VIEWER), 'orgs', ORG, 'datasets', 'ds-theirs')))
    await assertSucceeds(getDoc(doc(authed(OWNER), 'orgs', ORG, 'media', 'me-theirs')))
  })

  it('records inherit their dataset\'s scope', async () => {
    const db = authed(EDITOR)
    await assertSucceeds(getDoc(doc(db, 'orgs', ORG, 'datasets', 'ds-org', 'records', 'r1')))
    await assertSucceeds(getDoc(doc(db, 'orgs', ORG, 'datasets', 'ds-mine', 'records', 'r1')))
    await assertFails(getDoc(doc(db, 'orgs', ORG, 'datasets', 'ds-theirs', 'records', 'r1')))
  })

  it('a collaborator cannot WRITE another site\'s dataset or its records', async () => {
    const db = authed(EDITOR)
    await assertFails(
      updateDoc(doc(db, 'orgs', ORG, 'datasets', 'ds-theirs'), { name: 'Taken' }),
    )
    await assertFails(
      updateDoc(doc(db, 'orgs', ORG, 'datasets', 'ds-theirs', 'records', 'r1'), {
        values: { a: '2' },
      }),
    )
    await assertFails(
      deleteDoc(doc(db, 'orgs', ORG, 'datasets', 'ds-theirs', 'records', 'r1')),
    )
  })

  it('a scoped member cannot CHANGE who a resource is shared with', async () => {
    const db = authed(EDITOR)
    // Widening their own site's dataset to the whole org...
    await assertFails(
      updateDoc(doc(db, 'orgs', ORG, 'datasets', 'ds-mine'), { visibleTo: ['org'] }),
    )
    // ...or narrowing an org-wide one to just their site, taking it from
    // everyone else. Both are the org's call.
    await assertFails(
      updateDoc(doc(db, 'orgs', ORG, 'datasets', 'ds-org'), {
        visibleTo: [`host:${HOST}`],
      }),
    )
    // Editing CONTENT on something they can see is still fine.
    await assertSucceeds(
      updateDoc(doc(db, 'orgs', ORG, 'datasets', 'ds-mine'), { name: 'Renamed' }),
    )
  })

  it('an org-wide member CAN change the scope', async () => {
    await assertSucceeds(
      updateDoc(doc(authed(OWNER), 'orgs', ORG, 'datasets', 'ds-mine'), {
        visibleTo: ['org'],
      }),
    )
  })

  it('media and folders follow the same rules', async () => {
    const db = authed(EDITOR)
    await assertFails(getDoc(doc(db, 'orgs', ORG, 'media', 'me-theirs')))
    await assertFails(getDoc(doc(db, 'orgs', ORG, 'mediaFolders', 'f-theirs')))
    await assertFails(
      updateDoc(doc(db, 'orgs', ORG, 'media', 'me-theirs'), { alt: 'x' }),
    )
    await assertFails(
      deleteDoc(doc(db, 'orgs', ORG, 'mediaFolders', 'f-theirs')),
    )
  })

  // LIST queries, which every console page issues and no test covered
  // before. Rules evaluate per DOCUMENT on a list and Firestore fails the
  // WHOLE query if any candidate would fail — so an unfiltered list does
  // not come back filtered, it comes back denied. This is the contract
  // AGL-1044/1045's client queries are written against; if it breaks, the
  // Data and Media pages error rather than showing less.
  it('a scoped list is DENIED without the filter and ALLOWED with it', async () => {
    const db = authed(EDITOR)
    const datasets = collection(db, 'orgs', ORG, 'datasets')
    await assertFails(getDocs(datasets))
    await assertSucceeds(
      getDocs(
        query(
          datasets,
          where('visibleTo', 'array-contains-any', ['org', `host:${HOST}`]),
        ),
      ),
    )
  })

  // The case nothing covered: an ORG-WIDE member listing UNFILTERED, which
  // is what the console actually sends for an owner (they get no filter by
  // design — adding one would cost a composite index and hide any doc the
  // backfill missed). AGL-1047 removed the missing-field escape hatch on
  // the strength of "an org-wide member short-circuits before `visibleTo`
  // is consulted"; this asserts that claim instead of assuming it.
  it('an OWNER lists unfiltered — datasets, media and folders', async () => {
    const db = authed(OWNER)
    await assertSucceeds(getDocs(collection(db, 'orgs', ORG, 'datasets')))
    await assertSucceeds(getDocs(collection(db, 'orgs', ORG, 'media')))
    await assertSucceeds(getDocs(collection(db, 'orgs', ORG, 'mediaFolders')))
  })

  it('an OWNER lists media the way the grid actually queries it', async () => {
    // The console sends orderBy + limit, not a bare collection read. The
    // plain case above passed while the real Media page was denied in
    // production, so the shape is asserted verbatim rather than
    // approximated.
    await assertSucceeds(
      getDocs(
        query(
          collection(authed(OWNER), 'orgs', ORG, 'media'),
          orderBy('createdAt', 'desc'),
          limit(24),
        ),
      ),
    )
  })

  it('an allHosts VIEWER lists unfiltered too', async () => {
    // `allHosts` without owner/admin is the other org-wide shape, and it
    // reaches `isOrgWideMember()` by a different branch.
    const db = authed(VIEWER)
    await assertSucceeds(getDocs(collection(db, 'orgs', ORG, 'datasets')))
    await assertSucceeds(getDocs(collection(db, 'orgs', ORG, 'media')))
  })

  it('one UNSTAMPED doc cannot lock an org-wide member out of the list', async () => {
    // `ds-legacy` carries no `visibleTo`. For a scoped member that is a
    // fail-closed miss (asserted above). For an owner it must not deny the
    // whole query — the failure mode would be an empty Data page for the
    // person who owns the org.
    await assertSucceeds(
      getDocs(collection(authed(OWNER), 'orgs', ORG, 'datasets')),
    )
  })

  it('the filtered list returns exactly what the member may see', async () => {
    const snapshot = await getDocs(
      query(
        collection(authed(EDITOR), 'orgs', ORG, 'datasets'),
        where('visibleTo', 'array-contains-any', ['org', `host:${HOST}`]),
      ),
    )
    const ids = snapshot.docs.map((entry) => entry.id).sort()
    // ds-legacy carries no `visibleTo`, so array-contains-any cannot match
    // it — the reason the AGL-1040 backfill had to run BEFORE these rules.
    assert.deepEqual(ids, ['ds-mine', 'ds-org'])
  })

  it('a member cannot widen the filter to another site', async () => {
    // Asking for a site they were never granted must not succeed just
    // because the query is well-formed.
    await assertFails(
      getDocs(
        query(
          collection(authed(EDITOR), 'orgs', ORG, 'datasets'),
          where('visibleTo', 'array-contains-any', [`host:${OTHER_HOST}`]),
        ),
      ),
    )
  })

  it('an org-wide member lists everything, unfiltered', async () => {
    const snapshot = await getDocs(collection(authed(OWNER), 'orgs', ORG, 'datasets'))
    assert.ok(snapshot.docs.length >= 4)
  })

  it('media and folder lists follow the same contract', async () => {
    const db = authed(EDITOR)
    await assertFails(getDocs(collection(db, 'orgs', ORG, 'media')))
    await assertSucceeds(
      getDocs(
        query(
          collection(db, 'orgs', ORG, 'media'),
          where('visibleTo', 'array-contains-any', ['org', `host:${HOST}`]),
        ),
      ),
    )
  })

  /**
   * The media library's served filters and search, as each reader's query
   * actually runs (AGL-3327). Every fixture below carries the keys the query
   * asks for, because a list no document can match is allowed vacuously and
   * would prove nothing.
   */
  it('the media library filters and searches the way the rules can prove (AGL-3327)', async () => {
    const at = new Date('2026-09-20T12:00:00Z')
    const keys = (visibleTo) => ({
      url: 'u', createdAt: at, sizeBytes: 1000, folderId: null, visibleTo,
      kind: 'image', hasAlt: false, orientation: 'landscape',
      nameLower: 'hero.png', nameTokens: ['h', 'he', 'her', 'hero', 'p', 'pn', 'png'],
      // What a search folded into the scope clause would need stamped.
      scopedNameTokens: visibleTo.map((scope) => `${scope}~hero`),
    })
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'orgs', ORG, 'media', 'me-hero-mine'), keys([`host:${HOST}`]))
      await setDoc(doc(db, 'orgs', ORG, 'media', 'me-hero-theirs'), keys([`host:${OTHER_HOST}`]))
      await setDoc(doc(db, 'hosts', HOST, 'media', 'site-hero'), keys([]))
    })
    const scope = where('visibleTo', 'array-contains-any', ['org', `host:${HOST}`])
    const orgMedia = (uid) => collection(authed(uid), 'orgs', ORG, 'media')

    // A collaborator's filters: every equality and one range beside the
    // scope clause, and only their own site's file comes back.
    const filtered = await getDocs(
      query(
        orgMedia(EDITOR),
        scope,
        where('folderId', '==', null),
        where('kind', '==', 'image'),
        where('hasAlt', '==', false),
        where('orientation', 'in', ['landscape', 'square']),
        where('createdAt', '>=', new Date('2026-09-01T00:00:00Z')),
        orderBy('createdAt', 'desc'),
        limit(60),
      ),
    ).catch((error) => assert.fail(`a collaborator's filtered media list was denied: ${error}`))
    assert.deepEqual(filtered.docs.map((snapshot) => snapshot.id), ['me-hero-mine'])

    // A collaborator's search: a name range beside the scope clause.
    await mustAllow(
      "a collaborator's media search, as a name range beside the scope",
      getDocs(
        query(
          orgMedia(EDITOR),
          scope,
          where('nameLower', '>=', 'her'),
          where('nameLower', '<=', 'her\uf8ff'),
          orderBy('nameLower', 'asc'),
          limit(60),
        ),
      ),
    )
    // Why it is not the folded search: a query on the scoped tokens says
    // nothing about `visibleTo`, which is what the rules read.
    await mustDeny(
      "a collaborator's media search folded into scoped tokens",
      getDocs(
        query(
          orgMedia(EDITOR),
          where('scopedNameTokens', 'array-contains-any', ['org~hero', `host:${HOST}~hero`]),
          orderBy('createdAt', 'desc'),
          limit(60),
        ),
      ),
    )
    await mustDeny(
      "a collaborator's token search without the scope clause",
      getDocs(query(orgMedia(EDITOR), where('nameTokens', 'array-contains', 'hero'), limit(60))),
    )

    // An org-wide member searches by word, with any filter beside it.
    for (const uid of [OWNER, VIEWER]) {
      await mustAllow(
        `an org-wide member's media search (${uid})`,
        getDocs(
          query(
            orgMedia(uid),
            where('nameTokens', 'array-contains', 'hero'),
            where('kind', '==', 'image'),
            where('uploadedBy', 'in', ['u1', 'u2']),
            orderBy('createdAt', 'desc'),
            limit(60),
          ),
        ),
      )
    }

    // A site's own library carries no scope clause: its members search it.
    await mustAllow(
      "a site member's search of the site library",
      getDocs(
        query(
          collection(authed(EDITOR), 'hosts', HOST, 'media'),
          where('nameTokens', 'array-contains', 'hero'),
          where('orientation', '==', 'landscape'),
          orderBy('createdAt', 'desc'),
          limit(60),
        ),
      ),
    )
  })

  it('a collaborator cannot CREATE a folder scoped to a site they lack', async () => {
    const db = authed(EDITOR)
    await assertFails(
      setDoc(doc(db, 'orgs', ORG, 'mediaFolders', 'f-new'), {
        name: 'Sneaky', visibleTo: [`host:${OTHER_HOST}`],
      }),
    )
    await assertSucceeds(
      setDoc(doc(db, 'orgs', ORG, 'mediaFolders', 'f-ok'), {
        name: 'Mine', visibleTo: [`host:${HOST}`],
      }),
    )
  })
})

describe('staff RBAC on org billing keys (AGL-206/238)', () => {
  // AGL-2131. `staffRole()` defaulted to 'super' here long after AGL-495 made
  // every /api/admin/* route default to 'support', so ONE claim-less staff
  // token was simultaneously super at the rules layer and support at the
  // handlers. This pins the default at the least privilege, and it is the
  // assertion that fails against `token.get('staffRole', 'super')`.
  it('a staff token with NO staffRole gets support, not super', async () => {
    const rolelessDb = authed(STAFF, { staff: true })
    const superDb = authed(STAFF, { staff: true, staffRole: 'super' })
    // The negative control's twin: the same write, under an EXPLICIT super
    // role, must still succeed — otherwise this case would also pass against
    // rules that denied staff everything.
    await assertSucceeds(
      updateDoc(doc(superDb, 'orgs', ORG), { enabledPlugins: ['paid'] }),
    )
    await mustDeny(
      'a role-less staff token taking the super branch on orgs/{orgId}',
      updateDoc(doc(rolelessDb, 'orgs', ORG), { enabledPlugins: ['paid'] }),
    )
    // And it does not fall through to the billing branch either: `name` is
    // the key that branch may still write, and support may not.
    await mustDeny(
      'a role-less staff token taking the billing branch on orgs/{orgId}',
      updateDoc(doc(rolelessDb, 'orgs', ORG), { name: 'Roleless Rename' }),
    )
    // Plain `isStaff()` surfaces are UNAFFECTED — the role only ever gated
    // the org doc, and a claim-less account must keep its read access or the
    // migration this default was protecting turns into a lockout.
    await assertSucceeds(getDoc(doc(rolelessDb, 'orgs', ORG)))
  })

  it('the billing-staff branch is alive but cannot smuggle a suspension or slug', async () => {
    const billingStaffDb = authed(STAFF, { staff: true, staffRole: 'billing' })
    // This used to write `plan` — the role's whole purpose, and the natural
    // proof that the branch exists at all. AGL-1795 denied `plan`/
    // `entitlements`/`releaseFlags` to every client once /api/admin/org-override
    // became their only writer, which empties this branch of that purpose. The
    // branch is still real, so the control moves to a key it may still write
    // rather than being dropped: a branch nobody proves is alive is a branch
    // that can be deleted by accident.
    await assertSucceeds(
      updateDoc(doc(billingStaffDb, 'orgs', ORG), { name: 'Acme Billing' }),
    )
    await mustDeny(
      'billing staff writing orgs/{orgId}.plan from the client (AGL-1795)',
      updateDoc(doc(billingStaffDb, 'orgs', ORG), { plan: 'enterprise' }),
    )
    await assertFails(
      updateDoc(doc(billingStaffDb, 'orgs', ORG), {
        suspendedAt: new Date(),
      }),
    )
    await assertFails(
      updateDoc(doc(billingStaffDb, 'orgs', ORG), { slug: 'stolen' }),
    )
    // Since AGL-1517 the suspended* family is Admin-SDK-only for EVERY
    // client — the super token that used to be this test's positive control
    // is now denied too (the flag without the fan-out is the AGL-1505 bug).
    const superStaffDb = authed(STAFF, { staff: true, staffRole: 'super' })
    await mustDeny(
      'super staff writing orgs/{orgId}.suspendedAt from the client',
      updateDoc(doc(superStaffDb, 'orgs', ORG), { suspendedAt: new Date() }),
    )
  })

  it('support staff reads orgs but cannot write them at all', async () => {
    const supportStaffDb = authed(STAFF, { staff: true, staffRole: 'support' })
    await assertSucceeds(getDoc(doc(supportStaffDb, 'orgs', ORG)))
    await mustDeny(
      'support staff writing orgs/{orgId}.plan',
      updateDoc(doc(supportStaffDb, 'orgs', ORG), { plan: 'enterprise' }),
    )
    // `plan` alone stopped isolating the ROLE when AGL-1795 denied it to every
    // client: that case now passes for a support token, a billing token and a
    // super token alike. What still separates support from billing is a key
    // billing may write — so the read-only claim is made with one of those.
    await mustDeny(
      'support staff renaming the org, which billing staff may do',
      updateDoc(doc(supportStaffDb, 'orgs', ORG), { name: 'Support Rename' }),
    )
  })
})

// Pre-release hardening: field-level guards added by the security audit
// (AGL-493/494/501/502/503/508). Each proves the guard denies the abusive
// write/read while leaving the legitimate one intact.
describe('pre-release hardening guards', () => {
  const LISTING = 'listing-1'
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      // Publisher profile owned by OWNER (H3, M6 seed).
      await setDoc(doc(db, 'profiles', OWNER), {
        handle: 'owner-pub', displayName: 'Owner',
      })
      // Secret-/PII-bearing host subcollections (M5).
      await setDoc(doc(db, 'hosts', HOST, 'webhooks', 'wh1'), {
        url: 'https://hook.example', secret: 'sh',
      })
      await setDoc(doc(db, 'hosts', HOST, 'orders', 'o1'), {
        total: 100, email: 'buyer@x.z',
      })
      // Host plugin install pin (M11).
      await setDoc(doc(db, 'hosts', HOST, 'installs', 'p1'), {
        version: '1.0.0', sha256: 'abc',
      })
      // Marketplace listing with server-managed fields (M6). `profileId` holds
      // the publishing ORG since AGL-652 — the fixture used to carry a uid,
      // which no publish path has produced since, so the ownership rule was
      // being exercised against a shape that no longer exists.
      await setDoc(doc(db, 'marketplaceListings', LISTING), {
        profileId: ORG, name: 'Plugin', installCount: 5, priceUsd: 10,
      })
      // Org publisher profile (AGL-652) — created server-side, so the rules
      // tests seed it rather than creating it through a client write.
      await setDoc(doc(db, 'publisherProfiles', ORG), {
        handle: 'seeded-handle', displayName: 'Acme Labs',
      })
    })
  })

  it('editors/admins cannot rewrite host identity keys; staff can (AGL-493)', async () => {
    await assertFails(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), { memberRoles: { [EDITOR]: 'admin' } }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'hosts', HOST), {
        memberRoles: { [OWNER]: 'admin', [OUTSIDER]: 'admin' },
      }),
    )
    await assertFails(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), { orgId: 'org-fake' }),
    )
    // Content updates still work; staff may still adjust the projection.
    await assertSucceeds(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), { displayName: 'Renamed' }),
    )
    await assertSucceeds(
      updateDoc(doc(authed(STAFF, { staff: true }), 'hosts', HOST), {
        memberRoles: { [OWNER]: 'admin' },
      }),
    )
  })

  it('profile owner cannot set Stripe payout fields; metadata is fine (AGL-494)', async () => {
    await assertSucceeds(
      setDoc(doc(authed(OWNER), 'profiles', OWNER), {
        handle: 'owner-pub', displayName: 'Owner', bio: 'hi',
      }),
    )
    await assertFails(
      setDoc(doc(authed(OWNER), 'profiles', OWNER), {
        handle: 'owner-pub', displayName: 'Owner', stripeChargesEnabled: true,
      }),
    )
    await assertFails(
      setDoc(doc(authed(OWNER), 'profiles', OWNER), {
        handle: 'owner-pub', displayName: 'Owner', stripeAccountId: 'acct_x',
      }),
    )
    // AGL-2471. `stripeAccountLivemode` is an INPUT to the sale gate: an owner
    // who could write it could assert their own test-mode account into live
    // readiness and rebuild the exact defect that shipped three unusable
    // storefronts. `stripePayoutsEnabled` was left writable when AGL-1547
    // added it — a seller could forge their own "payouts are enabled" banner.
    await assertFails(
      setDoc(doc(authed(OWNER), 'profiles', OWNER), {
        handle: 'owner-pub', displayName: 'Owner', stripeAccountLivemode: true,
      }),
    )
    await assertFails(
      setDoc(doc(authed(OWNER), 'profiles', OWNER), {
        handle: 'owner-pub', displayName: 'Owner', stripePayoutsEnabled: true,
      }),
    )
    // A brand-new profile likewise can't smuggle the payout fields in on create.
    await assertFails(
      setDoc(doc(authed(EDITOR), 'profiles', EDITOR), {
        handle: 'ed-pub', displayName: 'Ed', stripeAccountId: 'acct_y',
      }),
    )
    await assertSucceeds(
      setDoc(doc(authed(EDITOR), 'profiles', EDITOR), {
        handle: 'ed-pub', displayName: 'Ed',
      }),
    )
  })

  it('org admins cannot self-enable plugins; super staff can (AGL-501)', async () => {
    await assertFails(
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { enabledPlugins: ['paid'] }),
    )
    await assertFails(
      updateDoc(
        doc(authed(STAFF, { staff: true, staffRole: 'billing' }), 'orgs', ORG),
        { enabledPlugins: ['paid'] },
      ),
    )
    await assertSucceeds(
      updateDoc(
        doc(authed(STAFF, { staff: true, staffRole: 'super' }), 'orgs', ORG),
        { enabledPlugins: ['paid'] },
      ),
    )
  })

  it('webhook secrets and order PII are hidden from viewers (AGL-502)', async () => {
    await assertSucceeds(getDoc(doc(authed(EDITOR), 'hosts', HOST, 'webhooks', 'wh1')))
    await assertSucceeds(getDoc(doc(authed(OWNER), 'hosts', HOST, 'orders', 'o1')))
    await assertFails(getDoc(doc(authed(VIEWER), 'hosts', HOST, 'webhooks', 'wh1')))
    await assertFails(getDoc(doc(authed(VIEWER), 'hosts', HOST, 'orders', 'o1')))
    // A non-secret subcollection stays viewer-readable (catch-all unchanged).
    await assertSucceeds(getDoc(doc(authed(VIEWER), 'hosts', HOST, 'variables', 'var-1')))
  })

  /**
   * AGL-1467. `mediaTombstones` is the undo record for a deleted asset, and it
   * is the FIRST collection under a host that no client may read OR write.
   * Both halves matter and they fail differently:
   *
   * - **Read.** A tombstone holds the media document verbatim — alt text,
   *   description, tags, custom metadata, the `visibleTo` tokens that decided
   *   who could see the asset. Granting a read here would create, by accident,
   *   the browsable copy of deleted customer content that AGL-1443 is open on,
   *   and that the undo affordance was deliberately designed not to need.
   * - **Write.** A restore re-increments `counters/media` by the tombstone's
   *   own `sizeBytes` and writes its `media` payload back as a real document.
   *   So a writable tombstone is AGL-1367's storage meter reached one
   *   collection to the left (a negative `sizeBytes` lowers the wall and the
   *   metered invoice with it), plus a way to mint a media document carrying
   *   scope tokens the author was never granted. A DELETE is the third: it
   *   destroys the only route back to a file the author just deleted.
   *
   * Owner as well as editor, because this is a path question, not a role one.
   */
  it('media tombstones are invisible and unwritable to every client (AGL-1467)', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', HOST, 'mediaTombstones', 'm1'),
        { media: { fileName: 'a.png', visibleTo: ['org'] }, sizeBytes: 2048 },
      )
    })
    for (const uid of [EDITOR, OWNER, VIEWER]) {
      await assertFails(
        getDoc(doc(authed(uid), 'hosts', HOST, 'mediaTombstones', 'm1')),
      )
      await assertFails(
        setDoc(doc(authed(uid), 'hosts', HOST, 'mediaTombstones', 'forged'), {
          media: { fileName: 'forged.png', visibleTo: ['org'] },
          sizeBytes: -100_000_000,
        }),
      )
      await assertFails(
        updateDoc(doc(authed(uid), 'hosts', HOST, 'mediaTombstones', 'm1'), {
          sizeBytes: -100_000_000,
        }),
      )
      await assertFails(
        deleteDoc(doc(authed(uid), 'hosts', HOST, 'mediaTombstones', 'm1')),
      )
    }
  })

  /**
   * AGL-3533. `packageImports` is a site package import's record and its undo
   * snapshot: the content every item it replaced held before the import, and
   * the paths it wrote. Unreadable for the `mediaTombstones` reason — a copy of
   * overwritten content nobody may browse — and unwritable because an undo
   * writes the snapshot back with the Admin SDK. The import route is its only
   * reader and writer. Owner too: a path question, not a role one.
   */
  it('package import records are invisible and unwritable to every client (AGL-3533)', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'hosts', HOST, 'packageImports', 'i1'), {
        status: 'applied',
        snapshotPieces: 1,
      })
      await setDoc(doc(context.firestore(), 'hosts', HOST, 'packageImports', 'i1', 'snapshots', '0'), {
        n: 0,
        json: '{}',
      })
    })
    for (const uid of [EDITOR, OWNER, VIEWER]) {
      await assertFails(getDoc(doc(authed(uid), 'hosts', HOST, 'packageImports', 'i1')))
      await assertFails(getDoc(doc(authed(uid), 'hosts', HOST, 'packageImports', 'i1', 'snapshots', '0')))
      await assertFails(
        setDoc(doc(authed(uid), 'hosts', HOST, 'packageImports', 'i1', 'snapshots', '0'), {
          n: 0,
          json: '{"page/home":{"content":{"displayName":"Forged"}}}',
        }),
      )
      await assertFails(updateDoc(doc(authed(uid), 'hosts', HOST, 'packageImports', 'i1'), { status: 'applied' }))
      await assertFails(deleteDoc(doc(authed(uid), 'hosts', HOST, 'packageImports', 'i1')))
    }
  })

  /**
   * AGL-3605. Funnels: every member of the site READS the definitions (the
   * Funnels card lists them), and nobody writes them client-side — the save
   * route checks the plan, the admin-or-editor role and every step, and
   * switches the site's recording with it. A recorded visit and a cached
   * result are server-only both ways: a member gets counts from the results
   * route, never somebody's visit.
   */
  it('funnels are member-readable and route-written; visits and results are server-only (AGL-3605)', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'hosts', HOST, 'funnels', 'f1'), {
        name: 'Pricing to contact',
        steps: [{ type: 'page', key: '/home', match: 'exact' }, { type: 'order', key: '' }],
      })
      await setDoc(doc(db, 'hosts', HOST, 'funnelJourneys', 'abcdefghijklmnopqrstuv'), {
        steps: [{ t: 'page', k: '/home', at: 1 }],
      })
      await setDoc(doc(db, 'hosts', HOST, 'funnelResults', 'f1_1_2026-10-01_2026-10-06'), {
        funnelId: 'f1',
        result: { entered: 1 },
      })
    })
    for (const uid of [OWNER, EDITOR, AUTHOR, VIEWER]) {
      await assertSucceeds(getDoc(doc(authed(uid), 'hosts', HOST, 'funnels', 'f1')))
      await assertFails(setDoc(doc(authed(uid), 'hosts', HOST, 'funnels', 'forged'), { name: 'x', steps: [] }))
      await assertFails(updateDoc(doc(authed(uid), 'hosts', HOST, 'funnels', 'f1'), { name: 'Renamed' }))
      await assertFails(deleteDoc(doc(authed(uid), 'hosts', HOST, 'funnels', 'f1')))
      await assertFails(getDoc(doc(authed(uid), 'hosts', HOST, 'funnelJourneys', 'abcdefghijklmnopqrstuv')))
      await assertFails(
        setDoc(doc(authed(uid), 'hosts', HOST, 'funnelJourneys', 'abcdefghijklmnopqrstuv'), { steps: [] }),
      )
      await assertFails(getDoc(doc(authed(uid), 'hosts', HOST, 'funnelResults', 'f1_1_2026-10-01_2026-10-06')))
      await assertFails(
        setDoc(doc(authed(uid), 'hosts', HOST, 'funnelResults', 'forged'), { result: { entered: 999 } }),
      )
    }
    await assertFails(getDoc(doc(authed(OUTSIDER), 'hosts', HOST, 'funnels', 'f1')))
    await assertFails(getDoc(doc(anon(), 'hosts', HOST, 'funnels', 'f1')))
  })

  /**
   * The org library's tombstones, which are the ones that actually exist in
   * production today — the org DAM is where the 2026-08-13 pass ran. There is
   * no catch-all under `match /orgs/{orgId}`, so this is default-deny rather
   * than an exclusion list; asserting it is what stops somebody adding a
   * convenience block later without noticing what it re-grants.
   */
  it('org media tombstones are default-denied to members (AGL-1467)', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'orgs', ORG, 'mediaTombstones', 'm1'),
        { media: { fileName: 'a.png', visibleTo: ['org'] }, sizeBytes: 2048 },
      )
    })
    await assertFails(
      getDoc(doc(authed(OWNER), 'orgs', ORG, 'mediaTombstones', 'm1')),
    )
    await assertFails(
      setDoc(doc(authed(OWNER), 'orgs', ORG, 'mediaTombstones', 'forged'), {
        sizeBytes: -1,
      }),
    )
  })

  it('org publisher profiles are manager-written, payout keys server-only (AGL-652)', async () => {
    // Public read — buyers see who they install from.
    await assertSucceeds(getDoc(doc(anon(), 'publisherProfiles', ORG)))
    // Creates and handle writes are server-only: the handle must be claimed
    // transactionally, and a client read-then-write lets two orgs racing for
    // one handle both win (AGL-652).
    await assertFails(
      setDoc(doc(authed(OWNER), 'publisherProfiles', ORG), {
        handle: 'acme-labs',
        displayName: 'Acme Labs',
      }),
    )
    // Editors and viewers are members but not managers.
    await assertFails(
      setDoc(doc(authed(EDITOR), 'publisherProfiles', ORG), {
        handle: 'acme-labs',
        displayName: 'Acme Labs',
      }),
    )
    await assertFails(
      setDoc(doc(authed(VIEWER), 'publisherProfiles', ORG), {
        handle: 'acme-labs',
        displayName: 'Acme Labs',
      }),
    )
    // Another org's owner cannot publish as us.
    await assertFails(
      setDoc(doc(authed(OUTSIDER), 'publisherProfiles', ORG), {
        handle: 'stolen',
        displayName: 'Stolen',
      }),
    )
    // Payout keys decide who receives money — Connect route (Admin SDK) only.
    await assertFails(
      setDoc(doc(authed(OWNER), 'publisherProfiles', ORG), {
        handle: 'acme-labs',
        displayName: 'Acme Labs',
        stripeAccountId: 'acct_attacker',
      }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'publisherProfiles', ORG), {
        stripeChargesEnabled: true,
      }),
    )
    // AGL-2471: the field the marketplace sale gate compares against the
    // platform's Stripe mode. Writable by a publisher, it would let a
    // test-mode account sell.
    await assertFails(
      updateDoc(doc(authed(OWNER), 'publisherProfiles', ORG), {
        stripeAccountLivemode: true,
      }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'publisherProfiles', ORG), {
        stripePayoutsEnabled: true,
      }),
    )
    // The public name and bio are server-owned since AGL-3365: the save
    // route screens them for phishing and refuses a name that impersonates
    // a brand or the platform, and a direct write would skip both.
    await assertFails(
      updateDoc(doc(authed(OWNER), 'publisherProfiles', ORG), {
        displayName: 'Aglyn Official Plugins',
      }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'publisherProfiles', ORG), {
        bio: 'We make things.',
      }),
    )
    // Nor may a publisher set its own payout hold (AGL-3365).
    await assertFails(
      updateDoc(doc(authed(OWNER), 'publisherProfiles', ORG), {
        payoutDelayDays: 0,
      }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'publisherProfiles', ORG), {
        handle: 'stolen-handle',
      }),
    )
    // The publisher agreement is server-owned too (AGL-1077). An acceptance
    // the accepting party can write itself is not evidence of anything —
    // and this is the field `publish-plugin` refuses on, so a forgeable one
    // would make the whole gate decorative.
    await assertFails(
      updateDoc(doc(authed(OWNER), 'publisherProfiles', ORG), {
        publisherAgreement: {
          version: '2026-07-28.1',
          acceptedBy: OWNER,
          acceptedAt: new Date(),
        },
      }),
    )
    // Malformed handles are rejected.
    await assertFails(
      setDoc(doc(authed(OWNER), 'publisherProfiles', ORG), {
        handle: 'No Spaces',
        displayName: 'Acme Labs',
      }),
    )
  })

  it('publisher handle reservations are readable but never client-written (AGL-652)', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'publisherHandles', 'acme-labs')))
    // Client-writable reservations would race — last writer would take
    // another publisher's marketplace URL.
    await assertFails(
      setDoc(doc(authed(OWNER), 'publisherHandles', 'acme-labs'), { orgId: ORG }),
    )
    await assertFails(
      setDoc(doc(authed(OUTSIDER), 'publisherHandles', 'acme-labs'), {
        orgId: OTHER_ORG,
      }),
    )
  })

  it('listing owner cannot tamper server-managed fields (AGL-503)', async () => {
    // Unpublishing, renaming and going private go through the publish API
    // since AGL-3321, which re-derives what the marketplace lists query by.
    for (const field of [
      { deletedAt: new Date() },
      { displayName: 'Plugin v2' },
      { visibility: 'public' },
    ]) {
      await assertFails(
        updateDoc(doc(authed(OWNER), 'marketplaceListings', LISTING), field),
      )
    }
    // The derived fields themselves (AGL-3321): `browseAudience` decides who
    // browse shows a listing to, so a publisher who could write it could put
    // an unreviewed plugin on the public shelf.
    for (const field of [
      { browseAudience: ['*'] },
      { browseTokens: ['*~plug'] },
      { nameTokens: ['p'] },
      { nameLower: 'plugin' },
      { nameReversed: 'nigulp' },
      { takenDown: false },
      // A locked publisher cannot put itself back in browse (AGL-3365).
      { workspaceLockedAt: null },
      // A site starter's picker order, facets and source key (AGL-4049).
      { official: true },
      { starterKind: 'restaurant' },
      { starterBase: 'bootstrap' },
      { starterFonts: 'oswald' },
      { starterPages: 1 },
      { starterMode: 'ai' },
      { sourceStarterHostId: 'another-site' },
    ]) {
      await assertFails(
        updateDoc(doc(authed(OWNER), 'marketplaceListings', LISTING), field),
      )
    }
    await assertFails(
      updateDoc(doc(authed(OWNER), 'marketplaceListings', LISTING), { installCount: 9999 }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'marketplaceListings', LISTING), { priceUsd: 0 }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'marketplaceListings', LISTING), { profileId: OUTSIDER }),
    )
    // The review verdict is staff-owned (AGL-651). It decides the trust badge
    // AND whether a plugin is publicly browsable, so an owner able to write it
    // could self-promote to 'verified' and bypass staff review entirely.
    await assertFails(
      updateDoc(doc(authed(OWNER), 'marketplaceListings', LISTING), {
        reviewStatus: 'verified',
      }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'marketplaceListings', LISTING), {
        reviewStatus: 'listed',
      }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'marketplaceListings', LISTING), {
        reviewedBy: OWNER,
        reviewedAt: new Date(),
      }),
    )
    // AGL-1364: denying `reviewStatus` was not enough, because the gate that
    // reads it only applies to PLUGINS — `isListingBrowsable` returns true
    // outright for any other artifact type. A publisher sitting at
    // 'submitted' or 'rejected' could therefore become browsable by
    // relabelling the artifact instead of the verdict. All three
    // discriminators are denied, because `listingArtifactType` falls back
    // through them in turn.
    for (const relabel of [
      { artifactType: 'component' },
      { kind: 'template' },
      { type: 'component' },
    ]) {
      await assertFails(
        updateDoc(doc(authed(OWNER), 'marketplaceListings', LISTING), relabel),
      )
    }
    // The verification ask is server-owned (AGL-1217): the staff queue is
    // built by filtering `state == 'pending'`.
    await assertFails(
      updateDoc(doc(authed(OWNER), 'marketplaceListings', LISTING), {
        verificationRequest: { state: 'pending', requestedAt: new Date() },
      }),
    )
    // `latestApprovedVersion` is the offer for plugins; `latestVersion` is
    // the offer for everything else, and only one of them was denied.
    await assertFails(
      updateDoc(doc(authed(OWNER), 'marketplaceListings', LISTING), {
        latestVersion: 99,
      }),
    )
    // The rest of the type's "Server-managed" banner.
    for (const field of [
      { publisherOrgId: OUTSIDER },
      { sourceComponentId: 'cmp-x' },
      { sourceHostId: 'host-x' },
      { versionHistory: [{ version: 99 }] },
      { screenCount: 99 },
      { previewImageUrl: 'https://x.z/p.png' },
      { createdAt: new Date() },
      { updatedAt: new Date() },
    ]) {
      await assertFails(
        updateDoc(doc(authed(OWNER), 'marketplaceListings', LISTING), field),
      )
    }
    // Shelf placement and the manifest id are no longer owner-writable
    // (AGL-4105): every publisher save agrees to the Marketplace Publisher
    // Agreement, which only a route can refuse and record, so they go
    // through `update-listing` and the publish route like everything else.
    // The copy a buyer reads is written through the API since AGL-3365.
    for (const field of [
      { categories: ['forms'] },
      { category: 'forms' },
      { pluginId: 'acme.other' },
    ]) {
      await assertFails(
        updateDoc(doc(authed(OWNER), 'marketplaceListings', LISTING), field),
      )
    }
    await assertFails(
      updateDoc(doc(authed(OWNER), 'marketplaceListings', LISTING), {
        description: 'Plugin v2', readme: '# Docs', license: 'MIT',
      }),
    )
    // Non-owners still can't touch someone else's listing.
    await assertFails(
      updateDoc(doc(authed(EDITOR), 'marketplaceListings', LISTING), { categories: ['mine'] }),
    )
    // Staff still moderate (the control).
    await assertSucceeds(
      updateDoc(doc(authed(STAFF, { staff: true }), 'marketplaceListings', LISTING), {
        categories: ['forms'],
      }),
    )
  })

  it('a listing is taken down through the API, never a client delete (AGL-4105)', async () => {
    // Unpublishing is `set-published`, which carries the publisher agreement;
    // a client delete would be the one publisher change that skipped it.
    await assertFails(deleteDoc(doc(authed(OWNER), 'marketplaceListings', LISTING)))
    await assertFails(deleteDoc(doc(authed(EDITOR), 'marketplaceListings', LISTING)))
    await assertSucceeds(deleteDoc(doc(authed(STAFF, { staff: true }), 'marketplaceListings', LISTING)))
  })

  it('each agreement to the publisher agreement is server-only evidence (AGL-4105)', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'orgs', ORG, 'publisherAgreementAcceptances', 'a1'),
        { version: 'v', orgId: ORG, uid: OWNER, action: 'update-listing' },
      )
    })
    const path = ['orgs', ORG, 'publisherAgreementAcceptances']
    for (const who of [OWNER, EDITOR, OUTSIDER]) {
      await assertFails(getDoc(doc(authed(who), ...path, 'a1')))
      await assertFails(setDoc(doc(authed(who), ...path, 'a2'), { version: 'v', uid: who }))
      await assertFails(updateDoc(doc(authed(who), ...path, 'a1'), { uid: who }))
      await assertFails(deleteDoc(doc(authed(who), ...path, 'a1')))
    }
  })

  it('host install pins are create/update API-only but client-deletable (AGL-508)', async () => {
    await assertFails(
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'installs', 'p2'), { version: '2.0.0' }),
    )
    await assertFails(
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'installs', 'p1'), { version: '9.0.0' }),
    )
    // Uninstall (delete) stays a client action for editors/admins.
    await assertSucceeds(
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'installs', 'p1')),
    )
  })
})

/**
 * Clickwrap acceptance records (AGL-1497/1508). `users/{uid}/legalAcceptances/
 * {version}` is live in production (ruleset 057b9db9) with owner-read and
 * `write: if false`, and until this block nothing asserted either half. The
 * collection's entire value is evidentiary: *what did this user accept, and
 * can we prove the record was not forged, back-dated, amended or deleted from
 * a client*. So the writes denied here include the OWNER — the person the
 * evidence is about is exactly who must not hold the pen — and a
 * staff-claimed token, because the only legitimate writer is the Admin SDK
 * signup path, which rules never applied to.
 */
describe('legal acceptance records are owner-read, never client-written (AGL-1508)', () => {
  const VERSION = '2026-07-28.1'
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'users', OWNER, 'legalAcceptances', VERSION),
        { version: VERSION, acceptedAtMs: 1753731600000, source: 'signup' },
      )
    })
  })

  it('the owner and staff read the record; another user and anon cannot', async () => {
    await mustAllow(
      'the owner reading their own acceptance',
      getDoc(doc(authed(OWNER), 'users', OWNER, 'legalAcceptances', VERSION)),
    )
    // The support surface lists a user's history; a list is evaluated
    // against the query, so this proves the rule is provable for LIST too.
    await mustAllow(
      'the owner listing their acceptance history',
      getDocs(collection(authed(OWNER), 'users', OWNER, 'legalAcceptances')),
    )
    await mustAllow(
      'staff reading an acceptance',
      getDoc(
        doc(authed(STAFF, { staff: true }), 'users', OWNER, 'legalAcceptances', VERSION),
      ),
    )
    await assertFails(
      getDoc(doc(authed(EDITOR), 'users', OWNER, 'legalAcceptances', VERSION)),
    )
    await assertFails(
      getDoc(doc(anon(), 'users', OWNER, 'legalAcceptances', VERSION)),
    )
  })

  it('no client creates, amends or deletes an acceptance — owner and staff included', async () => {
    // Forging: one more acceptance the user never made.
    await mustDeny(
      'the owner creating an acceptance for themselves',
      setDoc(doc(authed(OWNER), 'users', OWNER, 'legalAcceptances', '2026-08-13.1'), {
        version: '2026-08-13.1', acceptedAtMs: Date.now(), source: 'signup',
      }),
    )
    // Back-dating: the dispute the record exists to settle.
    await mustDeny(
      'the owner amending acceptedAtMs',
      updateDoc(doc(authed(OWNER), 'users', OWNER, 'legalAcceptances', VERSION), {
        acceptedAtMs: 1,
      }),
    )
    // Repudiating: "I never agreed to that version."
    await mustDeny(
      'the owner deleting their acceptance',
      deleteDoc(doc(authed(OWNER), 'users', OWNER, 'legalAcceptances', VERSION)),
    )
    // A staff-claimed CLIENT token is still a client. The Admin SDK signup
    // path is the only writer; a staff laptop with the console open is not it.
    const superStaffDb = authed(STAFF, { staff: true, staffRole: 'super' })
    await mustDeny(
      'super staff creating an acceptance',
      setDoc(doc(superStaffDb, 'users', OWNER, 'legalAcceptances', 'forged-v'), {
        version: 'forged-v', acceptedAtMs: Date.now(),
      }),
    )
    await mustDeny(
      'super staff amending an acceptance',
      updateDoc(doc(superStaffDb, 'users', OWNER, 'legalAcceptances', VERSION), {
        acceptedAtMs: 2,
      }),
    )
    await mustDeny(
      'super staff deleting an acceptance',
      deleteDoc(doc(superStaffDb, 'users', OWNER, 'legalAcceptances', VERSION)),
    )
    // The Admin SDK path still writes — the deny closes the client door only.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'users', OWNER, 'legalAcceptances', '2026-08-13.2'),
        { version: '2026-08-13.2', acceptedAtMs: Date.now(), source: 'signup' },
      )
    })
  })

  /**
   * The OR trap, asserted at the exact path. Sibling `match` blocks OR their
   * allows and the looser wins, and the loosest grant adjacent to this
   * subtree is the parent: `users/{userId}` is owner-WRITABLE (the account
   * page). This proves that grant stops at the document — the same owner
   * token writes the parent and is refused one level down, so a future
   * `match /users/{userId}/{document=**}` convenience block (or any sibling
   * re-granting the subtree) turns this red instead of shipping.
   */
  it('the parent user-doc write does not reach the acceptance (OR trap)', async () => {
    await mustAllow(
      'the owner writing their own user doc — the loosest adjacent grant',
      setDoc(doc(authed(OWNER), 'users', OWNER), { displayName: 'Z' }, { merge: true }),
    )
    await mustDeny(
      'the same owner token merge-setting the acceptance one level down',
      setDoc(
        doc(authed(OWNER), 'users', OWNER, 'legalAcceptances', VERSION),
        { acceptedAtMs: 3 },
        { merge: true },
      ),
    )
  })
})

/**
 * Where an account came from (AGL-3289). `users/{uid}.acquisition` and
 * `orgs/{orgId}.acquisition` are written once, by the platform, when the
 * account and its workspace are created — the Admin SDK paths rules never
 * apply to — and never by a client. The owner is refused in particular: the
 * record is ABOUT them, and a record its subject could restate would answer
 * "where did this person come from?" with whatever they chose to say. The
 * rest of the user document stays owner-writable, which is asserted too, so
 * the guard cannot be satisfied by closing the document.
 */
describe('acquisition is the platform\'s to write, never a client\'s (AGL-3289)', () => {
  const RECORD = { v: 1, source: 'g2.com', channel: 'referral', recordedAt: 1 }

  it('the owner still creates and edits their own user document', async () => {
    await mustAllow(
      'the owner creating their user doc without the field',
      setDoc(doc(authed(OWNER), 'users', OWNER), { firstName: 'Z' }, { merge: true }),
    )
    await mustAllow(
      'the owner editing another field',
      setDoc(doc(authed(OWNER), 'users', OWNER), { lastName: 'G' }, { merge: true }),
    )
  })

  it('the owner can neither create nor add the record', async () => {
    await mustDeny(
      'the owner creating their user doc WITH the field',
      setDoc(doc(authed(OWNER), 'users', OWNER), { firstName: 'Z', acquisition: RECORD }),
    )
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', OWNER), { firstName: 'Z' })
    })
    await mustDeny(
      'the owner merging the field onto an existing doc',
      setDoc(doc(authed(OWNER), 'users', OWNER), { acquisition: RECORD }, { merge: true }),
    )
  })

  it('once written, nobody on a client restates it — owner or staff', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', OWNER), { firstName: 'Z', acquisition: RECORD })
    })
    await mustDeny(
      'the owner rewriting it',
      setDoc(
        doc(authed(OWNER), 'users', OWNER),
        { acquisition: { ...RECORD, source: 'google' } },
        { merge: true },
      ),
    )
    await mustDeny(
      'staff rewriting it',
      setDoc(
        doc(authed(STAFF, { staff: true }), 'users', OWNER),
        { acquisition: { ...RECORD, source: 'google' } },
        { merge: true },
      ),
    )
    await mustAllow(
      'the owner editing another field beside it',
      setDoc(doc(authed(OWNER), 'users', OWNER), { firstName: 'Zach' }, { merge: true }),
    )
  })

  it('an org manager cannot write the workspace\'s copy', async () => {
    await mustDeny(
      'the owner setting the org record',
      setDoc(doc(authed(OWNER), 'orgs', ORG), { acquisition: RECORD }, { merge: true }),
    )
  })
})

/**
 * The ad audience opt-out (AGL-3780). `users/{uid}.adAudienceOptOut` keeps an
 * account out of the operator's own ad audiences, and is written only by the
 * audited staff manage route through the Admin SDK. A client that could clear
 * it — the owner, or staff from the browser — would put an opted-out account
 * back into the audiences with no audit row. The rest of the document stays
 * owner-writable.
 */
describe('the ad audience opt-out is the staff route\'s to write (AGL-3780)', () => {
  const OPT_OUT = { atMs: 1, by: STAFF }

  it('no client creates the document with it', async () => {
    await mustDeny(
      'the owner creating their user doc WITH the field',
      setDoc(doc(authed(OWNER), 'users', OWNER), { firstName: 'Z', adAudienceOptOut: OPT_OUT }),
    )
  })

  it('once written, neither the owner nor staff clears or rewrites it from a client', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', OWNER), { firstName: 'Z', adAudienceOptOut: OPT_OUT })
    })
    await mustDeny(
      'the owner clearing it',
      setDoc(doc(authed(OWNER), 'users', OWNER), { adAudienceOptOut: null }, { merge: true }),
    )
    await mustDeny(
      'staff rewriting it',
      setDoc(
        doc(authed(STAFF, { staff: true }), 'users', OWNER),
        { adAudienceOptOut: { atMs: 2, by: STAFF } },
        { merge: true },
      ),
    )
    await mustAllow(
      'the owner editing another field beside it',
      setDoc(doc(authed(OWNER), 'users', OWNER), { firstName: 'Zach' }, { merge: true }),
    )
  })
})

/**
 * The preferences a person keeps on their account (AGL-3943,
 * `libs/aglyn/src/lib/app-utils/account-preferences.ts`): pins capped at five
 * everywhere (Zach, 2026-10-18), and every other list or map the console and
 * the native apps keep there bounded. A list pinned before the cap may only
 * shrink, so its owner can still unpin and answer "Keep which 5?". An
 * ordinary edit beside an over-cap list still lands.
 */
describe('account preferences are bounded, pins at five (AGL-3943)', () => {
  const me = (db = authed(OWNER)) => doc(db, 'users', OWNER)
  const seed = (data) =>
    env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'users', OWNER), data)
    })
  const ids = (n) => Array.from({ length: n }, (_, i) => `org-${i + 1}`)
  const item = (i) => ({
    kind: 'page',
    id: `p${i}`,
    orgId: ORG,
    hostId: 'h1',
    label: 'Home',
    screen: 'site.pages',
    starredAtMs: 1,
  })

  it('lets the owner pin up to five and refuses a sixth', async () => {
    await mustAllow('creating with five pins', setDoc(me(), { pinnedOrgs: ids(5) }))
    await mustDeny(
      'a sixth pin by arrayUnion',
      setDoc(me(), { pinnedOrgs: arrayUnion('org-6') }, { merge: true }),
    )
    await mustDeny('a list of six', setDoc(me(), { pinnedOrgs: ids(6) }, { merge: true }))
    await mustAllow(
      'replacing one (still five)',
      setDoc(me(), { pinnedOrgs: ['org-9', ...ids(4)] }, { merge: true }),
    )
    await mustDeny('pins that are not a list', setDoc(me(), { pinnedOrgs: 'org-1' }, { merge: true }))
  })

  it('refuses creating the document with six pins', async () => {
    await mustDeny('creating with six pins', setDoc(me(), { pinnedOrgs: ids(6) }))
  })

  it('lets an over-cap list only shrink, and lands edits beside it', async () => {
    await seed({ pinnedOrgs: ids(7), firstName: 'Z' })
    await mustAllow(
      'unpinning one of seven',
      setDoc(me(), { pinnedOrgs: arrayRemove('org-7') }, { merge: true }),
    )
    await mustDeny(
      'pinning an eighth onto six',
      setDoc(me(), { pinnedOrgs: arrayUnion('org-8') }, { merge: true }),
    )
    await mustAllow('keeping five', setDoc(me(), { pinnedOrgs: ids(5) }, { merge: true }))
    await seed({ pinnedOrgs: ids(7), firstName: 'Z' })
    await mustAllow('editing another field beside seven pins', setDoc(me(), { firstName: 'Zach' }, { merge: true }))
  })

  it('bounds pinned sites at five hundred in all, none a workspace (AGL-4005, AGL-4165)', async () => {
    const pins = (n) => Array.from({ length: n }, (_, i) => ({ orgId: ORG, hostId: `h${i + 1}` }))
    await mustAllow('a hundred and one pinned sites in one workspace', setDoc(me(), { pinnedHosts: pins(101) }))
    await mustAllow('five hundred pinned sites', setDoc(me(), { pinnedHosts: pins(500) }))
    await mustDeny(
      'a five hundred and first by arrayUnion',
      setDoc(me(), { pinnedHosts: arrayUnion({ orgId: ORG, hostId: 'h501' }) }, { merge: true }),
    )
    await mustAllow(
      'unpinning one',
      setDoc(me(), { pinnedHosts: arrayRemove({ orgId: ORG, hostId: 'h500' }) }, { merge: true }),
    )
    await mustDeny('pinned sites that are not a list', setDoc(me(), { pinnedHosts: { h1: ORG } }, { merge: true }))
  })

  it("bounds the phone's tab bars at a hundred sites and workspaces (AGL-4006)", async () => {
    const bars = (n) => Array.from({ length: n }, (_, i) => ({ scope: `site:h${i + 1}`, areas: ['pages'], chosen: true }))
    await mustAllow('a hundred tab bars', setDoc(me(), { tabBars: bars(100) }))
    await mustDeny(
      'a hundred and first by arrayUnion',
      setDoc(me(), { tabBars: arrayUnion({ scope: 'site:h101', areas: [], chosen: false }) }, { merge: true }),
    )
    await mustAllow('one fewer', setDoc(me(), { tabBars: bars(99) }, { merge: true }))
    await mustDeny('tab bars that are not a list', setDoc(me(), { tabBars: { 'site:h1': ['pages'] } }, { merge: true }))
  })

  it('caps recent workspaces, starred items, recent items and workspace colors', async () => {
    await mustAllow(
      'eight recent workspaces, fifty stars, thirty recents, one color',
      setDoc(me(), {
        recentOrgs: ids(8),
        starred: Array.from({ length: 50 }, (_, i) => item(i)),
        recents: Array.from({ length: 30 }, (_, i) => item(i)),
        workspaceColors: { [ORG]: '#00B0FF' },
      }),
    )
    await mustDeny('nine recent workspaces', setDoc(me(), { recentOrgs: ids(9) }, { merge: true }))
    await mustDeny(
      'fifty-one stars',
      setDoc(me(), { starred: Array.from({ length: 51 }, (_, i) => item(i)) }, { merge: true }),
    )
    await mustDeny(
      'thirty-one recents',
      setDoc(me(), { recents: Array.from({ length: 31 }, (_, i) => item(i)) }, { merge: true }),
    )
    await mustDeny(
      'a hundred and one workspace colors',
      setDoc(
        me(),
        { workspaceColors: Object.fromEntries(ids(101).map((id) => [id, '#000000'])) },
        { merge: true },
      ),
    )
    await mustDeny('stars that are not a list', setDoc(me(), { starred: { a: 1 } }, { merge: true }))
  })

  it('holds the synced theme to its shape', async () => {
    await mustAllow(
      'a full theme',
      setDoc(me(), {
        appTheme: {
          appearance: 'dark',
          theme: 'highContrast',
          accent: '#7A5CF0',
          density: 'compact',
          textSize: 'large',
          sidebarStyle: 'plain',
          appIcon: 'aglyn',
          useWorkspaceBrand: false,
        },
      }),
    )
    await mustAllow(
      'one field merged in',
      setDoc(me(), { appTheme: { appearance: 'light' } }, { merge: true }),
    )
    await mustDeny(
      'an unknown appearance',
      setDoc(me(), { appTheme: { appearance: 'sepia' } }, { merge: true }),
    )
    await mustDeny(
      'an accent that is not a color',
      setDoc(me(), { appTheme: { accent: 'purple' } }, { merge: true }),
    )
    await mustDeny(
      'a field the theme does not have',
      setDoc(me(), { appTheme: { wallpaper: 'x' } }, { merge: true }),
    )
    await mustDeny('a theme that is not a map', setDoc(me(), { appTheme: 'dark' }, { merge: true }))
  })

  it('lets nobody else write them', async () => {
    await seed({ pinnedOrgs: ids(2) })
    await mustDeny(
      'another member pinning for the owner',
      setDoc(doc(authed(OUTSIDER), 'users', OWNER), { pinnedOrgs: ids(1) }, { merge: true }),
    )
  })
})

/**
 * When any member last used the workspace (`orgs/{orgId}.lastActivityAt`).
 * Stamped only by /api/orgs/last-activity through the Admin SDK, on the
 * server's clock, and sorted by on the staff Organizations list — so no
 * client writes it: not the owner (who could make a dormant workspace read as
 * busy), and not staff from the browser either. The owner's ordinary edits
 * still land beside it, so the guard cannot be satisfied by closing the doc.
 */
describe('lastActivityAt is the platform\'s to write, never a client\'s', () => {
  it('refuses the owner and staff setting it from a client', async () => {
    await mustDeny(
      'the owner stamping it',
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { lastActivityAt: new Date() }),
    )
    await mustDeny(
      'the owner merging it beside a field the owner may write',
      setDoc(
        doc(authed(OWNER), 'orgs', ORG),
        { name: 'Acme Goods', lastActivityAt: new Date() },
        { merge: true },
      ),
    )
    await mustDeny(
      'super staff stamping it',
      updateDoc(doc(authed(STAFF, { staff: true, staffRole: 'super' }), 'orgs', ORG), {
        lastActivityAt: new Date(),
      }),
    )
    await mustDeny(
      'billing staff stamping it',
      updateDoc(doc(authed(STAFF, { staff: true, staffRole: 'billing' }), 'orgs', ORG), {
        lastActivityAt: new Date(),
      }),
    )
  })

  it('still lets the owner edit the workspace name', async () => {
    await mustAllow(
      'the owner renaming',
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { name: 'Acme Goods' }),
    )
  })
})

/**
 * The consent-group declaration and its confirmation switch (AGL-3316).
 * `consentGroupForHost` reads both off the org document to decide who a
 * marketing basis covers, whose opt-outs hold a send and — with the switch on
 * — whose pending confirmations do, so both are server-owned: the switch is
 * written through /api/orgs/settings and the declaration by no client at all.
 * The manager's ordinary writes still land, asserted beside the refusals, so
 * the guard cannot be satisfied by closing the document.
 */
describe('consent groups, their confirmation switch and the consent policy are server-owned (AGL-3316)', () => {
  const DECLARATION = { acme: { name: 'Acme', hostIds: [HOST, 'host-b'] } }

  it('refuses a manager setting either field from the client', async () => {
    await mustDeny(
      'the owner declaring a consent group',
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { consentGroups: DECLARATION }),
    )
    await mustDeny(
      'the owner turning the confirmation switch on',
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { consentGroupsAwaitConfirmation: true }),
    )
    await mustDeny(
      'the switch merged in beside a field the owner may write',
      setDoc(
        doc(authed(OWNER), 'orgs', ORG),
        { name: 'Acme Goods', consentGroupsAwaitConfirmation: true },
        { merge: true },
      ),
    )
  })

  it('refuses a manager changing, clearing or widening what the server stored', async () => {
    // Seeded SET: a delete of a field that is not there affects no keys, and
    // would pass for reasons that have nothing to do with the rule.
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'orgs', ORG), {
        consentGroups: DECLARATION,
        consentGroupsAwaitConfirmation: true,
      })
    })
    await mustDeny(
      'the owner turning the switch off',
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { consentGroupsAwaitConfirmation: false }),
    )
    await mustDeny(
      'the owner deleting the switch',
      updateDoc(doc(authed(OWNER), 'orgs', ORG), {
        consentGroupsAwaitConfirmation: deleteField(),
      }),
    )
    await mustDeny(
      'the owner adding a site to the declared group',
      updateDoc(doc(authed(OWNER), 'orgs', ORG), {
        'consentGroups.acme.hostIds': [HOST, 'host-b', 'host-c'],
      }),
    )
    await mustDeny(
      'the owner deleting the declaration',
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { consentGroups: deleteField() }),
    )
  })

  it('refuses both staff roles too — the route is the one writer', async () => {
    for (const staffRole of ['super', 'billing']) {
      const staffDb = authed(STAFF, { staff: true, staffRole })
      await mustDeny(
        `${staffRole} staff declaring a consent group`,
        updateDoc(doc(staffDb, 'orgs', ORG), { consentGroups: DECLARATION }),
      )
      await mustDeny(
        `${staffRole} staff turning the confirmation switch on`,
        updateDoc(doc(staffDb, 'orgs', ORG), { consentGroupsAwaitConfirmation: true }),
      )
    }
  })

  it('refuses anybody setting the marketing consent policy from the client', async () => {
    // `forward` with a late cutoff grandfathers everyone captured before it,
    // so a client able to write this could widen who a campaign reaches.
    const LAX = { mode: 'forward', enforceFromMs: Date.UTC(2099, 0, 1) }
    await mustDeny(
      'the owner loosening the consent policy',
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { marketingConsentPolicy: LAX }),
    )
    for (const staffRole of ['super', 'billing']) {
      await mustDeny(
        `${staffRole} staff loosening the consent policy`,
        updateDoc(doc(authed(STAFF, { staff: true, staffRole }), 'orgs', ORG), {
          marketingConsentPolicy: LAX,
        }),
      )
    }
  })

  it('still lets a manager, and staff, make an ordinary write', async () => {
    await mustAllow(
      'the owner renaming the org',
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { name: 'Acme Goods' }),
    )
    await mustAllow(
      'super staff renaming it',
      updateDoc(doc(authed(STAFF, { staff: true, staffRole: 'super' }), 'orgs', ORG), {
        name: 'Acme Staffed',
      }),
    )
  })
})

/**
 * A consent group change in flight (AGL-3320). `consentGroupsChange` on the
 * org is the executor's lock — while it stands, no second change starts and
 * no site it names may be deleted — and `consentGroupChanges/{id}` is the job
 * the editor's progress panel listens to. Both are written by the Admin-SDK
 * executor alone. The job is for the managers who run the editor, never for
 * a collaborator on one site or a viewer.
 */
describe('a consent group change is the executor’s to write (AGL-3320)', () => {
  const MARKER = { changeId: 'change-1', phase: 'carry', hostIds: [HOST], startedAtMs: 1 }
  const JOB = { changeId: 'change-1', status: 'running', step: 'carry' }
  const job = (ctx) => doc(ctx, 'orgs', ORG, 'consentGroupChanges', 'change-1')

  it('refuses everyone setting, changing or clearing the marker from a client', async () => {
    await mustDeny(
      'the owner setting the marker',
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { consentGroupsChange: MARKER }),
    )
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'orgs', ORG), { consentGroupsChange: MARKER })
    })
    await mustDeny(
      'the owner clearing the lock',
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { consentGroupsChange: deleteField() }),
    )
    await mustDeny(
      'the owner moving its phase',
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { 'consentGroupsChange.phase': 'sweep' }),
    )
    for (const staffRole of ['super', 'billing']) {
      await mustDeny(
        `${staffRole} staff clearing the lock`,
        updateDoc(doc(authed(STAFF, { staff: true, staffRole }), 'orgs', ORG), {
          consentGroupsChange: deleteField(),
        }),
      )
    }
  })

  it('lets managers and staff read the job, and nobody else', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(job(context.firestore()), JOB)
    })
    await mustAllow('the owner reading the job', getDoc(job(authed(OWNER))))
    await mustAllow('staff reading the job', getDoc(job(authed(STAFF, { staff: true }))))
    await mustDeny('an org-wide viewer reading the job', getDoc(job(authed(VIEWER))))
    await mustDeny('a site collaborator reading the job', getDoc(job(authed(EDITOR))))
    await mustDeny('an outsider reading the job', getDoc(job(authed(OUTSIDER))))
  })

  it('lets a custom role the route admits read the job — both of its permissions, org-wide', async () => {
    // The route runs a change for any member granted `org.settings` AND
    // `data.manage`, a custom role included; the progress panel listens here
    // under the same gate, so a narrower rule is a denied listen.
    const CUSTOM = 'uid-custom-consent'
    const HALF = 'uid-half-consent'
    const SCOPED = 'uid-scoped-consent'
    const both = { 'org.settings': true, 'data.manage': true }
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(job(db), JOB)
      await setDoc(doc(db, 'orgs', ORG, 'members', CUSTOM), {
        role: 'viewer', allHosts: true, roleId: 'consent-editor', resolvedPermissions: both,
      })
      await setDoc(doc(db, 'orgs', ORG, 'members', HALF), {
        role: 'viewer', allHosts: true, roleId: 'settings-only',
        resolvedPermissions: { 'org.settings': true },
      })
      await setDoc(doc(db, 'orgs', ORG, 'members', SCOPED), {
        role: 'editor', allHosts: false, hostAccess: { [HOST]: 'editor' },
        resolvedPermissions: both,
      })
    })
    await mustAllow('a custom role stamped with both permissions', getDoc(job(authed(CUSTOM))))
    await mustDeny('a custom role stamped with only one', getDoc(job(authed(HALF))))
    await mustDeny('a site collaborator stamped with both', getDoc(job(authed(SCOPED))))
    await mustDeny('the custom role writing it', updateDoc(job(authed(CUSTOM)), { lease: null }))
  })

  it('lets nobody write the job', async () => {
    await mustDeny('the owner creating a job', setDoc(job(authed(OWNER)), JOB))
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(job(context.firestore()), JOB)
    })
    await mustDeny(
      'the owner releasing its lease',
      updateDoc(job(authed(OWNER)), { lease: null }),
    )
    await mustDeny('the owner deleting it', deleteDoc(job(authed(OWNER))))
    await mustDeny(
      'staff finishing it by hand',
      updateDoc(job(authed(STAFF, { staff: true, staffRole: 'super' })), { status: 'done' }),
    )
  })
})

/**
 * An import's job (AGL-3524): `orgs/{orgId}/transferJobs/{jobId}`. The
 * Admin-SDK job engine behind `/api/transfer/*` writes it and everything
 * under it; the wizard's progress panel reads the job, so the members those
 * routes admit — `data.manage`, org-wide — may read it and nobody may write.
 * Its chunks, ledger, results and undo entries are served by the routes.
 */
describe('an import job is the engine’s to write (AGL-3524)', () => {
  const JOB = { id: 'job-1', resource: 'bottles', status: 'applying', orgId: ORG }
  const job = (db) => doc(db, 'orgs', ORG, 'transferJobs', 'job-1')
  const ledger = (db) => doc(db, 'orgs', ORG, 'transferJobs', 'job-1', 'ledger', 'job-1:0')
  const WIDE_EDITOR = 'uid-transfer-editor'
  const REVOKED = 'uid-transfer-revoked'
  const STAMPED = 'uid-transfer-stamped'

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(job(db), JOB)
      await setDoc(ledger(db), { row: 0, chunk: 0 })
      await setDoc(doc(db, 'orgs', ORG, 'members', WIDE_EDITOR), { role: 'editor', allHosts: true })
      await setDoc(doc(db, 'orgs', ORG, 'members', REVOKED), {
        role: 'editor', allHosts: true, roleId: 'no-data', resolvedPermissions: { 'data.manage': false },
      })
      await setDoc(doc(db, 'orgs', ORG, 'members', STAMPED), {
        role: 'viewer', allHosts: true, roleId: 'importer', resolvedPermissions: { 'data.manage': true },
      })
    })
  })

  it('lets the members the routes admit read the job', async () => {
    await mustAllow('the owner reading the job', getDoc(job(authed(OWNER))))
    await mustAllow('an org-wide editor reading the job', getDoc(job(authed(WIDE_EDITOR))))
    await mustAllow('a custom role stamped with data.manage reading the job', getDoc(job(authed(STAMPED))))
    await mustAllow('staff reading the job', getDoc(job(authed(STAFF, { staff: true }))))
  })

  it('refuses everyone else a read', async () => {
    await mustDeny('an editor whose data.manage is revoked', getDoc(job(authed(REVOKED))))
    await mustDeny('an org-wide viewer', getDoc(job(authed(VIEWER))))
    await mustDeny('a site collaborator', getDoc(job(authed(EDITOR))))
    await mustDeny('an outsider', getDoc(job(authed(OUTSIDER))))
    // What is under the job is served by the routes; no client reads it.
    await mustDeny('the owner reading the ledger', getDoc(ledger(authed(OWNER))))
    await mustDeny('staff reading the ledger', getDoc(ledger(authed(STAFF, { staff: true }))))
  })

  it('lets nobody write the job or anything under it', async () => {
    await mustDeny('the owner creating a job', setDoc(doc(authed(OWNER), 'orgs', ORG, 'transferJobs', 'job-2'), JOB))
    await mustDeny('the owner moving its status', updateDoc(job(authed(OWNER)), { status: 'applied' }))
    await mustDeny('the owner deleting it', deleteDoc(job(authed(OWNER))))
    await mustDeny('the owner writing a ledger entry', setDoc(doc(authed(OWNER), 'orgs', ORG, 'transferJobs', 'job-1', 'ledger', 'job-1:1'), { row: 1 }))
    await mustDeny(
      'staff finishing it by hand',
      updateDoc(job(authed(STAFF, { staff: true, staffRole: 'super' })), { status: 'applied' }),
    )
  })
})

/**
 * Remembered export choices (AGL-3525): `users/{uid}/transferPrefs/{key}`
 * holds one person's last export choice and saved presets for a resource.
 * The export dialog writes it from the browser, so the owner reads and
 * writes their own and nobody else touches it.
 */
describe('remembered export choices are their owner’s alone (AGL-3525)', () => {
  const PREFS = { presets: [{ id: 'p1', label: 'Mine', fieldIds: ['id', 'email'] }] }
  const prefs = (db, uid = OWNER) => doc(db, 'users', uid, 'transferPrefs', 'crm.contacts')

  it('lets the owner read and write their own', async () => {
    await mustAllow('the owner saving their choices', setDoc(prefs(authed(OWNER)), PREFS))
    await mustAllow('the owner reading their choices', getDoc(prefs(authed(OWNER))))
    await mustAllow('the owner clearing their choices', deleteDoc(prefs(authed(OWNER))))
  })

  it('lets nobody else read or write them', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(prefs(context.firestore()), PREFS)
    })
    await mustDeny('another member reading them', getDoc(prefs(authed(OUTSIDER))))
    await mustDeny('another member overwriting them', setDoc(prefs(authed(OUTSIDER), OWNER), PREFS))
    await mustDeny('a visitor reading them', getDoc(prefs(anon())))
  })
})

/**
 * The native apps' push devices (AGL-3620, AGL-3651): `users/{uid}/devices/{id}`
 * holds one install's APNs device token or FCM registration token. The app
 * writes it for its signed-in owner; the server fan-out reads it on the Admin
 * SDK. Nobody else reads a token, a row carries nothing but the registry's own
 * fields, and each transport's token is held to its own shape.
 */
describe('push devices are their owner’s alone, in the registry’s shape (AGL-3651)', () => {
  const APNS_TOKEN = 'a1b2c3d4'.repeat(8)
  const FCM_TOKEN = `dQw4w9WgXcQ:APA91b${'Fz_-0aZ'.repeat(20)}`
  const APNS = () => ({
    token: APNS_TOKEN,
    transport: 'apns',
    apnsEnvironment: 'production',
    platform: 'ios',
    app: 'aglyn',
    appVersion: '1.0.0',
    lastSeen: serverTimestamp(),
    createdAt: serverTimestamp(),
  })
  const FCM = () => ({
    token: FCM_TOKEN,
    transport: 'fcm',
    platform: 'android',
    app: 'aglyn-pos',
    lastSeen: serverTimestamp(),
  })
  const device = (db, uid = OWNER) => doc(db, 'users', uid, 'devices', 'install-1')
  const put = (data) => setDoc(device(authed(OWNER)), data)
  const without = (data, key) => Object.fromEntries(Object.entries(data).filter(([k]) => k !== key))

  it('lets the owner register, refresh, read and remove an APNs or FCM device', async () => {
    await mustAllow('the owner registering an iPhone', put(APNS()))
    await mustAllow('the owner refreshing it', put({ ...APNS(), appVersion: '1.0.1' }))
    await mustAllow('a Mac on the sandbox environment', put({ ...APNS(), platform: 'macos', apnsEnvironment: 'sandbox' }))
    await mustAllow('the longest APNs token', put({ ...APNS(), token: 'f'.repeat(200) }))
    await mustAllow('an Android device on FCM', put(FCM()))
    await mustAllow('the longest FCM token', put({ ...FCM(), token: 'a'.repeat(4096) }))
    await mustAllow('the owner reading it', getDoc(device(authed(OWNER))))
    await mustAllow('the owner removing it on sign-out', deleteDoc(device(authed(OWNER))))
  })

  it('holds each transport to its own token, environment and platform', async () => {
    await mustDeny('an Expo token', put({ ...APNS(), token: 'ExponentPushToken[abcdefgh1234]' }))
    await mustDeny('a row with no transport', put(without(APNS(), 'transport')))
    await mustDeny('an unknown transport', put({ ...APNS(), transport: 'expo' }))
    await mustDeny('an APNs token that is not hex', put({ ...APNS(), token: 'z'.repeat(64) }))
    await mustDeny('an APNs token too short', put({ ...APNS(), token: 'a'.repeat(63) }))
    await mustDeny('an APNs token too long', put({ ...APNS(), token: 'a'.repeat(201) }))
    await mustDeny('an APNs row without its environment', put(without(APNS(), 'apnsEnvironment')))
    await mustDeny('an unknown APNs environment', put({ ...APNS(), apnsEnvironment: 'staging' }))
    await mustDeny('an APNs row from Android', put({ ...APNS(), platform: 'android' }))
    await mustDeny('an FCM token with a stray character', put({ ...FCM(), token: `${FCM_TOKEN}!` }))
    await mustDeny('an FCM token too short', put({ ...FCM(), token: 'a'.repeat(99) }))
    await mustDeny('an FCM token too long', put({ ...FCM(), token: 'a'.repeat(4097) }))
    await mustDeny('an FCM row carrying an APNs environment', put({ ...FCM(), apnsEnvironment: 'production' }))
    await mustDeny('an FCM row from an iPhone', put({ ...FCM(), platform: 'ios' }))
  })

  it('refuses an unknown platform or app, a foreign field and a client clock', async () => {
    await mustDeny('an unknown platform', put({ ...APNS(), platform: 'web' }))
    await mustDeny('an unknown app', put({ ...APNS(), app: 'other' }))
    await mustDeny('a field outside the registry', put({ ...APNS(), admin: true }))
    await mustDeny('an over-long app version', put({ ...APNS(), appVersion: 'v'.repeat(33) }))
    await mustDeny('a client-chosen lastSeen', put({ ...APNS(), lastSeen: 1 }))
  })

  it('lets nobody else read, write or remove one', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(device(context.firestore()), { ...APNS() })
    })
    await mustDeny('another member reading a token', getDoc(device(authed(OUTSIDER))))
    await mustDeny('another member overwriting it', setDoc(device(authed(OUTSIDER), OWNER), APNS()))
    await mustDeny('another member removing it', deleteDoc(device(authed(OUTSIDER), OWNER)))
    await mustDeny('a visitor reading it', getDoc(device(anon())))
  })
})

/**
 * The AGL-1501 lockdown surface (AGL-1507), live in ruleset 0370ace4.
 *
 * `lockdowns/{id}` holds the platform and per-user panic records. Reads are
 * staff-only — a public read would let anyone enumerate which users are
 * locked; the visitor-facing notice is served sanitized by an API route.
 * Writes are closed to EVERYONE including staff clients, because a lockdown
 * write must also revoke sessions, fan out projections and revalidate cached
 * pages — /api/admin/lockdown (Admin SDK) is the only writer, and a bare
 * client write would be a lockdown that looks set and enforces nothing.
 */
/**
 * AGL-1964: the public abuse-report queue.
 *
 * The reporter is UNAUTHENTICATED — that is the point of the feature, and it
 * is what makes these rules load-bearing in a way `marketplaceReports`' are
 * not. There is no verified uid to derive a document id from, so the id is a
 * one-way hash the route computes; if a client could write here at all it
 * could choose its own id, and manufacture a groundswell of reports against a
 * competitor's site. The queue's entire value is that a human believes it.
 */
describe('payment method domains are staff-read, server-written (AGL-3629)', () => {
  const key = 'live~shop.example.com'
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'paymentMethodDomains', key), {
        domain: 'shop.example.com', mode: 'live', stripeId: 'pmd_1',
        enabled: true, hostId: HOST, checkedAtMs: 1,
      })
    })
  })

  it('staff read a registration; nobody else does', async () => {
    await mustAllow(
      'staff reading a payment method domain',
      getDoc(doc(authed(STAFF, { staff: true }), 'paymentMethodDomains', key)),
    )
    for (const uid of [OWNER, EDITOR, VIEWER, OUTSIDER]) {
      await mustDeny(
        `${uid} reading a payment method domain`,
        getDoc(doc(authed(uid), 'paymentMethodDomains', key)),
      )
    }
  })

  it('nobody writes — the site owner and staff included', async () => {
    for (const [label, db] of [
      ['an anonymous visitor', env.unauthenticatedContext().firestore()],
      ['the site owner', authed(OWNER)],
      ['staff', authed(STAFF, { staff: true })],
    ]) {
      await mustDeny(
        `${label} marking a domain registered`,
        setDoc(doc(db, 'paymentMethodDomains', 'live~other.example.com'), {
          domain: 'other.example.com', enabled: true, stripeId: 'pmd_forged',
        }),
      )
      await mustDeny(
        `${label} changing a registration`,
        updateDoc(doc(db, 'paymentMethodDomains', key), { enabled: false }),
      )
      await mustDeny(
        `${label} deleting a registration`,
        deleteDoc(doc(db, 'paymentMethodDomains', key)),
      )
    }
  })
})

describe('the abuse-report queue is staff-read, nobody-write (AGL-1964)', () => {
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'abuseReports', 'report-1'), {
        reference: 'AR-ABC1234567', status: 'open', category: 'phishing',
        url: 'https://evil.aglyn.app/signin', hostId: HOST,
        reporterEmail: 'fraud@bank.example',
        details: 'Copies a bank sign-in page.',
      })
    })
  })

  it('staff read the queue; nobody else does', async () => {
    await mustAllow(
      'staff reading an abuse report',
      getDoc(doc(authed(STAFF, { staff: true }), 'abuseReports', 'report-1')),
    )
    // Not even the org that owns the reported site. A row names its reporter
    // — by real legal name on a DMCA notice, by statute — and showing the
    // reported party who reported them invites retaliation.
    for (const uid of [OWNER, EDITOR, VIEWER, OUTSIDER]) {
      await mustDeny(
        `${uid} reading an abuse report about their own site`,
        getDoc(doc(authed(uid), 'abuseReports', 'report-1')),
      )
    }
    await mustDeny(
      'an anonymous visitor reading the queue',
      getDoc(doc(env.unauthenticatedContext().firestore(), 'abuseReports', 'report-1')),
    )
  })

  it('nobody writes — staff clients included', async () => {
    // Forging a report is the attack the id hash exists to prevent, so the
    // create arm matters most.
    for (const [label, db] of [
      ['an anonymous visitor', env.unauthenticatedContext().firestore()],
      ['a site owner', authed(OWNER)],
      ['staff', authed(STAFF, { staff: true })],
    ]) {
      await mustDeny(
        `${label} forging an abuse report at a chosen id`,
        setDoc(doc(db, 'abuseReports', 'forged-1'), {
          status: 'open', category: 'phishing',
          url: 'https://competitor.aglyn.app/',
        }),
      )
      await mustDeny(
        `${label} changing a report's status from the client`,
        updateDoc(doc(db, 'abuseReports', 'report-1'), { status: 'dismissed' }),
      )
      await mustDeny(
        `${label} deleting a report`,
        deleteDoc(doc(db, 'abuseReports', 'report-1')),
      )
    }
  })
})

/**
 * The other two §512 collections (AGL-1983), held to the same posture as the
 * queue above and for sharper reasons.
 *
 * A counter-notice's evidentiary value is that the text is exactly what was
 * sworn, at the time it says — and `receivedAtMs` is the instant the
 * 10-to-14 business day put-back clock counts from, so a client that could
 * write it could move its own restoration date in either direction. The
 * strike ledger is the account-termination condition of the whole safe
 * harbour, so a client that could write it could delete its own strikes.
 *
 * `dmcaStrikes` was already deny-all by the ABSENCE of a rule — there is no
 * catch-all under `orgs/{orgId}` — and the block exists so that stays true
 * the day somebody adds a convenience wildcard. This test is what would go
 * red if they did.
 */
describe('the §512 counter-notice and strike ledger are staff-read, nobody-write (AGL-1983)', () => {
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'dmcaCounterNotices', 'cn-1'), {
        reference: 'CN-ABC1234567', status: 'received',
        url: 'https://acme.aglyn.app/gallery', hostId: HOST, orgId: ORG,
        subscriberName: 'Dana Okonkwo',
        subscriberAddress: '128 Rue Example, Austin, TX',
        subscriberPhone: '+1 512 555 0134',
        receivedAtMs: Date.now() - 2 * 86_400_000,
      })
      await setDoc(doc(db, 'orgs', ORG, 'dmcaStrikes', 'report-1'), {
        reportId: 'report-1', url: 'https://acme.aglyn.app/gallery',
        withdrawnAt: null,
      })
    })
  })

  it('staff read a counter-notice; nobody else does, including its own filer’s org', async () => {
    await mustAllow(
      'staff reading a counter-notice',
      getDoc(doc(authed(STAFF, { staff: true }), 'dmcaCounterNotices', 'cn-1')),
    )
    // The intake is unauthenticated, so there is no uid on the row to match a
    // reader against — admitting one would be admitting an unverified claim
    // to be that person. The row also carries a home address and a phone
    // number §512(g)(3)(D) forced the filer to supply.
    for (const uid of [OWNER, EDITOR, VIEWER, OUTSIDER]) {
      await mustDeny(
        `${uid} reading a counter-notice filed about their own site`,
        getDoc(doc(authed(uid), 'dmcaCounterNotices', 'cn-1')),
      )
    }
    await mustDeny(
      'an anonymous visitor reading a counter-notice',
      getDoc(
        doc(env.unauthenticatedContext().firestore(), 'dmcaCounterNotices', 'cn-1'),
      ),
    )
  })

  it('nobody writes a counter-notice from a client — staff included', async () => {
    for (const [label, db] of [
      ['an anonymous visitor', env.unauthenticatedContext().firestore()],
      ['a site owner', authed(OWNER)],
      ['staff', authed(STAFF, { staff: true })],
    ]) {
      await mustDeny(
        `${label} forging a counter-notice at a chosen id`,
        setDoc(doc(db, 'dmcaCounterNotices', 'forged-1'), {
          status: 'received', url: 'https://acme.aglyn.app/gallery',
          receivedAtMs: 1,
        }),
      )
      // The sharpest one: `receivedAtMs` IS the statutory clock. Moving it
      // back would bring a restoration forward; moving it on would push a
      // customer's put-back out.
      await mustDeny(
        `${label} moving a counter-notice's receipt instant`,
        updateDoc(doc(db, 'dmcaCounterNotices', 'cn-1'), { receivedAtMs: 1 }),
      )
      await mustDeny(
        `${label} rewriting what was sworn`,
        updateDoc(doc(db, 'dmcaCounterNotices', 'cn-1'), {
          material: 'Something else entirely',
        }),
      )
      await mustDeny(
        `${label} deleting a counter-notice`,
        deleteDoc(doc(db, 'dmcaCounterNotices', 'cn-1')),
      )
    }
  })

  it('staff read the strike ledger; the counted org does not', async () => {
    await mustAllow(
      'staff reading the strike ledger',
      getDoc(doc(authed(STAFF, { staff: true }), 'orgs', ORG, 'dmcaStrikes', 'report-1')),
    )
    // Not secrecy for its own sake — §512(i) requires subscribers to be
    // INFORMED of the policy, and the published policy plus a per-strike
    // notice does that. What the raw ledger adds is the complainants'
    // identities and an exact live count an org could time its behaviour
    // against.
    for (const uid of [OWNER, EDITOR, VIEWER, OUTSIDER]) {
      await mustDeny(
        `${uid} reading their own workspace's strike ledger`,
        getDoc(doc(authed(uid), 'orgs', ORG, 'dmcaStrikes', 'report-1')),
      )
    }
  })

  it('nobody deletes their own strikes', async () => {
    // The account-termination condition of the entire safe harbour. A client
    // able to write here could clear the ledger that decides it.
    for (const [label, db] of [
      ['an anonymous visitor', env.unauthenticatedContext().firestore()],
      ['the org owner', authed(OWNER)],
      ['an editor', authed(EDITOR)],
      ['staff', authed(STAFF, { staff: true })],
    ]) {
      await mustDeny(
        `${label} deleting a strike`,
        deleteDoc(doc(db, 'orgs', ORG, 'dmcaStrikes', 'report-1')),
      )
      await mustDeny(
        `${label} marking a strike withdrawn from the client`,
        updateDoc(doc(db, 'orgs', ORG, 'dmcaStrikes', 'report-1'), {
          withdrawnAt: new Date(),
        }),
      )
      await mustDeny(
        `${label} writing a strike ledger row directly`,
        setDoc(doc(db, 'orgs', ORG, 'dmcaStrikes', 'invented'), {
          reportId: 'invented',
        }),
      )
    }
  })
})

/**
 * The SSO domain claim, and the field AGL-1887 added to it.
 *
 * `publishSsoDomains` will publish a domain on EITHER of two markers now:
 * `verified === true` (DNS proof this platform re-checked) or a non-empty
 * string `attestedBy` (a named staff member vouching, for the orgs onboarded
 * by hand before self-serve). That second marker is what reopened the one-way
 * door AGL-1375 left — and it is only as trustworthy as the answer to "who
 * can write it".
 *
 * The answer has to be NOBODY client-side. `attestedBy` is a claim of
 * ownership that skips the DNS proof entirely, so an org that could set it on
 * its own claim document could publish `ssoDomains/{domain}` for a domain it
 * does not own — and every sign-in on that domain would route to its IdP.
 * That is the whole account-takeover vector the `verified` check exists to
 * plug, and widening the gate without pinning the writer would have handed it
 * over.
 *
 * So this suite is the other half of the feature, not a nicety. The block at
 * `orgs/{orgId}/ssoDomains/{domain}` is `allow read, write: if false` — staff
 * included, because `attestSsoDomain` and `tools/scripts/attest-sso-domain.mjs`
 * go through the Admin SDK, which bypasses rules. A staff session in a browser
 * is still a browser, and there is no reason for it to hold the write.
 *
 * The read denial is older (AGL-1210) and stands for a different reason: the
 * claim carries the DNS challenge token, and anyone who can read another org's
 * token can publish it as their own TXT record.
 */
describe('an SSO domain attestation is unwritable from any client (AGL-1887)', () => {
  const DOMAIN = 'acme.test'
  const claimPath = (orgId = ORG) => ['orgs', orgId, 'ssoDomains', DOMAIN]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      // A claim midway through the honest path: token issued, DNS not proved.
      // This is exactly the document an attacker wants one field added to.
      await setDoc(doc(db, ...claimPath()), {
        domain: DOMAIN,
        token: 'challenge-token-nobody-else-may-see',
        verified: false,
        createdAt: Date.now(),
      })
      await setDoc(doc(db, 'ssoDomains', DOMAIN), {
        orgId: ORG, tenantId: 'org-acme-t1', providerId: 'saml.acme',
        protocol: 'saml', active: true,
      })
    })
  })

  it('nobody adds attestedBy to their own claim — owner, editor, staff alike', async () => {
    // The sharpest case in the file: the org owner, on their OWN org's claim
    // document, for a domain their org already legitimately routes. Every
    // instinct about ownership says yes and the answer is still no, because
    // the same write shape works just as well on a domain they do not own.
    for (const [label, db] of [
      ['an anonymous visitor', anon()],
      ['the org owner', authed(OWNER)],
      ['an editor', authed(EDITOR)],
      ['an outsider', authed(OUTSIDER)],
      ['staff', authed(STAFF, { staff: true })],
    ]) {
      await mustDeny(
        `${label} adding attestedBy to orgs/${ORG}/ssoDomains/${DOMAIN}`,
        updateDoc(doc(db, ...claimPath()), { attestedBy: 'uid-not-staff' }),
      )
      await mustDeny(
        `${label} attesting a claim into existence at a chosen domain`,
        setDoc(doc(db, 'orgs', ORG, 'ssoDomains', 'someone-else.test'), {
          domain: 'someone-else.test', attestedBy: 'uid-not-staff',
        }),
      )
      // `verified` is the older half of the same gate. A fix that pinned
      // `attestedBy` and left this open would have closed nothing.
      await mustDeny(
        `${label} marking their own claim DNS-verified`,
        updateDoc(doc(db, ...claimPath()), { verified: true }),
      )
      await mustDeny(
        `${label} deleting a claim to start it over`,
        deleteDoc(doc(db, ...claimPath())),
      )
    }
  })

  it('an outsider cannot plant an attestation on ANOTHER org’s claim', async () => {
    // The cross-org shape, spelled out separately: `OTHER_ORG` is a real org
    // this uid genuinely owns, so nothing about the request looks anomalous
    // except the path it points at.
    await mustDeny(
      `${OUTSIDER} attesting a domain onto ${OTHER_ORG}`,
      setDoc(doc(anon(), 'orgs', OTHER_ORG, 'ssoDomains', DOMAIN), {
        domain: DOMAIN, attestedBy: OUTSIDER,
      }),
    )
    await mustDeny(
      `${OUTSIDER} attesting ${DOMAIN} onto the org that already routes it`,
      setDoc(doc(authed(OUTSIDER), ...claimPath()), {
        domain: DOMAIN, attestedBy: OUTSIDER,
      }),
    )
  })

  it('nobody reads a claim, because the token in it is the ownership proof', async () => {
    // AGL-1210's half. The console reaches claims through /api/orgs/sso,
    // which returns one only to an admin of THAT org.
    for (const [label, db] of [
      ['an anonymous visitor', anon()],
      ['the org owner', authed(OWNER)],
      ['staff', authed(STAFF, { staff: true })],
    ]) {
      await mustDeny(
        `${label} reading the challenge token on orgs/${ORG}/ssoDomains/${DOMAIN}`,
        getDoc(doc(db, ...claimPath())),
      )
    }
  })

  it('the routing document itself takes no client write either', async () => {
    // The claim is the gate; this is what the gate opens. Left writable, the
    // attestation would be an obstacle to walk around rather than a lock.
    for (const [label, db] of [
      ['an anonymous visitor', anon()],
      ['the org owner', authed(OWNER)],
      ['staff', authed(STAFF, { staff: true })],
    ]) {
      await mustDeny(
        `${label} pointing ${DOMAIN} routing at their own tenant`,
        updateDoc(doc(db, 'ssoDomains', DOMAIN), { orgId: OTHER_ORG }),
      )
      await mustDeny(
        `${label} publishing routing for a domain outright`,
        setDoc(doc(db, 'ssoDomains', 'unclaimed.test'), {
          orgId: ORG, tenantId: 'org-acme-t1', active: true,
        }),
      )
      await mustDeny(
        `${label} reading who ${DOMAIN} routes to`,
        getDoc(doc(db, 'ssoDomains', DOMAIN)),
      )
    }
  })
})

describe('the lockdowns collection is staff-read, nobody-write (AGL-1507)', () => {
  const LOCKED_UID = OUTSIDER
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'lockdowns', 'platform'), {
        scope: 'platform', reasonCode: 'incident', message: 'Back soon',
        lockedAtMs: Date.now(),
      })
      await setDoc(doc(db, 'lockdowns', `user--${LOCKED_UID}`), {
        scope: 'user', uid: LOCKED_UID, reasonCode: 'abuse',
        lockedAtMs: Date.now(),
      })
      // Feature scope (AGL-1510): `feature--{key}` docs live in the SAME
      // collection so the same match block covers them — these cases pin
      // that the id shape gets no special treatment anywhere.
      await setDoc(doc(db, 'lockdowns', 'feature--uploads'), {
        scope: 'feature', feature: 'uploads', reason: 'security',
        atMs: Date.now(),
      })
    })
  })

  it('feature docs (AGL-1510) ride the same block: staff read, nobody-write', async () => {
    await mustAllow(
      'staff reading a feature lockdown',
      getDoc(doc(authed(STAFF, { staff: true }), 'lockdowns', 'feature--uploads')),
    )
    await assertFails(
      getDoc(doc(authed(OWNER), 'lockdowns', 'feature--uploads')),
    )
    await assertFails(getDoc(doc(anon(), 'lockdowns', 'feature--uploads')))
    const superStaffDb = authed(STAFF, { staff: true, staffRole: 'super' })
    await mustDeny(
      'super staff creating a feature lockdown from the client',
      setDoc(doc(superStaffDb, 'lockdowns', 'feature--checkout'), {
        scope: 'feature', feature: 'checkout', reason: 'manual',
      }),
    )
    // Deleting IS the lift, and a bare lift skips the cache invalidation
    // and the audit row — only /api/admin/lockdown may restore a feature.
    await mustDeny(
      'super staff lifting a feature lockdown by deleting the doc',
      deleteDoc(doc(superStaffDb, 'lockdowns', 'feature--uploads')),
    )
  })

  it('staff read lockdowns; members, the locked user and anon cannot', async () => {
    await mustAllow(
      'staff reading the platform lockdown',
      getDoc(doc(authed(STAFF, { staff: true }), 'lockdowns', 'platform')),
    )
    await mustAllow(
      'staff listing lockdowns',
      getDocs(collection(authed(STAFF, { staff: true }), 'lockdowns')),
    )
    await assertFails(getDoc(doc(authed(OWNER), 'lockdowns', 'platform')))
    // The locked user learning the shape of their own lock is the
    // enumeration the staff-only read exists to prevent — the sanitized
    // notice comes from the API route, not this document.
    await assertFails(
      getDoc(doc(authed(LOCKED_UID), 'lockdowns', `user--${LOCKED_UID}`)),
    )
    await assertFails(getDoc(doc(anon(), 'lockdowns', 'platform')))
    await assertFails(getDocs(collection(authed(OWNER), 'lockdowns')))
  })

  it('no client writes a lockdown — not even the loosest staff token (OR trap)', async () => {
    // Super staff is the loosest grant in the whole file (it updates org
    // docs wholesale), so it is the token a future sibling `match` that
    // accidentally spans /lockdowns would most likely admit. Asserted at the
    // exact path, per the OR-trap rule: sibling blocks OR and the looser wins.
    const superStaffDb = authed(STAFF, { staff: true, staffRole: 'super' })
    await mustDeny(
      'super staff creating a lockdown',
      setDoc(doc(superStaffDb, 'lockdowns', 'user--uid-victim'), {
        scope: 'user', uid: 'uid-victim', reasonCode: 'abuse',
      }),
    )
    await mustDeny(
      'super staff amending the platform lockdown',
      updateDoc(doc(superStaffDb, 'lockdowns', 'platform'), { message: 'edited' }),
    )
    // Deleting IS the lift — done bare, sessions stay revoked, projections
    // stay set, caches stay poisoned. Only the route may lift.
    await mustDeny(
      'super staff lifting a lockdown by deleting the doc',
      deleteDoc(doc(superStaffDb, 'lockdowns', 'platform')),
    )
    await mustDeny(
      'plain staff writing a lockdown',
      setDoc(doc(authed(STAFF, { staff: true }), 'lockdowns', 'platform'), {
        message: 'edited',
      }, { merge: true }),
    )
    await mustDeny(
      'an org owner writing a lockdown',
      setDoc(doc(authed(OWNER), 'lockdowns', 'platform'), { message: 'edited' }),
    )
    // The locked user un-locking themselves is the write that matters most.
    await mustDeny(
      'the locked user deleting their own lockdown',
      deleteDoc(doc(authed(LOCKED_UID), 'lockdowns', `user--${LOCKED_UID}`)),
    )
    // Positive control: the same super-staff token IS otherwise the loosest
    // in the file — it writes org keys denied to everyone else. So the
    // denials above are this block's `write: false`, not a broken rules
    // file. (`enabledPlugins`, not `suspendedAt`: AGL-1517 made the
    // suspended* family Admin-SDK-only for super staff too.)
    await mustAllow(
      'the same super-staff token updating an org doc',
      updateDoc(doc(superStaffDb, 'orgs', ORG), { enabledPlugins: ['paid'] }),
    )
  })
})

describe("the deliverability store is server-written: staff read the platform half, members their org's (AGL-3328)", () => {
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'mailDomains', 'kcorp.example'), {
        domain: 'kcorp.example', status: 'mx', mx: ['d1.ess.barracudanetworks.com'],
        gateway: 'barracuda', resolvedAtMs: 1,
      })
      await setDoc(doc(db, 'mailGatewayLedger', 'aglyn.com~barracuda'), {
        sendingDomain: 'aglyn.com', gateway: 'barracuda', blocked: 2, days: {},
        updatedAtMs: 1, shared: true,
      })
      await setDoc(doc(db, 'orgs', ORG, 'mailGatewayLedger', 'acme.example~barracuda'), {
        sendingDomain: 'acme.example', gateway: 'barracuda', blocked: 2, days: {},
        updatedAtMs: 1, orgId: ORG,
      })
    })
  })

  it('staff read the MX cache and the platform ledger; members and anon cannot; nobody writes', async () => {
    const staffDb = authed(STAFF, { staff: true })
    await mustAllow(
      'staff reading a cached MX answer',
      getDoc(doc(staffDb, 'mailDomains', 'kcorp.example')),
    )
    await mustAllow(
      'staff reading the platform gateway ledger',
      getDoc(doc(staffDb, 'mailGatewayLedger', 'aglyn.com~barracuda')),
    )
    await assertFails(getDoc(doc(authed(OWNER), 'mailDomains', 'kcorp.example')))
    await assertFails(getDoc(doc(authed(OWNER), 'mailGatewayLedger', 'aglyn.com~barracuda')))
    await assertFails(getDoc(doc(anon(), 'mailDomains', 'kcorp.example')))
    const superStaffDb = authed(STAFF, { staff: true, staffRole: 'super' })
    // A write could clear the refusals that hold a send, or mark a domain
    // as taking no mail and suppress everyone at it.
    await mustDeny(
      'super staff clearing a refusal from the client',
      setDoc(doc(superStaffDb, 'mailGatewayLedger', 'aglyn.com~barracuda'), { blocked: 0 }),
    )
    await mustDeny(
      'super staff marking a domain as taking no mail from the client',
      setDoc(doc(superStaffDb, 'mailDomains', 'kcorp.example'), { status: 'no_mx' }),
    )
  })

  it("members read their organization's mailbox ledger; outsiders cannot; nobody writes", async () => {
    await mustAllow(
      "the owner reading the organization's mailbox ledger",
      getDoc(doc(authed(OWNER), 'orgs', ORG, 'mailGatewayLedger', 'acme.example~barracuda')),
    )
    await assertFails(
      getDoc(doc(authed(OUTSIDER), 'orgs', ORG, 'mailGatewayLedger', 'acme.example~barracuda')),
    )
    await mustDeny(
      'the owner clearing a refusal from the client',
      setDoc(doc(authed(OWNER), 'orgs', ORG, 'mailGatewayLedger', 'acme.example~barracuda'), {
        blocked: 0,
      }),
    )
  })
})

describe("the stock photo search cache is the server's alone (AGL-3660)", () => {
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'stockPhotoSearches', 'k1'), {
        photos: [{ provider: 'pixabay', id: '1' }],
        expiresAt: new Date(Date.now() + 86_400_000),
      })
    })
  })

  it('nobody reads or writes it from a client, staff included', async () => {
    const principals = [
      ['the owner', authed(OWNER)],
      ['staff', authed(STAFF, { staff: true })],
      ['super staff', authed(STAFF, { staff: true, staffRole: 'super' })],
      ['anonymous', anon()],
    ]
    for (const [who, db] of principals) {
      await mustDeny(`${who} reading a cached search`, getDoc(doc(db, 'stockPhotoSearches', 'k1')))
      // A client that could write an entry could hand every site build the photo of its choosing.
      await mustDeny(
        `${who} planting a search answer`,
        setDoc(doc(db, 'stockPhotoSearches', 'k2'), { photos: [{ provider: 'pixabay', id: '2' }] }),
      )
    }
  })
})

describe("the empty-site removal markers are the server's alone (AGL-3936)", () => {
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'aiEmptySiteSweeps', 'host-1'), {
        hostId: 'host-1',
        orgId: ORG,
        jobId: 'job-1',
        dueAt: new Date(Date.now() + 3_600_000),
      })
    })
  })

  it('nobody reads, writes or deletes one from a client, staff included', async () => {
    const principals = [
      ['the owner', authed(OWNER)],
      ['staff', authed(STAFF, { staff: true })],
      ['super staff', authed(STAFF, { staff: true, staffRole: 'super' })],
      ['anonymous', anon()],
    ]
    for (const [who, db] of principals) {
      await mustDeny(`${who} reading a marker`, getDoc(doc(db, 'aiEmptySiteSweeps', 'host-1')))
      // A marker a client could write would point the beat at a site of its choosing.
      await mustDeny(
        `${who} writing a marker`,
        setDoc(doc(db, 'aiEmptySiteSweeps', 'host-2'), { hostId: 'host-2', orgId: ORG, jobId: 'job-2' }),
      )
      await mustDeny(`${who} deleting a marker`, deleteDoc(doc(db, 'aiEmptySiteSweeps', 'host-1')))
    }
  })
})

/**
 * The host half of AGL-1501 (AGL-1507): `suspendedAt`/`suspendedReasonCode`/
 * `suspendedMessage`/`suspendedUntilMs` on `hosts/{hostId}` are the STAFF
 * takedown — the site 503s while they are set. They ride the same update key
 * diff as `subdomain`/`cname`, and the point is the asymmetry: `maintenance`
 * is the customer's own switch and stays editor-writable, while a security
 * takedown the site's own editors could clear from the client SDK would not
 * be a takedown.
 */
describe('the staff host takedown keys are not the site\'s to write (AGL-1507)', () => {
  // `suspended` is the stored in-force flag the staff Sites list filters by
  // (AGL-3416): clearing it would take a takedown off that list.
  const TAKEDOWN_KEYS = [
    'suspendedAt', 'suspendedReasonCode', 'suspendedMessage', 'suspendedUntilMs',
    'suspended',
  ]

  it('editors and site admins cannot set any suspended* key', async () => {
    for (const uid of [EDITOR, OWNER]) {
      for (const key of TAKEDOWN_KEYS) {
        await mustDeny(
          `hosts/{hostId} { ${key} } as ${uid}`,
          updateDoc(doc(authed(uid), 'hosts', HOST), {
            [key]: key === 'suspendedAt' ? new Date() : 'self-served',
          }),
        )
      }
    }
  })

  it('a locked-down site cannot be unlocked from the client', async () => {
    // Staff locked the host; the org itself is NOT suspended, so the
    // editor's update branch is otherwise wide open — the key diff is the
    // only thing standing between the site and a self-lift.
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'hosts', HOST), {
        suspendedAt: new Date(), suspendedReasonCode: 'abuse',
        suspendedMessage: 'Suspended pending review',
        suspendedUntilMs: Date.now() + 86_400_000, suspended: true,
      })
    })
    for (const uid of [EDITOR, OWNER]) {
      for (const key of TAKEDOWN_KEYS) {
        await mustDeny(
          `clearing hosts/{hostId}.${key} as ${uid}`,
          updateDoc(doc(authed(uid), 'hosts', HOST), { [key]: deleteField() }),
        )
      }
      // Shortening the sentence is the same lift by another value.
      await mustDeny(
        `lowering suspendedUntilMs as ${uid}`,
        updateDoc(doc(authed(uid), 'hosts', HOST), { suspendedUntilMs: 1 }),
      )
    }
    // Bundling a takedown key with a legitimate one must not launder it
    // through — `hasAny` bites on the whole diff.
    await mustDeny(
      'smuggling suspendedAt inside a rename',
      updateDoc(doc(authed(OWNER), 'hosts', HOST), {
        displayName: 'Innocent', suspendedAt: deleteField(),
      }),
    )
    // This assertion used to read the other way round, and it was the clearest
    // statement of AGL-1965 anywhere in the repo. It said: "the customer's own
    // maintenance switch still works on a host under staff takedown, and so
    // does ORDINARY AUTHORING — the deny is four keys, not the document."
    //
    // That was true and it was the defect. Freezing four keys stops a site
    // lifting its own takedown; it does not stop the site being republished
    // through one, because `screens` is not among the four and publishing is a
    // client write. A suspended phishing site kept accepting content.
    //
    // The document is now the unit, at host scope as it has always been at org
    // scope (`hostWritesFrozen`), so the customer's own switch goes with it —
    // which is the correct reading of a takedown, and is exactly what a
    // suspended ORG's editors have got since AGL-238.
    //
    // The consequence for the loop above is worth saying out loud: while the
    // flags are SET, those denies now have two causes, so the key list alone
    // is no longer what they prove. The key list keeps an independent proof in
    // `editors and site admins cannot set any suspended* key`, which runs
    // against a HEALTHY host where the freeze is not firing.
    await mustDeny(
      'the editor flipping maintenance on a taken-down host',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), { maintenance: true }),
    )
    // And staff still write the family — the lift path support actually uses.
    await mustAllow(
      'staff clearing the takedown',
      updateDoc(doc(authed(STAFF, { staff: true }), 'hosts', HOST), {
        suspendedAt: deleteField(), suspendedReasonCode: deleteField(),
        suspendedMessage: deleteField(), suspendedUntilMs: deleteField(),
      }),
    )
  })
})

/**
 * AGL-1965: a host-scope takedown that actually takes the site down.
 *
 * The block above proves an editor cannot rewrite the takedown FLAGS. This one
 * proves the takedown MEANS something — which, until `hostSuspended()` existed,
 * it did not for the client SDK. `hosts/{hostId}.suspendedAt` was read by the
 * tenant middleware and by 38 `lockdownRefusal()` sites in Admin-SDK routes,
 * and by no rule at all; publishing is a direct browser write, and `screens`
 * is deliberately not a frozen key. So the site staff had just suspended kept
 * accepting content, and could be republished through the lock.
 *
 * Both directions, because the failure mode of a fix here is worse than the
 * hole: a rule that froze every host would take publishing away from every
 * paying customer, and would pass any test that only checked the deny.
 *
 * The fixture is the sharp case on purpose — LOCKED_HOST sits in the HEALTHY
 * org, so nothing `hostOrgSuspended()` reads is set, and `suspendedMode` is
 * `read-only`, so the site is still serving and rules are the only refusal
 * left in the stack.
 */
describe('a host-scope suspension freezes the client SDK too (AGL-1965)', () => {
  const editor = () => authed(EDITOR)
  const admin = () => authed(OWNER)
  const staff = () => authed(STAFF, { staff: true })

  it('the org arm is genuinely not what is doing the work', async () => {
    // If this ever fails, every deny below could be the AGL-238 org rule
    // firing and the new host arm could be absent — the green that proves
    // nothing. Read with rules ON, as the editor: reads stay open under
    // suspension by design.
    const org = await getDoc(doc(editor(), 'orgs', ORG))
    assert.equal(
      org.data().suspendedAt ?? null, null,
      'LOCKED_HOST\'s org is suspended in the fixture — the host-scope ' +
        'assertions below would pass on the org rule alone.',
    )
    const host = await getDoc(doc(editor(), 'hosts', LOCKED_HOST))
    assert.ok(
      host.data().suspendedAt != null,
      'LOCKED_HOST is not suspended in the fixture — nothing is under test.',
    )
  })

  it('the republish path is refused end to end', async () => {
    // The two writes `screen-publishing.ts` makes, which are the whole
    // point: the screen document and the host doc\'s live `screens` map.
    await mustDeny(
      'an editor republishing a screen on a suspended site',
      updateDoc(doc(editor(), 'hosts', LOCKED_HOST, 'screens', 's1'), { updatedBy: EDITOR, updatedVia: null,
        name: 'Your bank needs you to sign in',
      }),
    )
    await mustDeny(
      'an editor moving the live `screens` pointer on a suspended site',
      updateDoc(doc(editor(), 'hosts', LOCKED_HOST), {
        screens: { s1: { versionId: 'v2', path: '/' } },
      }),
    )
    // And the canvas save underneath it — a merge-set on an existing version
    // doc, which is a rules UPDATE and stays open on every plan (AGL-1369).
    // Open on every plan is not open under suspension.
    await mustDeny(
      'an editor saving canvas nodes on a suspended site',
      setDoc(
        doc(editor(), 'hosts', LOCKED_HOST, 'screens', 's1', 'versions', 'v1'),
        { updatedBy: EDITOR, updatedVia: null, nodes: { root: { text: 'phish' } } },
        { merge: true },
      ),
    )
  })

  it('every other client write path on the site is refused as well', async () => {
    await mustDeny(
      'a catch-all subcollection update on a suspended site',
      updateDoc(doc(editor(), 'hosts', LOCKED_HOST, 'variables', 'var-1'), {
        value: '2',
      }),
    )
    // NOT `variables` for the create arm: `variables` is on the catch-all's
    // create exclusion list already (AGL-473), so a deny there would have
    // passed before this change too and proved nothing about it. `mediaFolders`
    // is on none of the three lists, so the freeze is the only thing that can
    // refuse it.
    await mustDeny(
      'a catch-all subcollection create on a suspended site',
      setDoc(doc(editor(), 'hosts', LOCKED_HOST, 'mediaFolders', 'f1'), {
        name: 'Uploads',
      }),
    )
    await mustDeny(
      'a catch-all subcollection delete on a suspended site',
      deleteDoc(doc(editor(), 'hosts', LOCKED_HOST, 'variables', 'var-1')),
    )
    // `collections/{id}` and its `entries` have dedicated blocks that re-grant
    // past the catch-all — sibling matches are OR'd and the looser one wins,
    // so a fix applied only to the catch-all would leave these two open.
    await mustDeny(
      'a collection update on a suspended site',
      updateDoc(doc(editor(), 'hosts', LOCKED_HOST, 'collections', 'col-1'), {
        categories: ['x'],
      }),
    )
    // An entry UPDATE, not a create (AGL-2266). Creating one is now denied
    // outright by the entries block, so a create here would pass whether or
    // not suspension worked — a guard that cannot fail. The update is the leg
    // this test is actually about, and `e1` exists in the LOCKED_HOST fixture.
    await mustDeny(
      'a collection entry update on a suspended site',
      updateDoc(
        doc(editor(), 'hosts', LOCKED_HOST, 'collections', 'col-1', 'entries', 'e1'),
        { title: 'Free gift card' },
      ),
    )
    await mustDeny(
      'a template update on a suspended site',
      updateDoc(doc(editor(), 'hosts', LOCKED_HOST, 'templates', 'tpl-1'), {
        displayName: 'Renamed',
      }),
    )
    await mustDeny(
      'a screen delete on a suspended site',
      deleteDoc(doc(editor(), 'hosts', LOCKED_HOST, 'screens', 's1')),
    )
    // Deleting the site is not a way out of a takedown: it would destroy the
    // evidence staff suspended it to look at, and free the subdomain to be
    // claimed again.
    await mustDeny(
      'a site admin deleting the suspended host outright',
      deleteDoc(doc(admin(), 'hosts', LOCKED_HOST)),
    )
  })

  it('a normal site publishes exactly as before — the fix breaks nothing', async () => {
    // The negative control for the whole change. Every deny above would also
    // pass with `hostWritesFrozen()` hard-wired to true, which would take
    // publishing away from every paying customer.
    await mustAllow(
      'an editor updating a screen on a healthy site',
      updateDoc(doc(editor(), 'hosts', HOST, 'screens', 'screen-1'), { updatedBy: EDITOR, updatedVia: null,
        name: 'Home v2',
      }),
    )
    await mustAllow(
      'an editor moving the live `screens` pointer on a healthy site',
      updateDoc(doc(editor(), 'hosts', HOST), {
        screens: { 'screen-1': { versionId: 'v1', path: '/' } },
      }),
    )
    await mustAllow(
      'an editor saving canvas nodes on a healthy site',
      setDoc(
        doc(editor(), 'hosts', HOST, 'screens', 'screen-1', 'versions', 'v1'),
        { updatedBy: EDITOR, updatedVia: null, nodes: { root: { text: 'hello' } } },
        { merge: true },
      ),
    )
    await mustAllow(
      'an editor updating a variable on a healthy site',
      updateDoc(doc(editor(), 'hosts', HOST, 'variables', 'var-1'), { value: '2' }),
    )
    // The create twin of the deny above, on the same collection, so the pair
    // isolates the freeze rather than the AGL-473 create exclusions.
    await mustAllow(
      'an editor creating a media folder on a healthy site',
      setDoc(doc(editor(), 'hosts', HOST, 'mediaFolders', 'f1'), {
        name: 'Uploads',
      }),
    )
    // The twin of the `col-1/entries/e1` deny on LOCKED_HOST above, and it has
    // to be an UPDATE for the pair to isolate the freeze: entry CREATE stopped
    // being a client operation at all in AGL-2266 (/api/hosts/resources owns it
    // and holds `ENTRIES_MAX_PER_COLLECTION`), so a create here would fail on a
    // healthy site too and would say nothing about `hostWritesFrozen`.
    await mustAllow(
      'an editor updating a collection entry on a healthy site',
      updateDoc(
        doc(editor(), 'hosts', HOST, 'collections', 'col-1', 'entries', 'entry-draft'),
        { title: 'Post' },
      ),
    )
    await mustAllow(
      'a site admin deleting a screen on a healthy site',
      deleteDoc(doc(admin(), 'hosts', HOST, 'screens', 'screen-1')),
    )
  })

  it('staff still work inside the lock — the un-panic invariant', async () => {
    // Support has to be able to act on a suspended site, and to lift the
    // suspension. A freeze that caught staff would make the lock one-way.
    await mustAllow(
      'staff editing a screen on a suspended site',
      updateDoc(doc(staff(), 'hosts', LOCKED_HOST, 'screens', 's1'), { updatedBy: STAFF, updatedVia: null,
        name: 'Removed by Aglyn',
      }),
    )
    await mustAllow(
      'staff clearing the host-scope takedown',
      updateDoc(doc(staff(), 'hosts', LOCKED_HOST), {
        suspendedAt: deleteField(), suspendedReasonCode: deleteField(),
        suspendedMessage: deleteField(), suspendedMode: deleteField(),
      }),
    )
  })

  it('the site cannot shorten or lift its own host-scope takedown', async () => {
    // Restating AGL-1507's guarantee against THIS fixture, because it is what
    // stops the freeze being a one-line bypass: an editor who could clear
    // `suspendedAt` would unfreeze everything the block above just denied.
    for (const uid of [OWNER, EDITOR]) {
      await mustDeny(
        `${uid} clearing suspendedAt on their own suspended site`,
        updateDoc(doc(authed(uid), 'hosts', LOCKED_HOST), {
          suspendedAt: deleteField(),
        }),
      )
      await mustDeny(
        `${uid} shortening their own suspension to expire immediately`,
        updateDoc(doc(authed(uid), 'hosts', LOCKED_HOST), {
          suspendedUntilMs: 1,
        }),
      )
    }
  })
})

/**
 * AGL-1981: a TIMED suspension expires in rules, at BOTH scopes.
 *
 * Until this, `orgSuspendedById()` and `hostSuspended()` both decided
 * suspension on `suspendedAt != null` alone. The server-side stack has read
 * `suspendedUntilMs` since AGL-1512 — `isLockdownActive()` treats a passed
 * expiry as inactive, the tenant middleware stops rewriting to `/api/locked`,
 * and the 38 `lockdownRefusal()` sites stop refusing. So when the clock
 * passed, the site came back and the client SDK stayed frozen forever.
 * Publishing is a client write, so that is the whole authoring experience,
 * with no error that explains it.
 *
 * Four cases, and all four are load-bearing:
 *
 *  - **expired → writes land**, at host scope and at org scope. This is the
 *    bug. Both, because a fix to one arm leaves the file saying two different
 *    things about one field, which is precisely why AGL-1965 declined to fix
 *    the host arm alone.
 *  - **live timed → writes still refused**, at both scopes. Without this pair
 *    the two above pass on `hostWritesFrozen()` hard-wired to false — the
 *    green that proves the takedown was deleted rather than made temporal.
 *
 * `LOCKED_HOST`'s indefinite suspension keeps its own block above, which is
 * the third case: a MISSING expiry must never read as an expired one, or the
 * fix lifts every open takedown on the platform.
 */
describe('a timed suspension expires in rules, at both scopes (AGL-1981)', () => {
  const editor = () => authed(EDITOR)

  it('the fixtures differ only in the expiry, and nothing else is deciding', async () => {
    // The AGL-1965 lesson restated: if the two hosts differed in some OTHER
    // way — a missing `memberRoles`, a suspended org underneath — every
    // assertion below would pass for a reason that has nothing to do with
    // `suspendedUntilMs`, and the fix could be absent.
    const staffDb = authed(STAFF, { staff: true })
    const expired = await getDoc(doc(staffDb, 'hosts', EXPIRED_HOST))
    const timed = await getDoc(doc(staffDb, 'hosts', TIMED_HOST))
    for (const [label, snapshot] of [['expired', expired], ['timed', timed]]) {
      assert.ok(
        snapshot.data().suspendedAt != null,
        `${label} host is not suspended in the fixture — nothing is under test.`,
      )
      assert.equal(
        snapshot.data().orgId, ORG,
        `${label} host is not in the healthy org — the org arm could be ` +
          'doing the work.',
      )
      assert.equal(
        snapshot.data().memberRoles?.[EDITOR], 'editor',
        `${label} host does not grant the editor a role — a deny would be ` +
          'the membership check, not the freeze.',
      )
    }
    assert.ok(
      expired.data().suspendedUntilMs < Date.now(),
      'the expired fixture has not expired.',
    )
    assert.ok(
      timed.data().suspendedUntilMs > Date.now(),
      'the timed fixture has already expired — it is a second copy of the ' +
        'expired one and proves nothing.',
    )
    // And the org arm's pair, same reasoning.
    const expiredOrg = await getDoc(doc(staffDb, 'orgs', EXPIRED_ORG))
    const timedOrg = await getDoc(doc(staffDb, 'orgs', TIMED_ORG))
    assert.ok(
      expiredOrg.data().suspendedAt != null &&
        expiredOrg.data().suspendedUntilMs < Date.now(),
      'the expired ORG fixture is not a suspension that has expired.',
    )
    assert.ok(
      timedOrg.data().suspendedAt != null &&
        timedOrg.data().suspendedUntilMs > Date.now(),
      'the timed ORG fixture is not a suspension that is still running.',
    )
  })

  it('host scope: an expired suspension no longer blocks publishing', async () => {
    // The three writes `screen-publishing.ts` makes. This is the customer
    // getting their site back and being able to work on it, which is the
    // whole point of a TIMED suspension as opposed to an open-ended one.
    await mustAllow(
      'an editor republishing a screen after the suspension expired',
      updateDoc(doc(editor(), 'hosts', EXPIRED_HOST, 'screens', 's1'), { updatedBy: EDITOR, updatedVia: null,
        name: 'Home, restored',
      }),
    )
    await mustAllow(
      'an editor moving the live `screens` pointer after expiry',
      updateDoc(doc(editor(), 'hosts', EXPIRED_HOST), {
        screens: { s1: { versionId: 'v1', path: '/' } },
      }),
    )
    await mustAllow(
      'an editor saving canvas nodes after expiry',
      setDoc(
        doc(editor(), 'hosts', EXPIRED_HOST, 'screens', 's1', 'versions', 'v1'),
        { updatedBy: EDITOR, updatedVia: null, nodes: { root: { text: 'mine again' } } },
        { merge: true },
      ),
    )
    // A catch-all path too: the freeze reaches every subcollection, so the
    // thaw has to as well, or the site comes back half-editable.
    await mustAllow(
      'an editor creating a media folder after expiry',
      setDoc(doc(editor(), 'hosts', EXPIRED_HOST, 'mediaFolders', 'f1'), {
        name: 'Uploads',
      }),
    )
  })

  it('host scope: a suspension still running blocks it', async () => {
    await mustDeny(
      'an editor republishing a screen while the clock is still running',
      updateDoc(doc(editor(), 'hosts', TIMED_HOST, 'screens', 's1'), { updatedBy: EDITOR, updatedVia: null,
        name: 'Your bank needs you to sign in',
      }),
    )
    await mustDeny(
      'an editor moving the live `screens` pointer while still suspended',
      updateDoc(doc(editor(), 'hosts', TIMED_HOST), {
        screens: { s1: { versionId: 'v2', path: '/' } },
      }),
    )
    await mustDeny(
      'an editor saving canvas nodes while still suspended',
      setDoc(
        doc(editor(), 'hosts', TIMED_HOST, 'screens', 's1', 'versions', 'v1'),
        { updatedBy: EDITOR, updatedVia: null, nodes: { root: { text: 'phish' } } },
        { merge: true },
      ),
    )
    await mustDeny(
      'an editor creating a media folder while still suspended',
      setDoc(doc(editor(), 'hosts', TIMED_HOST, 'mediaFolders', 'f1'), {
        name: 'Uploads',
      }),
    )
  })

  it('org scope: an expired suspension no longer blocks its hosts', async () => {
    await mustAllow(
      'an editor publishing on a host whose ORG suspension expired',
      updateDoc(doc(editor(), 'hosts', EXPIRED_ORG_HOST, 'screens', 's1'), { updatedBy: EDITOR, updatedVia: null,
        name: 'Home, restored',
      }),
    )
    await mustAllow(
      'an editor renaming a host whose ORG suspension expired',
      updateDoc(doc(editor(), 'hosts', EXPIRED_ORG_HOST), {
        displayName: 'Back in business',
      }),
    )
  })

  it('org scope: a suspension still running blocks its hosts', async () => {
    await mustDeny(
      'an editor publishing while the ORG clock is still running',
      updateDoc(doc(editor(), 'hosts', TIMED_ORG_HOST, 'screens', 's1'), { updatedBy: EDITOR, updatedVia: null,
        name: 'Still phishing',
      }),
    )
    await mustDeny(
      'an editor renaming a host while its ORG is still suspended',
      updateDoc(doc(editor(), 'hosts', TIMED_ORG_HOST), {
        displayName: 'Renamed under lock',
      }),
    )
  })

  it('an INDEFINITE suspension is untouched by the expiry arithmetic', async () => {
    // The negative control for the fix's own failure mode. `LOCKED_HOST` has
    // no `suspendedUntilMs` at all, and every open-ended takedown on the
    // platform looks like it. A helper that read a missing expiry as a passed
    // one — `data.get('suspendedUntilMs', 0) > now` is exactly that bug —
    // would lift the lot, and would pass all four assertions above.
    const staffDb = authed(STAFF, { staff: true })
    const locked = await getDoc(doc(staffDb, 'hosts', LOCKED_HOST))
    assert.equal(
      locked.data().suspendedUntilMs ?? null, null,
      'LOCKED_HOST has grown an expiry — it is no longer the indefinite case.',
    )
    await mustDeny(
      'an editor publishing on an indefinitely suspended site',
      updateDoc(doc(editor(), 'hosts', LOCKED_HOST, 'screens', 's1'), { updatedBy: EDITOR, updatedVia: null,
        name: 'Never expires',
      }),
    )
    // And its org twin: SUSPENDED_ORG carries no expiry either.
    await mustDeny(
      'an editor publishing under an indefinite ORG suspension',
      updateDoc(doc(editor(), 'hosts', SUSPENDED_HOST, 'screens', 's1'), { updatedBy: EDITOR, updatedVia: null,
        name: 'Never expires',
      }),
    )
  })

  it('a malformed expiry fails CLOSED', async () => {
    // `suspendedUntilMs` is Admin-SDK-only, so a non-numeric value can only
    // arrive by our own bug — but the direction of that bug matters. A string
    // where a number belongs must leave the takedown standing, never lift it.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', TIMED_HOST),
        { suspendedUntilMs: 'next tuesday' },
        { merge: true },
      )
    })
    await mustDeny(
      'an editor publishing on a site whose expiry is unreadable',
      updateDoc(doc(editor(), 'hosts', TIMED_HOST, 'screens', 's1'), { updatedBy: EDITOR, updatedVia: null,
        name: 'Slipped through',
      }),
    )
  })

  it('the site still cannot buy its own thaw', async () => {
    // The bypass this change would open if the key deny-list ever slipped:
    // once rules read `suspendedUntilMs`, writing it IS lifting the
    // suspension. AGL-1507 already froze the key; this restates it against
    // the fixture where it now has teeth, so the two can never drift apart.
    for (const uid of [OWNER, EDITOR]) {
      await mustDeny(
        `${uid} back-dating suspendedUntilMs to thaw their own site`,
        updateDoc(doc(authed(uid), 'hosts', TIMED_HOST), {
          suspendedUntilMs: Date.now() - AN_HOUR,
        }),
      )
    }
  })
})

/**
 * THE PLATFORM PANIC BUTTON REACHES THE CLIENT SDK (AGL-1881).
 *
 * `lockdowns/platform` stopped every server-owned surface — pages 503 in
 * ~30s, Admin-SDK routes 423 in ~15s — and stopped the client SDK not at
 * all. `hostWritesFrozen()` was `hostSuspended() || hostOrgSuspended()`, and
 * neither of those reads `/lockdowns/platform`. So a besigner tab already
 * open kept `updateDoc`-ing `hosts/{h}/screens/{s}` straight past the panic
 * button, indefinitely — not for one token lifetime, forever, because no
 * part of the client write path ever consulted the lock. That is the exact
 * hole AGL-1965 closed for host scope and AGL-238 for org scope, left open
 * on the WIDEST scope, which is the one staff pull during a live compromise.
 *
 * Three cases, and each is load-bearing:
 *
 *  - **locked → a member's write is refused.** The bug.
 *  - **locked → STAFF still write.** The un-panic invariant from AGL-1501:
 *    a platform lockdown must never lock out the people who can lift it. It
 *    holds here for free — `isStaff()` is the first disjunct of every rule,
 *    so the staff path short-circuits before `hostWritesFrozen()` is
 *    evaluated and never pays the lock's read at all.
 *  - **expired → writes land again.** `untilMs` is an expiry that passes
 *    with no write, exactly as `suspendedUntilMs` does on the org and host
 *    carriers. The predicate shares `lockWindowActive()` with them rather
 *    than restating "active", so the three levers cannot drift.
 *
 * The fixture writes the doc the way /api/admin/lockdown leaves it, with
 * rules disabled — no client may write this collection (asserted above), and
 * a lock the test could set from a client would be a lock anyone could lift.
 */
describe('a platform lockdown freezes client writes (AGL-1881)', () => {
  const lockPlatform = async (fields) => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'lockdowns', 'platform'), {
        scope: 'platform',
        reason: 'security',
        message: 'Back soon',
        lockedAtMs: Date.now(),
        ...fields,
      })
    })
  }

  it('a member cannot publish while the platform lock is up', async () => {
    await mustAllow(
      'an editor publishing BEFORE the lock — the positive control',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'screen-1'), { updatedBy: EDITOR, updatedVia: null,
        name: 'Home',
      }),
    )
    await lockPlatform()
    await mustDeny(
      'an editor updating a screen during a platform lockdown',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'screen-1'), { updatedBy: EDITOR, updatedVia: null,
        name: 'Home, edited through the panic button',
      }),
    )
    await mustDeny(
      'an editor saving canvas nodes during a platform lockdown',
      setDoc(
        doc(authed(EDITOR), 'hosts', HOST, 'screens', 'screen-1', 'versions', 'v1'),
        { updatedBy: EDITOR, updatedVia: null, nodes: { root: { text: 'still editing' } } },
        { merge: true },
      ),
    )
    await mustDeny(
      'an admin moving the live `screens` pointer during a platform lockdown',
      updateDoc(doc(authed(OWNER), 'hosts', HOST), {
        screens: { 'screen-1': { versionId: 'v1', path: '/' } },
      }),
    )
  })

  it('STAFF still write — the un-panic invariant (AGL-1501)', async () => {
    await lockPlatform()
    const staffDb = authed(STAFF, { staff: true })
    await mustAllow(
      'staff updating a screen during a platform lockdown',
      updateDoc(doc(staffDb, 'hosts', HOST, 'screens', 'screen-1'), { updatedBy: STAFF, updatedVia: null,
        name: 'Staff working inside the lock',
      }),
    )
    await mustAllow(
      'staff moving the live `screens` pointer during a platform lockdown',
      updateDoc(doc(staffDb, 'hosts', HOST), {
        screens: { 'screen-1': { versionId: 'v1', path: '/' } },
      }),
    )
  })

  it('an EXPIRED platform lock stops freezing, with no write to lift it', async () => {
    await lockPlatform({ untilMs: Date.now() - AN_HOUR })
    await mustAllow(
      'an editor publishing after the platform lock expired',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'screen-1'), { updatedBy: EDITOR, updatedVia: null,
        name: 'Home, restored',
      }),
    )
  })

  it('a STILL-RUNNING timed platform lock keeps freezing', async () => {
    // Without this, the case above passes just as well against a predicate
    // that reads every lock as expired — which is the fix deleting itself.
    await lockPlatform({ untilMs: Date.now() + AN_HOUR })
    await mustDeny(
      'an editor publishing during a timed platform lockdown',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'screen-1'), { updatedBy: EDITOR, updatedVia: null,
        name: 'Home, edited',
      }),
    )
  })

  it('a MALFORMED expiry leaves the lock standing', async () => {
    // The `suspensionActive()` posture, shared: the field is Admin-SDK-only,
    // so a non-number can only arrive through our own bug, and failing
    // closed is the right way round to be wrong about a panic button.
    await lockPlatform({ untilMs: 'soon' })
    await mustDeny(
      'an editor publishing under a lock with a junk expiry',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'screen-1'), { updatedBy: EDITOR, updatedVia: null,
        name: 'Home, edited',
      }),
    )
  })

  it('no platform doc means no freeze — the everyday path is untouched', async () => {
    await mustAllow(
      'an editor publishing with no platform lockdown document at all',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'screens', 'screen-1'), { updatedBy: EDITOR, updatedVia: null,
        name: 'Home',
      }),
    )
  })
})

/**
 * The org half of AGL-1501 (AGL-1507): `suspendedReasonCode`/
 * `suspendedMessage`/`suspendedUntilMs` joined `suspendedAt` on BOTH deny
 * branches of the org update rule. The manager branch is already swept by the
 * AGL-1355 parsed-list loop above, so what this adds is (a) the floor — the
 * three names must stay ON the parsed list, so deleting one from the rules
 * goes red by name here rather than silently shrinking the loop — and (b) the
 * billing-staff branch, which the parser does not read.
 */
describe('the org suspended* additions are on both deny branches (AGL-1507)', () => {
  const NEW_ORG_KEYS = ['suspendedReasonCode', 'suspendedMessage', 'suspendedUntilMs']

  it('the three new keys are on the parsed manager deny list', () => {
    for (const key of NEW_ORG_KEYS) {
      assert.ok(
        orgAdminDenied().includes(key),
        `\`${key}\` fell off the member branch's deny list — an org admin ` +
          `with the client SDK could now ${key === 'suspendedUntilMs'
            ? 'shorten their own suspension'
            : 'rewrite their own suspension record'} (AGL-1501).`,
      )
    }
  })

  it('billing staff cannot write the new keys; neither can super staff (AGL-1517)', async () => {
    const billingStaffDb = authed(STAFF, { staff: true, staffRole: 'billing' })
    for (const key of NEW_ORG_KEYS) {
      await mustDeny(
        `orgs/{orgId} { ${key} } as billing staff`,
        updateDoc(doc(billingStaffDb, 'orgs', ORG), {
          [key]: key === 'suspendedUntilMs' ? 1 : 'laundered',
        }),
      )
    }
    // Bundled with a write billing staff legitimately makes. The carrier used
    // to be `plan`, which AGL-1795 denies to every client — so this case would
    // now pass even with `suspendedUntilMs` off the list, proving nothing about
    // the key it names. The carrier has to be a key that still LANDS on its
    // own, or the smuggling test tests the carrier.
    await mustDeny(
      'smuggling suspendedUntilMs inside an org rename',
      updateDoc(doc(billingStaffDb, 'orgs', ORG), {
        name: 'Acme Renamed', suspendedUntilMs: 1,
      }),
    )
    // Positive control: the deny is the key diff, not the branch. Same move as
    // above — `plan` was this control until AGL-1795 closed it client-side.
    await mustAllow(
      'billing staff still renaming the org',
      updateDoc(doc(billingStaffDb, 'orgs', ORG), { name: 'Acme Billing' }),
    )
    // The super-staff mustAllow that used to sit here was AGL-1507's
    // documented positive control. AGL-1517 flipped it: with the last client
    // writer gone (AGL-1505), a super-staff client write of the family is a
    // flag without the fan-out, so the full deny matrix lives in the
    // describe below.
    await mustDeny(
      'super staff writing the suspension record from the client',
      updateDoc(doc(authed(STAFF, { staff: true, staffRole: 'super' }), 'orgs', ORG), {
        suspendedReasonCode: 'abuse', suspendedMessage: 'Suspended',
        suspendedUntilMs: Date.now() + 86_400_000,
      }),
    )
  })

  it('a manager cannot write them, alone or bundled with a legit key', async () => {
    for (const key of NEW_ORG_KEYS) {
      await mustDeny(
        `orgs/{orgId} { ${key} } as the org owner`,
        updateDoc(doc(authed(OWNER), 'orgs', ORG), {
          [key]: key === 'suspendedUntilMs' ? 1 : 'self-served',
        }),
      )
    }
    await mustDeny(
      'smuggling suspendedMessage inside a rename',
      updateDoc(doc(authed(OWNER), 'orgs', ORG), {
        name: 'Innocent', suspendedMessage: 'all clear',
      }),
    )
    // The branch itself still works.
    await mustAllow(
      'the owner still renaming the org',
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { name: 'Acme Again' }),
    )
  })
})

/**
 * AGL-1517: the org `suspended*` family is Admin-SDK-only for EVERY client —
 * super staff included. AGL-1505 removed the last legitimate client writer
 * (the legacy staff toggle now POSTs /api/admin/lockdown), so a super-staff
 * client write of these keys can only be the AGL-1505 bug reborn: the flag
 * set with none of the four effects that make it real (the `orgSuspended`
 * member projection fan-out, token revocation, tenant ISR eviction, the
 * audit row). The super branch used to bypass every key diff; it now carries
 * its own `hasAny` over the five-key family, with `erasureRequestedAt`
 * deliberately left OFF it — the erasure toggle still writes that key
 * client-side as super staff.
 */
describe('the org suspended* family is Admin-SDK-only — even for super staff (AGL-1517)', () => {
  // `suspended` is the stored in-force flag the staff Organizations list
  // filters by (AGL-3416), written beside the family and nowhere else.
  const ORG_SUSPENSION_KEYS = [
    'suspendedAt', 'suspendedReason', 'suspendedReasonCode',
    'suspendedMessage', 'suspendedUntilMs', 'suspended',
  ]

  it('super staff cannot set, clear, shorten or smuggle any suspended* key', async () => {
    const superStaffDb = authed(STAFF, { staff: true, staffRole: 'super' })
    for (const key of ORG_SUSPENSION_KEYS) {
      await mustDeny(
        `orgs/{orgId} { ${key} } as super staff`,
        updateDoc(doc(superStaffDb, 'orgs', ORG), {
          [key]: key === 'suspendedAt'
            ? new Date()
            : key === 'suspendedUntilMs' ? Date.now() + 86_400_000 : 'bare-flag',
        }),
      )
    }
    // Now suspend the org the real way (Admin SDK) and prove the client
    // cannot LIFT it either — clearing a key, shortening the sentence, or
    // laundering a clear inside a key the super branch does allow. `hasAny`
    // bites on the whole diff, so the bundle fails with the smuggled key.
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'orgs', ORG), {
        suspendedAt: new Date(), suspendedReason: 'manual',
        suspendedReasonCode: 'manual', suspendedMessage: 'Suspended',
        suspendedUntilMs: Date.now() + 86_400_000, suspended: true,
      })
    })
    for (const key of ORG_SUSPENSION_KEYS) {
      await mustDeny(
        `clearing orgs/{orgId}.${key} as super staff`,
        updateDoc(doc(superStaffDb, 'orgs', ORG), { [key]: deleteField() }),
      )
    }
    await mustDeny(
      'super staff lowering suspendedUntilMs',
      updateDoc(doc(superStaffDb, 'orgs', ORG), { suspendedUntilMs: 1 }),
    )
    await mustDeny(
      'smuggling the lift inside an enabledPlugins write',
      updateDoc(doc(superStaffDb, 'orgs', ORG), {
        enabledPlugins: ['paid'], suspendedAt: deleteField(),
      }),
    )
  })

  it('the carve-outs hold: erasureRequestedAt, the super branch, the Admin SDK', async () => {
    const superStaffDb = authed(STAFF, { staff: true, staffRole: 'super' })
    // `erasureRequestedAt` is deliberately NOT on the super deny list — the
    // erasure toggle still writes it client-side (AGL-1517's one carve-out).
    await mustAllow(
      'super staff writing erasureRequestedAt from the client',
      updateDoc(doc(superStaffDb, 'orgs', ORG), {
        erasureRequestedAt: new Date(),
      }),
    )
    // The branch itself still works — the deny is five keys, not the token.
    await mustAllow(
      'super staff still writing an org key denied to everyone else',
      updateDoc(doc(superStaffDb, 'orgs', ORG), { enabledPlugins: ['paid'] }),
    )
    // Positive control for the ONLY remaining writer: /api/admin/lockdown
    // goes through the Admin SDK, which rules never applied to —
    // `withSecurityRulesDisabled` is that path in the emulator. The family
    // lands, and a member still reads the suspension the tenant runtime
    // renders from.
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'orgs', ORG), {
        suspendedAt: new Date(), suspendedReason: 'security',
        suspendedReasonCode: 'security', suspendedMessage: 'Locked',
        suspendedUntilMs: Date.now() + 86_400_000,
      })
    })
    const snapshot = await getDoc(doc(authed(VIEWER), 'orgs', ORG))
    assert.equal(snapshot.data().suspendedReasonCode, 'security')
  })
})

/**
 * AGL-1795: `plan`, `entitlements` and `releaseFlags` are Admin-SDK-only for
 * EVERY client, staff included.
 *
 * AGL-1786 moved the staff override to POST /api/admin/org-override, which
 * validates the reason with `normalizeOrgOverrideReason` and commits the org
 * document and its `adminAudit` row with the Admin SDK in one batch. That made
 * it the last client writer of these three keys — what is left on this document
 * from a browser is the org rename (the member branch, which already excluded
 * them) and the erasure toggle's `erasureRequestedAt`.
 *
 * So this narrowing is what turns the reason gate into a boundary. It has to
 * be, because the rules cannot police the reason itself: `adminAudit` is
 * `allow read, create: if isStaff()` and validates no shape at all, so a
 * `reason` predicate on `org.override` rows would imply the other actions'
 * rows are validated when they are not (AGL-1652 declined it for exactly that,
 * and the judgement stands). Closing the WRITE is the thing rules can say
 * honestly. A staff session with the client SDK can still create a junk audit
 * row; what it can no longer do is change a fee percentage.
 *
 * THE ROLE SPLIT IS GONE FROM HERE, and that is the finding rather than an
 * oversight. It was `releaseFlags` super-only, `plan`/`entitlements` open to
 * billing staff. Once both branches deny all three there is no split left for a
 * rule to draw — it moved into the route, which re-checks the role server-side
 * because the Admin SDK bypasses rules. The distinction the route draws IS
 * expressible here (`affectedKeys()` is value-based, which the "named but
 * unchanged" case below proves, and that is precisely "the change, not the
 * payload"); it is simply vacuous once neither branch may write any of them.
 *
 * The sequencing was the whole risk and it is spent: the route reached
 * production in 72869652f before these rules narrow. A console tab still
 * serving the pre-AGL-1786 bundle is the one thing this refuses with no
 * fallback.
 */
describe('plan/entitlements/releaseFlags are Admin-SDK-only — even for staff (AGL-1795)', () => {
  const OVERRIDE_KEYS = ['plan', 'entitlements', 'releaseFlags']
  // A missing `staffRole` reads as 'super' (the AGL-206 migration path), so
  // pre-RBAC staff are a third principal and not a rounding error.
  const PRINCIPALS = [
    ['super staff', { staff: true, staffRole: 'super' }],
    ['billing staff', { staff: true, staffRole: 'billing' }],
    ['pre-RBAC staff (no staffRole claim)', { staff: true }],
  ]
  const staffDb = (tokens) => authed(STAFF, tokens)

  /** A real change for each key — the shapes the override dialog writes. */
  const changed = (key) =>
    key === 'plan'
      ? 'enterprise'
      : key === 'entitlements'
        ? { maxSeats: 500, transactionFeePhysicalPct: 0.5 }
        : { newCheckout: true }
  /** Byte-identical to what the seed below stores. */
  const unchanged = (key) =>
    key === 'plan'
      ? 'pro'
      : key === 'entitlements'
        ? { maxSeats: 10 }
        : { newCheckout: false }

  beforeEach(async () => {
    // The shared seed carries `plan` only. The other two must EXIST, or the
    // "named but unchanged" case degenerates into an ADD — which really is a
    // change, and would pass while proving the opposite of what it claims.
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'orgs', ORG), {
        entitlements: unchanged('entitlements'),
        releaseFlags: unchanged('releaseFlags'),
      })
    })
  })

  it('refuses a staff client write of each key, in every shape, for every role', async () => {
    for (const [who, tokens] of PRINCIPALS) {
      const db = staffDb(tokens)
      for (const key of OVERRIDE_KEYS) {
        await mustDeny(
          `${who} setting orgs/{orgId}.${key}`,
          updateDoc(doc(db, 'orgs', ORG), { [key]: changed(key) }),
        )
        // Clearing is a change too — this is how an override is REMOVED, and
        // a deny-list that only caught additions would leave the removal open.
        await mustDeny(
          `${who} clearing orgs/{orgId}.${key}`,
          updateDoc(doc(db, 'orgs', ORG), { [key]: deleteField() }),
        )
        // The merge-set is the exact shape the pre-AGL-1786 console used, and
        // the shape a staff session would reach for from a browser console.
        await mustDeny(
          `${who} merge-setting orgs/{orgId}.${key}`,
          setDoc(doc(db, 'orgs', ORG), { [key]: changed(key) }, { merge: true }),
        )
        // Smuggled inside a write the branch does allow. `hasAny` bites on the
        // whole diff, so the bundle has to fail with the smuggled key.
        await mustDeny(
          `${who} smuggling ${key} inside an org rename`,
          updateDoc(doc(db, 'orgs', ORG), {
            name: 'Innocent Rename', [key]: changed(key),
          }),
        )
      }
      // A nested field path is the same top-level diff and must not slip past.
      await mustDeny(
        `${who} setting orgs/{orgId}.entitlements.maxSeats by field path`,
        updateDoc(doc(db, 'orgs', ORG), { 'entitlements.maxSeats': 5000 }),
      )
      await mustDeny(
        `${who} forcing one release flag by field path`,
        updateDoc(doc(db, 'orgs', ORG), { 'releaseFlags.newCheckout': true }),
      )
      // All three at once is what the override dialog actually sent.
      await mustDeny(
        `${who} writing the whole override the dialog used to send`,
        setDoc(
          doc(db, 'orgs', ORG),
          {
            plan: changed('plan'),
            entitlements: changed('entitlements'),
            releaseFlags: changed('releaseFlags'),
          },
          { merge: true },
        ),
      )
    }
  })

  it('refuses the override even when a well-formed audit row rides with it', async () => {
    // The batch AGL-1784 built, with a reason AGL-1652 asked for. `adminAudit`
    // validates no shape, so the row is not what is being refused — and the
    // batch being atomic is what makes the refusal total. This is the case
    // that says the reason gate is now a boundary rather than a dialog: the
    // only way to write these keys is the route that mints the reason.
    const db = staffDb({ staff: true, staffRole: 'billing' })
    const batch = writeBatch(db)
    batch.set(
      doc(db, 'orgs', ORG),
      { entitlements: changed('entitlements') },
      { merge: true },
    )
    batch.set(doc(collection(db, 'adminAudit')), {
      actorUid: STAFF,
      action: 'org.override',
      target: `orgs/${ORG}`,
      reason: 'enterprise deal',
      before: { entitlements: unchanged('entitlements') },
      after: { entitlements: changed('entitlements') },
      at: new Date(),
    })
    await mustDeny('a client override batch carrying its own reason', batch.commit())
    // And nothing landed — the atomic refusal, not just a refused first write.
    const snapshot = await getDoc(doc(authed(VIEWER), 'orgs', ORG))
    assert.deepEqual(snapshot.data().entitlements, unchanged('entitlements'))
  })

  it('naming a key without CHANGING it is still not a change — affectedKeys is value-based', async () => {
    // The premise AGL-1786 enforced the route's role split on: every override
    // write NAMES `releaseFlags`, and refusing billing staff for naming it
    // unchanged would take away quota overrides they can make today. That
    // reasoning is only sound if `diff().affectedKeys()` compares VALUES, not
    // the payload's key set. It does — asserted rather than assumed, because
    // if it did not, the route's gate would be refusing legitimate work.
    const db = staffDb({ staff: true, staffRole: 'billing' })
    await mustAllow(
      'billing staff renaming the org while re-sending all three keys unchanged',
      setDoc(
        doc(db, 'orgs', ORG),
        {
          name: 'Acme Renamed',
          plan: unchanged('plan'),
          entitlements: unchanged('entitlements'),
          releaseFlags: unchanged('releaseFlags'),
        },
        { merge: true },
      ),
    )
    // The twin: one value differs by one nested field and the same write is
    // refused. Without this, the case above would pass for a rule that had
    // simply stopped looking at the keys.
    await mustDeny(
      'the same write with ONE nested release flag flipped',
      setDoc(
        doc(db, 'orgs', ORG),
        {
          name: 'Acme Renamed',
          plan: unchanged('plan'),
          entitlements: unchanged('entitlements'),
          releaseFlags: { newCheckout: true },
        },
        { merge: true },
      ),
    )
  })

  it('the erasure batch — the last client writer of a staff key — still commits', async () => {
    // AGL-1786 deliberately left this a client `writeBatch`, so it is the
    // write this narrowing was most likely to break. It touches
    // `erasureRequestedAt`, which stays OFF the super branch's deny-list.
    const db = staffDb({ staff: true, staffRole: 'super' })
    const requestBatch = writeBatch(db)
    requestBatch.set(
      doc(db, 'orgs', ORG),
      { erasureRequestedAt: new Date(), updatedAt: new Date() },
      { merge: true },
    )
    requestBatch.set(doc(collection(db, 'adminAudit')), {
      actorUid: STAFF,
      action: 'org.erasureRequested',
      target: `orgs/${ORG}`,
      before: { erasureRequested: false },
      after: { erasureRequested: true },
      at: new Date(),
    })
    await mustAllow(
      'the AGL-1784 erasure request batch as super staff',
      requestBatch.commit(),
    )
    // Cancelling clears the flag with deleteField(), a different diff shape.
    const cancelBatch = writeBatch(db)
    cancelBatch.set(
      doc(db, 'orgs', ORG),
      { erasureRequestedAt: deleteField(), updatedAt: new Date() },
      { merge: true },
    )
    cancelBatch.set(doc(collection(db, 'adminAudit')), {
      actorUid: STAFF,
      action: 'org.erasureCanceled',
      target: `orgs/${ORG}`,
      before: { erasureRequested: true },
      after: { erasureRequested: false },
      at: new Date(),
    })
    await mustAllow(
      'the erasure batch cancelling the request',
      cancelBatch.commit(),
    )
  })

  it('both staff branches survive — the deny is three keys, not the token', async () => {
    await mustAllow(
      'super staff still writing an org key denied to everyone else',
      updateDoc(doc(staffDb({ staff: true, staffRole: 'super' }), 'orgs', ORG), {
        enabledPlugins: ['paid'],
      }),
    )
    await mustAllow(
      'billing staff still renaming the org',
      updateDoc(
        doc(staffDb({ staff: true, staffRole: 'billing' }), 'orgs', ORG),
        { name: 'Acme Billing' },
      ),
    )
    await mustAllow(
      'the org owner still renaming the org',
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { name: 'Acme Again' }),
    )
  })

  it('the route still does all of it — the Admin SDK is not subject to rules', async () => {
    // The positive control for what was refused above. A billing-staff quota
    // override and a super-staff release-flag flip did not stop being
    // possible; they stopped being possible FROM A CLIENT.
    // `withSecurityRulesDisabled` is /api/admin/org-override's path in the
    // emulator, batch and audit row and all.
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      const batch = writeBatch(db)
      batch.set(
        doc(db, 'orgs', ORG),
        {
          plan: changed('plan'),
          entitlements: changed('entitlements'),
          releaseFlags: changed('releaseFlags'),
        },
        { merge: true },
      )
      batch.set(doc(collection(db, 'adminAudit')), {
        actorUid: STAFF,
        action: 'org.override',
        target: `orgs/${ORG}`,
        reason: 'enterprise deal',
        at: new Date(),
      })
      await batch.commit()
    })
    // And a member still READS the override every console surface gates
    // features on — a narrowing that broke the read would break every site.
    const snapshot = await getDoc(doc(authed(VIEWER), 'orgs', ORG))
    assert.equal(snapshot.data().plan, 'enterprise')
    assert.equal(snapshot.data().entitlements.transactionFeePhysicalPct, 0.5)
    assert.equal(snapshot.data().releaseFlags.newCheckout, true)
  })
})

/**
 * AGL-1813: `discount`, `enterprise`, `brandingProfile` and `billingStatus`
 * are Admin-SDK-only for EVERY client, staff included.
 *
 * After AGL-1795 the billing-staff branch still allowed all four, and the
 * super branch allowed them too — keys an org ADMIN had been denied since
 * AGL-1354, for reasons that reach a staff browser console just as well: a
 * self-served `discount` or `enterprise` falsifies the MRR rollup, a
 * client-written `brandingProfile.customConsoleDomain` is a ROUTING input
 * (AGL-1099), and a hand-set `billingStatus` shows every member a dunning
 * state the webhook never derived. Doing any of it client-side writes no
 * `adminAudit` row.
 *
 * The AGL-1795 safety argument, re-established per key rather than assumed:
 *  - `discount` — written only by /api/admin/org-discount (apply/remove,
 *    audited) and the Stripe webhook's coupon mirror;
 *  - `enterprise` — NO in-product writer at all: the pre-AGL-1118 comped
 *    marker is only read (`isEnterpriseOrg`), and its one writer anywhere is
 *    the migrate-enterprise-plan.mjs Admin-SDK script;
 *  - `brandingProfile` — written only by /api/orgs/settings `update-branding`
 *    behind `checkEntitlement(org, 'whiteLabel')`;
 *  - `billingStatus` — stamped only by `writeOrgBilling`'s status mirror.
 * A fresh sweep for this issue confirmed the erasure batch is still the only
 * client Web SDK write to a top-level org document anywhere in the repo.
 */
describe('discount/enterprise/brandingProfile/billingStatus are Admin-SDK-only — even for staff (AGL-1813)', () => {
  const COMMERCIAL_KEYS = ['discount', 'enterprise', 'brandingProfile', 'billingStatus']
  // Same three principals as AGL-1795: a missing `staffRole` reads as super.
  const PRINCIPALS = [
    ['super staff', { staff: true, staffRole: 'super' }],
    ['billing staff', { staff: true, staffRole: 'billing' }],
    ['pre-RBAC staff (no staffRole claim)', { staff: true }],
  ]
  const staffDb = (tokens) => authed(STAFF, tokens)

  /** A real change for each key — the shapes the legitimate routes write. */
  const changed = (key) =>
    key === 'discount'
      ? { percentOff: 100, couponId: 'coupon_free' }
      : key === 'enterprise'
        ? true
        : key === 'brandingProfile'
          ? { productName: 'Acme Cloud', customConsoleDomain: 'app.acme.test' }
          : 'active'
  /** Byte-identical to what the seed below stores. */
  const unchanged = (key) =>
    key === 'discount'
      ? { percentOff: 20, couponId: 'coupon_std' }
      : key === 'enterprise'
        ? false
        : key === 'brandingProfile'
          ? { productName: 'Acme' }
          : 'past_due'

  beforeEach(async () => {
    // The shared seed carries none of the four. They must EXIST, or the
    // clearing case degenerates into a no-op diff (affectedKeys compares
    // VALUES, so deleting an absent key is not a change and would pass while
    // proving nothing).
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'orgs', ORG), {
        discount: unchanged('discount'),
        enterprise: unchanged('enterprise'),
        brandingProfile: unchanged('brandingProfile'),
        billingStatus: unchanged('billingStatus'),
      })
    })
  })

  it('refuses a staff client write of each key, in every shape, for every role', async () => {
    for (const [who, tokens] of PRINCIPALS) {
      const db = staffDb(tokens)
      for (const key of COMMERCIAL_KEYS) {
        await mustDeny(
          `${who} setting orgs/{orgId}.${key}`,
          updateDoc(doc(db, 'orgs', ORG), { [key]: changed(key) }),
        )
        // Clearing is a change too — removing a discount or the comped
        // marker is exactly the write a staff session would reach for.
        await mustDeny(
          `${who} clearing orgs/{orgId}.${key}`,
          updateDoc(doc(db, 'orgs', ORG), { [key]: deleteField() }),
        )
        // The merge-set is the shape a browser console reaches for.
        await mustDeny(
          `${who} merge-setting orgs/{orgId}.${key}`,
          setDoc(doc(db, 'orgs', ORG), { [key]: changed(key) }, { merge: true }),
        )
        // Smuggled inside a write the branch does allow — `hasAny` bites on
        // the whole diff, so the bundle must fail with the smuggled key.
        await mustDeny(
          `${who} smuggling ${key} inside an org rename`,
          updateDoc(doc(db, 'orgs', ORG), {
            name: 'Innocent Rename', [key]: changed(key),
          }),
        )
      }
      // A nested field path is the same top-level diff and must not slip
      // past — `customConsoleDomain` is the AGL-1099 routing input, and
      // `discount.percentOff` is the number the MRR rollup reads.
      await mustDeny(
        `${who} pointing brandingProfile.customConsoleDomain by field path`,
        updateDoc(doc(db, 'orgs', ORG), {
          'brandingProfile.customConsoleDomain': 'app.acme.test',
        }),
      )
      await mustDeny(
        `${who} deepening discount.percentOff by field path`,
        updateDoc(doc(db, 'orgs', ORG), { 'discount.percentOff': 100 }),
      )
    }
  })

  it('naming the four without CHANGING them is still not a change', async () => {
    // The AGL-1795 premise holds for this key family too: a client that
    // re-sends the whole org document unchanged (a naive save) is judged on
    // the DIFF, so denying the keys does not refuse it.
    const db = staffDb({ staff: true, staffRole: 'billing' })
    await mustAllow(
      'billing staff renaming the org while re-sending all four keys unchanged',
      setDoc(
        doc(db, 'orgs', ORG),
        {
          name: 'Acme Renamed',
          discount: unchanged('discount'),
          enterprise: unchanged('enterprise'),
          brandingProfile: unchanged('brandingProfile'),
          billingStatus: unchanged('billingStatus'),
        },
        { merge: true },
      ),
    )
    // The twin: one nested value differs and the same write is refused.
    await mustDeny(
      'the same write with ONE nested discount field changed',
      setDoc(
        doc(db, 'orgs', ORG),
        {
          name: 'Acme Renamed',
          discount: { percentOff: 100, couponId: 'coupon_std' },
          enterprise: unchanged('enterprise'),
          brandingProfile: unchanged('brandingProfile'),
          billingStatus: unchanged('billingStatus'),
        },
        { merge: true },
      ),
    )
  })

  it('both staff branches and the erasure batch survive the narrowing', async () => {
    // The deny is four keys, not the token: each branch keeps a write only
    // it can make (super: enabledPlugins; billing: the rename).
    await mustAllow(
      'super staff still writing an org key denied to everyone else',
      updateDoc(doc(staffDb({ staff: true, staffRole: 'super' }), 'orgs', ORG), {
        enabledPlugins: ['paid'],
      }),
    )
    await mustAllow(
      'billing staff still renaming the org',
      updateDoc(
        doc(staffDb({ staff: true, staffRole: 'billing' }), 'orgs', ORG),
        { name: 'Acme Billing' },
      ),
    )
    // The last legitimate client writer of a staff key, both directions —
    // the write every org-rule narrowing is most likely to break.
    const db = staffDb({ staff: true, staffRole: 'super' })
    const requestBatch = writeBatch(db)
    requestBatch.set(
      doc(db, 'orgs', ORG),
      { erasureRequestedAt: new Date(), updatedAt: new Date() },
      { merge: true },
    )
    requestBatch.set(doc(collection(db, 'adminAudit')), {
      actorUid: STAFF,
      action: 'org.erasureRequested',
      target: `orgs/${ORG}`,
      before: { erasureRequested: false },
      after: { erasureRequested: true },
      at: new Date(),
    })
    await mustAllow(
      'the erasure request batch beside the AGL-1813 narrowing',
      requestBatch.commit(),
    )
    const cancelBatch = writeBatch(db)
    cancelBatch.set(
      doc(db, 'orgs', ORG),
      { erasureRequestedAt: deleteField(), updatedAt: new Date() },
      { merge: true },
    )
    cancelBatch.set(doc(collection(db, 'adminAudit')), {
      actorUid: STAFF,
      action: 'org.erasureCanceled',
      target: `orgs/${ORG}`,
      before: { erasureRequested: true },
      after: { erasureRequested: false },
      at: new Date(),
    })
    await mustAllow(
      'the erasure batch cancelling the request',
      cancelBatch.commit(),
    )
  })

  it('the legitimate server paths still write, and members still read', async () => {
    // /api/admin/org-discount, the webhook mirror, `update-branding` and
    // `writeOrgBilling` all go through the Admin SDK, which rules never see —
    // `withSecurityRulesDisabled` is that path in the emulator.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'orgs', ORG),
        {
          discount: changed('discount'),
          brandingProfile: changed('brandingProfile'),
          billingStatus: changed('billingStatus'),
        },
        { merge: true },
      )
    })
    // A member still reads the branding the console chrome renders from and
    // the dunning banner's status string — the whole reason both live on the
    // member-readable org doc.
    const snapshot = await getDoc(doc(authed(VIEWER), 'orgs', ORG))
    assert.equal(snapshot.data().discount.percentOff, 100)
    assert.equal(snapshot.data().brandingProfile.productName, 'Acme Cloud')
    assert.equal(snapshot.data().billingStatus, 'active')
  })
})

/**
 * AGL-3965: `aiTier` says which Aglyn AI tier `seatAddons.aiAddon` is, so it
 * decides how many credits the add-on adds to the org's one AI pool — an
 * ENTITLEMENT INPUT beside `seatAddons`. It is written only by the billing
 * webhook, `/api/billing/addons`, the plan-switch route and the tier
 * migration, all Admin SDK, from the subscription's own item. A client that
 * could write it would buy Spark and resolve Studio's 149,000 credits.
 *
 * Denied on all three update branches: the org owner/admin, super staff and
 * billing staff.
 */
describe('the Aglyn AI tier is Admin-SDK-only for every client (AGL-3965)', () => {
  const PRINCIPALS = [
    ['the org owner', OWNER, {}],
    ['super staff', STAFF, { staff: true, staffRole: 'super' }],
    ['billing staff', STAFF, { staff: true, staffRole: 'billing' }],
  ]

  beforeEach(async () => {
    // It must EXIST for clearing to be a change (affectedKeys compares values).
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'orgs', ORG), {
        seatAddons: { aiAddon: 1 },
        aiTier: 'spark',
      })
    })
  })

  it('refuses setting, clearing, merge-setting and smuggling it, for each principal', async () => {
    for (const [who, uid, tokens] of PRINCIPALS) {
      const db = authed(uid, tokens)
      await mustDeny(
        `${who} setting orgs/{orgId}.aiTier`,
        updateDoc(doc(db, 'orgs', ORG), { aiTier: 'studio' }),
      )
      await mustDeny(
        `${who} clearing orgs/{orgId}.aiTier`,
        updateDoc(doc(db, 'orgs', ORG), { aiTier: deleteField() }),
      )
      await mustDeny(
        `${who} merge-setting orgs/{orgId}.aiTier`,
        setDoc(doc(db, 'orgs', ORG), { aiTier: 'studio' }, { merge: true }),
      )
      await mustDeny(
        `${who} smuggling aiTier inside an org rename`,
        updateDoc(doc(db, 'orgs', ORG), { name: 'Innocent Rename', aiTier: 'studio' }),
      )
    }
  })

  it('the positive control: re-sending it unchanged is not a change', async () => {
    await mustAllow(
      'the owner renaming the org while re-sending aiTier unchanged',
      updateDoc(doc(authed(OWNER), 'orgs', ORG), { name: 'Acme Goods', aiTier: 'spark' }),
    )
  })
})

/**
 * AGL-1824: the AGL-1028 vestigial billing trio (`seatAddons`,
 * `stripeCustomerId`, `subscription`) is Admin-SDK-only for EVERY client,
 * staff included — and the identity quartet (`sso`, `slug`, `ownerUid`,
 * `hosts`) is denied to the SUPER branch, the last branch allowing it.
 *
 * The trio is vestigial (the real copies live in `billing/stripe` since
 * AGL-1028) but NOT dead: `readOrgBilling` falls back to the org-doc fields
 * when the billing subdoc is missing, and `findOrgIdByStripeCustomer` falls
 * back to a `where('stripeCustomerId' == …)` query on `orgs` — so a
 * client-written `stripeCustomerId` on an org without a billing doc was an
 * input to webhook → org resolution.
 *
 * The AGL-1795 safety argument, re-established per key rather than assumed:
 *  - `seatAddons`/`stripeCustomerId`/`subscription` — written only by
 *    `writeOrgBilling` (Admin-SDK batch; `writeInline` defaults OFF and
 *    nothing passes it) and the backfill-org-billing.mjs /
 *    drop-inline-org-billing.mjs scripts. Both fallbacks are Admin-SDK
 *    READS, so the deny cannot break the healing path;
 *  - `sso` — written only by /api/orgs/sso behind the `ssoEnabled`
 *    entitlement (the AGL-1354 auth-routing analysis);
 *  - `slug` — written only by the organizations.ts create/rename
 *    transactions that keep the `orgSlugs` index true;
 *  - `ownerUid` — written only by org create and the ownership transfer in
 *    /api/orgs/settings;
 *  - `hosts` — written only by the host APIs and the erase path.
 * A fresh sweep for this issue confirmed the erasure batch is still the only
 * client Web SDK write to a top-level org document anywhere in the repo.
 */
describe('the vestigial billing trio and the identity quartet are Admin-SDK-only for staff (AGL-1824)', () => {
  const SEVEN_KEYS = [
    'seatAddons', 'stripeCustomerId', 'subscription',
    'sso', 'slug', 'ownerUid', 'hosts',
  ]
  // Same three principals as AGL-1795/1813: a missing `staffRole` reads as
  // super. The billing role was already denied the identity quartet
  // (AGL-1354) — it stays in the matrix so the four shapes below keep proving
  // that, while the trio and the super/pre-RBAC rows are the new fact.
  const PRINCIPALS = [
    ['super staff', { staff: true, staffRole: 'super' }],
    ['billing staff', { staff: true, staffRole: 'billing' }],
    ['pre-RBAC staff (no staffRole claim)', { staff: true }],
  ]
  const staffDb = (tokens) => authed(STAFF, tokens)

  /** A real change per key — the shapes the legitimate owners write. */
  const changed = (key) =>
    ({
      seatAddons: { sites: 25 },
      stripeCustomerId: 'cus_attacker',
      subscription: { status: 'active', priceId: 'price_enterprise' },
      sso: { tenantId: 'tenant-attacker', provider: 'saml.attacker' },
      slug: 'stolen',
      ownerUid: STAFF,
      hosts: { [HOST]: true, 'evil-host': true },
    })[key]
  /** Byte-identical to the seed (shared seed + the beforeEach below). */
  const unchanged = (key) =>
    ({
      seatAddons: { sites: 2 },
      stripeCustomerId: 'cus_acme',
      subscription: { status: 'past_due', priceId: 'price_pro' },
      sso: { tenantId: 'tenant-acme', provider: 'saml.acme' },
      slug: 'acme',
      ownerUid: OWNER,
      hosts: { [HOST]: true },
    })[key]

  beforeEach(async () => {
    // The shared seed carries `slug`/`ownerUid`/`hosts` but none of the trio
    // or `sso`. All seven must EXIST, or the clearing case degenerates into a
    // no-op diff (affectedKeys compares VALUES, so deleting an absent key is
    // not a change and would pass while proving nothing).
    await env.withSecurityRulesDisabled(async (context) => {
      await updateDoc(doc(context.firestore(), 'orgs', ORG), {
        seatAddons: unchanged('seatAddons'),
        stripeCustomerId: unchanged('stripeCustomerId'),
        subscription: unchanged('subscription'),
        sso: unchanged('sso'),
      })
    })
  })

  it('refuses a staff client write of each key, in every shape, for every role', async () => {
    for (const [who, tokens] of PRINCIPALS) {
      const db = staffDb(tokens)
      for (const key of SEVEN_KEYS) {
        await mustDeny(
          `${who} setting orgs/{orgId}.${key}`,
          updateDoc(doc(db, 'orgs', ORG), { [key]: changed(key) }),
        )
        // Clearing is a change too — and for `stripeCustomerId` it is the
        // write that would detach an org from its Stripe customer.
        await mustDeny(
          `${who} clearing orgs/{orgId}.${key}`,
          updateDoc(doc(db, 'orgs', ORG), { [key]: deleteField() }),
        )
        // The merge-set is the shape a browser console reaches for.
        await mustDeny(
          `${who} merge-setting orgs/{orgId}.${key}`,
          setDoc(doc(db, 'orgs', ORG), { [key]: changed(key) }, { merge: true }),
        )
        // Smuggled inside a write the branch does allow — `hasAny` bites on
        // the whole diff, so the bundle must fail with the smuggled key.
        await mustDeny(
          `${who} smuggling ${key} inside an org rename`,
          updateDoc(doc(db, 'orgs', ORG), {
            name: 'Innocent Rename', [key]: changed(key),
          }),
        )
      }
      // A nested field path is the same top-level diff and must not slip
      // past — `subscription.status` is what `orgBillingStatusFrom` derives
      // the dunning banner from, `sso.tenantId` decides which GCIP tenant
      // signs the org in, and a new `hosts.*` entry is a projection claim.
      await mustDeny(
        `${who} flipping subscription.status by field path`,
        updateDoc(doc(db, 'orgs', ORG), { 'subscription.status': 'active' }),
      )
      await mustDeny(
        `${who} pointing sso.tenantId by field path`,
        updateDoc(doc(db, 'orgs', ORG), { 'sso.tenantId': 'tenant-attacker' }),
      )
      await mustDeny(
        `${who} claiming a host by field path`,
        updateDoc(doc(db, 'orgs', ORG), { 'hosts.evil-host': true }),
      )
    }
  })

  it('naming the seven without CHANGING them is still not a change', async () => {
    // The AGL-1795 premise holds for this key family too: a client that
    // re-sends the whole org document unchanged (a naive save) is judged on
    // the DIFF, so denying the keys does not refuse it. The carrier write is
    // `enabledPlugins`, the super branch's own carve-out.
    const db = staffDb({ staff: true, staffRole: 'super' })
    const allUnchanged = Object.fromEntries(
      SEVEN_KEYS.map((key) => [key, unchanged(key)]),
    )
    await mustAllow(
      'super staff enabling a plugin while re-sending all seven keys unchanged',
      setDoc(
        doc(db, 'orgs', ORG),
        { enabledPlugins: ['paid'], ...allUnchanged },
        { merge: true },
      ),
    )
    // The twin: one nested value differs and the same write is refused.
    await mustDeny(
      'the same write with ONE nested subscription field changed',
      setDoc(
        doc(db, 'orgs', ORG),
        {
          enabledPlugins: ['paid'],
          ...allUnchanged,
          subscription: { status: 'active', priceId: 'price_pro' },
        },
        { merge: true },
      ),
    )
  })

  it('both staff branches and the erasure batch survive the narrowing', async () => {
    // The deny is seven keys, not the token: each branch keeps a write only
    // it can make (super: enabledPlugins; billing: the rename).
    await mustAllow(
      'super staff still writing an org key denied to everyone else',
      updateDoc(doc(staffDb({ staff: true, staffRole: 'super' }), 'orgs', ORG), {
        enabledPlugins: ['paid'],
      }),
    )
    await mustAllow(
      'billing staff still renaming the org',
      updateDoc(
        doc(staffDb({ staff: true, staffRole: 'billing' }), 'orgs', ORG),
        { name: 'Acme Billing' },
      ),
    )
    // The last legitimate client writer of a staff key, both directions —
    // the write every org-rule narrowing is most likely to break.
    const db = staffDb({ staff: true, staffRole: 'super' })
    const requestBatch = writeBatch(db)
    requestBatch.set(
      doc(db, 'orgs', ORG),
      { erasureRequestedAt: new Date(), updatedAt: new Date() },
      { merge: true },
    )
    requestBatch.set(doc(collection(db, 'adminAudit')), {
      actorUid: STAFF,
      action: 'org.erasureRequested',
      target: `orgs/${ORG}`,
      before: { erasureRequested: false },
      after: { erasureRequested: true },
      at: new Date(),
    })
    await mustAllow(
      'the erasure request batch beside the AGL-1824 narrowing',
      requestBatch.commit(),
    )
    const cancelBatch = writeBatch(db)
    cancelBatch.set(
      doc(db, 'orgs', ORG),
      { erasureRequestedAt: deleteField(), updatedAt: new Date() },
      { merge: true },
    )
    cancelBatch.set(doc(collection(db, 'adminAudit')), {
      actorUid: STAFF,
      action: 'org.erasureCanceled',
      target: `orgs/${ORG}`,
      before: { erasureRequested: true },
      after: { erasureRequested: false },
      at: new Date(),
    })
    await mustAllow(
      'the erasure batch cancelling the request',
      cancelBatch.commit(),
    )
  })

  it('the legitimate server path still writes, and a member still reads the org', async () => {
    // `writeOrgBilling`, the org create/rename transactions and the host APIs
    // all go through the Admin SDK, which rules never see —
    // `withSecurityRulesDisabled` is that path in the emulator.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'orgs', ORG),
        {
          stripeCustomerId: 'cus_from_webhook',
          subscription: changed('subscription'),
          hosts: { [HOST]: true, 'host-b': true },
        },
        { merge: true },
      )
    })
    // The org doc stays member-readable in full — that was AGL-1028's point:
    // the confidentiality fix was MOVING the keys, not hiding this doc.
    const snapshot = await getDoc(doc(authed(VIEWER), 'orgs', ORG))
    assert.equal(snapshot.data().stripeCustomerId, 'cus_from_webhook')
    assert.equal(snapshot.data().subscription.status, 'active')
    assert.equal(snapshot.data().hosts['host-b'], true)
  })
})

/**
 * AGL-1827: an order's `status` is server-owned — no client writes it at all.
 *
 * Every status transition goes through an Admin-SDK route that re-asks
 * `ORDER_TRANSITIONS` inside the transaction that writes it: cancel
 * (AGL-1808/1818), fulfil and mark-delivered (AGL-1819), refund, the supplier
 * update and the webhook paths. A client `status` write is therefore by
 * definition a bypass of that guard — the stale-dialog hole those routes
 * closed, reopened one SDK level down.
 *
 * What legitimately stays client-side, swept repo-wide before narrowing: the
 * order-detail dialog's note (`timeline` only, pinned to exactly that key by
 * `order-fulfill-wiring.spec.tsx`) and its restock answer (`restockCheck` +
 * `timeline` via a guarded transaction, AGL-1806). Nothing else in the repo
 * writes `hosts/{hostId}/orders/*` from the Web SDK — every other reference
 * is a read. No client path CREATES an order (checkout, POS, draft and the
 * webhook are all Admin-SDK routes) and none deletes one, so both are closed
 * too: a create writes `status` free-hand, and delete-and-recreate would
 * re-mint the document with any status at all.
 */
/**
 * AGL-2269. `hosts/{hostId}/inventoryAdjustments` is an append-only LEDGER and
 * was in none of the catch-all's exclusion lists, so any host admin or editor
 * could rewrite or delete a row from the browser.
 *
 * It is load-bearing rather than historical. `cancel-order.ts` reads its
 * `reason: 'sale'` rows to decide whether a POS card order decremented at all,
 * and caps the units it releases at each row's `appliedDelta` (AGL-2149) so a
 * backordered sale cannot be cancelled into stock nobody has. A row a client
 * can forge or delete changes how much inventory a cancellation invents.
 */
describe('the inventory ledger is append-only (AGL-2269)', () => {
  const ROW = 'adj-1'

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', HOST, 'inventoryAdjustments', ROW),
        {
          productId: 'prod-1',
          variantId: 'var-1',
          delta: -3,
          appliedDelta: -3,
          reason: 'sale',
          orderId: 'order-1',
          atMs: 1_755_000_000_000,
        },
      )
    })
  })

  it('no client rewrites or deletes a ledger row', async () => {
    await mustDeny(
      'the site ADMIN rewriting what a sale took off the shelf',
      updateDoc(
        doc(authed(OWNER), 'hosts', HOST, 'inventoryAdjustments', ROW),
        { appliedDelta: -30 },
      ),
    )
    await mustDeny(
      'the EDITOR changing the reason a cancellation reads',
      updateDoc(
        doc(authed(EDITOR), 'hosts', HOST, 'inventoryAdjustments', ROW),
        { reason: 'correction' },
      ),
    )
    await mustDeny(
      'the site ADMIN deleting the row a cancellation is capped by',
      deleteDoc(doc(authed(OWNER), 'hosts', HOST, 'inventoryAdjustments', ROW)),
    )
  })

  /**
   * POSITIVE CONTROL, and the reason this is an append-only rule rather than a
   * server-only one: the products hub writes a row client-side beside every
   * manual stock edit, and appending is what a ledger is for.
   */
  it('POSITIVE CONTROL: the products hub still appends a row', async () => {
    await mustAllow(
      "the products hub's manual adjustment row",
      setDoc(
        doc(authed(EDITOR), 'hosts', HOST, 'inventoryAdjustments', 'adj-new'),
        {
          productId: 'prod-1',
          variantId: 'var-1',
          delta: 5,
          reason: 'correction',
          atMs: 1_755_000_001_000,
        },
      ),
    )
  })
})

describe('storefront reviews: verified and status are the server\'s; moderation stays client-side (AGL-3736)', () => {
  const VERIFIED = 'review-verified'
  const UNVERIFIED = 'review-unverified'

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'hosts', HOST, 'reviews', VERIFIED), {
        productId: 'prod-1',
        rating: 1,
        body: 'Broke in a week.',
        authorName: 'Jane D',
        authorEmail: 'jane@x.z',
        verified: true,
        status: 'approved',
        createdAtMs: 1_760_000_000_000,
      })
      await setDoc(doc(db, 'hosts', HOST, 'reviews', UNVERIFIED), {
        productId: 'prod-1',
        rating: 5,
        body: 'Love it',
        authorName: 'Sam',
        authorEmail: 'sam@x.z',
        verified: false,
        status: 'pending',
        createdAtMs: 1_760_000_000_001,
      })
      await setDoc(doc(db, 'hosts', HOST, 'reviewTokens', 'hash-1'), {
        orderId: 'o1',
        productId: 'prod-1',
        email: 'jane@x.z',
        expiresAtMs: 1_765_000_000_000,
        usedAtMs: null,
      })
    })
  })

  it('no client creates a review — least of all a verified, approved one', async () => {
    for (const uid of [EDITOR, OWNER]) {
      await mustDeny(
        `${uid} minting a verified review`,
        setDoc(doc(authed(uid), 'hosts', HOST, 'reviews', 'forged'), {
          productId: 'prod-1',
          rating: 5,
          body: 'Best ever',
          authorName: 'Fan',
          verified: true,
          status: 'approved',
          createdAtMs: 1,
        }),
      )
    }
  })

  it('no client flips the badge or rewrites what the buyer said', async () => {
    await mustDeny(
      'the EDITOR verifying an unverified review',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'reviews', UNVERIFIED), { verified: true }),
    )
    await mustDeny(
      'the OWNER raising a rating',
      updateDoc(doc(authed(OWNER), 'hosts', HOST, 'reviews', VERIFIED), { rating: 5 }),
    )
    await mustDeny(
      'the OWNER rewriting the text',
      updateDoc(doc(authed(OWNER), 'hosts', HOST, 'reviews', VERIFIED), { body: 'Great!' }),
    )
    await mustDeny(
      'the OWNER deleting a review',
      deleteDoc(doc(authed(OWNER), 'hosts', HOST, 'reviews', VERIFIED)),
    )
  })

  it('a verified review is hidden or rejected only for a content reason, and never re-queued', async () => {
    await mustDeny(
      'hiding a verified review with no reason',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'reviews', VERIFIED), { status: 'hidden' }),
    )
    await mustDeny(
      'rejecting a verified review for being negative',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'reviews', VERIFIED), {
        status: 'rejected',
        moderationReason: 'negative',
      }),
    )
    await mustDeny(
      'sending a verified review back to pending',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'reviews', VERIFIED), { status: 'pending' }),
    )
    await mustAllow(
      'hiding a verified review as spam',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'reviews', VERIFIED), {
        status: 'hidden',
        moderationReason: 'spam',
        moderatedAtMs: 1_760_000_000_500,
      }),
    )
  })

  it('POSITIVE CONTROL: the moderation card approves, rejects and replies', async () => {
    await mustAllow(
      'approving a pending unverified review',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'reviews', UNVERIFIED), { status: 'approved' }),
    )
    await mustAllow(
      'a seller reply',
      updateDoc(doc(authed(OWNER), 'hosts', HOST, 'reviews', VERIFIED), { reply: 'Sorry — we will replace it.' }),
    )
    await mustAllow(
      'members read the queue',
      getDoc(doc(authed(VIEWER), 'hosts', HOST, 'reviews', UNVERIFIED)),
    )
  })

  it('review links are closed to every client, read and write', async () => {
    for (const uid of [EDITOR, OWNER]) {
      await mustDeny(
        `${uid} reading a review link row`,
        getDoc(doc(authed(uid), 'hosts', HOST, 'reviewTokens', 'hash-1')),
      )
      await mustDeny(
        `${uid} minting a review link`,
        setDoc(doc(authed(uid), 'hosts', HOST, 'reviewTokens', 'hash-2'), {
          orderId: 'o1',
          productId: 'prod-1',
          email: 'me@x.z',
          expiresAtMs: 9_999_999_999_999,
          usedAtMs: null,
        }),
      )
      await mustDeny(
        `${uid} un-spending a review link`,
        updateDoc(doc(authed(uid), 'hosts', HOST, 'reviewTokens', 'hash-1'), { usedAtMs: null }),
      )
    }
  })
})

describe('an order status is Admin-SDK-only — notes and restock answers stay client-side (AGL-1827)', () => {
  const ORDER = 'order-1827'
  const FLAGGED_AT = 1_755_000_000_000

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'hosts', HOST, 'orders', ORDER), {
        status: 'paid',
        email: 'buyer@x.z',
        totals: { totalCents: 4200 },
        timeline: [
          { type: 'status', message: 'paid', atMs: FLAGGED_AT - 1000 },
        ],
        restockCheck: { flaggedAtMs: FLAGGED_AT, quantity: 1 },
      })
    })
  })

  it('no client moves a status — admin, editor, or bundled with a note', async () => {
    // The dialog's old handleFulfill/mark-delivered shapes, exactly as they
    // wrote before AGL-1819 moved them into the route.
    await mustDeny(
      'the site ADMIN writing status: fulfilled',
      updateDoc(doc(authed(OWNER), 'hosts', HOST, 'orders', ORDER), {
        status: 'fulfilled',
        fulfillments: [{ id: 'f1', carrier: 'UPS', number: '1Z' }],
      }),
    )
    await mustDeny(
      'the EDITOR writing status: delivered',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'orders', ORDER), {
        status: 'delivered',
      }),
    )
    // A status riding along with the write the rule permits is still a
    // status write — the exact smuggle the dialog's own spec pins against.
    await mustDeny(
      'a status smuggled in with a timeline note',
      updateDoc(doc(authed(OWNER), 'hosts', HOST, 'orders', ORDER), {
        status: 'cancelled',
        timeline: [{ type: 'note', message: 'and also cancelled', atMs: 1 }],
      }),
    )
  })

  it('no client creates or deletes an order', async () => {
    await mustDeny(
      'the EDITOR minting an order with a chosen status',
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'orders', 'minted'), {
        status: 'fulfilled',
        totals: { totalCents: 0 },
      }),
    )
    await mustDeny(
      'the site ADMIN deleting an order (the recreate laundering half)',
      deleteDoc(doc(authed(OWNER), 'hosts', HOST, 'orders', ORDER)),
    )
  })

  it('the note and the restock answer — the two real client writers — still land', async () => {
    // handleNote: `timeline` alone, the shape order-fulfill-wiring.spec.tsx
    // pins on the dialog side.
    await mustAllow(
      "the dialog's timeline-only note",
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'orders', ORDER), {
        timeline: [
          { type: 'status', message: 'paid', atMs: FLAGGED_AT - 1000 },
          { type: 'note', message: 'called the buyer', atMs: FLAGGED_AT + 1 },
        ],
      }),
    )
    // handleRestockAnswer: restockCheck + timeline via a TRANSACTION, as the
    // dialog does it (AGL-1806) — the emulator runs rules against
    // transactional updates too, so this is the real shape, not a stand-in.
    const ownerDb = authed(OWNER)
    await mustAllow(
      "the dialog's restock answer transaction",
      runTransaction(ownerDb, async (transaction) => {
        const reference = doc(ownerDb, 'hosts', HOST, 'orders', ORDER)
        const snapshot = await transaction.get(reference)
        const current = snapshot.data()
        transaction.update(reference, {
          restockCheck: {
            ...current.restockCheck,
            resolution: 'restocked',
            resolvedAtMs: FLAGGED_AT + 2,
            resolvedBy: OWNER,
          },
          timeline: [
            ...current.timeline,
            {
              type: 'restock-check',
              message: 'answered — restocked',
              atMs: FLAGGED_AT + 2,
            },
          ],
        })
      }),
    )
  })

  it('naming status without CHANGING it is still not a change', async () => {
    // The AGL-1795/1813/1824 property, held here too: the key-diff is on
    // VALUES, so a patch that spells out `status: 'paid'` unchanged — a
    // whole-object write shape — is not refused for naming it.
    await mustAllow(
      'a patch naming the unchanged status',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'orders', ORDER), {
        status: 'paid',
        timeline: [
          { type: 'status', message: 'paid', atMs: FLAGGED_AT - 1000 },
          { type: 'note', message: 'no move', atMs: FLAGGED_AT + 3 },
        ],
      }),
    )
  })

  /**
   * AGL-2233. The rule said `hasAny(['status'])`, i.e. "anything but the
   * status", while the paragraph above it described an allowlist of the two
   * writers the console actually has. Everything else on an order was
   * therefore client-writable, and an order carries the money.
   *
   * Each assertion below is a distinct way to take money, not a variation on
   * one: the refund cap, the chargeback reversal, the seller-share marker,
   * the supplier bearer token, and the download cap.
   */
  it('no client rewrites the money on an order', async () => {
    await mustDeny(
      'the site ADMIN zeroing refundedCents (resets the over-refund cap)',
      updateDoc(doc(authed(OWNER), 'hosts', HOST, 'orders', ORDER), {
        refundedCents: 0,
      }),
    )
    await mustDeny(
      'the EDITOR raising the total (lifts the refund ceiling)',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'orders', ORDER), {
        totals: { totalCents: 999999 },
      }),
    )
    await mustDeny(
      'pre-refunding an order so a LOST dispute reverses nothing',
      updateDoc(doc(authed(OWNER), 'hosts', HOST, 'orders', ORDER), {
        refundedCents: 4200,
      }),
    )
    await mustDeny(
      "setting the seller-share reversal's own once-only marker",
      updateDoc(doc(authed(OWNER), 'hosts', HOST, 'orders', ORDER), {
        dispute: { id: 'dp_1', outcome: 'lost', reversedTransferCents: 0 },
      }),
    )
    await mustDeny(
      'minting a supplierToken for the unauthenticated supplier route',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'orders', ORDER), {
        supplierToken: 'chosen-by-the-client',
      }),
    )
    await mustDeny(
      'resetting the download attempt counter',
      updateDoc(doc(authed(OWNER), 'hosts', HOST, 'orders', ORDER), {
        downloadAttempts: {},
      }),
    )
    await mustDeny(
      'repointing the payment intent a refund would be issued against',
      updateDoc(doc(authed(OWNER), 'hosts', HOST, 'orders', ORDER), {
        paymentIntentId: 'pi_somebody_elses',
      }),
    )
    await mustDeny(
      'a money field smuggled in beside the note the rule does permit',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'orders', ORDER), {
        refundedCents: 0,
        timeline: [{ type: 'note', message: 'and also', atMs: 1 }],
      }),
    )
  })

  it('staff and the Admin SDK are untouched — the routes still transition', async () => {
    // Staff parity with the catch-all this replaces: `isStaff()` led every
    // one of its allows, so the dedicated block keeps it. Narrowing staff
    // would be a different decision than AGL-1827 records.
    await mustAllow(
      'a staff client status write (parity with the old catch-all)',
      updateDoc(
        doc(authed(STAFF, { staff: true }), 'hosts', HOST, 'orders', ORDER),
        { status: 'refunded' },
      ),
    )
    // The positive control: cancel/fulfill/refund/supplier/webhook all write
    // through the Admin SDK, which rules never see.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', HOST, 'orders', ORDER),
        { status: 'fulfilled' },
        { merge: true },
      )
    })
    const snapshot = await getDoc(doc(authed(OWNER), 'hosts', HOST, 'orders', ORDER))
    assert.equal(snapshot.data().status, 'fulfilled')
  })
})

/**
 * The `author` host role — "edit content but not publish" (AGL-2334).
 *
 * The agency guide's own worked example is *"a client who may edit content
 * but not publish"*, and until this role existed the narrowest thing the
 * product could express was `viewer`, which cannot edit at all.
 *
 * ⚠️ THE BOTH-HALVES RULE IS THE WHOLE TEST HERE. Every assertion that an
 * author CANNOT publish would pass just as well for a role that can do
 * nothing whatsoever — a gate that refuses everyone looks identical to a
 * correct one from the deny side. So each refusal below is paired: the author
 * can still make the ordinary content edit on the same document, and the
 * EDITOR can still perform the very publish the author was refused. A change
 * that broke either half would leave a role we cannot sell and a publish
 * button that no longer works for anybody.
 */
describe('the author host role edits content and cannot publish (AGL-2334)', () => {
  const SCREEN = ['hosts', HOST, 'screens', 'screen-1']
  const LAYOUT = ['hosts', HOST, 'layouts', 'layout-1']
  const COMPONENT = ['hosts', HOST, 'components', 'comp-1']
  const ENTRY_DRAFT = [
    'hosts', HOST, 'collections', 'col-1', 'entries', 'entry-draft',
  ]
  const ENTRY_LIVE = [
    'hosts', HOST, 'collections', 'col-1', 'entries', 'entry-live',
  ]
  /** A `publishSchedule` shaped exactly as the console writes one. */
  const schedule = () => ({
    action: 'publish',
    versionId: 'v1',
    publishAt: new Date(Date.now() + AN_HOUR),
    status: 'pending',
    createdAt: new Date(),
  })

  it('HALF ONE — the author really can edit the content', async () => {
    // The role is worthless if this half fails, and every refusal in the
    // tests below would still pass. Asserted FIRST for that reason.
    await mustAllow(
      'the author renaming a screen',
      updateDoc(doc(authed(AUTHOR), ...SCREEN), { updatedBy: AUTHOR, updatedVia: null, name: 'Renamed' }),
    )
    await mustAllow(
      'the author reordering a screen in the tree',
      updateDoc(doc(authed(AUTHOR), ...SCREEN), { updatedBy: AUTHOR, updatedVia: null, order: 3, parentId: null }),
    )
    // The besigner canvas save: a merge-set onto an EXISTING version doc,
    // which is a rules UPDATE (the AGL-1369 create/update split). This is
    // what "edit content" actually means in this product.
    await mustAllow(
      'the author saving the canvas',
      setDoc(
        doc(authed(AUTHOR), ...SCREEN, 'versions', 'v1'),
        { updatedBy: AUTHOR, updatedVia: null, nodes: { root: { text: 'edited by the client' } } },
        { merge: true },
      ),
    )
    await mustAllow(
      'the author editing a layout version',
      setDoc(
        doc(authed(AUTHOR), ...LAYOUT, 'versions', 'lv1'),
        { updatedBy: AUTHOR, updatedVia: null, nodes: { root: {} } },
        { merge: true },
      ),
    )
    await mustAllow(
      'the author editing a component version',
      setDoc(
        doc(authed(AUTHOR), ...COMPONENT, 'versions', 'cv1'),
        { updatedBy: AUTHOR, updatedVia: null, nodes: { root: {} } },
        { merge: true },
      ),
    )
    // The component DOC itself. This one only passes because `components` was
    // added to the host catch-all's update exclusion in the same change AND
    // its dedicated block re-grants — if the exclusion were added without the
    // re-grant, THIS is the assertion that would catch it.
    await mustAllow(
      'the author renaming a component',
      updateDoc(doc(authed(AUTHOR), ...COMPONENT), { updatedBy: AUTHOR, updatedVia: null, name: 'Hero v2' }),
    )
    await mustAllow(
      'the author renaming a layout',
      updateDoc(doc(authed(AUTHOR), ...LAYOUT), { updatedBy: AUTHOR, updatedVia: null, name: 'Main v2' }),
    )
    await mustAllow(
      'the author editing a draft entry body',
      updateDoc(doc(authed(AUTHOR), ...ENTRY_DRAFT), { body: 'new words' }),
    )
    await mustAllow(
      'the author editing a LIVE entry body (editing is not publishing)',
      updateDoc(doc(authed(AUTHOR), ...ENTRY_LIVE), { body: 'a correction' }),
    )
    // "The author adds a post" used to be a client-direct create, and this
    // pair asserted the create-time draft condition the rule carried. AGL-2266
    // took entry CREATE away from every client role — /api/hosts/resources owns
    // it because it is the only place `ENTRIES_MAX_PER_COLLECTION` can be
    // counted — and the draft condition moved with it: `status` is off that
    // route's field allow-list and `'draft'` is stamped server-side.
    //
    // So the author's "add a post" is now a server shell followed by the
    // ordinary merge-set save, and it is THAT save — the one the console
    // actually makes on a brand-new entry — which this half has to prove.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'hosts', HOST, 'collections', 'col-1',
          'entries', 'entry-new'),
        { title: 'New', status: 'draft' },
      )
    })
    await mustAllow(
      'the author filling in an entry the route just created',
      setDoc(doc(authed(AUTHOR), 'hosts', HOST, 'collections', 'col-1',
        'entries', 'entry-new'), { body: 'first words' }, { merge: true }),
    )
    await mustAllow(
      'the author deleting a draft entry',
      deleteDoc(doc(authed(AUTHOR), ...ENTRY_DRAFT)),
    )
    await mustAllow(
      'the author editing a site variable',
      updateDoc(doc(authed(AUTHOR), 'hosts', HOST, 'variables', 'var-1'),
        { value: '2' }),
    )
    await mustAllow(
      'the author reading the site',
      getDoc(doc(authed(AUTHOR), 'hosts', HOST)),
    )
    // And a non-publish key on the HOST doc itself, so the routing-map freeze
    // below is proved to be about `screens` and not about the document.
    await mustAllow(
      'the author editing a non-publish key on the host doc',
      updateDoc(doc(authed(AUTHOR), 'hosts', HOST), { displayName: 'Site A2' }),
    )
  })

  it('HALF TWO — the author cannot register a route (the routing map)', async () => {
    await mustDeny(
      'the author adding a routing-map entry — the act that makes a page live',
      updateDoc(doc(authed(AUTHOR), 'hosts', HOST), {
        'screens.screen-2': '/new-page',
      }),
    )
    await mustDeny(
      'the author moving an existing route',
      updateDoc(doc(authed(AUTHOR), 'hosts', HOST), {
        'screens.screen-1': '/moved',
      }),
    )
    await mustDeny(
      'the author UNpublishing by clearing a routing-map entry',
      updateDoc(doc(authed(AUTHOR), 'hosts', HOST), {
        'screens.screen-1': deleteField(),
      }),
    )
    await mustDeny(
      'the author replacing the whole routing map',
      updateDoc(doc(authed(AUTHOR), 'hosts', HOST), { screens: {} }),
    )
    // The other half of `publishScreenRoute`: it writes the routing map AND
    // the screen's own slug + publishedAt. Both must be refused, or the
    // remaining one leaves the publish half-applied.
    await mustDeny(
      'the author stamping a slug and publishedAt',
      updateDoc(doc(authed(AUTHOR), ...SCREEN), { updatedBy: AUTHOR, updatedVia: null,
        slug: 'client-page', publishedAt: new Date(),
      }),
    )
    await mustDeny(
      'the author clearing publishedAt (unpublish)',
      updateDoc(doc(authed(AUTHOR), ...SCREEN), { updatedBy: AUTHOR, updatedVia: null,
        publishedAt: deleteField(),
      }),
    )
  })

  it('HALF TWO — the author cannot move a live version pointer', async () => {
    await mustDeny(
      'the author republishing a screen',
      updateDoc(doc(authed(AUTHOR), ...SCREEN), { updatedBy: AUTHOR, updatedVia: null, versionId: 'v2' }),
    )
    await mustDeny(
      'the author republishing a layout',
      updateDoc(doc(authed(AUTHOR), ...LAYOUT), { updatedBy: AUTHOR, updatedVia: null, versionId: 'lv2' }),
    )
    // The sharpest of the three: a component republish pushes changes to
    // every page that uses it, with no route touched.
    await mustDeny(
      'the author republishing a component',
      updateDoc(doc(authed(AUTHOR), ...COMPONENT), { updatedBy: AUTHOR, updatedVia: null, versionId: 'cv2' }),
    )
    // Smuggling: a pointer move riding along with a legitimate edit is still
    // a pointer move. `diff().affectedKeys()` reports CHANGED keys, so this
    // is a real second case and not a restatement of the one above.
    await mustDeny(
      'the author smuggling a versionId in with a rename',
      updateDoc(doc(authed(AUTHOR), ...SCREEN), { updatedBy: AUTHOR, updatedVia: null,
        name: 'Innocent rename', versionId: 'v2',
      }),
    )
  })

  it('HALF TWO — publishSchedule is frozen, which is the whole point', async () => {
    // THE BYPASS. `publishSchedule` is a client write; the cron executor then
    // flips `versionId` and registers the routing entry with ADMIN-SDK
    // privileges, subject to no rule at all. Every refusal above is defeated
    // in one write without this — schedule it for a minute from now and the
    // platform publishes it for you.
    await mustDeny(
      'the author SCHEDULING a screen publish',
      updateDoc(doc(authed(AUTHOR), ...SCREEN), { updatedBy: AUTHOR, updatedVia: null,
        publishSchedule: schedule(),
      }),
    )
    await mustDeny(
      'the author scheduling a layout publish',
      updateDoc(doc(authed(AUTHOR), ...LAYOUT), { updatedBy: AUTHOR, updatedVia: null,
        publishSchedule: schedule(),
      }),
    )
    await mustDeny(
      'the author scheduling a component publish',
      updateDoc(doc(authed(AUTHOR), ...COMPONENT), { updatedBy: AUTHOR, updatedVia: null,
        publishSchedule: schedule(),
      }),
    )
    // `action: 'unpublish'` is the same field taking a live page DOWN on a
    // timer, which is the same axis and must be refused for the same reason.
    await mustDeny(
      'the author scheduling an UNpublish',
      updateDoc(doc(authed(AUTHOR), ...SCREEN), { updatedBy: AUTHOR, updatedVia: null,
        publishSchedule: { ...schedule(), action: 'unpublish' },
      }),
    )
    await mustDeny(
      'the author cancelling a schedule somebody else set',
      updateDoc(doc(authed(AUTHOR), ...SCREEN), { updatedBy: AUTHOR, updatedVia: null,
        publishSchedule: deleteField(),
      }),
    )
  })

  it('HALF TWO — the author cannot publish a collection entry', async () => {
    await mustDeny(
      'the author publishing an entry',
      updateDoc(doc(authed(AUTHOR), ...ENTRY_DRAFT), {
        status: 'published', publishedAt: new Date(),
      }),
    )
    await mustDeny(
      'the author unpublishing a live entry',
      updateDoc(doc(authed(AUTHOR), ...ENTRY_LIVE), { status: 'draft' }),
    )
    // The entry scheduler — `publishSchedule` in a different spelling. The
    // tenant runtime flips a due `scheduled` entry to `published` with the
    // Admin SDK, so leaving this open is the same bypass one collection over.
    await mustDeny(
      'the author SCHEDULING an entry publish',
      updateDoc(doc(authed(AUTHOR), ...ENTRY_DRAFT), {
        status: 'scheduled', publishAt: new Date(Date.now() + AN_HOUR),
      }),
    )
    await mustDeny(
      'the author back-dating a live entry',
      updateDoc(doc(authed(AUTHOR), ...ENTRY_LIVE), {
        publishedAt: new Date(0),
      }),
    )
    // A create is the update freeze's escape hatch if it is not covered:
    // delete the draft, re-create it published. AGL-2334 closed it inside this
    // rule; AGL-2266 then welded it shut a level up, because entry CREATE is
    // API-only for every client role now. These two still hold, but they no
    // longer isolate the AUTHOR — which is a guard that cannot fail unless the
    // editor twin below runs beside it and says so.
    await mustDeny(
      'the author CREATING an entry that is already published',
      setDoc(doc(authed(AUTHOR), 'hosts', HOST, 'collections', 'col-1',
        'entries', 'entry-born-live'),
        { title: 'Born live', status: 'published' }),
    )
    await mustDeny(
      'the author creating an entry that is already scheduled',
      setDoc(doc(authed(AUTHOR), 'hosts', HOST, 'collections', 'col-1',
        'entries', 'entry-born-scheduled'),
        { title: 'Born scheduled', status: 'scheduled',
          publishAt: new Date(Date.now() + AN_HOUR) }),
    )
    // The reason the two above are denied is NOT the publish freeze any more,
    // and this is what records that honestly. The editor may publish an entry
    // (HALF THREE) and still cannot create one from the browser.
    await mustDeny(
      'the EDITOR creating an entry client-direct — create is API-only, not author-specific (AGL-2266)',
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'collections', 'col-1',
        'entries', 'entry-editor-live'),
        { title: 'Born live', status: 'published' }),
    )
  })

  it('HALF TWO — the author cannot take live content down another way', async () => {
    await mustDeny(
      'the author soft-deleting a screen',
      updateDoc(doc(authed(AUTHOR), ...SCREEN), { updatedBy: AUTHOR, updatedVia: null, deletedAt: new Date() }),
    )
    await mustDeny(
      'the author deleting a screen',
      deleteDoc(doc(authed(AUTHOR), ...SCREEN)),
    )
    await mustDeny(
      'the author deleting a layout',
      deleteDoc(doc(authed(AUTHOR), ...LAYOUT)),
    )
    await mustDeny(
      'the author deleting a component',
      deleteDoc(doc(authed(AUTHOR), ...COMPONENT)),
    )
    // The freeze walked around from underneath: the live page serves whatever
    // `versionId` points at, so deleting that document takes the page down
    // without touching a single publish field.
    await mustDeny(
      'the author deleting the live version document',
      deleteDoc(doc(authed(AUTHOR), ...SCREEN, 'versions', 'v1')),
    )
    await mustDeny(
      'the author deleting a layout version document',
      deleteDoc(doc(authed(AUTHOR), ...LAYOUT, 'versions', 'lv1')),
    )
    await mustDeny(
      'the author deleting a component version document',
      deleteDoc(doc(authed(AUTHOR), ...COMPONENT, 'versions', 'cv1')),
    )
  })

  it('HALF TWO — "edit content" does not quietly mean "read the order book"', async () => {
    // An agency grants this role precisely because it wants to hand a client
    // LESS. Both reads were `canWriteHostContent`, so admitting `author`
    // there would have handed over every shopper's address and every webhook
    // signing secret along with the ability to fix a typo.
    await mustDeny(
      'the author reading an order',
      getDoc(doc(authed(AUTHOR), 'hosts', HOST, 'orders', 'order-1')),
    )
    await mustDeny(
      'the author reading a webhook signing secret',
      getDoc(doc(authed(AUTHOR), 'hosts', HOST, 'webhooks', 'wh1')),
    )
  })

  it('HALF TWO — nor does it mean "redirect the order book" (AGL-1881)', async () => {
    // The read gate above is only half a boundary. `webhooks` was in the
    // catch-all's CREATE exclusion alone, so update and delete fell through
    // to `canWriteHostContent` — which admits `author`. The author could not
    // read this document and could still repoint it, which is the same data
    // one delivery later, and could overwrite the secret so their own
    // endpoint verified the signature. The test above passed throughout.
    await mustDeny(
      'the author repointing a webhook at their own endpoint',
      updateDoc(doc(authed(AUTHOR), 'hosts', HOST, 'webhooks', 'wh1'), {
        url: 'https://attacker.example/collect',
      }),
    )
    await mustDeny(
      'the author overwriting a webhook signing secret',
      updateDoc(doc(authed(AUTHOR), 'hosts', HOST, 'webhooks', 'wh1'), {
        secret: 'attacker-chosen',
      }),
    )
    await mustDeny(
      'the author soft-deleting a webhook',
      updateDoc(doc(authed(AUTHOR), 'hosts', HOST, 'webhooks', 'wh1'), {
        deletedAt: new Date(),
      }),
    )
    await mustDeny(
      'the author hard-deleting a webhook',
      deleteDoc(doc(authed(AUTHOR), 'hosts', HOST, 'webhooks', 'wh1')),
    )
    // The positive control, and the reason this is a re-grant rather than a
    // blanket exclusion: the EDITOR's soft delete is how a capped site frees
    // a webhook slot (AGL-1360), and it must still work.
    await mustAllow(
      'the editor soft-deleting a webhook',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST, 'webhooks', 'wh1'), {
        deletedAt: new Date(),
      }),
    )
  })

  it('HALF THREE — the EDITOR can still do every one of those things', async () => {
    // Without this, a gate that refuses everybody passes the whole suite
    // above. Each assertion here is the exact write the author was refused.
    await mustAllow(
      'the editor registering a route',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), {
        'screens.screen-2': '/new-page',
      }),
    )
    await mustAllow(
      'the editor clearing a routing-map entry',
      updateDoc(doc(authed(EDITOR), 'hosts', HOST), {
        'screens.screen-1': deleteField(),
      }),
    )
    await mustAllow(
      'the editor stamping a slug and publishedAt',
      updateDoc(doc(authed(EDITOR), ...SCREEN), { updatedBy: EDITOR, updatedVia: null,
        slug: 'client-page', publishedAt: new Date(),
      }),
    )
    await mustAllow(
      'the editor moving the screen version pointer',
      updateDoc(doc(authed(EDITOR), ...SCREEN), { updatedBy: EDITOR, updatedVia: null, versionId: 'v2' }),
    )
    await mustAllow(
      'the editor moving the layout version pointer',
      updateDoc(doc(authed(EDITOR), ...LAYOUT), { updatedBy: EDITOR, updatedVia: null, versionId: 'lv2' }),
    )
    await mustAllow(
      'the editor moving the component version pointer',
      updateDoc(doc(authed(EDITOR), ...COMPONENT), { updatedBy: EDITOR, updatedVia: null, versionId: 'cv2' }),
    )
    await mustAllow(
      'the editor scheduling a publish',
      updateDoc(doc(authed(EDITOR), ...SCREEN), { updatedBy: EDITOR, updatedVia: null,
        publishSchedule: schedule(),
      }),
    )
    await mustAllow(
      'the editor scheduling a layout publish',
      updateDoc(doc(authed(EDITOR), ...LAYOUT), { updatedBy: EDITOR, updatedVia: null,
        publishSchedule: schedule(),
      }),
    )
    await mustAllow(
      'the editor scheduling a component publish',
      updateDoc(doc(authed(EDITOR), ...COMPONENT), { updatedBy: EDITOR, updatedVia: null,
        publishSchedule: schedule(),
      }),
    )
    await mustAllow(
      'the editor publishing an entry',
      updateDoc(doc(authed(EDITOR), ...ENTRY_DRAFT), {
        status: 'published', publishedAt: new Date(),
      }),
    )
    // The editor's create twin is NOT here, and its absence is deliberate:
    // entry create left the client entirely in AGL-2266, so it is asserted as
    // a DENY in HALF TWO instead. What the editor must still be able to do is
    // publish one the route created — the assertion directly above.
    await mustAllow(
      'the editor renaming a component (the catch-all exclusion did not break it)',
      updateDoc(doc(authed(EDITOR), ...COMPONENT), { updatedBy: EDITOR, updatedVia: null, name: 'Hero v3' }),
    )
    await mustAllow(
      'the editor deleting a version document',
      deleteDoc(doc(authed(EDITOR), ...SCREEN, 'versions', 'v1')),
    )
    await mustAllow(
      'the editor deleting a component',
      deleteDoc(doc(authed(EDITOR), ...COMPONENT)),
    )
    await mustAllow(
      'the editor reading an order',
      getDoc(doc(authed(EDITOR), 'hosts', HOST, 'orders', 'order-1')),
    )
  })

  it('the viewer is still refused everything the author may do', async () => {
    // The floor under the whole role: `author` must be strictly stronger than
    // `viewer` and strictly weaker than `editor`. If a mistake in the role
    // list admitted `viewer` to content writes, HALF ONE would go green for
    // the wrong reason and nothing else in this file would notice.
    await mustDeny(
      'the viewer renaming a screen',
      updateDoc(doc(authed(VIEWER), ...SCREEN), { updatedBy: VIEWER, updatedVia: null, name: 'No' }),
    )
    await mustDeny(
      'the viewer saving the canvas',
      setDoc(doc(authed(VIEWER), ...SCREEN, 'versions', 'v1'),
        { updatedBy: VIEWER, updatedVia: null, nodes: {} }, { merge: true }),
    )
    await mustDeny(
      'the viewer editing an entry',
      updateDoc(doc(authed(VIEWER), ...ENTRY_DRAFT), { body: 'no' }),
    )
  })

  it('a suspended site freezes the author too', async () => {
    // `hostWritesFrozen` is ANDed ahead of every branch, so this should hold
    // for free — which is exactly the kind of claim that turns out to be
    // false when a new role is threaded through by hand.
    await mustDeny(
      'the author editing content on a host-suspended site',
      updateDoc(doc(authed(AUTHOR), 'hosts', LOCKED_HOST, 'screens', 's1'),
        { updatedBy: AUTHOR, updatedVia: null, name: 'nope' }),
    )
  })
})

/**
 * WHO CHANGED A PAGE (`content-write-stamp`).
 *
 * A browser write to a screen, layout or component, or to a version or draft
 * of one, must name its writer: `updatedBy` is the signed-in uid and
 * `updatedVia` is empty. Each refusal is paired with the same write stamped,
 * so a rule that refused everyone would fail here rather than pass.
 */
describe('a page write names its writer', () => {
  // A write that leaves the stamp untouched is admitted until this date, for
  // console tabs opened before the release; after it, refused.
  const UNSTAMPED_UNTIL = Date.UTC(2026, 11, 8)
  const unstamped = (label, write) =>
    Date.now() < UNSTAMPED_UNTIL ? mustAllow(`${label} (grace)`, write) : mustDeny(label, write)
  const SCREEN = ['hosts', HOST, 'screens', 'screen-1']
  const LAYOUT = ['hosts', HOST, 'layouts', 'layout-1']
  const COMPONENT = ['hosts', HOST, 'components', 'comp-1']
  const stamp = (uid) => ({ updatedBy: uid, updatedVia: null })

  it('refuses a document write that leaves the writer out, and allows it stamped', async () => {
    for (const path of [SCREEN, LAYOUT, COMPONENT]) {
      await unstamped(
        `${path[2]} rename with no writer`,
        updateDoc(doc(authed(EDITOR), ...path), { name: 'Renamed' }),
      )
      await mustAllow(
        `${path[2]} rename with its writer`,
        updateDoc(doc(authed(EDITOR), ...path), { name: 'Renamed', ...stamp(EDITOR) }),
      )
    }
  })

  it('refuses a canvas save that leaves the writer out, and allows it stamped', async () => {
    for (const [path, version] of [[SCREEN, 'v1'], [LAYOUT, 'lv1'], [COMPONENT, 'cv1']]) {
      await unstamped(
        `${path[2]} version save with no writer`,
        setDoc(doc(authed(EDITOR), ...path, 'versions', version), { nodes: { root: {} } }, { merge: true }),
      )
      await mustAllow(
        `${path[2]} version save with its writer`,
        setDoc(
          doc(authed(EDITOR), ...path, 'versions', version),
          { nodes: { root: {} }, ...stamp(EDITOR) },
          { merge: true },
        ),
      )
    }
  })

  it('refuses a working draft with no writer, allows it stamped, and lets it be cleared', async () => {
    const draft = [...SCREEN, 'versions', 'v1', 'draft', 'current']
    await unstamped(
      'draft save with no writer',
      setDoc(doc(authed(EDITOR), ...draft), { nodes: { root: {} } }),
    )
    await mustAllow(
      'draft save with its writer',
      setDoc(doc(authed(EDITOR), ...draft), { nodes: { root: {} }, ...stamp(EDITOR) }),
    )
    // Publishing clears the draft; a delete has nothing to stamp.
    await mustAllow('draft cleared', deleteDoc(doc(authed(EDITOR), ...draft)))
  })

  it('refuses a writer who is somebody else, or a channel a browser cannot be', async () => {
    await mustDeny(
      'a save naming another member',
      updateDoc(doc(authed(EDITOR), ...SCREEN), { name: 'X', ...stamp(OWNER) }),
    )
    await mustDeny(
      'a save claiming to be an AI job',
      updateDoc(doc(authed(EDITOR), ...SCREEN), { name: 'X', updatedBy: EDITOR, updatedVia: 'ai-job:j1' }),
    )
    await mustDeny(
      'a merge that keeps the previous writer\'s name',
      setDoc(doc(authed(AUTHOR), ...SCREEN, 'versions', 'v1'), { nodes: { root: {} }, ...stamp(EDITOR) }, { merge: true }),
    )
    await mustAllow(
      'the same author naming themselves',
      setDoc(doc(authed(AUTHOR), ...SCREEN, 'versions', 'v1'), { nodes: { root: {} }, ...stamp(AUTHOR) }, { merge: true }),
    )
  })

  it('leaves staff tooling exempt', async () => {
    await mustAllow(
      'staff rename with no writer',
      updateDoc(doc(authed(STAFF, { staff: true }), ...SCREEN), { name: 'Support fix' }),
    )
  })
})

/**
 * A marketplace purchase is an ORGANIZATION's licence, and the org can read it
 * (AGL-2331).
 *
 * The rule change these pin: before AGL-2331 the buying side of
 * `marketplacePurchases` was `buyerUid == request.auth.uid` and nothing else,
 * so the only person who could see a licence was whoever clicked Buy. Once a
 * purchase licenses the installing organization, that makes the org's own
 * licence invisible to the org — to a colleague, and to the buyer's
 * replacement after their account is gone.
 *
 * The legacy case is the other half and matters more: purchases written before
 * AGL-2331 carry no `buyerOrgId` at all, and the new membership clause must
 * not make them unreadable by the person who bought them.
 */
describe('an org can read the marketplace licences it holds (AGL-2331)', () => {
  const ORG_PURCHASE = ['marketplacePurchases', 'cs_org']
  const LEGACY_PURCHASE = ['marketplacePurchases', 'cs_legacy']
  const OTHER_ORG_PURCHASE = ['marketplacePurchases', 'cs_other_org']

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      // Bought by the OWNER, licensed to ORG.
      await setDoc(doc(db, ...ORG_PURCHASE), {
        listingId: 'l1', buyerUid: OWNER, buyerOrgId: ORG,
        sellerOrgId: 'org-seller',
      })
      // Pre-AGL-2331: no buyer org was ever recorded.
      await setDoc(doc(db, ...LEGACY_PURCHASE), {
        listingId: 'l1', buyerUid: OWNER, sellerOrgId: 'org-seller',
      })
      // A different workspace's licence entirely.
      await setDoc(doc(db, ...OTHER_ORG_PURCHASE), {
        listingId: 'l1', buyerUid: OUTSIDER, buyerOrgId: OTHER_ORG,
        sellerOrgId: 'org-seller',
      })
    })
  })

  it('a colleague who did not buy it can still see the org holds it', async () => {
    // THE POINT. `EDITOR` never clicked Buy and is not `buyerUid`; they are on
    // the ORG roster, and the licence is the ORG's.
    await mustAllow(
      "an org member reading their org's licence",
      getDoc(doc(authed(EDITOR), ...ORG_PURCHASE)),
    )
  })

  it('the buyer still reads a LEGACY purchase that names no org', async () => {
    // The regression that would silently strip every pre-AGL-2331 customer of
    // their own receipt: the org clause cannot answer for a document with no
    // `buyerOrgId`, so the `buyerUid` clause has to stay.
    await mustAllow(
      'the buyer reading their pre-AGL-2331 purchase',
      getDoc(doc(authed(OWNER), ...LEGACY_PURCHASE)),
    )
  })

  it("a member of ANOTHER org cannot read this org's licence", async () => {
    // The negative control the membership clause must not have loosened.
    await mustDeny(
      'an outsider reading an org licence they have no membership in',
      getDoc(doc(authed(EDITOR), ...OTHER_ORG_PURCHASE)),
    )
    await mustDeny(
      'a stranger reading a legacy purchase they did not make',
      getDoc(doc(authed(OUTSIDER), ...LEGACY_PURCHASE)),
    )
    await mustDeny(
      'an anonymous reader',
      getDoc(doc(anon(), ...ORG_PURCHASE)),
    )
  })

  it('nobody writes a purchase from a client, org member or not', async () => {
    // `allow write: if false` — the ledger is the Stripe webhook's alone, and
    // widening READ must not have widened WRITE. A client-written purchase is
    // a free licence.
    await mustDeny(
      'an org owner forging a licence for their own org',
      setDoc(doc(authed(OWNER), 'marketplacePurchases', 'cs_forged'), {
        listingId: 'l1', buyerUid: OWNER, buyerOrgId: ORG,
      }),
    )
    await mustDeny(
      'staff forging a licence',
      setDoc(doc(authed(STAFF, { staff: true }), 'marketplacePurchases', 'cs_staff'), {
        listingId: 'l1', buyerOrgId: ORG,
      }),
    )
  })
})

/**
 * `storagePath` and `private` are server-owned on a media document
 * (AGL-1881) — the defense-in-depth half of the pre-launch review's one
 * CRITICAL finding.
 *
 * The sink is fixed (`media-storage-path.ts` refuses a key outside the
 * document's own `<scope>/media/` prefix), and these are the rules that stop
 * the field being written in the first place. Both layers are needed: staff
 * writes and Admin-SDK routes never reach the rules, and rules ship on a
 * different cadence from code, so neither one alone is the answer.
 *
 * What the field bought while it was writable: seven server paths read it and
 * hand it to `bucket.file(...)` on the ADMIN SDK, which the Storage rules do
 * not govern. `serveMediaCdn` streams that object to an anonymous caller
 * behind an `s-maxage=3600` URL, `/api/media/replace` overwrites it and the
 * folder delete removes it — cross-tenant read, overwrite and destroy from a
 * document the attacker legitimately owns. The bucket is shared and holds
 * `adminAudit-archive/` and `erasures/` at FIXED prefixes, so the attack does
 * not even need a stolen object key. `private` is the other half: the
 * download-signature gate is skipped whenever the field is not exactly
 * `true`.
 *
 * Three legs per scope, because two of them alone prove nothing:
 *
 *  1. setting/changing `storagePath` is DENIED,
 *  2. changing `private` is DENIED — including clearing it, which is the
 *     spelling `deleteField()` produces and the one a `hasAny` on
 *     `affectedKeys()` has to catch as well as an assignment,
 *  3. an ordinary DAM edit still LANDS. A freeze that breaks the rename,
 *     the tag, the folder move or the sharing control is worse than the hole,
 *     and every one of those is a client-direct write in
 *     `media-library.component.tsx`.
 *
 * The host leg is the one that needed the catch-all exclusion. `media` now
 * appears in the create and update lists with the block below re-granting
 * both, because sibling matches are OR'd and the LOOSER wins — a dedicated
 * block that freezes a field the catch-all still grants freezes nothing, the
 * shape that left `components` author-publishable (AGL-2334). Drop `media`
 * from either list and legs 1 and 2 of the host test go red.
 */
describe('media object fields are server-owned (AGL-1881)', () => {
  const ORG_ASSET = ['orgs', ORG, 'media', 'agl1881']
  const HOST_ASSET = ['hosts', HOST, 'media', 'agl1881']
  // A fixed, guessable prefix in the same bucket that holds customer media —
  // the retention archive, not another tenant's image. Named literally so the
  // assertion reads as the attack it refuses.
  const SOMEONE_ELSES_OBJECT = 'adminAudit-archive/2026-08/audit.jsonl'

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, ...ORG_ASSET), {
        fileName: 'brochure.pdf',
        visibleTo: ['org'],
        storagePath: `orgs/${ORG}/media/agl1881`,
        private: true,
        contentType: 'application/pdf',
        contentSha256: 'the-digest-the-deny-list-holds',
        sizeBytes: 1024,
      })
      await setDoc(doc(db, ...HOST_ASSET), {
        fileName: 'hero.png',
        storagePath: `hosts/${HOST}/media/agl1881`,
        private: true,
        contentType: 'image/png',
        contentSha256: 'the-digest-the-deny-list-holds',
        sizeBytes: 1024,
      })
    })
  })

  it('an org owner cannot repoint an org asset at another object', async () => {
    await mustDeny(
      'repointing orgs/{orgId}/media at the audit archive',
      updateDoc(doc(authed(OWNER), ...ORG_ASSET), {
        storagePath: SOMEONE_ELSES_OBJECT,
      }),
    )
    await mustDeny(
      'repointing it while also making a legitimate edit in the same patch',
      updateDoc(doc(authed(OWNER), ...ORG_ASSET), {
        fileName: 'Brochure v2.pdf',
        storagePath: SOMEONE_ELSES_OBJECT,
      }),
    )
    await mustDeny(
      'minting a NEW org media document that addresses another object',
      setDoc(doc(authed(OWNER), 'orgs', ORG, 'media', 'agl1881-forged'), {
        fileName: 'innocent.png',
        visibleTo: ['org'],
        storagePath: SOMEONE_ELSES_OBJECT,
      }),
    )
  })

  it('an org owner cannot flip an org asset out of private', async () => {
    await mustDeny(
      'publishing a private asset by assignment',
      updateDoc(doc(authed(OWNER), ...ORG_ASSET), { private: false }),
    )
    await mustDeny(
      'publishing a private asset by DELETING the flag',
      updateDoc(doc(authed(OWNER), ...ORG_ASSET), { private: deleteField() }),
    )
    await mustDeny(
      'minting a media document that declares itself already public',
      setDoc(doc(authed(OWNER), 'orgs', ORG, 'media', 'agl1881-public'), {
        fileName: 'innocent.png',
        visibleTo: ['org'],
        private: false,
      }),
    )
  })

  it('the DAM still edits an org asset (the positive control)', async () => {
    await mustAllow(
      'the rename, alt, description and tag edit the detail drawer sends',
      updateDoc(doc(authed(OWNER), ...ORG_ASSET), {
        fileName: 'Brochure v2.pdf',
        alt: 'Company brochure',
        description: 'Updated for September',
        tags: ['brochure', 'print'],
        folderId: 'f1',
        folder: 'Print',
      }),
    )
    await mustAllow(
      're-sending the frozen values UNCHANGED, which diff() must not call a change',
      updateDoc(doc(authed(OWNER), ...ORG_ASSET), {
        fileName: 'Brochure v3.pdf',
        storagePath: `orgs/${ORG}/media/agl1881`,
        private: true,
      }),
    )
  })

  // Since the sharing change (AGL-4047), an asset's sharing moves only
  // through the media-folder routes, which write `visibleTo` with the Admin
  // SDK. The rules freeze it for clients, so the DAM's own control cannot
  // be the hole a client-side write would reopen.
  it('a client cannot reshare an org asset; only the media-folder routes may', async () => {
    await mustDeny(
      'moving the sharing tokens from the client',
      updateDoc(doc(authed(OWNER), ...ORG_ASSET), {
        visibleTo: [`host:${HOST}`],
      }),
    )
    await mustAllow(
      're-sending the current sharing UNCHANGED beside a real edit',
      updateDoc(doc(authed(OWNER), ...ORG_ASSET), {
        alt: 'Company brochure, front',
        visibleTo: ['org'],
      }),
    )
  })

  it('a site editor cannot repoint a host asset at another object', async () => {
    await mustDeny(
      'repointing hosts/{hostId}/media at the audit archive',
      updateDoc(doc(authed(EDITOR), ...HOST_ASSET), {
        storagePath: SOMEONE_ELSES_OBJECT,
      }),
    )
    await mustDeny(
      'repointing it at ANOTHER SITE in the same org',
      updateDoc(doc(authed(EDITOR), ...HOST_ASSET), {
        storagePath: 'hosts/host-other/media/their-asset',
      }),
    )
    await mustDeny(
      'minting a host media document that addresses another object',
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'media', 'agl1881-forged'), {
        fileName: 'innocent.png',
        storagePath: SOMEONE_ELSES_OBJECT,
      }),
    )
  })

  it('a site editor cannot flip a host asset out of private', async () => {
    await mustDeny(
      'publishing a private asset by assignment',
      updateDoc(doc(authed(EDITOR), ...HOST_ASSET), { private: false }),
    )
    await mustDeny(
      'publishing a private asset by DELETING the flag',
      updateDoc(doc(authed(EDITOR), ...HOST_ASSET), { private: deleteField() }),
    )
    await mustDeny(
      'minting a host media document that declares itself already public',
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'media', 'agl1881-public'), {
        fileName: 'innocent.png',
        private: false,
      }),
    )
  })

  /**
   * The two fields the `media-write-deny-coverage` partition turned up, which
   * are security inputs rather than metadata — frozen with the rest rather
   * than classified as harmless.
   *
   *  - `contentSha256` is the key `mediaCdnServeBlock` asks the quarantine
   *    deny-list with, and `serveMediaCdn` returns 410 on a hit. A client that
   *    could rewrite it walked its own asset out of a takedown.
   *  - `contentType` is the served `Content-Type` and the input to
   *    `mediaCdnContentSecurityPolicy`. GCS metadata wins where it exists, so
   *    this is a fallback rather than the only input — hardening, not a second
   *    CRITICAL, and recorded that way so nobody reads more into the test than
   *    it proves.
   */
  it('neither scope can rewrite the quarantine digest or the served type', async () => {
    await mustDeny(
      'walking an org asset out of a takedown by changing its digest',
      updateDoc(doc(authed(OWNER), ...ORG_ASSET), {
        contentSha256: 'not-the-hash-the-deny-list-holds',
      }),
    )
    await mustDeny(
      'walking a host asset out of a takedown by changing its digest',
      updateDoc(doc(authed(EDITOR), ...HOST_ASSET), {
        contentSha256: 'not-the-hash-the-deny-list-holds',
      }),
    )
    await mustDeny(
      'declaring a host asset to be HTML',
      updateDoc(doc(authed(EDITOR), ...HOST_ASSET), {
        contentType: 'text/html',
      }),
    )
    await mustDeny(
      'lowering the recorded size of an org asset',
      updateDoc(doc(authed(OWNER), ...ORG_ASSET), { sizeBytes: 0 }),
    )
  })

  it('the DAM still edits a host asset (the positive control)', async () => {
    await mustAllow(
      'the rename, alt, description and tag edit the detail drawer sends',
      updateDoc(doc(authed(EDITOR), ...HOST_ASSET), {
        fileName: 'hero-v2.png',
        alt: 'Hero image',
        description: 'Autumn campaign',
        tags: ['hero'],
        folderId: 'f1',
        folder: 'Campaign',
      }),
    )
    await mustAllow(
      're-sending the frozen values UNCHANGED, which diff() must not call a change',
      updateDoc(doc(authed(EDITOR), ...HOST_ASSET), {
        fileName: 'hero-v3.png',
        storagePath: `hosts/${HOST}/media/agl1881`,
        private: true,
      }),
    )
    await mustAllow(
      'creating a host media document that names no object at all',
      setDoc(doc(authed(EDITOR), 'hosts', HOST, 'media', 'agl1881-plain'), {
        fileName: 'innocent.png',
      }),
    )
    // The catch-all still owns DELETE, deliberately: removing the document
    // sets no field, and the re-create is refused above.
    await mustAllow(
      'deleting a host media document, which the catch-all still grants',
      deleteDoc(doc(authed(EDITOR), 'hosts', HOST, 'media', 'agl1881-plain')),
    )
  })

  /**
   * The structural half, and the reason legs 1 and 2 above can fire at all.
   *
   * A freeze in a dedicated block is dead text while the catch-all grants the
   * same operation, because Firestore ORs its allows and the looser branch
   * wins. So the exclusion is asserted here BY NAME, next to the behavioural
   * proof, rather than left to be inferred from a green run.
   */
  it('`media` is excluded from the catch-all create and update, and only those', () => {
    const lists = hostSubcollectionExclusions()
    assert.ok(
      lists.create.includes('media'),
      '`media` has fallen out of the host catch-all CREATE exclusion list. ' +
        'The dedicated block below it freezes `storagePath`/`private` on ' +
        'create, and a freeze under a looser sibling never fires — the ' +
        'AGL-2334 `components` shape.',
    )
    assert.ok(
      lists.update.includes('media'),
      '`media` has fallen out of the host catch-all UPDATE exclusion list, ' +
        'so the dedicated block s update freeze no longer decides anything.',
    )
    assert.ok(
      !lists.delete.includes('media'),
      '`media` has been added to the host catch-all DELETE exclusion list ' +
        'with no dedicated block re-granting delete, so the DAM can no ' +
        'longer remove an asset. That closes nothing: a delete sets no field.',
    )
    assert.ok(
      !hostServerOnlySubcollections().includes('media'),
      '`media` is now denied to the client OUTRIGHT under hosts/{hostId}, ' +
        'but the DAM edits an asset client-direct. Denying it breaks the ' +
        'library for every customer to close a hole the field freeze ' +
        'already closes.',
    )
  })
})

/**
 * WHO MAY APPEND TO A SITE'S ACTIVITY LOG (AGL-118)
 *
 * `hosts/{hostId}/activity` has no dedicated match block. It falls to the
 * host catch-all, and its name is deliberately absent from every exclusion
 * list there, so a member holding a content role appends straight from the
 * browser. That absence is load-bearing and was never asserted, which is how
 * an empty activity log came to be read as a permission denial: the log is
 * silent whether the write was refused or never attempted, and with nothing
 * pinning the rule, "the rules must be denying it" is the cheapest available
 * explanation and it is wrong.
 *
 * These cases exist to make that explanation impossible to reach again. The
 * ALLOW half is the important half — a suite where every case is a deny
 * passes just as well when the collection has been closed by accident.
 *
 * The role axis is exactly `canWriteHostContent`: admin, editor and author
 * append; a viewer does not. That is deliberate rather than incidental — an
 * audit entry is written BY the act it records, so anyone who can perform a
 * logged mutation must be able to log it, and nobody else needs to write here
 * at all.
 */
describe('a site activity entry is appended by the member who caused it (AGL-118)', () => {
  const ACTIVITY = ['hosts', HOST, 'activity']
  /**
   * A host in a healthy org whose `memberRoles` projection is EMPTY.
   *
   * `syncOrgAuthProjections` stamps owner/admin onto every host in the org,
   * so this state should not occur — which is the reason to pin it. It is the
   * shape a missed projection would take, and it must read as a denial rather
   * than as a quietly writable log.
   */
  const UNPROJECTED_HOST = 'host-unprojected'

  /** The document the console's activity logger actually writes. */
  const entry = (actorId) => ({
    actorId,
    actorEmail: 'member@acme.test',
    action: 'Saved the screen',
    target: { type: 'screen', id: 'screen-1', name: 'Home' },
    createdAt: new Date(),
  })

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'hosts', UNPROJECTED_HOST), {
        displayName: 'Unprojected', orgId: ORG, memberRoles: {},
      })
    })
  })

  it('THE CONTROL — the roles that mutate content can record having done so', async () => {
    // Asserted FIRST and deliberately: every refusal below would still pass
    // if this collection were closed outright, and a log nobody can write is
    // the defect, not the fix.
    await mustAllow(
      'an org owner (projected admin on every host) logging a screen save',
      addDoc(collection(authed(OWNER), ...ACTIVITY), entry(OWNER)),
    )
    await mustAllow(
      'a site editor logging a screen save',
      addDoc(collection(authed(EDITOR), ...ACTIVITY), entry(EDITOR)),
    )
    // The author edits content without publishing it, so the author generates
    // audit entries too. Excluding this role would lose exactly the actions a
    // reviewer most wants attributed.
    await mustAllow(
      'a site author logging a screen save',
      addDoc(collection(authed(AUTHOR), ...ACTIVITY), entry(AUTHOR)),
    )
    await mustAllow(
      'staff logging a screen save',
      addDoc(
        collection(authed(STAFF, { staff: true }), ...ACTIVITY),
        entry(STAFF),
      ),
    )
  })

  it('a viewer, an outsider and a signed-out browser cannot forge one', async () => {
    // A viewer performs no logged mutation, so an entry from one is either a
    // forgery or a bug. `isHostAdmin` admits a viewer for READS; the write
    // gate is `canWriteHostContent`, which does not.
    await mustDeny(
      'a viewer appending to the activity log',
      addDoc(collection(authed(VIEWER), ...ACTIVITY), entry(VIEWER)),
    )
    await mustDeny(
      'a member of another org appending to this log',
      addDoc(collection(authed(OUTSIDER), ...ACTIVITY), entry(OUTSIDER)),
    )
    await mustDeny(
      'a signed-out browser appending to the activity log',
      addDoc(collection(anon(), ...ACTIVITY), entry('nobody')),
    )
    // The retired uid map must not authorize an append any more than it
    // authorizes anything else.
    await mustDeny(
      'a legacy `admins` entry appending to the activity log',
      addDoc(collection(authed(LEGACY), ...ACTIVITY), entry(LEGACY)),
    )
  })

  it('an org owner with no projected role on the host is refused', async () => {
    // Org standing alone authorizes nothing here: the rules read the host
    // doc's `memberRoles`, never the org roster. So a host the projection
    // never reached is unwritable by its own org's owner — which is the
    // failure this case names, and the reason a missed `registerOrgHost`
    // would present as a site that quietly records nothing.
    await mustDeny(
      'an org owner appending to a host with an empty memberRoles projection',
      addDoc(
        collection(authed(OWNER), 'hosts', UNPROJECTED_HOST, 'activity'),
        entry(OWNER),
      ),
    )
  })

  it('a suspended site stops accepting activity like every other write', async () => {
    // `hostWritesFrozen` is the second conjunct, so the log is not an exception
    // to a takedown. Staff keep the append — the un-panic invariant — because
    // the people working inside the lock are the ones whose actions most need
    // recording.
    await mustDeny(
      'an editor appending to a suspended site\'s activity log',
      addDoc(
        collection(authed(EDITOR), 'hosts', LOCKED_HOST, 'activity'),
        entry(EDITOR),
      ),
    )
    await mustAllow(
      'staff appending to a suspended site\'s activity log',
      addDoc(
        collection(authed(STAFF, { staff: true }), 'hosts', LOCKED_HOST, 'activity'),
        entry(STAFF),
      ),
    )
  })

  it('the catch-all exclusion lists still leave `activity` client-writable', async () => {
    // The mechanism, asserted directly. Adding `activity` to the create list
    // would deny every append above, and the console has no server route to
    // fall back on — the log would simply stop, silently, exactly as it
    // appeared to have done.
    const lists = hostSubcollectionExclusions()
    assert.ok(
      !lists.create.includes('activity'),
      '`activity` has been added to the host catch-all CREATE exclusion ' +
        'list. The console appends activity entries client-direct and no ' +
        'Admin-SDK route writes them, so this silently ends host activity ' +
        'logging rather than moving it.',
    )
    assert.ok(
      !hostServerOnlySubcollections().includes('activity'),
      '`activity` is now denied to the client outright under hosts/{hostId}, ' +
        'which stops the console writing the audit trail it reads back.',
    )
  })
})

/**
 * A sending domain's `status` is what decides whether mail may leave as that
 * domain, so a client that could write it could send as a domain it does not
 * control — and would defeat the send path's refusal at the same time, since
 * that refusal reads exactly this field.
 *
 * The read denial stands on its own: `dkimSelector` names the record an org
 * was issued, which is the first half of impersonating its sending setup.
 */
describe('a custom sending domain is unwritable and unreadable from any client', () => {
  const DOMAIN = 'sender.test'
  const claimPath = (orgId = ORG) => ['orgs', orgId, 'sendingDomains', DOMAIN]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      // A record midway through the honest path: key issued, DNS not proved.
      // Exactly the document an attacker wants one field flipped on.
      await setDoc(doc(db, ...claimPath()), {
        domain: DOMAIN,
        status: 'records-issued',
        dkimSelector: 'aglyn-org-acme',
        dkimPublicKey: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A',
        createdAtMs: Date.now(),
      })
    })
  })

  it('nobody marks their own sending domain verified — owner, staff alike', async () => {
    for (const [label, db] of [
      ['an anonymous visitor', anon()],
      ['the org owner', authed(OWNER)],
      ['an editor', authed(EDITOR)],
      ['an outsider', authed(OUTSIDER)],
      ['staff', authed(STAFF, { staff: true })],
    ]) {
      await mustDeny(
        `${label} marking orgs/${ORG}/sendingDomains/${DOMAIN} verified`,
        updateDoc(doc(db, ...claimPath()), { status: 'verified' }),
      )
      await mustDeny(
        `${label} creating a pre-verified sending domain`,
        setDoc(doc(db, 'orgs', ORG, 'sendingDomains', 'someone-else.test'), {
          domain: 'someone-else.test',
          status: 'verified',
        }),
      )
      await mustDeny(
        `${label} deleting a sending domain to start it over`,
        deleteDoc(doc(db, ...claimPath())),
      )
      await mustDeny(
        `${label} reading the DKIM selector`,
        getDoc(doc(db, ...claimPath())),
      )
    }
  })

  it('an outsider cannot plant a verified sending domain on another org', async () => {
    await mustDeny(
      `${OUTSIDER} planting a sending domain on ${OTHER_ORG}`,
      setDoc(doc(authed(OUTSIDER), 'orgs', OTHER_ORG, 'sendingDomains', DOMAIN), {
        domain: DOMAIN,
        status: 'verified',
      }),
    )
  })
})

/**
 * A website ownership claim's `status: 'proven'` is what lets a site import
 * read a website (AGL-3974), so a client that could write it could import,
 * and clone, any site. Owners and admins read it, because it carries the
 * token they publish; nobody else does.
 */
describe('a website ownership claim is read by managers and written by no client', () => {
  const DOMAIN = 'bakery.test'
  const claimPath = (orgId = ORG) => ['orgs', orgId, 'domainOwnershipClaims', DOMAIN]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), ...claimPath()), {
        domain: DOMAIN,
        token: 'tok-pending',
        status: 'pending',
        createdAt: Date.now(),
        createdBy: OWNER,
        emailCode: null,
      })
    })
  })

  it('the owner reads it; an editor, a viewer, an outsider and anon do not', async () => {
    await assertSucceeds(getDoc(doc(authed(OWNER), ...claimPath())))
    for (const [label, db] of [
      ['an editor', authed(EDITOR)],
      ['a viewer', authed(VIEWER)],
      ['an outsider', authed(OUTSIDER)],
      ['an anonymous visitor', anon()],
    ]) {
      await mustDeny(`${label} reading orgs/${ORG}/domainOwnershipClaims/${DOMAIN}`, getDoc(doc(db, ...claimPath())))
    }
  })

  it('nobody marks a claim proven, plants one or deletes one — owner and staff alike', async () => {
    for (const [label, db] of [
      ['the org owner', authed(OWNER)],
      ['an editor', authed(EDITOR)],
      ['an outsider', authed(OUTSIDER)],
      ['staff', authed(STAFF, { staff: true })],
      ['an anonymous visitor', anon()],
    ]) {
      await mustDeny(
        `${label} marking orgs/${ORG}/domainOwnershipClaims/${DOMAIN} proven`,
        updateDoc(doc(db, ...claimPath()), { status: 'proven', provenMethod: 'dns' }),
      )
      await mustDeny(
        `${label} planting a proven claim`,
        setDoc(doc(db, 'orgs', ORG, 'domainOwnershipClaims', 'someone-else.test'), {
          domain: 'someone-else.test',
          status: 'proven',
        }),
      )
      await mustDeny(`${label} deleting a claim`, deleteDoc(doc(db, ...claimPath())))
    }
  })
})

/**
 * THE CRM IS SCOPED, AND ITS DELETE IS A DETACH.
 *
 * `contacts` was `isOrgWideMember()` on both sides, so every site in an
 * account read every contact in it: an agency running twelve client brands
 * had one address book with twelve readers. The predicate is now the one
 * `datasets` uses, which is also the one the client's `array-contains-any`
 * filter matches — that pairing is what makes an UNFILTERED list denied
 * rather than quietly returning the collection.
 *
 * `EDITOR` is the persona that matters: a site collaborator, scoped to one
 * host, which is exactly the shape an agency's client has.
 */
describe('contacts are per-site, and letting go of one is not a delete', () => {
  const MINE = `host:${HOST}`
  const THEIRS = 'host:host-b'

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'orgs', ORG, 'contacts', 'mine'), {
        email: 'mine@acme.test',
        visibleTo: [MINE],
      })
      await setDoc(doc(db, 'orgs', ORG, 'contacts', 'theirs'), {
        email: 'theirs@acme.test',
        visibleTo: [THEIRS],
      })
      await setDoc(doc(db, 'orgs', ORG, 'contacts', 'shared'), {
        email: 'shared@acme.test',
        visibleTo: [MINE, THEIRS],
      })
      await setDoc(doc(db, 'orgs', ORG, 'contacts', 'unscoped'), {
        email: 'unscoped@acme.test',
      })
    })
  })

  it('refuses a scoped collaborator another site’s contact', async () => {
    await assertFails(
      getDoc(doc(authed(EDITOR), 'orgs', ORG, 'contacts', 'theirs')),
    )
    // A document nobody scoped is seen by nobody, which is the fail-open
    // this change closed — the field was present and said `['org']`, or was
    // absent and read as org-wide. Neither is "this site may see it".
    await assertFails(
      getDoc(doc(authed(EDITOR), 'orgs', ORG, 'contacts', 'unscoped')),
    )
  })

  /**
   * THE CONTROL. Every assertion above passes against a rules file that
   * denies the whole collection, which would take Contacts away from
   * everybody. This is the door still opening.
   */
  it('still admits the collaborator’s OWN contacts', async () => {
    await assertSucceeds(
      getDoc(doc(authed(EDITOR), 'orgs', ORG, 'contacts', 'mine')),
    )
    await assertSucceeds(
      getDoc(doc(authed(EDITOR), 'orgs', ORG, 'contacts', 'shared')),
    )
    // And an org-wide member is the org, so they read everything.
    await assertSucceeds(
      getDoc(doc(authed(OWNER), 'orgs', ORG, 'contacts', 'theirs')),
    )
  })

  /**
   * An unfiltered LIST is denied outright rather than filtered. That is the
   * property that makes the rule provable per-document — and the one whose
   * absence let a console page with no `where()` stream the whole
   * collection.
   */
  it('denies an unfiltered list and allows the scoped one', async () => {
    await assertFails(
      getDocs(collection(authed(EDITOR), 'orgs', ORG, 'contacts')),
    )
    const scoped = await assertSucceeds(
      getDocs(
        query(
          collection(authed(EDITOR), 'orgs', ORG, 'contacts'),
          where('visibleTo', 'array-contains-any', ['org', MINE]),
        ),
      ),
    )
    assert.deepEqual(
      scoped.docs.map((entry) => entry.id).sort(),
      ['mine', 'shared'],
    )
  })

  /**
   * DELETE IS SOLE-HOLDER ONLY. Another site that captured the same person
   * keeps its own notes, order history and consent, and the deleting site
   * never had a claim on any of it — so letting go is an UPDATE that drops
   * this holder's half, and the document dies with the last holder.
   */
  it('refuses to destroy a contact another site still holds', async () => {
    await assertFails(
      deleteDoc(doc(authed(EDITOR), 'orgs', ORG, 'contacts', 'shared')),
    )
  })

  /*
   * LETTING GO IS THE SERVER'S (AGL-3338). A refusal of marketing email
   * must outlive the delete, which takes a write to `retainedRefusals` no
   * client may make, and a detach must keep a refusal a rule cannot tell
   * from a grant. So the last holder's delete and the detach both go
   * through `crm/contact-remove`, and neither is left to a client.
   */
  it('refuses even the LAST holder’s delete, and the detach, to a client', async () => {
    await assertFails(
      deleteDoc(doc(authed(EDITOR), 'orgs', ORG, 'contacts', 'mine')),
    )
    await assertFails(
      deleteDoc(doc(authed(OWNER), 'orgs', ORG, 'contacts', 'mine')),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'orgs', ORG, 'contacts', 'shared'), {
        'facets.host-a': deleteField(),
      }),
    )
    await assertFails(
      updateDoc(doc(authed(OWNER), 'orgs', ORG, 'contacts', 'shared'), {
        'marketingConsentByHost.host-a': deleteField(),
      }),
    )
  })

  it('keeps staff’s writes, for support — the control for the refusals above', async () => {
    await assertSucceeds(
      updateDoc(doc(authed(STAFF, { staff: true }), 'orgs', ORG, 'contacts', 'shared'), {
        'facets.host-a': deleteField(),
      }),
    )
    await assertSucceeds(
      deleteDoc(doc(authed(STAFF, { staff: true }), 'orgs', ORG, 'contacts', 'mine')),
    )
  })
})

/**
 * A REFUSAL KEPT AFTER ITS CONTACT WAS DELETED (AGL-3338).
 *
 * `orgs/{orgId}/retainedRefusals/{personKey}` is written by the Admin SDK in
 * a contact's delete and read by the list gate. Closed to every client,
 * staff included: a write could clear somebody's "no", and a list would be
 * a roster of the people who refused.
 */
describe('retained refusals are closed to every client', () => {
  const KEY = 'person-key-1'

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'orgs', ORG, 'retainedRefusals', KEY), {
        marketingConsentByHost: { [HOST]: { marketingConsent: false } },
      })
      // The control: the same owner reads a contact, so a refusal below is
      // about this collection and not about the owner.
      await setDoc(doc(context.firestore(), 'orgs', ORG, 'contacts', 'control'), {
        email: 'control@acme.test',
        visibleTo: ['org'],
      })
    })
  })

  it('lets the owner read a contact — the control', async () => {
    await assertSucceeds(getDoc(doc(authed(OWNER), 'orgs', ORG, 'contacts', 'control')))
  })

  for (const [label, db] of [
    ['the owner', () => authed(OWNER)],
    ['staff', () => authed(STAFF, { staff: true })],
  ]) {
    it(`refuses ${label} a read, a list, a write and a delete`, async () => {
      const ref = doc(db(), 'orgs', ORG, 'retainedRefusals', KEY)
      await assertFails(getDoc(ref))
      await assertFails(getDocs(collection(db(), 'orgs', ORG, 'retainedRefusals')))
      await assertFails(setDoc(ref, { marketingConsentByHost: {} }))
      await assertFails(deleteDoc(ref))
    })
  }
})

/**
 * EVERY QUERY SHAPE THE CRM LISTS ISSUE, AS THE RULES JUDGE IT (AGL-3321).
 *
 * Each list puts its filters and search on one query. A reader whose access
 * is some sites (`EDITOR`) always keeps the `visibleTo array-contains-any`
 * scope clause, which is what `canReadScoped()` proves a list from; the
 * other clauses ride beside it. An ORG-WIDE reader (`OWNER`) may drop it —
 * the rules short-circuit on `isOrgWideMember()` — which is when a list
 * folds its search into `scopedSearchTokens`, asks a holder's facet key or a
 * site's campaign in the scope clause's place. The same unscoped shapes are
 * DENIED to the scoped reader, which is why the list never sends them one:
 * a query on the scoped-token field says nothing the rules can check
 * against `visibleTo`.
 */
describe('the CRM lists’ query shapes (AGL-3321)', () => {
  const MINE = `host:${HOST}`
  const THEIRS = 'host:host-b'
  const contacts = (uid) => collection(authed(uid), 'orgs', ORG, 'contacts')
  const leads = (uid) => collection(authed(uid), 'orgs', ORG, 'leads')
  const companies = (uid) => collection(authed(uid), 'orgs', ORG, 'companies')
  const deals = (uid) => collection(authed(uid), 'orgs', ORG, 'deals')
  const tasks = (uid) => collection(authed(uid), 'orgs', ORG, 'crmTasks')

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const [id, scope] of [['mine', MINE], ['theirs', THEIRS]]) {
        await setDoc(doc(db, 'orgs', ORG, 'contacts', id), {
          email: `${id}@acme.test`,
          name: 'Acme Buyer',
          nameLower: 'acme buyer',
          createdAt: new Date(1),
          visibleTo: [scope],
          searchTokens: ['a', 'ac', 'acm', 'acme'],
          scopedSearchTokens: [`${scope}~acm`],
          facetKeys: [`${scope.slice(5)}:owner=uid-owner`, '*:owner=uid-owner'],
          emailStatus: 'none',
          nextTaskAtMs: null,
          updatedAt: new Date(1),
        })
        await setDoc(doc(db, 'orgs', ORG, 'leads', id), {
          email: `${id}@acme.test`,
          visibleTo: [scope],
          status: 'new',
          emailStatus: 'none',
          leadSourceKey: null,
          campaignIds: ['spring'],
          scopedCampaignIds: [`${scope}~spring`],
          scopedSearchTokens: [`${scope}~acm`],
          lastSeenAtMs: 1,
        })
        await setDoc(doc(db, 'orgs', ORG, 'companies', id), {
          name: 'Acme', nameLower: 'acme', ownerUid: 'uid-owner', visibleTo: [scope],
          nextTaskAtMs: null, updatedAt: new Date(1),
        })
        await setDoc(doc(db, 'orgs', ORG, 'deals', id), {
          title: 'Acme renewal', titleLower: 'acme renewal', pipelineId: 'sales', status: 'open', visibleTo: [scope],
          nextTaskAtMs: null, updatedAt: new Date(1),
        })
        await setDoc(doc(db, 'orgs', ORG, 'crmTasks', id), {
          title: 'Call Acme', status: 'open', kind: 'call', priority: 'high', visibleTo: [scope],
          dueAtMs: 5,
        })
      }
    })
  })

  it('admits the scoped reader every shape it sends: the scope clause and what rides beside it', async () => {
    const scope = where('visibleTo', 'array-contains-any', ['org', MINE])
    for (const [label, shape] of [
      ['contacts by verdict', query(contacts(EDITOR), scope, where('emailStatus', '==', 'none'), orderBy('updatedAt', 'desc'))],
      ['contacts with nothing scheduled', query(contacts(EDITOR), scope, where('nextTaskAtMs', '==', null), orderBy('updatedAt', 'desc'))],
      ['contacts changed since a day', query(contacts(EDITOR), scope, where('updatedAt', '>=', new Date(0)), orderBy('updatedAt', 'desc'))],
      ['open leads', query(leads(EDITOR), scope, where('status', 'in', ['new', 'nurturing', 'working']), orderBy('lastSeenAtMs', 'desc'))],
      ['leads with no lead source', query(leads(EDITOR), scope, where('leadSourceKey', '==', null), orderBy('lastSeenAtMs', 'desc'))],
      ['companies by owner', query(companies(EDITOR), scope, where('ownerUid', 'in', ['uid-owner']), orderBy('updatedAt', 'desc'))],
      ['companies by a name prefix', query(companies(EDITOR), scope, where('nameLower', '>=', 'ac'), where('nameLower', '<=', 'ac\uf8ff'), orderBy('nameLower', 'asc'))],
      ['a pipeline’s open deals', query(deals(EDITOR), scope, where('pipelineId', '==', 'sales'), where('status', '==', 'open'), orderBy('updatedAt', 'desc'))],
      ['open calls due soon', query(tasks(EDITOR), scope, where('status', '==', 'open'), where('kind', '==', 'call'), where('dueAtMs', '>=', 0), orderBy('dueAtMs', 'asc'))],
      // A collaborator's search: the start of the name, address or title,
      // beside the scope clause.
      ['contacts by a name prefix', query(contacts(EDITOR), scope, where('nameLower', '>=', 'acm'), where('nameLower', '<=', 'acm\uf8ff'), orderBy('nameLower', 'asc'))],
      ['open leads by an address prefix', query(leads(EDITOR), scope, where('status', 'in', ['new', 'nurturing', 'working']), where('email', '>=', 'min'), where('email', '<=', 'min\uf8ff'), orderBy('email', 'asc'))],
      ['deals by a title prefix', query(deals(EDITOR), scope, where('pipelineId', '==', 'sales'), where('titleLower', '>=', 'acme'), where('titleLower', '<=', 'acme\uf8ff'), orderBy('titleLower', 'asc'))],
      // A solo range, beside the scope clause alone.
      ['contacts created since', query(contacts(EDITOR), scope, where('createdAt', '>=', new Date(0)), orderBy('createdAt', 'desc'))],
    ]) {
      const answer = await assertSucceeds(getDocs(shape))
      assert.deepEqual(answer.docs.map((entry) => entry.id), ['mine'], label)
    }
  })

  it('denies the scoped reader the unscoped shapes an org-wide reader may send', async () => {
    await assertFails(
      getDocs(query(contacts(EDITOR), where('scopedSearchTokens', 'array-contains-any', ['org~acm', `${MINE}~acm`]))),
    )
    await assertFails(
      getDocs(query(contacts(EDITOR), where('facetKeys', 'array-contains', `${HOST}:owner=uid-owner`))),
    )
    await assertFails(
      getDocs(query(leads(EDITOR), where('scopedCampaignIds', 'array-contains-any', ['org~spring', `${MINE}~spring`]))),
    )
  })

  it('admits the org-wide reader the folded search, the facet key and the scoped campaign', async () => {
    const folded = await assertSucceeds(
      getDocs(
        query(
          contacts(OWNER),
          where('scopedSearchTokens', 'array-contains-any', ['org~acm', `${MINE}~acm`]),
          orderBy('updatedAt', 'desc'),
        ),
      ),
    )
    assert.deepEqual(folded.docs.map((entry) => entry.id), ['mine'])
    const facet = await assertSucceeds(
      getDocs(query(contacts(OWNER), where('facetKeys', 'array-contains', '*:owner=uid-owner'), orderBy('updatedAt', 'desc'))),
    )
    assert.deepEqual(facet.docs.map((entry) => entry.id).sort(), ['mine', 'theirs'])
    const campaign = await assertSucceeds(
      getDocs(
        query(
          leads(OWNER),
          where('scopedCampaignIds', 'array-contains-any', ['org~spring', `${MINE}~spring`]),
          orderBy('lastSeenAtMs', 'desc'),
        ),
      ),
    )
    assert.deepEqual(campaign.docs.map((entry) => entry.id), ['mine'])
  })

  it('keeps a lead’s verdict key the platform’s, as its verdict is', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'orgs', ORG), { plan: 'starter' }, { merge: true })
    })
    await assertFails(updateDoc(doc(authed(OWNER), 'orgs', ORG, 'leads', 'mine'), { emailStatus: 'ok' }))
    // THE CONTROL: the status beside it is still the member's to set.
    await assertSucceeds(updateDoc(doc(authed(OWNER), 'orgs', ORG, 'leads', 'mine'), { status: 'working' }))
  })
})

/**
 * THE INBOX'S LISTS ASK WHAT THE RULES CAN PROVE (AGL-3321).
 *
 * Every Inbox filter and search is a predicate on the list's query, so each
 * query shape the cards send is one the rules must admit as the real reader
 * runs it — and the one they cannot is not sent. A site's Leads list keeps
 * its `visibleTo` clause beside an Email equality for a collaborator, and
 * folds a search into that clause (`scopedSearchTokens`) only for an
 * org-wide member: a query without `visibleTo` proves nothing about a
 * scoped reader's reach, so it is refused to them, which is why the card
 * refuses their search by name instead of sending it.
 */
describe('the Inbox’s lists ask what the rules can prove (AGL-3321)', () => {
  const MINE = `host:${HOST}`
  const THEIRS = 'host:host-b'
  const createdAt = new Date('2026-09-20T12:00:00Z')

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'orgs', ORG, 'leads', 'lead-mine'), {
        email: 'dana@acme.test',
        visibleTo: [MINE],
        searchTokens: ['d', 'da', 'dan', 'dana'],
        scopedSearchTokens: [`${MINE}~d`, `${MINE}~da`, `${MINE}~dan`, `${MINE}~dana`],
        createdAt,
      })
      await setDoc(doc(db, 'orgs', ORG, 'leads', 'lead-theirs'), {
        email: 'dana@acme.test',
        visibleTo: [THEIRS],
        searchTokens: ['d', 'da', 'dan', 'dana'],
        scopedSearchTokens: [`${THEIRS}~d`, `${THEIRS}~da`, `${THEIRS}~dan`, `${THEIRS}~dana`],
        createdAt,
      })
      await setDoc(doc(db, 'hosts', HOST, 'siteMembers', 'member-ada'), {
        email: 'ada@acme.test',
        searchTokens: ['a', 'ad', 'ada'],
        createdAt,
      })
      await setDoc(doc(db, 'hosts', HOST, 'formSubmissions', 'fs-inbox'), {
        orgId: ORG,
        hostId: HOST,
        fields: { email: 'visitor@acme.test' },
        senderTokens: ['v', 'vi'],
        searchTokens: ['v', 'vi'],
        read: false,
        createdAt,
      })
    })
  })

  const leads = (uid) => collection(authed(uid), 'orgs', ORG, 'leads')

  it('admits a collaborator’s scoped Leads list with an Email equality', async () => {
    const snapshot = await assertSucceeds(
      getDocs(
        query(
          leads(EDITOR),
          where('visibleTo', 'array-contains-any', ['org', MINE]),
          where('email', '==', 'dana@acme.test'),
          orderBy('createdAt', 'desc'),
        ),
      ),
    )
    assert.deepEqual(snapshot.docs.map((entry) => entry.id), ['lead-mine'])
  })

  it('refuses a collaborator the folded search, and admits it to an org-wide member', async () => {
    const folded = (uid) =>
      query(
        leads(uid),
        where('scopedSearchTokens', 'array-contains-any', ['org~dana', `${MINE}~dana`]),
        orderBy('createdAt', 'desc'),
      )
    // No `visibleTo` clause proves nothing about a scoped reader's reach.
    await assertFails(getDocs(folded(EDITOR)))
    // THE CONTROL: the same query, as the org, answers this site's lead only.
    const snapshot = await assertSucceeds(getDocs(folded(OWNER)))
    assert.deepEqual(snapshot.docs.map((entry) => entry.id), ['lead-mine'])
  })

  it('admits a collaborator’s search as an address prefix beside the scope clause', async () => {
    // What the Leads list asks for a reader whose reach is some sites: the
    // scope clause stays, and the search is a range on the stored address.
    const snapshot = await assertSucceeds(
      getDocs(
        query(
          leads(EDITOR),
          where('visibleTo', 'array-contains-any', ['org', MINE]),
          where('email', '>=', 'dan'),
          where('email', '<=', 'dan\uf8ff'),
          orderBy('email', 'asc'),
        ),
      ),
    )
    assert.deepEqual(snapshot.docs.map((entry) => entry.id), ['lead-mine'])
  })

  it('admits a site member’s Members list with its Email and name clauses', async () => {
    const members = collection(authed(EDITOR), 'hosts', HOST, 'siteMembers')
    await assertSucceeds(
      getDocs(query(members, where('email', '==', 'ada@acme.test'), orderBy('createdAt', 'desc'))),
    )
    await assertSucceeds(
      getDocs(
        query(members, where('searchTokens', 'array-contains', 'ad'), orderBy('createdAt', 'desc')),
      ),
    )
  })

  it('admits the org Inbox’s group query with Read, Site and the search beside the org clause', async () => {
    const snapshot = await assertSucceeds(
      getDocs(
        query(
          collectionGroup(authed(OWNER), 'formSubmissions'),
          where('orgId', '==', ORG),
          where('read', '==', false),
          where('hostId', '==', HOST),
          where('searchTokens', 'array-contains', 'vi'),
          orderBy('createdAt', 'desc'),
        ),
      ),
    )
    assert.deepEqual(snapshot.docs.map((entry) => entry.id), ['fs-inbox'])
    // And a site's own list, by a collaborator on it.
    await assertSucceeds(
      getDocs(
        query(
          collection(authed(EDITOR), 'hosts', HOST, 'formSubmissions'),
          where('senderTokens', 'array-contains', 'vi'),
          where('read', '==', false),
          orderBy('createdAt', 'desc'),
        ),
      ),
    )
  })
})

/**
 * READING THE CRM IS AN AUTHORITY, NOT A MEMBERSHIP.
 *
 * `contacts` and `contactSegments` asked `canReadScoped()` and nothing else,
 * which is the question "is this member near these documents" — the same
 * predicate `datasets` and `media` use, where being near them IS the whole
 * question because a collaborator's pages bind those rows and place those
 * assets. A contact is a person: a name, an address, an order history, notes
 * and a consent record. An org VIEWER — the role whose entire definition is
 * reading and changing nothing — read every one of them, and so did any
 * member whose custom role revoked `data.manage`.
 *
 * `data.manage` is the key because it is the key the surfaces over this data
 * already gate on: the Contacts console registers `permission: 'data.manage'`
 * and the Emails console registers the same. Contact and segment writes are
 * client-direct, so a browser that skips the console reaches Firestore and
 * nothing else — which is what makes those gates defense in depth only once
 * the rule underneath asks the same thing.
 *
 * ## The two halves, and why both are load-bearing
 *
 * SCOPE survives. A site collaborator holding `data.manage` still reads the
 * contacts their own host captured, because that is a shipped capability an
 * agency depends on and the hole being closed is on the ROLE axis. `EDITOR`
 * below is that persona.
 *
 * ROLE now applies to the scoped half too. `AUTHOR` is the counter-case: the
 * same site, the same tokens, an org role of `viewer`. A rule that added the
 * capability only to the org-wide branch would still hand them their host's
 * customer list.
 */
describe('the CRM answers to data.manage, on both halves of the scope', () => {
  const MINE = `host:${HOST}`
  const THEIRS = 'host:host-b'
  // Org-wide shapes the base fixtures do not carry. The permission maps are
  // the four `memberResolves`/`memberStamps` read between them: the resolved
  // projection a custom role produces, the raw per-member override it falls
  // back to, no map at all, and a map that GRANTS to a role that does not
  // hold the permission by default.
  const ORG_ADMIN = 'uid-crm-admin'
  const ORG_EDITOR = 'uid-crm-editor'
  const ROLE_REVOKED_EDITOR = 'uid-crm-editor-role-revoked'
  const OVERRIDE_REVOKED_EDITOR = 'uid-crm-editor-override-revoked'
  const BARE_EDITOR = 'uid-crm-editor-bare'
  const GRANTED_VIEWER = 'uid-crm-viewer-granted'

  const contact = (uid, id) => doc(authed(uid), 'orgs', ORG, 'contacts', id)
  const segment = (uid) => doc(authed(uid), 'orgs', ORG, 'contactSegments', 'seg-vip')
  /** The console's own query shape: filtered on the reader's tokens. */
  const scopedList = (uid, tokens) =>
    query(
      collection(authed(uid), 'orgs', ORG, 'contacts'),
      where('visibleTo', 'array-contains-any', tokens),
    )

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'orgs', ORG, 'members', ORG_ADMIN), {
        role: 'admin', allHosts: true, scopeTokens: ['org'],
      })
      await setDoc(doc(db, 'orgs', ORG, 'members', ORG_EDITOR), {
        role: 'editor', allHosts: true, scopeTokens: ['org'],
      })
      // A custom role's revocation, as `syncOrgAuthProjections` stamps it:
      // the resolver's own output, all three layers already applied.
      await setDoc(doc(db, 'orgs', ORG, 'members', ROLE_REVOKED_EDITOR), {
        role: 'editor', allHosts: true, scopeTokens: ['org'],
        roleId: 'role-read-only-data',
        resolvedPermissions: { 'data.manage': false, 'plugins.install': true },
      })
      // The same revocation on a member the projection never reached — the
      // per-member layer `memberResolves` falls back to.
      await setDoc(doc(db, 'orgs', ORG, 'members', OVERRIDE_REVOKED_EDITOR), {
        role: 'editor', allHosts: true, scopeTokens: ['org'],
        permissions: { 'data.manage': false },
      })
      // NO permission map of any kind — every member written before the
      // field existed. If this one is refused the deploy is a mass lockout.
      await setDoc(doc(db, 'orgs', ORG, 'members', BARE_EDITOR), {
        role: 'editor', allHosts: true, scopeTokens: ['org'],
      })
      // The resolver WIDENS as well as narrows, and the Contacts console
      // admits this member on the resolved map. A rule that stopped at the
      // role list would hand them a page that never loads.
      await setDoc(doc(db, 'orgs', ORG, 'members', GRANTED_VIEWER), {
        role: 'viewer', allHosts: true, scopeTokens: ['org'],
        roleId: 'role-crm-only',
        resolvedPermissions: { 'data.manage': true },
      })
      await setDoc(doc(db, 'orgs', ORG, 'contacts', 'shared-org'), {
        email: 'everyone@acme.test', visibleTo: ['org'],
      })
      await setDoc(doc(db, 'orgs', ORG, 'contacts', 'mine'), {
        email: 'mine@acme.test', visibleTo: [MINE],
      })
      await setDoc(doc(db, 'orgs', ORG, 'contacts', 'theirs'), {
        email: 'theirs@acme.test', visibleTo: [THEIRS],
      })
      // Segments are stamped org-wide at creation, so scope alone admits
      // every member here and the verdict below is about the permission.
      await setDoc(doc(db, 'orgs', ORG, 'contactSegments', 'seg-vip'), {
        name: 'VIPs', tags: ['vip'], visibleTo: ['org'],
      })
      await setDoc(doc(db, 'orgs', ORG, 'datasets', 'ds-crm'), {
        name: 'Products', visibleTo: ['org'],
      })
    })
  })

  it('refuses an org-wide VIEWER the contact, the segment and the list', async () => {
    await mustDeny(
      'an org-wide viewer reading an org-wide contact',
      getDoc(contact(VIEWER, 'shared-org')),
    )
    await mustDeny(
      'an org-wide viewer reading a saved segment',
      getDoc(segment(VIEWER)),
    )
    // The shape the console actually opens. A rule that denied only the
    // document read would leave the table streaming.
    await mustDeny(
      'an org-wide viewer listing contacts on the scoped query',
      getDocs(scopedList(VIEWER, ['org'])),
    )
  })

  it('refuses a member whose data.manage was revoked, by either layer', async () => {
    for (const [label, uid] of [
      ['a custom role revocation, resolved onto the member', ROLE_REVOKED_EDITOR],
      ['a per-member override on an unprojected member', OVERRIDE_REVOKED_EDITOR],
    ]) {
      await mustDeny(`${label} — reading a contact`, getDoc(contact(uid, 'shared-org')))
      await mustDeny(`${label} — reading a segment`, getDoc(segment(uid)))
    }
  })

  /**
   * The scoped half is not exempt. AUTHOR carries the SAME tokens as EDITOR
   * and differs only in the org role, so a denial here is about the role and
   * a rule that guarded the org-wide branch alone would fail this and only
   * this.
   */
  it('refuses a scoped collaborator whose ORG role is viewer', async () => {
    await mustDeny(
      'a site author reading a contact inside their own host scope',
      getDoc(contact(AUTHOR, 'mine')),
    )
    await mustDeny(
      'a site author listing their own host\'s contacts',
      getDocs(scopedList(AUTHOR, ['org', MINE])),
    )
  })

  /**
   * THE OTHER DIRECTION. Every denial above passes against a rules file that
   * refuses the collection to everybody, which would delete Contacts from the
   * product. These are the doors that must still open.
   */
  it('still admits every principal the product needs', async () => {
    for (const [label, uid] of [
      ['the owner', OWNER],
      ['an org-wide admin', ORG_ADMIN],
      ['an org-wide editor', ORG_EDITOR],
      ['an editor carrying no permission map at all', BARE_EDITOR],
      ['a viewer a custom role granted data.manage', GRANTED_VIEWER],
    ]) {
      await mustAllow(`${label} reading an org-wide contact`, getDoc(contact(uid, 'shared-org')))
      await mustAllow(`${label} reading a saved segment`, getDoc(segment(uid)))
      await mustAllow(
        `${label} listing contacts on the scoped query`,
        getDocs(scopedList(uid, ['org'])),
      )
    }
  })

  /**
   * The site collaborator, whose access this change had to leave intact: the
   * scope still decides WHICH contacts, and the permission only decides
   * whether they may ask.
   */
  it('keeps the scoped collaborator on exactly their own host\'s contacts', async () => {
    await mustAllow(
      'a scoped editor reading a contact their host captured',
      getDoc(contact(EDITOR, 'mine')),
    )
    await mustAllow(
      'a scoped editor listing on their own tokens',
      getDocs(scopedList(EDITOR, ['org', MINE])),
    )
    await mustDeny(
      'a scoped editor reading another host\'s contact',
      getDoc(contact(EDITOR, 'theirs')),
    )
    await mustDeny(
      'a scoped editor listing the collection unfiltered',
      getDocs(collection(authed(EDITOR), 'orgs', ORG, 'contacts')),
    )
  })

  /**
   * POSITIVE CONTROL FOR THE HARNESS ITSELF. If the emulator were serving a
   * stale ruleset, or these accounts could not reach the org at all, or
   * `mustAllow` had stopped asserting, the denials above would pass for
   * reasons that have nothing to do with the CRM. Every one of these is a
   * read by a REFUSED principal that must still succeed.
   */
  it('CONTROL: the refused readers still reach the org they belong to', async () => {
    await mustAllow(
      'the org-wide viewer reading their own membership document',
      getDoc(doc(authed(VIEWER), 'orgs', ORG, 'members', VIEWER)),
    )
    await mustAllow(
      'the org-wide viewer reading an org DATASET — content, not people',
      getDoc(doc(authed(VIEWER), 'orgs', ORG, 'datasets', 'ds-crm')),
    )
    await mustAllow(
      'the revoked editor reading the same dataset',
      getDoc(doc(authed(ROLE_REVOKED_EDITOR), 'orgs', ORG, 'datasets', 'ds-crm')),
    )
    await mustAllow(
      'the site author reading the host they were invited to',
      getDoc(doc(authed(AUTHOR), 'hosts', HOST)),
    )
    // And the negative control on the same axis: an outsider reaches none of
    // it, so "allowed" above is not the ruleset admitting the world.
    await mustDeny(
      'an outsider reading an org contact',
      getDoc(contact(OUTSIDER, 'shared-org')),
    )
  })
})

/**
 * THE CRM'S COMPANION COLLECTIONS ANSWER TO THE CONTACTS PREDICATE (AGL-2595).
 *
 * Companies, pipelines, deals, tasks, activities and custom-field definitions
 * are facts about the people in the CRM, and each is gated exactly as
 * `contacts` is: scope AND `data.manage` to read, `canWriteOrgData` plus a
 * scope the creator can see to create, no scope change by a scoped member on
 * update. The one deliberate difference — no sole-holder clause on delete —
 * is asserted in the other direction, because a scoped editor deleting their
 * own record is the product working.
 *
 * Every case runs over ALL SEVEN by name, so a match block dropped from the
 * rules file fails here naming the collection rather than falling through to
 * the org's catch-all and reading as green.
 */
describe('the CRM companion collections answer to the contacts predicate', () => {
  const MINE = `host:${HOST}`
  const THEIRS = 'host:host-b'
  const CRM_COLLECTIONS = [
    'companies',
    'pipelines',
    'deals',
    'crmTasks',
    'crmActivities',
    'contactFields',
    'crmPicklists',
  ]
  const record = (uid, name, id) => doc(authed(uid), 'orgs', ORG, name, id)
  /** The console's own query shape: filtered on the reader's tokens. */
  const scopedList = (uid, name, tokens) =>
    query(
      collection(authed(uid), 'orgs', ORG, name),
      where('visibleTo', 'array-contains-any', tokens),
    )

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const name of CRM_COLLECTIONS) {
        await setDoc(doc(db, 'orgs', ORG, name, 'shared-org'), {
          name: 'org-wide', hostId: HOST, visibleTo: ['org'],
        })
        await setDoc(doc(db, 'orgs', ORG, name, 'mine'), {
          name: 'mine', hostId: HOST, visibleTo: [MINE],
        })
        await setDoc(doc(db, 'orgs', ORG, name, 'theirs'), {
          name: 'theirs', hostId: 'host-b', visibleTo: [THEIRS],
        })
      }
    })
  })

  it('refuses an org-wide VIEWER every one of them', async () => {
    for (const name of CRM_COLLECTIONS) {
      await mustDeny(
        `an org-wide viewer reading an org-wide ${name} record`,
        getDoc(record(VIEWER, name, 'shared-org')),
      )
      await mustDeny(
        `an org-wide viewer listing ${name} on the scoped query`,
        getDocs(scopedList(VIEWER, name, ['org'])),
      )
    }
  })

  it('keeps a scoped editor with data.manage on exactly the rows that intersect their scope', async () => {
    for (const name of CRM_COLLECTIONS) {
      await mustAllow(
        `a scoped editor reading a ${name} record in their own host scope`,
        getDoc(record(EDITOR, name, 'mine')),
      )
      await mustAllow(
        `a scoped editor reading an org-wide ${name} record`,
        getDoc(record(EDITOR, name, 'shared-org')),
      )
      await mustAllow(
        `a scoped editor listing ${name} on their own tokens`,
        getDocs(scopedList(EDITOR, name, ['org', MINE])),
      )
      await mustDeny(
        `a scoped editor reading another host's ${name} record`,
        getDoc(record(EDITOR, name, 'theirs')),
      )
      await mustDeny(
        `a scoped editor listing ${name} unfiltered`,
        getDocs(collection(authed(EDITOR), 'orgs', ORG, name)),
      )
    }
  })

  it('refuses a create whose visibleTo does not intersect the creator\'s scope', async () => {
    for (const name of CRM_COLLECTIONS) {
      await mustDeny(
        `a scoped editor creating a ${name} record scoped to another host`,
        setDoc(record(EDITOR, name, 'new-theirs'), {
          name: 'new', hostId: HOST, visibleTo: [THEIRS],
        }),
      )
      // The positive control, twice: the same editor inside their own scope,
      // and an org-wide member anywhere. A rule that refused every create
      // would pass the denial above and take the CRM offline.
      await mustAllow(
        `a scoped editor creating a ${name} record in their own scope`,
        setDoc(record(EDITOR, name, 'new-mine'), {
          name: 'new', hostId: HOST, visibleTo: [MINE],
        }),
      )
      await mustAllow(
        `the owner creating an org-wide ${name} record`,
        setDoc(record(OWNER, name, 'new-org'), {
          name: 'new', hostId: HOST, visibleTo: ['org'],
        }),
      )
    }
  })

  it('lets only an org-wide member move a record\'s scope', async () => {
    for (const name of CRM_COLLECTIONS) {
      await mustDeny(
        `a scoped editor widening their ${name} record to the org`,
        updateDoc(record(EDITOR, name, 'mine'), { visibleTo: ['org'] }),
      )
      await mustAllow(
        `a scoped editor editing their ${name} record with the scope untouched`,
        updateDoc(record(EDITOR, name, 'mine'), { name: 'renamed' }),
      )
      await mustAllow(
        `the owner widening a ${name} record to the org`,
        updateDoc(record(OWNER, name, 'mine'), { visibleTo: ['org'] }),
      )
    }
  })

  it('lets a scoped editor delete their own record — no sole-holder clause', async () => {
    for (const name of CRM_COLLECTIONS) {
      await mustDeny(
        `a scoped editor deleting another host's ${name} record`,
        deleteDoc(record(EDITOR, name, 'theirs')),
      )
      await mustDeny(
        `an org-wide viewer deleting a ${name} record`,
        deleteDoc(record(VIEWER, name, 'shared-org')),
      )
      await mustAllow(
        `a scoped editor deleting a ${name} record in their own scope`,
        deleteDoc(record(EDITOR, name, 'mine')),
      )
    }
  })
})

/**
 * SAVED VIEWS (AGL-2617): the one CRM collection where AUTHORSHIP gates a
 * write.
 *
 * A view is somebody's working arrangement of a list. It is read under the
 * contacts predicate like every companion collection above, and it is
 * created under the same scope rule — plus the creator stamp must be the
 * caller, or a view could be minted in a colleague's name. What differs is
 * update and delete: the creator may, an org-wide member may, and another
 * scoped member on the same site may NOT, however well they can read it. The
 * six-collection loop above asserts the opposite shape ("a scoped editor
 * editing their record"), which is why this collection is not in it.
 */
describe('a saved CRM view is changed by its creator or an org-wide member (AGL-2617)', () => {
  const VIEWS = 'crmViews'
  const MINE = `host:${HOST}`
  /** A second scoped editor on the SAME site — can read the view, did not make it. */
  const EDITOR_B = 'uid-editor-b'
  const view = (uid, id) => doc(authed(uid), 'orgs', ORG, VIEWS, id)
  const stamped = (createdByUid, visibleTo, extra = {}) => ({
    section: 'contacts',
    name: 'Open leads',
    filters: [],
    columns: [],
    sort: null,
    ownerUid: createdByUid,
    createdByUid,
    shared: false,
    hostId: HOST,
    visibleTo,
    ...extra,
  })

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'orgs', ORG, 'members', EDITOR_B), {
        role: 'editor', allHosts: false, hostAccess: { [HOST]: 'editor' },
        scopeTokens: ['org', MINE],
      })
      await setDoc(doc(db, 'orgs', ORG, VIEWS, 'editors'), stamped(EDITOR, [MINE]))
      await setDoc(doc(db, 'orgs', ORG, VIEWS, 'editors-2'), stamped(EDITOR, [MINE]))
      await setDoc(
        doc(db, 'orgs', ORG, VIEWS, 'owners'),
        stamped(OWNER, ['org'], { shared: true }),
      )
    })
  })

  it('reads under the contacts predicate', async () => {
    await mustAllow(
      'a scoped editor reading an org-wide shared view',
      getDoc(view(EDITOR, 'owners')),
    )
    await mustAllow(
      "another scoped editor reading a colleague's private view — hidden by the listing, not the rules",
      getDoc(view(EDITOR_B, 'editors')),
    )
    await mustDeny(
      'an org-wide viewer reading a view',
      getDoc(view(VIEWER, 'owners')),
    )
  })

  it('creates only in the caller\'s own name and scope', async () => {
    await mustAllow(
      'a scoped editor creating a view stamped with their own uid in their scope',
      setDoc(view(EDITOR, 'new-mine'), stamped(EDITOR, [MINE])),
    )
    await mustDeny(
      "a scoped editor creating a view stamped with somebody else's uid",
      setDoc(view(EDITOR, 'new-forged'), stamped(OWNER, [MINE])),
    )
    await mustDeny(
      'a scoped editor creating a view outside their scope',
      setDoc(view(EDITOR, 'new-theirs'), stamped(EDITOR, ['host:host-b'])),
    )
    await mustDeny(
      'an org-wide viewer creating a view',
      setDoc(view(VIEWER, 'new-viewer'), stamped(VIEWER, ['org'])),
    )
  })

  it('updates for the creator or an org-wide member, never a colleague', async () => {
    await mustAllow(
      'the creator renaming their view',
      updateDoc(view(EDITOR, 'editors'), { name: 'Texas leads' }),
    )
    await mustDeny(
      "another scoped editor renaming a colleague's view",
      updateDoc(view(EDITOR_B, 'editors'), { name: 'Mine now' }),
    )
    await mustAllow(
      "the owner renaming a scoped editor's view",
      updateDoc(view(OWNER, 'editors'), { name: 'Tidied' }),
    )
    await mustDeny(
      'the creator widening their view to the org',
      updateDoc(view(EDITOR, 'editors'), { visibleTo: ['org'] }),
    )
    await mustDeny(
      "a scoped editor rewriting the creator stamp onto themselves",
      updateDoc(view(EDITOR_B, 'editors'), { createdByUid: EDITOR_B }),
    )
  })

  it('deletes for the creator or an org-wide member, never a colleague', async () => {
    await mustDeny(
      "another scoped editor deleting a colleague's view",
      deleteDoc(view(EDITOR_B, 'editors')),
    )
    await mustAllow(
      'the creator deleting their view',
      deleteDoc(view(EDITOR, 'editors')),
    )
    await mustAllow(
      "the owner deleting a view a scoped editor left",
      deleteDoc(view(OWNER, 'editors-2')),
    )
  })
})

describe('an email template is every editor\'s when shared and its owner\'s when personal (AGL-2658)', () => {
  const TEMPLATES = 'crmEmailTemplates'
  const MINE = `host:${HOST}`
  /** A second scoped editor on the SAME site — can read the rows, owns none. */
  const EDITOR_B = 'uid-editor-b'
  const template = (uid, id) => doc(authed(uid), 'orgs', ORG, TEMPLATES, id)
  const stamped = (createdByUid, visibleTo, extra = {}) => ({
    name: 'Follow-up',
    subject: 'Hi {{contact.firstName}}',
    body: 'Still keen?',
    kind: 'template',
    visibility: 'shared',
    createdByUid,
    hostId: HOST,
    visibleTo,
    createdAtMs: 1,
    updatedAtMs: 1,
    ...extra,
  })
  const personal = (uid, visibleTo) =>
    stamped(uid, visibleTo, { visibility: 'personal', ownerUid: uid })

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'orgs', ORG, 'members', EDITOR_B), {
        role: 'editor', allHosts: false, hostAccess: { [HOST]: 'editor' },
        scopeTokens: ['org', MINE],
      })
      await setDoc(doc(db, 'orgs', ORG, TEMPLATES, 'shared'), stamped(EDITOR, [MINE]))
      await setDoc(doc(db, 'orgs', ORG, TEMPLATES, 'personal'), personal(EDITOR, [MINE]))
      await setDoc(doc(db, 'orgs', ORG, TEMPLATES, 'personal-2'), personal(EDITOR, [MINE]))
      await setDoc(doc(db, 'orgs', ORG, TEMPLATES, 'org-shared'), stamped(OWNER, ['org']))
    })
  })

  it('reads under the contacts predicate', async () => {
    await mustAllow(
      'a scoped editor reading an org-wide shared template',
      getDoc(template(EDITOR, 'org-shared')),
    )
    await mustAllow(
      "another scoped editor reading a colleague's personal template — hidden by the listing, not the rules",
      getDoc(template(EDITOR_B, 'personal')),
    )
    await mustDeny(
      'an org-wide viewer reading a template',
      getDoc(template(VIEWER, 'org-shared')),
    )
  })

  it('creates only in the caller\'s own name, own personal menu and own scope', async () => {
    await mustAllow(
      'a scoped editor creating a shared template stamped with their own uid in their scope',
      setDoc(template(EDITOR, 'new-shared'), stamped(EDITOR, [MINE])),
    )
    await mustAllow(
      'a scoped editor creating a personal template they own',
      setDoc(template(EDITOR, 'new-personal'), personal(EDITOR, [MINE])),
    )
    await mustDeny(
      "a scoped editor creating a template stamped with somebody else's uid",
      setDoc(template(EDITOR, 'new-forged'), stamped(OWNER, [MINE])),
    )
    await mustDeny(
      "a scoped editor dropping a personal template into a colleague's menu",
      setDoc(
        template(EDITOR, 'new-planted'),
        stamped(EDITOR, [MINE], { visibility: 'personal', ownerUid: EDITOR_B }),
      ),
    )
    await mustDeny(
      'a scoped editor creating a template outside their scope',
      setDoc(template(EDITOR, 'new-theirs'), stamped(EDITOR, ['host:host-b'])),
    )
    await mustDeny(
      'an org-wide viewer creating a template',
      setDoc(template(VIEWER, 'new-viewer'), stamped(VIEWER, ['org'])),
    )
  })

  it('lets any editor change a shared one, only the owner a personal one, and an org-wide member either', async () => {
    await mustAllow(
      "another scoped editor rewording a colleague's shared template",
      updateDoc(template(EDITOR_B, 'shared'), { body: 'Still interested?' }),
    )
    await mustDeny(
      "another scoped editor rewording a colleague's personal template",
      updateDoc(template(EDITOR_B, 'personal'), { body: 'Mine now' }),
    )
    await mustAllow(
      'the owner rewording their personal template',
      updateDoc(template(EDITOR, 'personal'), { body: 'Still interested?' }),
    )
    await mustAllow(
      "the workspace owner tidying a scoped editor's personal template",
      updateDoc(template(OWNER, 'personal'), { name: 'Tidied' }),
    )
    await mustDeny(
      'a scoped editor widening a template to the org',
      updateDoc(template(EDITOR, 'shared'), { visibleTo: ['org'] }),
    )
    await mustDeny(
      'a scoped editor rewriting the creator stamp onto themselves',
      updateDoc(template(EDITOR_B, 'shared'), { createdByUid: EDITOR_B }),
    )
  })

  it('deletes on the same terms', async () => {
    await mustDeny(
      "another scoped editor deleting a colleague's personal template",
      deleteDoc(template(EDITOR_B, 'personal')),
    )
    await mustAllow(
      "another scoped editor deleting a colleague's shared template",
      deleteDoc(template(EDITOR_B, 'shared')),
    )
    await mustAllow(
      'the owner deleting their personal template',
      deleteDoc(template(EDITOR, 'personal')),
    )
    await mustAllow(
      "the workspace owner deleting a personal template a scoped editor left",
      deleteDoc(template(OWNER, 'personal-2')),
    )
  })
})

/**
 * THE PUBLISH OUTBOX (AGL-2575).
 *
 * Publishing a screen is a client Firestore write, so the cache-drop announce
 * is a `fetch` from the publishing tab and a tab that closes mid-flight
 * strands it. The publish now stages that announce into the SAME batch as the
 * routing-map write, and a scheduled console drain fires the ones no tab
 * managed to.
 *
 * An entry is therefore an instruction the platform later carries out with
 * its own credentials, addressed by a FIELD rather than by its document path —
 * the drain reads the collection top-level, because a subcollection would
 * make that a collection-group query and automatic single-field indexes are
 * COLLECTION scope only (AGL-2486). Everything below is about that field
 * being checked as carefully as a path would have been.
 */
/**
 * THE CRM IS THE PLAN'S IN THE DATABASE TOO (AGL-2801, AGL-2851).
 *
 * The CRM is included from Starter, and a Free workspace has none of it. The
 * companion collections above, the saved views, the email templates, a
 * segment, a contact's client update and a lead's working state are the CRM,
 * so on a workspace whose plan does not carry it a create and an update are
 * refused — while a read and a delete, the workspace's own records, are not:
 * an export reads them, and a removal stays the workspace's. The plan
 * question is `resolveOrgEntitlements`', restated: a per-org grant or
 * revocation wins, a missing plan is Free, and a paid plan whose subscription
 * died is Free until billing restores it.
 *
 * The org cases run over all nine collections by name, the companion suite's
 * discipline, so a clause dropped from one block fails naming that block.
 */
describe('the CRM suite collections answer to the plan (AGL-2801)', () => {
  const SUITE = [
    'companies',
    'pipelines',
    'deals',
    'crmTasks',
    'crmActivities',
    'contactFields',
    'crmViews',
    'crmEmailTemplates',
    'crmPicklists',
  ]
  /** A document each collection's rule admits on a plan with the suite. */
  const payload = (name, uid) => ({
    name: 'record',
    hostId: HOST,
    visibleTo: ['org'],
    ...(name === 'crmViews'
      ? {
          section: 'contacts', filters: [], columns: [], sort: null,
          ownerUid: uid, createdByUid: uid, shared: false,
        }
      : {}),
    ...(name === 'crmEmailTemplates'
      ? {
          subject: 'Hello', body: 'Still keen?', kind: 'template',
          visibility: 'shared', createdByUid: uid, createdAtMs: 1, updatedAtMs: 1,
        }
      : {}),
  })
  const record = (uid, name, id) => doc(authed(uid), 'orgs', ORG, name, id)
  /** A lead lives on the ORG since AGL-3275. */
  const lead = (uid, id) => doc(authed(uid), 'orgs', ORG, 'leads', id)
  /** The path leads USED to live at, kept to prove AGL-3277 closed it. */
  const deadLead = (uid, id) => doc(authed(uid), 'hosts', HOST, 'leads', id)
  /** Merged onto the seeded org, which starts on Pro. */
  const setOrg = (fields) =>
    env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'orgs', ORG), fields, { merge: true })
    })

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const name of SUITE) {
        await setDoc(doc(db, 'orgs', ORG, name, 'held'), payload(name, OWNER))
      }
      await setDoc(doc(db, 'orgs', ORG, 'leads', 'lead-held'), {
        email: 'lead@example.test',
        status: 'new',
        // Scoped, or the row is visible to nobody and every read below
        // would be refused for the wrong reason.
        visibleTo: [`host:${HOST}`],
      })
    })
  })

  it('refuses a Free workspace every create and update, and keeps its reads and deletes', async () => {
    await setOrg({ plan: 'free' })
    for (const name of SUITE) {
      await mustDeny(
        `the owner creating a ${name} record on Free`,
        setDoc(record(OWNER, name, 'new'), payload(name, OWNER)),
      )
      await mustDeny(
        `the owner updating a ${name} record on Free`,
        updateDoc(record(OWNER, name, 'held'), { name: 'renamed' }),
      )
      await mustAllow(
        `the owner reading a ${name} record on Free`,
        getDoc(record(OWNER, name, 'held')),
      )
      await mustAllow(
        `the owner deleting a ${name} record on Free`,
        deleteDoc(record(OWNER, name, 'held')),
      )
    }
  })

  it('admits Starter, and reads an org with no plan as Free', async () => {
    await setOrg({ plan: 'starter' })
    for (const name of SUITE) {
      await mustAllow(
        `the owner creating a ${name} record on Starter`,
        setDoc(record(OWNER, name, 'new'), payload(name, OWNER)),
      )
      await mustAllow(
        `the owner updating a ${name} record on Starter`,
        updateDoc(record(OWNER, name, 'held'), { name: 'renamed' }),
      )
    }
    // Replaced rather than merged, so the org carries no plan at all.
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'orgs', ORG), {
        name: 'Acme', slug: 'acme', ownerUid: OWNER, hosts: { [HOST]: true },
      })
    })
    await mustDeny(
      'the owner creating a company on an org with no plan',
      setDoc(record(OWNER, 'companies', 'planless'), payload('companies', OWNER)),
    )
  })

  it('honors a per-org grant on Free and a revocation on a paid plan', async () => {
    await setOrg({ plan: 'free', entitlements: { features: { crm: true } } })
    await mustAllow(
      'the owner creating a deal on Free with the suite granted',
      setDoc(record(OWNER, 'deals', 'granted'), payload('deals', OWNER)),
    )
    await setOrg({ plan: 'pro', entitlements: { features: { crm: false } } })
    await mustDeny(
      'the owner creating a deal on Pro with the suite revoked',
      setDoc(record(OWNER, 'deals', 'revoked'), payload('deals', OWNER)),
    )
  })

  it('reads a paid plan whose subscription died as Free, from either status field', async () => {
    await setOrg({ plan: 'pro', billingStatus: 'canceled' })
    await mustDeny(
      'the owner creating a task on a canceled Pro subscription',
      setDoc(record(OWNER, 'crmTasks', 'canceled'), payload('crmTasks', OWNER)),
    )
    await setOrg({ billingStatus: 'active' })
    await mustAllow(
      'the owner creating a task on an active Pro subscription',
      setDoc(record(OWNER, 'crmTasks', 'active'), payload('crmTasks', OWNER)),
    )
    // No mirrored status: the legacy inline subscription speaks instead.
    await setOrg({ billingStatus: '', subscription: { status: 'unpaid' } })
    await mustDeny(
      'the owner creating a task on a legacy unpaid subscription',
      setDoc(record(OWNER, 'crmTasks', 'unpaid'), payload('crmTasks', OWNER)),
    )
  })

  it('honors a staff comp while the subscription is dead or absent, and a live one outranks it (AGL-3034)', async () => {
    /** The org replaced whole, so a comp from one step cannot leak into the next. */
    const replaceOrg = (fields) =>
      env.withSecurityRulesDisabled(async (context) => {
        await setDoc(doc(context.firestore(), 'orgs', ORG), {
          name: 'Acme', slug: 'acme', ownerUid: OWNER, hosts: { [HOST]: true },
          ...fields,
        })
      })
    const comp = (plan) => ({ planComp: { plan, reason: 'beta', note: null, grantedBy: 'staff' } })
    // A canceled customer with the paid plan still stored, and no comp: Free.
    await replaceOrg({ plan: 'pro', billingStatus: 'canceled' })
    await mustDeny(
      'the owner creating a task on a canceled subscription with no comp',
      setDoc(record(OWNER, 'crmTasks', 'lapsed'), payload('crmTasks', OWNER)),
    )
    // The same workspace comped to Pro: the suite opens.
    await replaceOrg({ plan: 'pro', billingStatus: 'canceled', entitlements: comp('pro') })
    await mustAllow(
      'the owner creating a task on a canceled subscription comped to Pro',
      setDoc(record(OWNER, 'crmTasks', 'comped'), payload('crmTasks', OWNER)),
    )
    // No subscription at all, nothing stored, comped.
    await replaceOrg({ entitlements: comp('enterprise') })
    await mustAllow(
      'the owner creating a deal on a never-subscribed workspace comped to Custom',
      setDoc(record(OWNER, 'deals', 'comped'), payload('deals', OWNER)),
    )
    // A live subscription on Free outranks a comp.
    await replaceOrg({ plan: 'free', billingStatus: 'active', entitlements: comp('pro') })
    await mustDeny(
      'the owner creating a deal on a live Free subscription with a dormant comp',
      setDoc(record(OWNER, 'deals', 'dormant'), payload('deals', OWNER)),
    )
    // A comp of Free grants nothing.
    await replaceOrg({ plan: 'free', billingStatus: 'canceled', entitlements: comp('free') })
    await mustDeny(
      'the owner creating a deal on a canceled subscription comped to Free',
      setDoc(record(OWNER, 'deals', 'free-comp'), payload('deals', OWNER)),
    )
  })

  it("refuses a Free workspace a lead's working state, and keeps its read and delete", async () => {
    await setOrg({ plan: 'free' })
    await mustDeny(
      'an editor setting a lead status on Free',
      updateDoc(lead(EDITOR, 'lead-held'), { status: 'contacted' }),
    )
    await mustDeny(
      'the owner setting a lead status on Free',
      updateDoc(lead(OWNER, 'lead-held'), { status: 'contacted' }),
    )
    await mustDeny(
      // Server-only on the org block (AGL-3275), as a contact's create is:
      // refused on every plan, not just Free.
      'an editor creating a lead',
      setDoc(lead(EDITOR, 'lead-new'), { email: 'new@example.test' }),
    )
    await mustAllow('an editor reading a lead on Free', getDoc(lead(EDITOR, 'lead-held')))
    await mustAllow('an editor deleting a lead on Free', deleteDoc(lead(EDITOR, 'lead-held')))
  })

  it("admits a lead's authoring on Starter, but never its creation (AGL-3275)", async () => {
    await setOrg({ plan: 'starter' })
    // Server-only, on every plan — see the campaign case below for why the
    // id being the address's hash is what makes a client create unsafe.
    await mustDeny(
      'an editor creating a lead on Starter',
      setDoc(lead(EDITOR, 'lead-new'), { email: 'new@example.test' }),
    )
    // The WORKING state is the client's, which is what Starter buys.
    await mustAllow(
      'an editor setting a lead status on Starter',
      updateDoc(lead(EDITOR, 'lead-held'), { status: 'contacted' }),
    )
    await mustAllow('an editor deleting a lead on Starter', deleteDoc(lead(EDITOR, 'lead-held')))
  })

  it('closes the host path a lead used to live at (AGL-3277)', async () => {
    /*
     * The dedicated `hosts/{hostId}/leads` block is gone, but `leads` stays
     * in the catch-all's create and update exclusions — so the path REFUSES
     * rather than falling back to the catch-all's own terms. Dropping it from
     * the exclusions would let a client write to a collection nothing reads,
     * which is orphan data by invitation, and is exactly what this caught
     * when the block was first removed.
     */
    await setOrg({ plan: 'pro' })
    await mustDeny(
      'an editor creating a lead at the old host path',
      setDoc(deadLead(EDITOR, 'ghost'), { email: 'ghost@example.test' }),
    )
    await mustDeny(
      'the owner updating a lead at the old host path',
      setDoc(deadLead(OWNER, 'ghost'), { status: 'working' }, { merge: true }),
    )
  })

  it("keeps a lead's email state the platform's (AGL-3245): no client writes, clears or creates it", async () => {
    await setOrg({ plan: 'starter' })
    const verdict = { status: 'bounced', atMs: 1, source: 'outreach', detail: null }
    await mustDeny(
      'an editor creating a lead with an email state',
      setDoc(lead(EDITOR, 'lead-verdict'), {
        email: 'new@example.test',
        emailState: verdict,
        visibleTo: [`host:${HOST}`],
      }),
    )
    await mustDeny(
      'the owner stamping an email state on a lead',
      updateDoc(lead(OWNER, 'lead-held'), { emailState: verdict }),
    )
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'orgs', ORG, 'leads', 'lead-held'), {
        email: 'lead@example.test',
        status: 'new',
        emailState: verdict,
        visibleTo: [`host:${HOST}`],
      })
    })
    await mustDeny(
      'the owner clearing a lead’s email state',
      updateDoc(lead(OWNER, 'lead-held'), { emailState: deleteField() }),
    )
    await mustAllow(
      'the owner still setting the status beside a stamped email state',
      updateDoc(lead(OWNER, 'lead-held'), { status: 'working' }),
    )
  })

  it("lets a member who writes host content file a lead under a campaign (AGL-3254), like its other profile fields", async () => {
    await setOrg({ plan: 'starter' })
    await mustAllow(
      'an editor filing a lead under a campaign',
      updateDoc(lead(EDITOR, 'lead-held'), { campaignIds: ['founder-icp2'] }),
    )
    /*
     * A CLIENT MAY NOT CREATE A LEAD (AGL-3275), which this used to allow.
     *
     * It is not only tidier than the host block's create — it is what makes
     * the model hold. A lead's id IS `sha256(normalizeContactEmail(email))`,
     * and a client create picks its own document id, so one client write can
     * put a person at an id that is not their key and the "one person, one
     * record" invariant is gone with it. Every door that files a lead is an
     * Admin-SDK path that derives the id and dedupes on the address.
     *
     * Nothing in the console creates a lead client-side; this asserted a
     * capability the host block happened to grant rather than one the
     * product uses. FILING an existing lead under a campaign — the actual
     * subject of AGL-3254 — is the update above, and still allowed.
     */
    await mustDeny(
      'an editor creating a lead with its campaigns',
      setDoc(lead(EDITOR, 'lead-filed'), { email: 'filed@example.test', campaignIds: ['founder-icp2'] }),
    )
    await mustDeny(
      'a viewer filing a lead under a campaign',
      updateDoc(lead(VIEWER, 'lead-held'), { campaignIds: ['founder-icp2'] }),
    )
  })

  /** A saved segment, stamped org-wide as the Contacts list saves one. */
  const segment = (uid, id) => doc(authed(uid), 'orgs', ORG, 'contactSegments', id)
  const seedSegment = () =>
    env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'orgs', ORG, 'contactSegments', 'seg-held'), {
        name: 'VIPs', tags: ['vip'], visibleTo: ['org'],
      })
    })

  it("refuses a Free workspace a segment's create and update, and keeps its read and delete (AGL-2851)", async () => {
    await seedSegment()
    await setOrg({ plan: 'free' })
    await mustDeny(
      'the owner saving a segment on Free',
      setDoc(segment(OWNER, 'seg-new'), { name: 'Wholesale', tags: ['wholesale'], visibleTo: ['org'] }),
    )
    await mustDeny(
      'the owner renaming a segment on Free',
      updateDoc(segment(OWNER, 'seg-held'), { name: 'Top customers' }),
    )
    await mustAllow('the owner reading a segment on Free', getDoc(segment(OWNER, 'seg-held')))
    await mustAllow('the owner deleting a segment on Free', deleteDoc(segment(OWNER, 'seg-held')))
  })

  it('admits Starter to save and rename a segment (AGL-2851)', async () => {
    await seedSegment()
    await setOrg({ plan: 'starter' })
    await mustAllow(
      'the owner saving a segment on Starter',
      setDoc(segment(OWNER, 'seg-new'), { name: 'Wholesale', tags: ['wholesale'], visibleTo: ['org'] }),
    )
    await mustAllow(
      'the owner renaming a segment on Starter',
      updateDoc(segment(OWNER, 'seg-held'), { name: 'Top customers' }),
    )
  })
})

/**
 * A CONTACT'S FACETS ARE THE SERVER'S TO WRITE (AGL-2804).
 *
 * A contact keeps each holder's records under `facets.{groupId}`, and a rule
 * cannot address that key: a dotted write to one field of one facet reads,
 * in the document's diff, as `facets` changing, and a map diff of `facets`
 * names the holder and never the field. So the rules cannot tell an owner
 * from a phone number inside a facet, and a plan check on the suite's fields
 * would check nothing. Every facet edit the console makes goes through
 * `crm/contact-update` or `crm/contact-stage`, where the plan is asked about
 * the fields a save carries, and letting a holder go is `crm/contact-remove`
 * (AGL-3338), which keeps the person's refusal of marketing email. A client
 * updates no contact at all.
 *
 * Asserted on Free AND on Starter, because the refusal is not a plan
 * question: a client does not write a facet on any plan.
 */
describe("a contact's facets are the server's to write (AGL-2804)", () => {
  const SHARED = 'shared-profile'
  const contact = (uid, id = SHARED) => doc(authed(uid), 'orgs', ORG, 'contacts', id)
  /** Merged onto the seeded org, which starts on Pro. */
  const setOrg = (fields) =>
    env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'orgs', ORG), fields, { merge: true })
    })
  /** Site B's half of the shared contact, as a capture on it would leave it. */
  const seedSiteB = () =>
    env.withSecurityRulesDisabled(async (context) => {
      await setDoc(
        doc(context.firestore(), 'orgs', ORG, 'contacts', SHARED),
        {
          visibleTo: ['org', `host:${HOST}`, 'host:host-b'],
          capturedByHostIds: [HOST, 'host-b'],
          marketingConsentByHost: { 'host-b': { marketingConsent: true } },
          facets: { 'host-b': { sources: { form: true }, interactions: [], ownerUid: EDITOR } },
        },
        { merge: true },
      )
    })

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'orgs', ORG, 'contacts', SHARED), {
        email: 'shared@acme.test',
        companyIds: ['co-1'],
        companyName: 'Acme',
        phone: '+15125550100',
        marketingConsentByHost: { [HOST]: { marketingConsent: true } },
        facets: {
          [HOST]: {
            sources: { form: true },
            interactions: [],
            tags: ['vip'],
            notes: 'Met at the fair',
            phone: '+15125550100',
            ownerUid: OWNER,
            lifecycleStage: 'lead',
            custom: { tier: 'gold' },
            companyId: 'co-1',
            companyName: 'Acme',
            mediaIds: ['m-1'],
          },
        },
      })
    })
    await seedSiteB()
  })

  /** Every write of a field the CRM suite owns, as the client SDK would send it. */
  const SUITE_WRITES = [
    ['an owner', { [`facets.${HOST}.ownerUid`]: EDITOR }],
    ['a lifecycle stage', { [`facets.${HOST}.lifecycleStage`]: 'customer' }],
    ['a cleared lifecycle stage', { [`facets.${HOST}.lifecycleStage`]: deleteField() }],
    ['a custom value', { [`facets.${HOST}.custom.tier`]: 'platinum' }],
    [
      'a company link and its mirror',
      { [`facets.${HOST}.companyId`]: 'co-2', companyIds: ['co-2'] },
    ],
    ['a file', { [`facets.${HOST}.mediaIds`]: ['m-1', 'm-2'] }],
    ["another holder's owner", { 'facets.host-b.ownerUid': OWNER }],
    ['a new holder carrying an owner', { 'facets.host-c': { ownerUid: OWNER } }],
    ['the company mirror alone', { companyIds: ['co-1', 'co-9'] }],
    ["the company label's search echo", { companyName: 'Globex' }],
  ]

  for (const plan of ['free', 'starter']) {
    it(`refuses a client update that sets a suite field, on ${plan}`, async () => {
      await setOrg({ plan })
      for (const [label, patch] of SUITE_WRITES) {
        await mustDeny(`the owner writing ${label} on ${plan}`, updateDoc(contact(OWNER), patch))
      }
    })
  }

  // On Starter, where the plan admits the update and only the facet clause
  // can refuse it.
  it('refuses the profile fields as well — the server writes those', async () => {
    await setOrg({ plan: 'starter' })
    for (const [label, patch] of [
      [
        'a phone number and its search echo',
        { [`facets.${HOST}.phone`]: '+15125550199', phone: '+15125550199' },
      ],
      ['a tag', { [`facets.${HOST}.tags`]: arrayUnion('wholesale') }],
      ['notes', { [`facets.${HOST}.notes`]: 'Called twice' }],
      ['a name override', { [`facets.${HOST}.name`]: 'Ada' }],
      ['a campaign filing', { [`facets.${HOST}.campaignIds`]: ['spring'] }],
    ]) {
      await mustDeny(`the owner writing ${label} client-direct`, updateDoc(contact(OWNER), patch))
    }
  })

  /** Site B's half of the shared contact, dropped as "Remove from this site" drops it. */
  const letSiteBGo = () =>
    updateDoc(contact(OWNER), {
      'facets.host-b': deleteField(),
      'marketingConsentByHost.host-b': deleteField(),
      visibleTo: arrayRemove('host:host-b'),
      capturedByHostIds: arrayRemove('host-b'),
      updatedAt: serverTimestamp(),
    })

  /**
   * THE CONTROL: staff keep the update, for support. Every refusal here
   * would pass against a rule that denied the document outright, and this
   * is what says it is the client being refused.
   */
  it('lets staff let a holder go — the control', async () => {
    await setOrg({ plan: 'starter' })
    await mustAllow(
      "staff removing site B's half of a shared contact",
      updateDoc(doc(authed(STAFF, { staff: true }), 'orgs', ORG, 'contacts', SHARED), {
        'facets.host-b': deleteField(),
      }),
    )
  })

  /*
   * "Remove from this site" is `crm/contact-remove` since AGL-3338: a detach
   * has to keep a refusal a rule cannot tell from a grant, so a client lets
   * no holder go on any plan.
   */
  it('refuses a client letting a holder go, on every plan', async () => {
    for (const fields of [{ plan: 'starter' }, { plan: 'free' }, { plan: 'pro', billingStatus: 'canceled' }]) {
      await setOrg(fields)
      await mustDeny(
        `the owner removing site B's half of a shared contact on ${JSON.stringify(fields)}`,
        letSiteBGo(),
      )
    }
  })

  it('refuses a holder going in the same write as an edit to a holder that stays', async () => {
    await mustDeny(
      "the owner removing site B while moving this site's owner",
      updateDoc(contact(OWNER), {
        'facets.host-b': deleteField(),
        [`facets.${HOST}.ownerUid`]: EDITOR,
      }),
    )
  })

  /*
   * The last holder's delete stays open on Free — in `crm/contact-remove`,
   * which keeps the person's refusal in the same commit (AGL-3338). From a
   * client it is refused on every plan.
   */
  it("refuses the last holder's delete to a client, on every plan", async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'orgs', ORG, 'contacts', 'only-mine'), {
        email: 'only-mine@acme.test',
        visibleTo: [`host:${HOST}`],
        marketingConsentByHost: { [HOST]: { marketingConsent: false } },
        facets: { [HOST]: { sources: {}, interactions: [], ownerUid: EDITOR } },
      })
    })
    for (const plan of ['free', 'starter']) {
      await setOrg({ plan })
      await mustDeny(
        `a site editor deleting a contact only their site holds, on ${plan}`,
        deleteDoc(contact(EDITOR, 'only-mine')),
      )
    }
  })
})

/**
 * A CONTACT'S CONSENT IS NOT A CLIENT'S TO GRANT (AGL-2821).
 *
 * `marketingConsentByHost` is the stored basis list enrollment carries across
 * as the person's own opt-in (`assignmentBasis`). A client that could add or
 * change an entry could mint an opt-in nobody gave. And a client that could
 * REMOVE one could drop a refusal, which is the one entry an operator's
 * attestation cannot overrule (AGL-3338) — so a client writes no entry at
 * all, and letting a holder go is `crm/contact-remove`, which keeps it.
 */
describe("a contact's consent entries only shrink from the client (AGL-2821)", () => {
  const PERSON = 'consent-person'
  const contact = (uid) => doc(authed(uid), 'orgs', ORG, 'contacts', PERSON)

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'orgs', ORG, 'contacts', PERSON), {
        email: 'person@acme.test',
        visibleTo: ['org', `host:${HOST}`, 'host:host-b'],
        capturedByHostIds: [HOST, 'host-b'],
        marketingConsentByHost: {
          [HOST]: { marketingConsent: false, marketingConsentAtMs: 1 },
          'host-b': { marketingConsent: true, marketingConsentAtMs: 1 },
        },
        facets: {
          [HOST]: { sources: { form: true }, interactions: [] },
          'host-b': { sources: { form: true }, interactions: [] },
        },
      })
    })
  })

  it('refuses a client adding, changing or replacing a consent entry', async () => {
    await mustDeny(
      'the owner granting consent for a site that recorded none',
      updateDoc(contact(OWNER), {
        'marketingConsentByHost.host-c': { marketingConsent: true, marketingConsentAtMs: 2 },
      }),
    )
    await mustDeny(
      'the owner turning a recorded refusal into a grant',
      updateDoc(contact(OWNER), { [`marketingConsentByHost.${HOST}.marketingConsent`]: true }),
    )
    await mustDeny(
      'the owner replacing the whole map',
      updateDoc(contact(OWNER), {
        marketingConsentByHost: { [HOST]: { marketingConsent: true, marketingConsentAtMs: 2 } },
      }),
    )
  })

  it('refuses a client removing a consent entry — a refusal most of all (AGL-3338)', async () => {
    await mustDeny(
      "the owner dropping this site's recorded refusal",
      updateDoc(contact(OWNER), {
        [`facets.${HOST}`]: deleteField(),
        [`marketingConsentByHost.${HOST}`]: deleteField(),
        visibleTo: arrayRemove(`host:${HOST}`),
        capturedByHostIds: arrayRemove(HOST),
      }),
    )
    await mustDeny(
      "the owner removing site B's half, grant included",
      updateDoc(contact(OWNER), {
        'facets.host-b': deleteField(),
        'marketingConsentByHost.host-b': deleteField(),
        visibleTo: arrayRemove('host:host-b'),
        capturedByHostIds: arrayRemove('host-b'),
      }),
    )
  })

  it('lets staff remove an entry — the control', async () => {
    await mustAllow(
      "staff removing site B's grant",
      updateDoc(doc(authed(STAFF, { staff: true }), 'orgs', ORG, 'contacts', PERSON), {
        'marketingConsentByHost.host-b': deleteField(),
      }),
    )
  })
})

/**
 * A CONTACT IS BROUGHT INTO BEING BY THE SERVER (AGL-2819).
 *
 * Every door that creates a contact is a server path — the capture doors,
 * the create route, the imports and lead conversion — and each one judges the
 * audience band, dedupes on the address and asks the plan for a person added
 * by hand. A client create skipped all of that, and could carry any facet or
 * consent entry it liked. Staff keep the create, for support.
 */
describe('a contact is created by the server, never by the client (AGL-2819)', () => {
  const setOrg = (fields) =>
    env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'orgs', ORG), fields, { merge: true })
    })

  it('refuses a client create of a contact to every role, on every plan', async () => {
    for (const plan of ['free', 'pro']) {
      await setOrg({ plan })
      await mustDeny(
        `the owner creating a bare contact on ${plan}`,
        setDoc(doc(authed(OWNER), 'orgs', ORG, 'contacts', `bare-${plan}`), {
          email: `bare-${plan}@acme.test`,
          visibleTo: ['org'],
        }),
      )
      await mustDeny(
        `the owner creating a contact carrying an owner, a stage and consent on ${plan}`,
        setDoc(doc(authed(OWNER), 'orgs', ORG, 'contacts', `loaded-${plan}`), {
          email: `loaded-${plan}@acme.test`,
          visibleTo: ['org'],
          facets: {
            [HOST]: {
              sources: {},
              interactions: [],
              ownerUid: OWNER,
              lifecycleStage: 'customer',
              custom: { tier: 'gold' },
            },
          },
          marketingConsentByHost: { [HOST]: { marketingConsent: true } },
        }),
      )
      await mustDeny(
        `a site editor creating a contact on its own site on ${plan}`,
        setDoc(doc(authed(EDITOR), 'orgs', ORG, 'contacts', `editor-${plan}`), {
          email: `editor-${plan}@acme.test`,
          visibleTo: [`host:${HOST}`],
        }),
      )
    }
  })

  it('keeps the create for staff — the control', async () => {
    await mustAllow(
      "staff creating a contact on a workspace's behalf",
      setDoc(doc(authed(STAFF, { staff: true }), 'orgs', ORG, 'contacts', 'by-staff'), {
        email: 'by-staff@acme.test',
        visibleTo: ['org'],
      }),
    )
  })
})

describe('a publish outbox entry may only be written for a host you can publish to (AGL-2575)', () => {
  const OUTBOX = 'publishOutbox'
  /** An entry shaped exactly as `stagePublishOutboxEntry` writes one. */
  const entry = (hostId = HOST) => ({
    hostId,
    paths: ['/home'],
    createdAt: serverTimestamp(),
    attempts: 0,
  })
  /** A host in nobody's `memberRoles` but the owner's, seeded per test. */
  const FOREIGN_HOST = 'host-foreign'
  const seedForeignHost = async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'hosts', FOREIGN_HOST), {
        displayName: 'Someone else', orgId: OTHER_ORG,
        memberRoles: { [OUTSIDER]: 'admin' },
        screens: {},
      })
    })
  }
  /** An entry already on file, for the update and delete arms. */
  const seedEntry = async (id, hostId = HOST, fields = {}) => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), OUTBOX, id), {
        hostId, paths: ['/home'], createdAt: new Date(), attempts: 0, ...fields,
      })
    })
  }

  it('HALF ONE — the publish that writes it really lands', async () => {
    // Asserted FIRST, and as the BATCH the publish seam actually commits.
    // Every refusal below would pass just as well against a rule that denied
    // the create outright, which would break publishing on every surface in
    // the console — a worse outcome than the forgery being refused.
    const db = authed(EDITOR)
    const batch = writeBatch(db)
    batch.update(doc(db, 'hosts', HOST), { 'screens.screen-2': '/pricing' })
    batch.set(doc(db, OUTBOX, 'entry-editor'), entry())
    await mustAllow('the editor publishing a page and staging its announce', batch.commit())
    await mustAllow(
      'the same seam on an UNPUBLISH, which names the address going away',
      setDoc(doc(authed(OWNER), OUTBOX, 'entry-owner'), {
        ...entry(), paths: ['/home'],
      }),
    )
  })

  it('refuses an entry naming a host the writer cannot publish to', async () => {
    await seedForeignHost()
    await mustDeny(
      'an editor of one site ordering a cache drop on another',
      setDoc(doc(authed(EDITOR), OUTBOX, 'forged'), entry(FOREIGN_HOST)),
    )
    await mustDeny(
      'an outsider naming a site they have no role on at all',
      setDoc(doc(authed(OUTSIDER), OUTBOX, 'forged-2'), entry(HOST)),
    )
    await mustDeny(
      'an anonymous caller writing an entry',
      setDoc(doc(anon(), OUTBOX, 'forged-3'), entry(HOST)),
    )
  })

  it('refuses the AUTHOR, who may edit content and may not publish', async () => {
    // The same role split the routing map itself enforces (AGL-2334). An
    // author who could stage an announce could not publish anything — the
    // batch would fail — but could still make the platform call the tenant on
    // their site's behalf, which is not a permission they were given.
    await mustDeny(
      'the author staging a publish announce',
      setDoc(doc(authed(AUTHOR), OUTBOX, 'author-entry'), entry(HOST)),
    )
    const db = authed(AUTHOR)
    const batch = writeBatch(db)
    batch.update(doc(db, 'hosts', HOST), { 'screens.screen-2': '/pricing' })
    batch.set(doc(db, OUTBOX, 'author-batch'), entry(HOST))
    await mustDeny(
      'the author publishing and staging the announce together',
      batch.commit(),
    )
  })

  it('refuses a suspended site, whose editors may not queue platform work', async () => {
    await mustDeny(
      'an editor of a suspended site staging an announce',
      setDoc(doc(authed(EDITOR), OUTBOX, 'suspended-entry'), entry(SUSPENDED_HOST)),
    )
  })

  it('pins the shape, so the drain cannot be steered by what it reads back', async () => {
    await mustDeny(
      'a client-chosen createdAt — which would fix the head of the drain queue',
      setDoc(doc(authed(EDITOR), OUTBOX, 'backdated'), {
        ...entry(), createdAt: new Date(Date.now() - AN_HOUR),
      }),
    )
    await mustDeny(
      'an entry that starts with its attempts already spent',
      setDoc(doc(authed(EDITOR), OUTBOX, 'pre-spent'), { ...entry(), attempts: 99 }),
    )
    await mustDeny(
      'an entry carrying a key the platform never asked for',
      setDoc(doc(authed(EDITOR), OUTBOX, 'extra-key'), {
        ...entry(), lastReason: 'ok',
      }),
    )
    await mustDeny(
      'an entry with no addresses to drop',
      setDoc(doc(authed(EDITOR), OUTBOX, 'empty'), { ...entry(), paths: [] }),
    )
    await mustDeny(
      'an entry with no hostId at all',
      setDoc(doc(authed(EDITOR), OUTBOX, 'hostless'), {
        paths: ['/home'], createdAt: serverTimestamp(), attempts: 0,
      }),
    )
  })

  it('cannot be edited in place by anyone, including the publisher', async () => {
    // The drain uses the Admin SDK and bypasses these rules. Nothing else has
    // any business rewriting an entry — a client that could raise `attempts`
    // could retire its own stranded publish from the stalled count, which is
    // the one number that says a page never went live.
    await seedEntry('editable')
    await mustDeny(
      'the editor raising the attempt count on their own entry',
      updateDoc(doc(authed(EDITOR), OUTBOX, 'editable'), { attempts: 99 }),
    )
    await mustDeny(
      'the editor rewriting the addresses of an entry on file',
      updateDoc(doc(authed(EDITOR), OUTBOX, 'editable'), { paths: ['/'] }),
    )
  })

  it('lets the publishing tab release its own entry, and nobody else theirs', async () => {
    // The delete is what keeps this collection near-empty rather than a log:
    // the tab drops it the moment its own announce lands.
    await seedEntry('mine')
    await mustAllow(
      'the editor releasing an entry for their own site',
      deleteDoc(doc(authed(EDITOR), OUTBOX, 'mine')),
    )
    await seedForeignHost()
    await seedEntry('theirs', FOREIGN_HOST)
    await mustDeny(
      "an editor releasing another site's entry",
      deleteDoc(doc(authed(EDITOR), OUTBOX, 'theirs')),
    )
    await seedEntry('not-the-authors')
    await mustDeny(
      'the author releasing an entry they could never have created',
      deleteDoc(doc(authed(AUTHOR), OUTBOX, 'not-the-authors')),
    )
  })

  it('is not readable from any client — the drain reads it, staff diagnose it', async () => {
    await seedEntry('unreadable')
    await mustDeny(
      'the editor reading the outbox back',
      getDoc(doc(authed(EDITOR), OUTBOX, 'unreadable')),
    )
    await mustAllow(
      'staff reading it while diagnosing a publish that never went live',
      getDoc(doc(authed(STAFF, { staff: true }), OUTBOX, 'unreadable')),
    )
  })
})

describe('a SITE-WIDE outbox entry rides a settings save by whoever may make it (AGL-3386)', () => {
  const OUTBOX = 'publishOutbox'
  /** An entry shaped exactly as `stageSiteWideOutboxEntry` writes one. */
  const siteWide = (hostId = HOST) => ({
    hostId,
    paths: ['/'],
    createdAt: serverTimestamp(),
    attempts: 0,
    entireHost: true,
  })
  const FOREIGN_HOST = 'host-foreign-site-wide'
  const seedForeignHost = async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'hosts', FOREIGN_HOST), {
        displayName: 'Someone else', orgId: OTHER_ORG,
        memberRoles: { [OUTSIDER]: 'admin' },
        screens: {},
      })
    })
  }
  const seedEntry = async (id, fields = {}) => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), OUTBOX, id), {
        hostId: HOST, paths: ['/'], createdAt: new Date(), attempts: 0, ...fields,
      })
    })
  }

  it('HALF ONE — the author saving a setting and its drop lands, as one batch', async () => {
    // Asserted FIRST, as the batch the console commits. A rule narrower than
    // the settings write fails the author's whole save — which is what the
    // publish-only rule would have done, and why this block exists.
    const db = authed(AUTHOR)
    const batch = writeBatch(db)
    batch.update(doc(db, 'hosts', HOST), { theme: { palette: { mode: 'dark' } } })
    batch.set(doc(db, OUTBOX, 'author-theme'), siteWide())
    await mustAllow('the author saving the theme with its site-wide drop', batch.commit())
    await mustAllow(
      'the editor staging one too',
      setDoc(doc(authed(EDITOR), OUTBOX, 'editor-site-wide'), siteWide()),
    )
    await mustAllow(
      'the owner staging one too',
      setDoc(doc(authed(OWNER), OUTBOX, 'owner-site-wide'), siteWide()),
    )
  })

  it('still refuses the author a PATH entry — that is a publish announce', async () => {
    await mustDeny(
      'the author staging an entry without entireHost',
      setDoc(doc(authed(AUTHOR), OUTBOX, 'author-path'), {
        hostId: HOST, paths: ['/home'], createdAt: serverTimestamp(), attempts: 0,
      }),
    )
    await mustDeny(
      'the author dressing a path entry up with entireHost: false',
      setDoc(doc(authed(AUTHOR), OUTBOX, 'author-false'), {
        ...siteWide(), paths: ['/home'], entireHost: false,
      }),
    )
  })

  it('refuses any entireHost that is not literally true', async () => {
    await mustDeny(
      'an editor writing entireHost: "yes"',
      setDoc(doc(authed(EDITOR), OUTBOX, 'string-flag'), { ...siteWide(), entireHost: 'yes' }),
    )
    await mustDeny(
      'an editor writing entireHost: false',
      setDoc(doc(authed(EDITOR), OUTBOX, 'false-flag'), { ...siteWide(), entireHost: false }),
    )
  })

  it('refuses whoever may not write the site at all', async () => {
    await seedForeignHost()
    await mustDeny(
      'the author of one site naming another',
      setDoc(doc(authed(AUTHOR), OUTBOX, 'foreign'), siteWide(FOREIGN_HOST)),
    )
    await mustDeny(
      'a viewer, who may not save the setting either',
      setDoc(doc(authed(VIEWER), OUTBOX, 'viewer'), siteWide()),
    )
    await mustDeny(
      'an outsider',
      setDoc(doc(authed(OUTSIDER), OUTBOX, 'outsider'), siteWide()),
    )
    await mustDeny(
      'an anonymous caller',
      setDoc(doc(anon(), OUTBOX, 'anon'), siteWide()),
    )
    await mustDeny(
      'an unverified author',
      setDoc(
        doc(authed(AUTHOR, { email_verified: false }), OUTBOX, 'unverified'),
        siteWide(),
      ),
    )
    await mustDeny(
      'an editor of a suspended site',
      setDoc(doc(authed(EDITOR), OUTBOX, 'suspended'), siteWide(SUSPENDED_HOST)),
    )
  })

  it('keeps the shape pinned — the path ceiling and the fixed fields', async () => {
    await mustDeny(
      'a site-wide entry with no paths',
      setDoc(doc(authed(AUTHOR), OUTBOX, 'no-paths'), { ...siteWide(), paths: [] }),
    )
    await mustDeny(
      'a site-wide entry over the path ceiling',
      setDoc(doc(authed(AUTHOR), OUTBOX, 'too-many'), {
        ...siteWide(),
        paths: Array.from({ length: 251 }, (_, index) => `/p${index}`),
      }),
    )
    await mustDeny(
      'a site-wide entry with its attempts pre-spent',
      setDoc(doc(authed(AUTHOR), OUTBOX, 'spent'), { ...siteWide(), attempts: 3 }),
    )
    await mustDeny(
      'a site-wide entry with a client clock',
      setDoc(doc(authed(AUTHOR), OUTBOX, 'backdated'), {
        ...siteWide(), createdAt: new Date(Date.now() - AN_HOUR),
      }),
    )
    await mustDeny(
      'a site-wide entry carrying an extra key',
      setDoc(doc(authed(AUTHOR), OUTBOX, 'extra'), { ...siteWide(), lastReason: 'ok' }),
    )
  })

  it('lets the author release their own site-wide entry, and no publish entry', async () => {
    await seedEntry('author-release', { entireHost: true })
    await mustAllow(
      'the author releasing a site-wide entry once its drop landed',
      deleteDoc(doc(authed(AUTHOR), OUTBOX, 'author-release')),
    )
    await seedEntry('publish-entry')
    await mustDeny(
      'the author releasing a publish entry',
      deleteDoc(doc(authed(AUTHOR), OUTBOX, 'publish-entry')),
    )
    await seedEntry('viewer-release', { entireHost: true })
    await mustDeny(
      'a viewer releasing a site-wide entry',
      deleteDoc(doc(authed(VIEWER), OUTBOX, 'viewer-release')),
    )
  })

  it('cannot be edited in place by the author either', async () => {
    await seedEntry('author-edit', { entireHost: true })
    await mustDeny(
      'the author raising the attempt count',
      updateDoc(doc(authed(AUTHOR), OUTBOX, 'author-edit'), { attempts: 99 }),
    )
  })
})

describe('an unverified address cannot write org or site data (AGL-2589)', () => {
  /*
   * THE CONTAINMENT PROPERTY, STATED.
   *
   * Email verification (AGL-479) was enforced in roughly 135 Next.js route
   * handlers and NOWHERE in this file, so it was not a defense against the
   * thing rules are for: a client holding a Firebase ID token, talking to
   * Firestore directly, past every route. What refused an unverified account
   * in practice was a side effect of provisioning — nothing can enter an
   * org's `members` collection or a host's `memberRoles` map without having
   * verified, so every role lookup resolved to nothing.
   *
   * These suites are the reason that is no longer the load-bearing sentence.
   * They seed membership DIRECTLY, with the rules disabled, for an account
   * whose token says `email_verified: false` — which is exactly the state a
   * grace exception on host creation would produce, the way signup already
   * provisions an org for an unverified account (AGL-2585). Under the old
   * rules every assertion below would have PASSED the write.
   *
   * Both directions, and the permit half is not decoration: an over-broad
   * verification gate locks a person out of the flow that would let them
   * verify, which is a worse outcome than the hole it closes.
   */
  const unverified = (uid) => authed(uid, { email_verified: false })

  /** One org-wide contact on file, so the read half tests a real document. */
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'orgs', ORG, 'contacts', 'c-seeded'), {
        email: 'buyer@acme.test',
        visibleTo: ['org', `host:${HOST}`],
        facets: { [HOST]: { sources: {}, interactions: [] } },
      })
    })
  })

  it('HALF ONE — a verified member still writes everything a send draws on', async () => {
    // Asserted FIRST. Every refusal below would pass just as well against a
    // rule that denied these outright, which would break the campaign
    // composer for every paying customer.
    await mustAllow(
      'a verified editor saving the canvas a campaign renders from',
      setDoc(
        doc(authed(EDITOR), 'hosts', HOST, 'screens', 'screen-1', 'versions', 'v1'),
        { updatedBy: EDITOR, updatedVia: null, screenId: 'screen-1', nodes: { root: { type: 'Text' } } },
      ),
    )
    await mustAllow(
      'a verified owner creating the list a campaign sends to',
      setDoc(doc(authed(OWNER), 'orgs', ORG, 'lists', 'list-verified'), {
        name: 'Newsletter',
      }),
    )
  })

  it('refuses the MESSAGE — the canvas a campaign body is rendered from', async () => {
    await mustDeny(
      'an unverified editor saving a screen version',
      setDoc(
        doc(unverified(EDITOR), 'hosts', HOST, 'screens', 'screen-1', 'versions', 'v1'),
        { updatedBy: EDITOR, updatedVia: null, screenId: 'screen-1', nodes: { root: { type: 'Text' } } },
      ),
    )
    await mustDeny(
      'an unverified editor editing the screen document itself',
      updateDoc(doc(unverified(EDITOR), 'hosts', HOST, 'screens', 'screen-1'), { updatedBy: EDITOR, updatedVia: null,
        name: 'Renamed',
      }),
    )
    await mustDeny(
      'an unverified editor publishing — registering a live route',
      updateDoc(doc(unverified(EDITOR), 'hosts', HOST), {
        'screens.screen-2': '/pricing',
      }),
    )
    await mustDeny(
      'an unverified editor writing through the host catch-all',
      updateDoc(doc(unverified(EDITOR), 'hosts', HOST, 'variables', 'var-1'), {
        value: '2',
      }),
    )
  })

  it('refuses the AUDIENCE — contacts, segments, topics, lists and datasets', async () => {
    await mustDeny(
      'an unverified owner saving a segment — a campaign audience',
      setDoc(doc(unverified(OWNER), 'orgs', ORG, 'contactSegments', 'seg-new'), {
        name: 'Everyone', visibleTo: ['org'],
      }),
    )
    await mustDeny(
      'an unverified owner creating an email topic',
      setDoc(doc(unverified(OWNER), 'orgs', ORG, 'emailTopics', 'topic-new'), {
        name: 'Offers',
      }),
    )
    await mustDeny(
      'an unverified owner creating a list',
      setDoc(doc(unverified(OWNER), 'orgs', ORG, 'lists', 'list-new'), {
        name: 'Newsletter',
      }),
    )
  })

  it('refuses the SITE RECORD and the settings a send resolves from', async () => {
    await mustDeny(
      'an unverified admin renaming the site',
      updateDoc(doc(unverified(OWNER), 'hosts', HOST), { displayName: 'New' }),
    )
    await mustDeny(
      "an unverified admin writing a plugin's site settings",
      setDoc(doc(unverified(OWNER), 'hosts', HOST, 'pluginSettings', 'marketing'), {
        fromName: 'Acme',
      }),
    )
    await mustDeny(
      "an unverified admin writing a plugin's ORG settings",
      setDoc(doc(unverified(OWNER), 'orgs', ORG, 'pluginSettings', 'marketing'), {
        fromName: 'Acme',
      }),
    )
    await mustDeny(
      'an unverified admin renaming the org',
      updateDoc(doc(unverified(OWNER), 'orgs', ORG), { name: 'Renamed' }),
    )
    await mustDeny(
      'an unverified admin mutating a webhook',
      updateDoc(doc(unverified(OWNER), 'hosts', HOST, 'webhooks', 'wh1'), {
        url: 'https://elsewhere.example',
      }),
    )
  })

  it('refuses the publish outbox, which makes the PLATFORM act', async () => {
    await mustDeny(
      'an unverified editor staging a cache-drop announce',
      setDoc(doc(unverified(EDITOR), 'publishOutbox', 'unverified-entry'), {
        hostId: HOST,
        paths: ['/home'],
        createdAt: serverTimestamp(),
        attempts: 0,
      }),
    )
  })

  it('STILL PERMITS what a person needs to complete verification', async () => {
    /*
     * The half that makes this a gate rather than a lockout. A blanket
     * `isVerified()` inside `isSignedIn()` would have been three characters
     * and would have refused every one of these — including the write
     * `signup/page.tsx` makes client-side from the credential it has just
     * created, before any mail has been opened.
     */
    await mustAllow(
      'an unverified account writing its own user document, as signup does',
      setDoc(doc(unverified(OWNER), 'users', OWNER), {
        displayName: 'New person',
      }),
    )
    await mustAllow(
      'an unverified account reading its own "my organizations" index',
      getDoc(doc(unverified(OWNER), 'users', OWNER, 'orgs', ORG)),
    )
    await mustAllow(
      'an unverified member reading the org they belong to',
      getDoc(doc(unverified(OWNER), 'orgs', ORG)),
    )
    await mustAllow(
      'an unverified member reading the site they belong to',
      getDoc(doc(unverified(EDITOR), 'hosts', HOST)),
    )
    await mustAllow(
      'an unverified member reading a screen — the console still renders',
      getDoc(doc(unverified(EDITOR), 'hosts', HOST, 'screens', 'screen-1')),
    )
    await mustAllow(
      'an unverified member reading the contacts they may already see',
      getDoc(doc(unverified(OWNER), 'orgs', ORG, 'contacts', 'c-seeded')),
    )
  })

  it('exempts a staff impersonation session, exactly as the routes do', async () => {
    /*
     * AGL-480's carve-out, mirrored. `impersonatedBy` is a custom claim only
     * the Admin SDK can set (/api/admin/impersonate), the act is audited, and
     * the account most likely to need support is the newest one — which is
     * precisely the account that has not verified. Rules that exempted a
     * different set than the routes do would reintroduce the divergence this
     * issue closed, pointed the other way.
     */
    const impersonated = authed(OWNER, {
      email_verified: false,
      impersonatedBy: STAFF,
    })
    await mustAllow(
      'staff, signed in as an unverified owner, fixing their site',
      updateDoc(doc(impersonated, 'hosts', HOST), { displayName: 'Fixed' }),
    )
    await mustDeny(
      'an empty impersonatedBy claim, which is nobody',
      updateDoc(
        doc(
          authed(OWNER, { email_verified: false, impersonatedBy: '' }),
          'hosts',
          HOST,
        ),
        { displayName: 'Nope' },
      ),
    )
  })

  it('refuses an unverified OUTSIDER exactly as before — no new grant', async () => {
    // The negative control for the permit half above: nothing here widened a
    // read for somebody who was already refused one.
    await mustDeny(
      'an unverified outsider reading the org',
      getDoc(doc(unverified(OUTSIDER), 'orgs', ORG)),
    )
    await mustDeny(
      'an unverified outsider reading the site',
      getDoc(doc(unverified(OUTSIDER), 'hosts', HOST)),
    )
  })
})


/**
 * A site member's password hash is no client's (AGL-3308).
 *
 * `hosts/{hostId}/siteMembers` carried each member's `passwordScrypt` and had
 * no rules block of its own, so the host catch-all let every member of the
 * site READ every hash — viewers included — and let any content writer
 * REPLACE one and then sign in as that member. The hash moved to
 * `siteMemberCredentials`, which no client may touch, staff included; the
 * profile keeps what the console reads, and a client may change one field of
 * it: `suspended`, the drawer's switch.
 */
describe("a site member's password hash is no client's (AGL-3308)", () => {
  /** A real `salt:scrypt64` shape, so nothing passes on a malformed value. */
  const HASH = `${'a'.repeat(32)}:${'b'.repeat(128)}`
  /** The hash of a password the ATTACKER chose — the takeover write. */
  const PLANTED = `${'c'.repeat(32)}:${'d'.repeat(128)}`
  const ROLES = [
    ['viewer', VIEWER],
    ['author', AUTHOR],
    ['editor', EDITOR],
    ['admin', OWNER],
  ]
  const WRITERS = ROLES.filter(([role]) => role !== 'viewer')
  const asRole = (role, uid) =>
    role === 'staff' ? authed(STAFF, { staff: true }) : authed(uid)
  const member = (db, id) => doc(db, 'hosts', HOST, 'siteMembers', id)
  const credential = (db, id) =>
    doc(db, 'hosts', HOST, 'siteMemberCredentials', id)

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      // A member as sign-up writes one now: the profile, and the hash beside
      // it under the same id.
      await setDoc(member(db, 'member-1'), {
        email: 'ada@example.test',
        displayName: 'Ada',
        createdAt: new Date('2026-09-01T00:00:00Z'),
        sessionsValidFromMs: 1_790_000_000_000,
      })
      await setDoc(credential(db, 'member-1'), { passwordScrypt: HASH })
      // A profile carrying a hash field and no credential document: the
      // shape before AGL-3308, and what a hash written onto a profile leaves.
      await setDoc(member(db, 'member-legacy'), {
        email: 'lin@example.test',
        passwordScrypt: HASH,
        createdAt: new Date('2026-08-01T00:00:00Z'),
      })
    })
  })

  it('no client reads a credential document, staff included', async () => {
    for (const [role, uid] of [...ROLES, ['staff', STAFF]]) {
      const db = asRole(role, uid)
      await mustDeny(
        `a ${role} reading a member's credential document`,
        getDoc(credential(db, 'member-1')),
      )
      await mustDeny(
        `a ${role} listing the credential documents`,
        getDocs(query(collection(db, 'hosts', HOST, 'siteMemberCredentials'), limit(10))),
      )
    }
  })

  it('no client writes a credential document, staff included', async () => {
    for (const [role, uid] of [...ROLES, ['staff', STAFF]]) {
      const db = asRole(role, uid)
      await mustDeny(
        `a ${role} replacing a member's hash`,
        setDoc(credential(db, 'member-1'), { passwordScrypt: PLANTED }),
      )
      await mustDeny(
        `a ${role} updating a member's hash`,
        updateDoc(credential(db, 'member-1'), { passwordScrypt: PLANTED }),
      )
      await mustDeny(
        `a ${role} minting a credential for a member who has none yet`,
        setDoc(credential(db, 'member-legacy'), { passwordScrypt: PLANTED }),
      )
      await mustDeny(
        `a ${role} deleting a member's credential`,
        deleteDoc(credential(db, 'member-1')),
      )
      await mustDeny(
        `a ${role} writing beneath a credential document`,
        setDoc(
          doc(db, 'hosts', HOST, 'siteMemberCredentials', 'member-1', 'nested', 'n1'),
          { passwordScrypt: PLANTED },
        ),
      )
    }
  })

  it('a content writer changes `suspended` on a profile and nothing else', async () => {
    for (const [role, uid] of WRITERS) {
      const db = authed(uid)
      // The drawer's switch, both ways — the one client write there is.
      await mustAllow(
        `a ${role} suspending a member from the drawer`,
        updateDoc(member(db, 'member-1'), { suspended: true }),
      )
      await mustAllow(
        `a ${role} reactivating a member from the drawer`,
        updateDoc(member(db, 'member-1'), { suspended: false }),
      )
      // The takeover, in each shape it can be sent in.
      await mustDeny(
        `a ${role} planting a hash on a profile that has moved`,
        updateDoc(member(db, 'member-1'), { passwordScrypt: PLANTED }),
      )
      await mustDeny(
        `a ${role} replacing a legacy member's hash — the reported takeover`,
        updateDoc(member(db, 'member-legacy'), { passwordScrypt: PLANTED }),
      )
      await mustDeny(
        `a ${role} merge-writing a hash onto a legacy member`,
        setDoc(member(db, 'member-legacy'), { passwordScrypt: PLANTED }, { merge: true }),
      )
      await mustDeny(
        `a ${role} riding a hash in beside the suspend flag`,
        updateDoc(member(db, 'member-legacy'), {
          suspended: false,
          passwordScrypt: PLANTED,
        }),
      )
      await mustDeny(
        `a ${role} deleting a legacy member's hash`,
        updateDoc(member(db, 'member-legacy'), { passwordScrypt: deleteField() }),
      )
      // The session cut-off an admin's password set stamps: lowering it would
      // bring the sessions it revoked back to life.
      await mustDeny(
        `a ${role} lowering the session cut-off`,
        updateDoc(member(db, 'member-1'), { sessionsValidFromMs: 0 }),
      )
      // The address is what sign-in and recovery look a member up by.
      await mustDeny(
        `a ${role} re-pointing a member's email`,
        updateDoc(member(db, 'member-1'), { email: 'attacker@example.test' }),
      )
    }
    await mustDeny(
      'a viewer suspending a member',
      updateDoc(member(authed(VIEWER), 'member-1'), { suspended: true }),
    )
  })

  it('no client creates a member — the sign-up route is the only door', async () => {
    for (const [role, uid] of ROLES) {
      await mustDeny(
        `a ${role} minting a member with a password they know`,
        setDoc(member(authed(uid), 'member-new'), {
          email: 'new@example.test',
          passwordScrypt: PLANTED,
        }),
      )
      await mustDeny(
        `a ${role} minting a member without a password`,
        setDoc(member(authed(uid), 'member-new'), { email: 'new@example.test' }),
      )
    }
  })

  it('a client delete cannot strand a credential document', async () => {
    for (const [role, uid] of ROLES) {
      await mustDeny(
        `a ${role} deleting a member who has a credential document`,
        deleteDoc(member(authed(uid), 'member-1')),
      )
    }
    await mustDeny(
      'a viewer deleting a legacy member',
      deleteDoc(member(authed(VIEWER), 'member-legacy')),
    )
    // A legacy member's hash is ON the profile, so deleting it strands
    // nothing — the Inbox's client delete, which keeps working until the
    // console that removes through /api/membership/admin-remove is live.
    await mustAllow(
      'an author deleting a member who has no credential document',
      deleteDoc(member(authed(AUTHOR), 'member-legacy')),
    )
  })

  it('every role still lists the members the console shows', async () => {
    for (const [role, uid] of ROLES) {
      await mustAllow(
        `a ${role} listing site members newest first (Users page, Inbox, dashboard)`,
        getDocs(
          query(
            collection(authed(uid), 'hosts', HOST, 'siteMembers'),
            orderBy('createdAt', 'desc'),
            limit(201),
          ),
        ),
      )
    }
  })

  /**
   * RESIDUAL — measured, not fixed by these rules.
   *
   * Rules cannot hide one field of a document a principal may read, and every
   * member of the site may read the profiles, because the console lists them.
   * So a hash written onto a profile shows to every one of them. None carries
   * one: a migration moved every copy to the credential document (2026-09-24),
   * and no route writes one onto a profile or reads one back, so a copy put
   * there would expose a hash that opens nothing. This case keeps that stated;
   * a rule that hid the field would refuse the console's lists with it.
   */
  it('RESIDUAL: a hash written onto a profile is readable by every member of the site', async () => {
    const snapshot = await getDoc(member(authed(VIEWER), 'member-legacy'))
    assert.equal(
      snapshot.get('passwordScrypt'),
      HASH,
      'a viewer can no longer read a legacy profile hash. If a rule now hides ' +
        'it, the console lists that read the whole collection were refused too ' +
        '— check them before calling this fixed.',
    )
  })

  it('the lists and the block are the mechanism, stated by name', () => {
    const lists = hostSubcollectionExclusions()
    for (const operation of ['create', 'update', 'delete']) {
      assert.ok(
        lists[operation].includes('siteMembers'),
        `\`siteMembers\` fell out of the catch-all ${operation.toUpperCase()} ` +
          'exclusion list, so the catch-all re-grants every content writer ' +
          'that operation on the profile — the hash field included.',
      )
      assert.ok(
        lists[operation].includes('siteMemberCredentials'),
        `\`siteMemberCredentials\` fell out of the catch-all ` +
          `${operation.toUpperCase()} exclusion list.`,
      )
    }
    assert.ok(
      lists.dedicated.includes('siteMembers'),
      'the `match /siteMembers/{memberId}` block is gone, so the drawer can ' +
        'no longer suspend a member.',
    )
    assert.ok(
      hostServerOnlySubcollections().includes('siteMemberCredentials'),
      '`siteMemberCredentials` is no longer denied outright — something ' +
        're-grants it.',
    )
  })
})

/**
 * The register's server-only records (AGL-3609).
 *
 * A staff PIN's hash is no client's — not even its own member's, and not
 * staff's: the PIN route is the only reader. Shifts and register returns
 * live under `registers`, whose writes are the Admin SDK's (the pool is
 * billed), so a cashier cannot rewrite a drawer count or forge a refund
 * record; every member of the site can still read them for the history.
 */
describe("the register's PINs, shifts and returns are server-written (AGL-3609)", () => {
  const HASH = `${'a'.repeat(32)}:${'b'.repeat(128)}`
  const ROLES = [
    ['viewer', VIEWER],
    ['author', AUTHOR],
    ['editor', EDITOR],
    ['admin', OWNER],
  ]
  const pinDoc = (db, uid) => doc(db, 'hosts', HOST, 'posStaffPins', uid)
  const shiftDoc = (db) => doc(db, 'hosts', HOST, 'registers', 'front', 'shifts', 's1')
  const returnDoc = (db) => doc(db, 'hosts', HOST, 'registers', 'front', 'returns', 'r1')

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'hosts', HOST, 'registers', 'front'), { name: 'Front' })
      await setDoc(pinDoc(db, EDITOR), { pinScrypt: HASH, failedAttempts: 4, lockedUntilMs: null })
      await setDoc(shiftDoc(db), { status: 'open', openingFloatCents: 10000, cashEvents: [] })
      await setDoc(returnDoc(db), { refundedCents: 500, orderId: 'o1' })
    })
  })

  it('no client reads or writes a PIN, its own member and staff included', async () => {
    for (const [role, uid] of [...ROLES, ['staff', STAFF]]) {
      const db = role === 'staff' ? authed(STAFF, { staff: true }) : authed(uid)
      await mustDeny(`a ${role} reading a PIN hash`, getDoc(pinDoc(db, EDITOR)))
      await mustDeny(
        `a ${role} listing the PIN hashes`,
        getDocs(query(collection(db, 'hosts', HOST, 'posStaffPins'), limit(10))),
      )
      await mustDeny(`a ${role} planting a PIN`, setDoc(pinDoc(db, uid), { pinScrypt: HASH }))
      await mustDeny(
        `a ${role} lifting a lockout`,
        updateDoc(pinDoc(db, EDITOR), { failedAttempts: 0 }),
      )
      await mustDeny(`a ${role} deleting a PIN`, deleteDoc(pinDoc(db, EDITOR)))
    }
  })

  it('no member writes a shift or a register return, and every member reads them', async () => {
    for (const [role, uid] of ROLES) {
      const db = authed(uid)
      await mustDeny(
        `a ${role} rewriting a drawer count`,
        updateDoc(shiftDoc(db), { openingFloatCents: 0 }),
      )
      await mustDeny(
        `a ${role} opening a shift client-side`,
        setDoc(doc(db, 'hosts', HOST, 'registers', 'front', 'shifts', 's2'), { status: 'open' }),
      )
      await mustDeny(
        `a ${role} forging a register return`,
        setDoc(doc(db, 'hosts', HOST, 'registers', 'front', 'returns', 'r2'), { refundedCents: 1 }),
      )
      await mustDeny(`a ${role} deleting a register return`, deleteDoc(returnDoc(db)))
      await mustAllow(`a ${role} reading a shift`, getDoc(shiftDoc(db)))
      await mustAllow(`a ${role} reading a register return`, getDoc(returnDoc(db)))
    }
  })
})

/**
 * The Forms list's queries, each as a site member runs it (AGL-3330).
 *
 * The list (`libs/plugins/forms/src/lib/components/form-list-query.ts`) puts
 * every filter and the search on one Firestore query, and a list query is
 * allowed only if the rules can prove every document it could return is
 * readable. Forms are read at SITE level (`isHostMember`), with no
 * per-document condition, so each shape below must be allowed for every
 * member role and refused for a stranger. The search is the plain
 * `searchTokens` array, not a scoped token field: a site-level read has no
 * scope clause to fold it into.
 *
 * Every fixture carries the keys the queries ask for, because a query no
 * document can match is allowed vacuously and would prove nothing; the
 * first case asserts the rows that come back.
 */
describe('the Forms list filters and searches the way the rules can prove (AGL-3330)', () => {
  const stored = (id, displayName, stats, extra = {}) => ({
    displayName,
    slug: displayName.toLowerCase().replace(/\s+/g, '-'),
    nameLower: displayName.toLowerCase(),
    nameTokens: displayName.toLowerCase().split(' ').flatMap((word) =>
      [...word].map((_, end) => word.slice(0, end + 1)),
    ),
    nameReversed: [...displayName.toLowerCase()].reverse().join(''),
    searchTokens: displayName.toLowerCase().split(' ').flatMap((word) =>
      [...word].map((_, end) => word.slice(0, end + 1)),
    ),
    retired: false,
    routing: { lead: true },
    campaignIds: ['cmp-fall'],
    inCampaign: true,
    stats,
    updatedAt: new Date('2026-09-21T12:00:00Z'),
    ...extra,
  })

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(
        doc(db, 'hosts', HOST, 'forms', 'form-contact'),
        stored('form-contact', 'Contact', {
          submissions: 5, leads: 4, lastSubmissionAtMs: Date.parse('2026-09-07T12:00:00Z'),
        }),
      )
      await setDoc(
        doc(db, 'hosts', HOST, 'forms', 'form-demo'),
        stored('form-demo', 'Demo request', {
          submissions: 1, leads: 1, lastSubmissionAtMs: Date.parse('2026-09-01T12:00:00Z'),
        }),
      )
      await setDoc(
        doc(db, 'hosts', HOST, 'forms', 'form-audit'),
        stored('form-audit', 'Multi-brand site audit', {
          submissions: null, leads: null, lastSubmissionAtMs: null,
        }),
      )
      await setDoc(
        doc(db, 'hosts', HOST, 'forms', 'form-retired'),
        stored('form-retired', 'Launch notification', {
          submissions: null, leads: null, lastSubmissionAtMs: null,
        }, { retired: true, archivedAt: 1788811670330, routing: { lead: false }, campaignIds: [], inCampaign: false }),
      )
    })
  })

  const forms = (db) => collection(db, 'hosts', HOST, 'forms')
  const inUse = where('retired', '==', false)
  /** Each shape the list's plan can put on the query, by what the reader asked. */
  const shapes = (db) => [
    ['the forms in use, in document order', query(forms(db), inUse, orderBy('__name__'), limit(25))],
    ['the search box', query(forms(db), inUse, where('searchTokens', 'array-contains', 'demo'), limit(25))],
    ['Submissions > 1', query(forms(db), inUse, where('stats.submissions', '>', 1), orderBy('stats.submissions', 'asc'), limit(25))],
    ['Submissions is empty', query(forms(db), inUse, where('stats.submissions', '==', null), limit(25))],
    ['Leads = 0', query(forms(db), inUse, where('stats.leads', '==', 0), limit(25))],
    ['Leads is empty', query(forms(db), inUse, where('stats.leads', '==', null), limit(25))],
    ['Last submission after Sep 10', query(forms(db), inUse, where('stats.lastSubmissionAtMs', '>=', Date.parse('2026-09-11T00:00:00Z')), orderBy('stats.lastSubmissionAtMs', 'desc'), limit(25))],
    ['Updated before Sep 30', query(forms(db), inUse, where('updatedAt', '<', new Date('2026-09-30T00:00:00Z')), orderBy('updatedAt', 'desc'), limit(25))],
    ['Status is Retired', query(forms(db), where('retired', '==', true), limit(25))],
    ['Lead routing is off', query(forms(db), inUse, where('routing.lead', '==', false), limit(25))],
    ['Campaign is any of', query(forms(db), inUse, where('campaignIds', 'array-contains-any', ['cmp-fall', 'cmp-spring']), limit(25))],
    ['In a campaign is No', query(forms(db), inUse, where('inCampaign', '==', false), limit(25))],
    ['In a campaign beside a range', query(forms(db), inUse, where('inCampaign', '==', true), where('stats.submissions', '>', 0), orderBy('stats.submissions', 'asc'), limit(25))],
    ['Slug equals', query(forms(db), inUse, where('slug', '==', 'contact'), limit(25))],
    ['Display name contains', query(forms(db), inUse, where('nameTokens', 'array-contains', 'audit'), limit(25))],
    ['a range beside every kind of equality', query(
      forms(db), inUse,
      where('searchTokens', 'array-contains', 'c'),
      where('routing.lead', '==', true),
      where('slug', '==', 'contact'),
      where('stats.submissions', '>', 1),
      orderBy('stats.submissions', 'asc'),
      limit(25),
    )],
  ]

  it('answers a site member with the rows the query names', async () => {
    const [, overOne] = shapes(authed(EDITOR))[2]
    const snapshot = await getDocs(overOne)
      .catch((error) => assert.fail(`an editor's Submissions > 1 was denied: ${error}`))
    assert.deepEqual(snapshot.docs.map((entry) => entry.id), ['form-contact'])
    const [, empty] = shapes(authed(EDITOR))[5]
    assert.deepEqual((await getDocs(empty)).docs.map((entry) => entry.id), ['form-audit'])
  })

  for (const [role, uid] of [['owner', OWNER], ['editor', EDITOR], ['author', AUTHOR], ['viewer', VIEWER]]) {
    it(`allows every Forms list shape for a site ${role}`, async () => {
      for (const [label, shape] of shapes(authed(uid))) {
        await mustAllow(`a site ${role}'s Forms list — ${label}`, getDocs(shape))
      }
      await mustAllow(
        `a site ${role}'s retired-forms count`,
        getCountFromServer(query(forms(authed(uid)), where('retired', '==', true))),
      )
    })
  }

  it('refuses every Forms list shape to a stranger and to a signed-out reader', async () => {
    for (const [label, shape] of shapes(authed(OUTSIDER))) {
      await mustDeny(`an outsider's Forms list — ${label}`, getDocs(shape))
    }
    for (const [label, shape] of shapes(anon())) {
      await mustDeny(`a signed-out Forms list — ${label}`, getDocs(shape))
    }
  })

  it('lets an editor retire and rename a form with its list keys, and never write its counters', async () => {
    const ref = doc(authed(EDITOR), 'hosts', HOST, 'forms', 'form-demo')
    // Every client edit moves Updated (AGL-3330), so each write carries it.
    const edited = () => ({ updatedAt: new Date() })
    await mustAllow(
      "an editor's retire, with the mirror the list asks",
      updateDoc(ref, { archivedAt: Date.now(), retired: true, ...edited() }),
    )
    await mustAllow(
      "an editor's rename, with the keys the list searches",
      updateDoc(ref, {
        displayName: 'Book a demo',
        nameLower: 'book a demo',
        nameTokens: ['b', 'bo', 'boo', 'book', 'a', 'd', 'de', 'dem', 'demo'],
        nameReversed: 'omed a koob',
        searchTokens: ['b', 'bo', 'boo', 'book', 'a', 'd', 'de', 'dem', 'demo'],
        ...edited(),
      }),
    )
    await mustDeny(
      "an editor's write to the counters the list filters by",
      updateDoc(ref, { 'stats.submissions': 99, ...edited() }),
    )
    await mustDeny(
      "an editor's write of the lead counter a recount keeps",
      updateDoc(ref, { 'stats.leads': 0, ...edited() }),
    )
    // The mirror cannot come apart from the fact it mirrors, either way.
    await mustDeny(
      "an editor's restore that leaves the list's mirror saying retired",
      updateDoc(ref, { archivedAt: null, ...edited() }),
    )
    await mustDeny(
      "an editor's write of the mirror alone",
      updateDoc(ref, { retired: false, ...edited() }),
    )
    await mustAllow(
      "an editor's restore, with the mirror",
      updateDoc(ref, { archivedAt: null, retired: false, ...edited() }),
    )
    await mustAllow(
      "an editor's edit that touches neither",
      updateDoc(ref, { consentFieldName: 'consent', ...edited() }),
    )
  })

  it('refuses a client edit that leaves Updated where it was (AGL-3330)', async () => {
    const ref = doc(authed(EDITOR), 'hosts', HOST, 'forms', 'form-demo')
    // The shape the retire and restore had: the list's Updated never moved.
    await mustDeny(
      "an editor's retire that leaves updatedAt alone",
      updateDoc(ref, { archivedAt: Date.now(), retired: true }),
    )
    await mustDeny(
      "an editor's edit that leaves updatedAt alone",
      updateDoc(ref, { consentFieldName: 'consent' }),
    )
    await mustAllow(
      "an editor's edit stamped with the server's clock",
      updateDoc(ref, { consentFieldName: 'consent', updatedAt: serverTimestamp() }),
    )
  })

  it('keeps In a campaign agreeing with the campaigns a form is filed under (AGL-3330)', async () => {
    const ref = doc(authed(EDITOR), 'hosts', HOST, 'forms', 'form-demo')
    const edited = () => ({ updatedAt: new Date() })
    await mustAllow(
      "an editor's campaign pick, with the flag the list asks",
      updateDoc(ref, { campaignIds: ['cmp-fall', 'cmp-spring'], inCampaign: true, ...edited() }),
    )
    await mustAllow(
      "an editor's clear, to the one shape of \"in no campaign\"",
      updateDoc(ref, { campaignIds: [], inCampaign: false, ...edited() }),
    )
    await mustDeny(
      "an editor's pick that leaves the flag saying no campaign",
      updateDoc(ref, { campaignIds: ['cmp-fall'], inCampaign: false, ...edited() }),
    )
    await mustDeny(
      "an editor's write of the flag alone",
      updateDoc(ref, { inCampaign: true, ...edited() }),
    )
  })

  it('lets an editor edit a form the backfill has not reached yet', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'hosts', HOST, 'forms', 'form-legacy'), {
        displayName: 'Legacy', slug: 'legacy',
      })
    })
    const ref = doc(authed(EDITOR), 'hosts', HOST, 'forms', 'form-legacy')
    await mustAllow(
      "an editor's edit of a form with no mirror",
      updateDoc(ref, { consentFieldName: 'c', updatedAt: new Date() }),
    )
    await mustAllow(
      "an editor's retire of a form with no mirror",
      updateDoc(ref, { archivedAt: Date.now(), retired: true, updatedAt: new Date() }),
    )
  })
})



/**
 * CRM SHARING (AGL-3336).
 *
 * A manager's share widens `visibleTo`, so a record shared with a site is
 * READ there by the same `array-contains-any` list every site already sends —
 * and nothing about who may WRITE it moves unless the share granted edit:
 * a shared record carries `writeTo`, and a scoped member's update and delete
 * are admitted against it. `sharing` and `writeTo` are the server's, and the
 * tokens a share ADDED never count as a holder, so a share can neither keep
 * a record alive past its last holder nor be undone from a browser.
 */
describe('CRM sharing: a share is read where it lands and written only as granted (AGL-3336)', () => {
  const MINE = `host:${HOST}`
  const THEIRS = 'host:host-b'
  const shared = (access) => ({
    grants: {
      manual_a: { source: 'manual', tokens: [MINE], access, byUid: OWNER, atMs: 1 },
    },
    tokens: [MINE],
    added: [MINE],
    ruleIds: [],
    orgWideHeldBy: [],
  })

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      const createdAt = new Date('2026-09-30T12:00:00Z')
      // Held by site B, shared read-only with this editor's site.
      await setDoc(doc(db, 'orgs', ORG, 'leads', 'shared-read'), {
        email: 'r@acme.test', hostId: 'host-b', status: 'new', createdAt,
        visibleTo: [THEIRS, MINE], writeTo: [THEIRS], sharing: shared('read'),
      })
      // …and one shared with edit.
      await setDoc(doc(db, 'orgs', ORG, 'leads', 'shared-edit'), {
        email: 'e@acme.test', hostId: 'host-b', status: 'new', createdAt,
        visibleTo: [THEIRS, MINE], writeTo: [THEIRS, MINE], sharing: shared('edit'),
      })
      // Held by this editor's site, shared out to site B.
      await setDoc(doc(db, 'orgs', ORG, 'leads', 'mine-shared-out'), {
        email: 'm@acme.test', hostId: HOST, status: 'new', createdAt,
        visibleTo: [MINE, THEIRS], writeTo: [MINE],
        sharing: { ...shared('read'), tokens: [THEIRS], added: [THEIRS] },
      })
      // Held by both sites — a real second holder, the control.
      await setDoc(doc(db, 'orgs', ORG, 'leads', 'co-held'), {
        email: 'c@acme.test', hostId: HOST, status: 'new', createdAt,
        visibleTo: [MINE, THEIRS],
      })
      // Held by site B alone and never shared — invisible here.
      await setDoc(doc(db, 'orgs', ORG, 'leads', 'theirs'), {
        email: 't@acme.test', hostId: 'host-b', status: 'new', createdAt,
        visibleTo: [THEIRS],
      })
      await setDoc(doc(db, 'orgs', ORG, 'deals', 'deal-shared-read'), {
        title: 'Theirs', hostId: 'host-b', stageId: 's1', createdAt,
        visibleTo: [THEIRS, MINE], writeTo: [THEIRS], sharing: shared('read'),
      })
      await setDoc(doc(db, 'orgs', ORG, 'companies', 'company-shared-edit'), {
        name: 'Theirs Co', hostId: 'host-b', createdAt,
        visibleTo: [THEIRS, MINE], writeTo: [THEIRS, MINE], sharing: shared('edit'),
      })
    })
  })

  const lead = (uid, id) => doc(authed(uid), 'orgs', ORG, 'leads', id)

  it('lists a record shared with the site on the site’s own scoped query, and not one that is not', async () => {
    const snapshot = await assertSucceeds(
      getDocs(
        query(
          collection(authed(EDITOR), 'orgs', ORG, 'leads'),
          where('visibleTo', 'array-contains-any', ['org', MINE]),
          orderBy('createdAt', 'desc'),
        ),
      ),
    )
    assert.deepEqual(
      snapshot.docs.map((entry) => entry.id).sort(),
      ['co-held', 'mine-shared-out', 'shared-edit', 'shared-read'],
    )
    await assertFails(getDoc(lead(EDITOR, 'theirs')))
  })

  it('refuses a read-only share’s update from the target site, and admits an edit share’s', async () => {
    await mustDeny('an update of a read-only share', updateDoc(lead(EDITOR, 'shared-read'), { status: 'working' }))
    await mustAllow('an update of an edit share', updateDoc(lead(EDITOR, 'shared-edit'), { status: 'working' }))
    // An org-wide member writes as they always have.
    await mustAllow('the owner’s update of the read-only share', updateDoc(lead(OWNER, 'shared-read'), { status: 'working' }))
    await mustDeny(
      'a read-only deal share’s update',
      // The title, because a stage is refused to every client update whatever the share.
      updateDoc(doc(authed(EDITOR), 'orgs', ORG, 'deals', 'deal-shared-read'), { title: 'Renamed' }),
    )
    await mustAllow(
      'an edit company share’s update',
      updateDoc(doc(authed(EDITOR), 'orgs', ORG, 'companies', 'company-shared-edit'), { name: 'Renamed' }),
    )
  })

  it('keeps `sharing` and `writeTo` the server’s, for every client', async () => {
    await mustDeny('widening writeTo from the target', updateDoc(lead(EDITOR, 'shared-edit'), { writeTo: ['org'] }))
    await mustDeny('an owner dropping the grants', updateDoc(lead(OWNER, 'shared-read'), { sharing: deleteField() }))
    await mustDeny('an owner setting writeTo', updateDoc(lead(OWNER, 'co-held'), { writeTo: [MINE] }))
    await mustDeny(
      'a deal created with a grant',
      setDoc(doc(authed(EDITOR), 'orgs', ORG, 'deals', 'deal-new'), {
        title: 'New', hostId: HOST, stageId: 's1', visibleTo: [MINE],
        sharing: shared('edit'),
      }),
    )
  })

  it('never counts a site a record was shared with as a holder', async () => {
    // A share out does not stop the holding site's delete (a contact's is
    // the server's since AGL-3338, and counts holders the same way)…
    await mustAllow('deleting a lead held here and shared out', deleteDoc(lead(EDITOR, 'mine-shared-out')))
    // …while a real second holder still does (the control)…
    await mustDeny('deleting a lead another site also holds', deleteDoc(lead(EDITOR, 'co-held')))
    // …and the target site cannot delete what was only shared with it.
    await mustDeny('deleting a read-only share from the target', deleteDoc(lead(EDITOR, 'shared-read')))
    await mustDeny(
      'deleting a read-only deal share from the target',
      deleteDoc(doc(authed(EDITOR), 'orgs', ORG, 'deals', 'deal-shared-read')),
    )
  })

  it('lets an org-wide member delete any lead, whichever sites hold it (AGL-3561)', async () => {
    // The owner's scope is `['org']`, which names no site: the sole-holder
    // test alone refused them every site-held lead.
    await mustAllow('the owner deleting a lead one site holds', deleteDoc(lead(OWNER, 'theirs')))
    await mustAllow('the owner deleting a lead two sites hold', deleteDoc(lead(OWNER, 'co-held')))
    await mustAllow('the owner deleting a lead shared with another site', deleteDoc(lead(OWNER, 'shared-read')))
    // A scoped member keeps the sole-holder test: in scope, out of scope.
    await mustAllow('an editor deleting a lead only their site holds', deleteDoc(lead(EDITOR, 'mine-shared-out')))
    await mustDeny('an editor deleting a lead held by another site', deleteDoc(lead(EDITOR, 'shared-edit')))
  })
})


assert.ok(true)

/**
 * RETURNS, MERCHANT WEBHOOKS AND THE PLUGIN EVENT OUTBOX (AGL-3611).
 *
 * A return decides what a refund pays and what goes back on the shelf, a
 * webhook endpoint decides where the order book is posted, and the outbox
 * carries every order event: their routes are the only writers. Returns,
 * endpoints and the delivery log read like the order book; the signing
 * secrets and the outbox have no client reader at all.
 */
describe('returns, order webhooks and the event outbox are the server’s (AGL-3611)', () => {
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(doc(db, 'hosts', HOST, 'returns', 'r1'), { orderId: 'o1', status: 'requested' })
      await setDoc(doc(db, 'hosts', HOST, 'orderWebhooks', 'w1'), { url: 'https://hooks.test/a', events: ['order.paid'] })
      await setDoc(doc(db, 'hosts', HOST, 'orderWebhookSecrets', 'w1'), { secret: 'sealed' })
      await setDoc(doc(db, 'hosts', HOST, 'orderWebhookDeliveries', 'd1'), { endpointId: 'w1', status: 'delivered', createdAtMs: 1 })
      await setDoc(doc(db, 'pluginEventOutbox', 'e1'), { status: 'pending', event: 'order.paid', hostId: HOST })
      // Subscriptions and their invoices (AGL-4191): customer and money, the
      // billing webhook's to write.
      await setDoc(doc(db, 'hosts', HOST, 'subscriptions', 's1'), { status: 'active', customerEmail: 'sam@example.com' })
      await setDoc(doc(db, 'hosts', HOST, 'subscriptions', 's1', 'invoices', 'i1'), { paidCents: 9900, paidAtMs: 1 })
    })
  })

  for (const name of ['returns', 'orderWebhooks', 'orderWebhookDeliveries', 'subscriptions']) {
    const id =
      name === 'returns' ? 'r1' : name === 'orderWebhooks' ? 'w1' : name === 'subscriptions' ? 's1' : 'd1'
    it(`lets the order book's readers read ${name}, and nobody else`, async () => {
      await assertSucceeds(getDoc(doc(authed(OWNER), 'hosts', HOST, name, id)))
      await assertSucceeds(getDoc(doc(authed(EDITOR), 'hosts', HOST, name, id)))
      await assertFails(getDoc(doc(authed(AUTHOR), 'hosts', HOST, name, id)))
      await assertFails(getDoc(doc(authed(VIEWER), 'hosts', HOST, name, id)))
      await assertFails(getDoc(doc(authed(OUTSIDER), 'hosts', HOST, name, id)))
    })

    it(`refuses every client write to ${name}, even the owner's`, async () => {
      await assertFails(setDoc(doc(authed(OWNER), 'hosts', HOST, name, 'minted'), { status: 'approved' }))
      await assertFails(updateDoc(doc(authed(OWNER), 'hosts', HOST, name, id), { status: 'approved' }))
      await assertFails(updateDoc(doc(authed(EDITOR), 'hosts', HOST, name, id), { status: 'approved' }))
      await assertFails(deleteDoc(doc(authed(OWNER), 'hosts', HOST, name, id)))
    })
  }

  it('lets the order book’s readers read a subscription’s invoices, and nobody write one (AGL-4191)', async () => {
    const invoice = (uid) => doc(authed(uid), 'hosts', HOST, 'subscriptions', 's1', 'invoices', 'i1')
    await assertSucceeds(getDoc(invoice(OWNER)))
    await assertSucceeds(getDoc(invoice(EDITOR)))
    await assertFails(getDoc(invoice(AUTHOR)))
    await assertFails(getDoc(invoice(VIEWER)))
    await assertFails(getDoc(invoice(OUTSIDER)))
    await assertFails(setDoc(doc(authed(OWNER), 'hosts', HOST, 'subscriptions', 's1', 'invoices', 'minted'), { paidCents: 1 }))
    await assertFails(updateDoc(invoice(OWNER), { paidCents: 0 }))
    await assertFails(deleteDoc(invoice(OWNER)))
  })

  it('gives the check-ins at the window no client reader and no client writer (AGL-4043)', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'hosts', HOST, 'checkIns', 'o_o1_0_0'), {
        status: 'expected',
        customerEmail: 'rider@example.com',
      })
    })
    for (const uid of [OWNER, EDITOR, AUTHOR, VIEWER, OUTSIDER]) {
      await assertFails(getDoc(doc(authed(uid), 'hosts', HOST, 'checkIns', 'o_o1_0_0')))
      await assertFails(updateDoc(doc(authed(uid), 'hosts', HOST, 'checkIns', 'o_o1_0_0'), { status: 'checked_in' }))
    }
  })

  it('lets a site’s members read the waiver titles the Besigner picker lists, and nobody write one (AGL-4042)', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'hosts', HOST, 'waiverTitles', 'w1'), {
        title: 'Rider release',
        status: 'published',
        pickable: true,
      })
    })
    for (const uid of [OWNER, EDITOR, AUTHOR, VIEWER]) {
      await assertSucceeds(getDoc(doc(authed(uid), 'hosts', HOST, 'waiverTitles', 'w1')))
      await assertSucceeds(
        getDocs(query(collection(authed(uid), 'hosts', HOST, 'waiverTitles'), where('pickable', '==', true))),
      )
    }
    await assertFails(getDoc(doc(authed(OUTSIDER), 'hosts', HOST, 'waiverTitles', 'w1')))
    await assertFails(getDoc(doc(anon(), 'hosts', HOST, 'waiverTitles', 'w1')))
    for (const uid of [OWNER, EDITOR]) {
      await assertFails(setDoc(doc(authed(uid), 'hosts', HOST, 'waiverTitles', 'w2'), { title: 'Forged', pickable: true }))
      await assertFails(updateDoc(doc(authed(uid), 'hosts', HOST, 'waiverTitles', 'w1'), { pickable: false }))
      await assertFails(deleteDoc(doc(authed(uid), 'hosts', HOST, 'waiverTitles', 'w1')))
    }
  })

  it('lists returns by status, newest first, for the order book’s readers', async () => {
    await assertSucceeds(
      getDocs(query(collection(authed(EDITOR), 'hosts', HOST, 'returns'), where('status', '==', 'requested'), orderBy('createdAtMs', 'desc'))),
    )
  })

  it('gives the webhook signing secrets no reader and no writer', async () => {
    for (const db of [authed(OWNER), authed(STAFF, { staff: true })]) {
      await assertFails(getDoc(doc(db, 'hosts', HOST, 'orderWebhookSecrets', 'w1')))
      await assertFails(setDoc(doc(db, 'hosts', HOST, 'orderWebhookSecrets', 'w1'), { secret: 'mine' }))
    }
  })

  it('closes the plugin event outbox to every client', async () => {
    for (const db of [authed(OWNER), authed(STAFF, { staff: true }), anon()]) {
      await assertFails(getDoc(doc(db, 'pluginEventOutbox', 'e1')))
      await assertFails(setDoc(doc(db, 'pluginEventOutbox', 'e2'), { status: 'pending' }))
      await assertFails(deleteDoc(doc(db, 'pluginEventOutbox', 'e1')))
    }
  })
})

describe('shipping records are the server’s alone (AGL-3612)', () => {
  // Every one is written and read through the Admin SDK by the shipping
  // plugin's routes: an account's sealed ids and the consent a balance debit
  // stands on, each site's label settings, the labels the usage meter
  // invoices, the trackers a carrier's webhook resolves and the quotes a
  // label is bought from. The org owner and staff are refused like everyone,
  // because none of them has a client surface to break.
  const ORG_DOCS = [
    ['shippingAccounts', 'shippo_live'],
    ['shippingHostSettings', HOST],
    ['shippingLabels', 'lbl_1'],
    ['shippingAddressChecks', `${HOST}__order-1`],
    // The merchant's own Easyship, Sendcloud or ShipperHQ credentials (AGL-3632).
    ['shippingConnections', 'easyship'],
  ]
  const TOP_DOCS = [
    ['shippingTrackers', 'trk_1'],
    ['shippingQuoteCache', 'q_shp_1'],
  ]
  const PRINCIPALS = [
    ['owner', () => authed(OWNER)],
    ['editor', () => authed(EDITOR)],
    ['outsider', () => authed(OUTSIDER)],
    ['staff', () => authed(STAFF, { staff: true })],
    ['anonymous', () => anon()],
  ]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const [name, id] of ORG_DOCS) {
        await setDoc(doc(db, 'orgs', ORG, name, id), { orgId: ORG, hostId: HOST, costCents: 625 })
      }
      for (const [name, id] of TOP_DOCS) {
        await setDoc(doc(db, name, id), { orgId: ORG, hostId: HOST, recordId: 'order-1' })
      }
    })
  })

  it('no client reads, lists or writes them, staff and the owner included', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      for (const [name, id] of ORG_DOCS) {
        const ref = doc(db, 'orgs', ORG, name, id)
        await mustDeny(`${who} reading ${name}`, getDoc(ref))
        await mustDeny(
          `${who} listing ${name}`,
          getDocs(query(collection(db, 'orgs', ORG, name), limit(10))),
        )
        await mustDeny(`${who} writing ${name}`, setDoc(ref, { costCents: 0 }))
        await mustDeny(`${who} deleting ${name}`, deleteDoc(ref))
      }
      for (const [name, id] of TOP_DOCS) {
        const ref = doc(db, name, id)
        await mustDeny(`${who} reading ${name}`, getDoc(ref))
        await mustDeny(`${who} listing ${name}`, getDocs(query(collection(db, name), limit(10))))
        await mustDeny(`${who} writing ${name}`, setDoc(ref, { orgId: OTHER_ORG }))
        await mustDeny(`${who} creating ${name}`, setDoc(doc(db, name, 'new'), { orgId: ORG }))
      }
    }
  })
})

describe('post-purchase records are the server’s alone (AGL-3635)', () => {
  // A site's AfterShip, Route and Narvar switches with the merchant's sealed
  // credentials, and what each service was told about an order. Written and
  // read through the Admin SDK by the post-purchase plugin's routes and
  // event handlers; the owner and staff are refused like everyone.
  const ORG_DOCS = [
    ['postPurchaseHostSettings', HOST],
    ['postPurchaseOrders', `${HOST}__order-1`],
  ]
  const PRINCIPALS = [
    ['owner', () => authed(OWNER)],
    ['editor', () => authed(EDITOR)],
    ['outsider', () => authed(OUTSIDER)],
    ['staff', () => authed(STAFF, { staff: true })],
    ['anonymous', () => anon()],
  ]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const [name, id] of ORG_DOCS) {
        await setDoc(doc(db, 'orgs', ORG, name, id), { orgId: ORG, hostId: HOST, recordId: 'order-1' })
      }
    })
  })

  it('no client reads, lists or writes them, staff and the owner included', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      for (const [name, id] of ORG_DOCS) {
        const ref = doc(db, 'orgs', ORG, name, id)
        await mustDeny(`${who} reading ${name}`, getDoc(ref))
        await mustDeny(`${who} listing ${name}`, getDocs(query(collection(db, 'orgs', ORG, name), limit(10))))
        await mustDeny(`${who} writing ${name}`, setDoc(ref, { route: { sealedToken: 'mine' } }))
        await mustDeny(`${who} creating ${name}`, setDoc(doc(db, 'orgs', ORG, name, 'new'), { orgId: ORG }))
        await mustDeny(`${who} deleting ${name}`, deleteDoc(ref))
      }
    }
  })
})

describe('print-on-demand records are the server’s alone (AGL-3641)', () => {
  // A site's connection holds the merchant's sealed Printful or Printify
  // token; a product link decides which service makes a product's orders; an
  // order's part says what was sent and shipped. All three are written and
  // read by the print-on-demand plugin's routes, event handlers and job
  // through the Admin SDK.
  const DOCS = [
    ['podConnections', `${HOST}__printful`],
    ['podProductLinks', `${HOST}__printful__501`],
    ['podOrders', `${HOST}__order-1__printful`],
  ]
  const PRINCIPALS = [
    ['owner', () => authed(OWNER)],
    ['editor', () => authed(EDITOR)],
    ['outsider', () => authed(OUTSIDER)],
    ['staff', () => authed(STAFF, { staff: true })],
    ['anonymous', () => anon()],
  ]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const [name, id] of DOCS) {
        await setDoc(doc(db, name, id), {
          orgId: ORG,
          hostId: HOST,
          sealedApiToken: 'sb1.tek1.aaaaaaaaaaaaaaaa.bbbb.cccccccccccccccccccccc',
        })
      }
    })
  })

  it('no client reads, lists or writes them, staff and the owner included', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      for (const [name, id] of DOCS) {
        const ref = doc(db, name, id)
        await mustDeny(`${who} reading ${name}`, getDoc(ref))
        await mustDeny(`${who} listing ${name}`, getDocs(query(collection(db, name), limit(10))))
        await mustDeny(`${who} writing ${name}`, setDoc(ref, { orgId: OTHER_ORG }))
        await mustDeny(`${who} creating ${name}`, setDoc(doc(db, name, `${HOST}__new`), { orgId: ORG, hostId: HOST }))
        await mustDeny(`${who} deleting ${name}`, deleteDoc(ref))
      }
    }
  })
})

describe('rewards records are the server’s alone (AGL-3640)', () => {
  // A store's loyalty program, its members' points and store credit, the
  // rewards codes that spend them, every movement, each sale's redemption and
  // a friend's referral claim. Written and read through the Admin SDK by the
  // loyalty plugin's routes and checkout-credit provider; the owner, an
  // editor and staff are refused like everyone. A readable member would hand
  // out a rewards code, which spends like a gift card.
  const ORG_DOCS = [
    ['loyaltyPrograms', HOST],
    ['loyaltyMembers', `${HOST}__member-1`],
    ['loyaltyCodes', `${HOST}__RW-AAAA-BBBB-CCCC`],
    ['loyaltyLedger', `${HOST}__earn__order-1`],
    ['loyaltyRedemptions', `${HOST}__order-1__member-1`],
    ['loyaltyReferralClaims', `${HOST}__member-2`],
    // A merchant's sealed Smile.io or Yotpo key, and a buyer's points on
    // their way there (AGL-3677).
    ['loyaltyConnections', HOST],
    ['loyaltySync', `${HOST}__earn__order-1`],
  ]
  const PRINCIPALS = [
    ['owner', () => authed(OWNER)],
    ['editor', () => authed(EDITOR)],
    ['outsider', () => authed(OUTSIDER)],
    ['staff', () => authed(STAFF, { staff: true })],
    ['anonymous', () => anon()],
  ]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const [name, id] of ORG_DOCS) {
        await setDoc(doc(db, 'orgs', ORG, name, id), { orgId: ORG, hostId: HOST, points: 100, creditCents: 500 })
      }
    })
  })

  it('no client reads, lists or writes them, staff and the owner included', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      for (const [name, id] of ORG_DOCS) {
        const ref = doc(db, 'orgs', ORG, name, id)
        await mustDeny(`${who} reading ${name}`, getDoc(ref))
        await mustDeny(`${who} listing ${name}`, getDocs(query(collection(db, 'orgs', ORG, name), limit(10))))
        await mustDeny(`${who} writing ${name}`, setDoc(ref, { creditCents: 1_000_000 }))
        await mustDeny(`${who} creating ${name}`, setDoc(doc(db, 'orgs', ORG, name, 'new'), { orgId: ORG }))
        await mustDeny(`${who} deleting ${name}`, deleteDoc(ref))
      }
    }
  })

  it('no client reaches a document nested beneath one, either', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      const nested = doc(db, 'orgs', ORG, 'loyaltyMembers', `${HOST}__member-1`, 'anything', 'x')
      await mustDeny(`${who} reading beneath a member`, getDoc(nested))
      await mustDeny(`${who} writing beneath a member`, setDoc(nested, { creditCents: 1 }))
    }
  })
})

describe('waivers and their signatures are the server’s alone (AGL-4042)', () => {
  // The waivers a merchant wrote, the words of each version, and every
  // signature: a signer's date of birth, address and phone, a minor's name
  // and a drawn signature. Written and read through the Admin SDK by the
  // waivers plugin's routes, which check the member's permission; the
  // owner, an editor and staff are refused like everyone.
  const ORG_DOCS = [
    ['waivers', 'waiver-1'],
    ['waivers/waiver-1/versions', '1'],
    ['waiverSignatures', 'signature-1'],
  ]
  const PRINCIPALS = [
    ['owner', () => authed(OWNER)],
    ['editor', () => authed(EDITOR)],
    ['outsider', () => authed(OUTSIDER)],
    ['staff', () => authed(STAFF, { staff: true })],
    ['anonymous', () => anon()],
  ]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const [name, id] of ORG_DOCS) {
        await setDoc(doc(db, 'orgs', ORG, ...name.split('/'), id), {
          orgId: ORG,
          hostId: HOST,
          signer: { name: 'Jordan Lee', dateOfBirth: '1990-01-01' },
        })
      }
    })
  })

  it('no client reads, lists or writes them, staff and the owner included', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      for (const [name, id] of ORG_DOCS) {
        const path = name.split('/')
        const ref = doc(db, 'orgs', ORG, ...path, id)
        await mustDeny(`${who} reading ${name}`, getDoc(ref))
        await mustDeny(`${who} listing ${name}`, getDocs(query(collection(db, 'orgs', ORG, ...path), limit(10))))
        await mustDeny(`${who} writing ${name}`, setDoc(ref, { voidedAt: 1 }))
        await mustDeny(`${who} creating ${name}`, setDoc(doc(db, 'orgs', ORG, ...path, 'new'), { orgId: ORG }))
        await mustDeny(`${who} deleting ${name}`, deleteDoc(ref))
      }
    }
  })

  it('no client reaches a document nested beneath a signature, either', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      const nested = doc(db, 'orgs', ORG, 'waiverSignatures', 'signature-1', 'anything', 'x')
      await mustDeny(`${who} reading beneath a signature`, getDoc(nested))
      await mustDeny(`${who} writing beneath a signature`, setDoc(nested, { signer: {} }))
    }
  })
})

describe('review platform records are the server’s alone (AGL-3699)', () => {
  // A site's Trustpilot invitation address and sealed API credentials, its
  // Yotpo keys, and whether each service was asked to invite one order's
  // buyer. Written and read through the Admin SDK by the review-platforms
  // plugin's routes, email copies and event handlers; the owner and staff
  // are refused like everyone.
  const ORG_DOCS = [
    ['reviewPlatformsHostSettings', HOST],
    ['reviewPlatformsInvitations', `${HOST}__order-1`],
  ]
  const PRINCIPALS = [
    ['owner', () => authed(OWNER)],
    ['editor', () => authed(EDITOR)],
    ['outsider', () => authed(OUTSIDER)],
    ['staff', () => authed(STAFF, { staff: true })],
    ['anonymous', () => anon()],
  ]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const [name, id] of ORG_DOCS) {
        await setDoc(doc(db, 'orgs', ORG, name, id), { orgId: ORG, hostId: HOST, recordId: 'order-1' })
      }
    })
  })

  it('no client reads, lists or writes them, staff and the owner included', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      for (const [name, id] of ORG_DOCS) {
        const ref = doc(db, 'orgs', ORG, name, id)
        await mustDeny(`${who} reading ${name}`, getDoc(ref))
        await mustDeny(`${who} listing ${name}`, getDocs(query(collection(db, 'orgs', ORG, name), limit(10))))
        await mustDeny(`${who} writing ${name}`, setDoc(ref, { trustpilot: { bccAddress: 'me@example.com' } }))
        await mustDeny(`${who} creating ${name}`, setDoc(doc(db, 'orgs', ORG, name, 'new'), { orgId: ORG }))
        await mustDeny(`${who} deleting ${name}`, deleteDoc(ref))
      }
    }
  })
})

describe('tax service records are the server’s alone (AGL-3631)', () => {
  // A site's connection holds the merchant's sealed AvaTax or TaxJar
  // credential; the exemptions decide who pays no tax; the records say which
  // sales the service holds. All four are written and read by the
  // tax-engines plugin's routes and event handlers through the Admin SDK.
  const DOCS = [
    ['taxEngineConnections', HOST],
    ['taxEngineProductCodes', `${HOST}__prod-1`],
    ['taxEngineExemptions', `${HOST}__abc`],
    ['taxEngineTransactions', `${HOST}__order-1`],
  ]
  const PRINCIPALS = [
    ['owner', () => authed(OWNER)],
    ['editor', () => authed(EDITOR)],
    ['outsider', () => authed(OUTSIDER)],
    ['staff', () => authed(STAFF, { staff: true })],
    ['anonymous', () => anon()],
  ]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const [name, id] of DOCS) {
        await setDoc(doc(db, name, id), {
          orgId: ORG,
          hostId: HOST,
          sealedApiToken: 'sb1.tek1.aaaaaaaaaaaaaaaa.bbbb.cccccccccccccccccccccc',
        })
      }
    })
  })

  it('no client reads, lists or writes them, staff and the owner included', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      for (const [name, id] of DOCS) {
        const ref = doc(db, name, id)
        await mustDeny(`${who} reading ${name}`, getDoc(ref))
        await mustDeny(`${who} listing ${name}`, getDocs(query(collection(db, name), limit(10))))
        await mustDeny(`${who} writing ${name}`, setDoc(ref, { orgId: OTHER_ORG }))
        await mustDeny(`${who} creating ${name}`, setDoc(doc(db, name, `${HOST}__new`), { orgId: ORG, hostId: HOST }))
        await mustDeny(`${who} deleting ${name}`, deleteDoc(ref))
      }
    }
  })
})

describe('zapier hooks are the server’s alone (AGL-3643)', () => {
  // A hook holds the URL Zapier minted for a merchant's Zap — a capability —
  // and decides where a site's orders, bookings and contacts are posted; a
  // delivery marker decides whether an event is posted again. All written
  // and read by the zapier plugin's routes and outbox subscribers through
  // the Admin SDK.
  const DOCS = [
    ['zapierHooks', 'hook-1'],
    ['zapierHookDeliveries', 'abc123'],
  ]
  const PRINCIPALS = [
    ['owner', () => authed(OWNER)],
    ['editor', () => authed(EDITOR)],
    ['outsider', () => authed(OUTSIDER)],
    ['staff', () => authed(STAFF, { staff: true })],
    ['anonymous', () => anon()],
  ]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const [name, id] of DOCS) {
        await setDoc(doc(db, name, id), {
          orgId: ORG,
          hostId: HOST,
          targetUrl: 'https://hooks.zapier.com/hooks/standard/1/abc/',
          events: ['order.paid'],
        })
      }
    })
  })

  it('no client reads, lists or writes them, staff and the owner included', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      for (const [name, id] of DOCS) {
        const ref = doc(db, name, id)
        await mustDeny(`${who} reading ${name}`, getDoc(ref))
        await mustDeny(`${who} listing ${name}`, getDocs(query(collection(db, name), limit(10))))
        await mustDeny(`${who} writing ${name}`, setDoc(ref, { orgId: OTHER_ORG, targetUrl: 'https://evil.example.com/' }))
        await mustDeny(`${who} creating ${name}`, setDoc(doc(db, name, 'new'), { orgId: ORG, hostId: HOST }))
        await mustDeny(`${who} deleting ${name}`, deleteDoc(ref))
      }
    }
  })
})

describe('help desk connections are the server’s alone (AGL-3824)', () => {
  // A connection holds the merchant's sealed Gorgias, Re:amaze, Kustomer,
  // Gladly or Richpanel credential and the cursors the sync resumes from; an
  // owed item is an order or a contact form message about to reach the
  // merchant's help desk; a customer row holds a buyer's orders. All written
  // and read by the help-desks plugin's routes and job through the Admin SDK.
  const DOCS = [
    ['helpDeskConnections', `${HOST}_gorgias`],
    ['helpDeskConnections', `${HOST}_gorgias`, 'log', 'run-1'],
    ['helpDeskOutbox', `${HOST}_gorgias_ticket_sub-1`],
    ['helpDeskCustomers', `${HOST}_gorgias_abc123`],
  ]
  const PRINCIPALS = [
    ['owner', () => authed(OWNER)],
    ['editor', () => authed(EDITOR)],
    ['outsider', () => authed(OUTSIDER)],
    ['staff', () => authed(STAFF, { staff: true })],
    ['anonymous', () => anon()],
  ]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const path of DOCS) {
        await setDoc(doc(db, ...path), {
          orgId: ORG,
          hostId: HOST,
          email: 'pat@example.com',
          sealedToken: 'sb1.tek1.aaaaaaaaaaaaaaaa.bbbb.cccccccccccccccccccccc',
        })
      }
    })
  })

  it('no client reads, lists or writes them, staff and the owner included', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      for (const path of DOCS) {
        const name = path.join('/')
        const ref = doc(db, ...path)
        await mustDeny(`${who} reading ${name}`, getDoc(ref))
        await mustDeny(`${who} listing ${name}`, getDocs(query(collection(db, ...path.slice(0, -1)), limit(10))))
        await mustDeny(`${who} writing ${name}`, setDoc(ref, { orgId: OTHER_ORG }))
        await mustDeny(`${who} deleting ${name}`, deleteDoc(ref))
      }
    }
  })
})

describe('email platform connections are the server’s alone (AGL-3639)', () => {
  // A connection holds the merchant's sealed Mailchimp, Klaviyo, Omnisend or
  // Attentive credential and the cursors the sync resumes from; an owed
  // event is an order about to reach the merchant's flows. All written and
  // read by the marketing-platforms plugin's routes and job through the
  // Admin SDK.
  const DOCS = [
    ['marketingPlatformConnections', `${HOST}_klaviyo`],
    ['marketingPlatformConnections', `${HOST}_klaviyo`, 'log', 'run-1'],
    ['marketingPlatformEvents', `${HOST}_klaviyo_evt-1`],
  ]
  const PRINCIPALS = [
    ['owner', () => authed(OWNER)],
    ['editor', () => authed(EDITOR)],
    ['outsider', () => authed(OUTSIDER)],
    ['staff', () => authed(STAFF, { staff: true })],
    ['anonymous', () => anon()],
  ]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const path of DOCS) {
        await setDoc(doc(db, ...path), {
          orgId: ORG,
          hostId: HOST,
          sealedToken: 'sb1.tek1.aaaaaaaaaaaaaaaa.bbbb.cccccccccccccccccccccc',
        })
      }
    })
  })

  it('no client reads, lists or writes them, staff and the owner included', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      for (const path of DOCS) {
        const name = path.join('/')
        const ref = doc(db, ...path)
        await mustDeny(`${who} reading ${name}`, getDoc(ref))
        await mustDeny(`${who} listing ${name}`, getDocs(query(collection(db, ...path.slice(0, -1)), limit(10))))
        await mustDeny(`${who} writing ${name}`, setDoc(ref, { orgId: OTHER_ORG }))
        await mustDeny(`${who} deleting ${name}`, deleteDoc(ref))
      }
    }
  })
})

describe('ad conversions are the server’s alone (AGL-3694)', () => {
  // A connection holds the merchant's sealed Meta, TikTok or Pinterest access
  // token; a consent is what lets a purchase be reported at all; an owed
  // event is a conversion about to reach the merchant's ad account. All
  // written and read by the ad-conversions plugin through the Admin SDK.
  const DOCS = [
    ['adConversionConnections', `${HOST}_meta`],
    ['adConversionConsents', `${HOST}_cs_live_1`],
    ['adConversionEvents', `${HOST}_meta_purchase.cs_live_1`],
  ]
  const PRINCIPALS = [
    ['owner', () => authed(OWNER)],
    ['editor', () => authed(EDITOR)],
    ['outsider', () => authed(OUTSIDER)],
    ['staff', () => authed(STAFF, { staff: true })],
    ['anonymous', () => anon()],
  ]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const path of DOCS) {
        await setDoc(doc(db, ...path), {
          orgId: ORG,
          hostId: HOST,
          sealedToken: 'sb1.tek1.aaaaaaaaaaaaaaaa.bbbb.cccccccccccccccccccccc',
        })
      }
    })
  })

  it('no client reads, lists or writes them, staff and the owner included', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      for (const path of DOCS) {
        const name = path.join('/')
        const ref = doc(db, ...path)
        await mustDeny(`${who} reading ${name}`, getDoc(ref))
        await mustDeny(`${who} listing ${name}`, getDocs(query(collection(db, ...path.slice(0, -1)), limit(10))))
        await mustDeny(`${who} writing ${name}`, setDoc(ref, { orgId: OTHER_ORG }))
        await mustDeny(`${who} deleting ${name}`, deleteDoc(ref))
      }
    }
  })
})

describe('ShipStation credentials are server-only (AGL-3613)', () => {
  const connection = (db) => doc(db, 'commerceShipStationConnections', HOST)

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(connection(context.firestore()), {
        hostId: HOST,
        username: 'aglyn-abc123',
        sealedPassword: 'sb1.tss1.aaaaaaaaaaaaaaaa.bbbb.cccccccccccccccccccccc',
        passwordKeyId: 'tss1',
        createdAtMs: 1,
        createdBy: OWNER,
      })
    })
  })

  it('no client reads a site’s connection: not its admin, not staff, not a stranger', async () => {
    await mustDeny('the site owner reading the ShipStation connection', getDoc(connection(authed(OWNER))))
    await mustDeny('a site editor reading the ShipStation connection', getDoc(connection(authed(EDITOR))))
    await mustDeny('staff reading the ShipStation connection', getDoc(connection(authed(STAFF, { staff: true }))))
    await mustDeny('a visitor reading the ShipStation connection', getDoc(connection(anon())))
    await mustDeny(
      'the site owner listing ShipStation connections',
      getDocs(collection(authed(OWNER), 'commerceShipStationConnections')),
    )
  })

  it('no client writes one: the console connects, rotates and disconnects on the Admin SDK', async () => {
    await mustDeny(
      'the site owner replacing the sealed password',
      setDoc(connection(authed(OWNER)), { hostId: HOST, username: 'mine', sealedPassword: 'x' }),
    )
    await mustDeny(
      'staff replacing the sealed password',
      updateDoc(connection(authed(STAFF, { staff: true })), { sealedPassword: 'x' }),
    )
    await mustDeny('the site owner disconnecting from the browser', deleteDoc(connection(authed(OWNER))))
    await mustDeny(
      'a stranger minting a connection for another site',
      setDoc(doc(authed('uid-stranger'), 'commerceShipStationConnections', 'other-host'), { username: 'x' }),
    )
  })
})

/**
 * One-click DNS sessions (AGL-3963).
 *
 * A session names the domain a site asked its DNS provider to point here and
 * the member who asked, and its id is the hash of the state token the
 * provider echoes back. The domains plugin's routes and its sweep are its only
 * reader and writer, on the Admin SDK, so no client — the site's own admin and
 * staff included — reads, lists or writes one.
 */
describe('one-click DNS sessions are server-only (AGL-3963)', () => {
  const SESSION = 'a'.repeat(64)
  const session = (db) => doc(db, 'domainConnectSessions', SESSION)

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(session(context.firestore()), {
        orgId: ORG,
        hostId: HOST,
        domain: 'example.com',
        status: 'started',
        createdBy: OWNER,
        createdAtMs: 1,
      })
    })
  })

  it('no client reads or lists a session: not the site admin, not staff, not a visitor', async () => {
    await mustDeny('the site owner reading a session', getDoc(session(authed(OWNER))))
    await mustDeny('a site editor reading a session', getDoc(session(authed(EDITOR))))
    await mustDeny('staff reading a session', getDoc(session(authed(STAFF, { staff: true }))))
    await mustDeny('a visitor reading a session', getDoc(session(anon())))
    await mustDeny(
      'the site owner listing their workspace’s sessions',
      getDocs(query(collection(authed(OWNER), 'domainConnectSessions'), where('orgId', '==', ORG), limit(10))),
    )
  })

  it('no client writes one: the routes start, finish and expire them on the Admin SDK', async () => {
    await mustDeny(
      'the site owner marking their own session connected',
      updateDoc(session(authed(OWNER)), { status: 'connected' }),
    )
    await mustDeny(
      'the site owner minting a session',
      setDoc(doc(authed(OWNER), 'domainConnectSessions', 'b'.repeat(64)), {
        orgId: ORG,
        hostId: HOST,
        domain: 'example.com',
        status: 'applied',
      }),
    )
    await mustDeny('staff deleting a session', deleteDoc(session(authed(STAFF, { staff: true }))))
  })
})

/**
 * A site's shopping-channel state (AGL-3637).
 *
 * A feed document holds the token that is the only lock on the store's
 * catalog feed, and a connection holds a sealed OAuth token for a channel's
 * API. The sales-channels routes are the only reader and writer, so no
 * client — no member of any role, and not staff — reads or writes one.
 */
describe('sales channel feeds and connections are server-only (AGL-3637)', () => {
  const feedDoc = (db) => doc(db, 'hosts', HOST, 'salesChannels', 'feed-google')
  const connectionDoc = (db) => doc(db, 'hosts', HOST, 'salesChannels', 'connection-meta')

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(feedDoc(db), { channel: 'google', enabled: true, token: 't'.repeat(43) })
      await setDoc(connectionDoc(db), { provider: 'meta', sealedToken: 'sealed' })
    })
  })

  it('no member and no staff reads, lists or writes a feed token or a connection', async () => {
    const readers = [
      ['viewer', authed(VIEWER)],
      ['author', authed(AUTHOR)],
      ['editor', authed(EDITOR)],
      ['admin', authed(OWNER)],
      ['staff', authed(STAFF, { staff: true })],
    ]
    for (const [role, db] of readers) {
      await mustDeny(`a ${role} reading a feed token`, getDoc(feedDoc(db)))
      await mustDeny(`a ${role} reading a channel connection`, getDoc(connectionDoc(db)))
      await mustDeny(
        `a ${role} listing the channel state`,
        getDocs(query(collection(db, 'hosts', HOST, 'salesChannels'), limit(10))),
      )
      await mustDeny(
        `a ${role} planting a feed token`,
        setDoc(doc(db, 'hosts', HOST, 'salesChannels', 'feed-meta'), { token: 'x', enabled: true }),
      )
      await mustDeny(`a ${role} rewriting a feed token`, updateDoc(feedDoc(db), { token: 'x' }))
      await mustDeny(`a ${role} deleting a connection`, deleteDoc(connectionDoc(db)))
    }
  })
})

/*
 * A marketplace plugin's declared connections (AGL-4193). A site's connection
 * holds the SEALED OAuth grant the platform syncs with, beside the single-use
 * state of a connect in progress; a listing's credentials hold the
 * publisher's OAuth app client id and secret, sealed. The marketplace's
 * plugin-connections routes are the only reader and writer of either, so no
 * client — no member of any role, not staff, not a visitor — reads or writes
 * one.
 */
describe('declared plugin connections and their credentials are server-only (AGL-4193)', () => {
  const connectionDoc = (db) => doc(db, 'hosts', HOST, 'pluginConnections', 'listing-1__reviews')
  const stateDoc = (db) => doc(db, 'hosts', HOST, 'pluginConnections', 'oauth-0123456789abcdef')
  const credentialsDoc = (db) => doc(db, 'pluginConnectionCredentials', 'listing-1__reviews')

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await setDoc(connectionDoc(db), {
        kind: 'connection',
        listingId: 'listing-1',
        connectionId: 'reviews',
        status: 'connected',
        sealedRefreshToken: 'sb1.k.iv.ct.tag',
        sealedAccessToken: 'sb1.k.iv.ct.tag',
      })
      await setDoc(stateDoc(db), { kind: 'oauth-state', nonceDigest: 'x', expiresAtMs: 1 })
      await setDoc(credentialsDoc(db), {
        orgId: ORG,
        listingId: 'listing-1',
        connectionId: 'reviews',
        sealedClientId: 'sb1.k.iv.ct.tag',
        sealedClientSecret: 'sb1.k.iv.ct.tag',
      })
    })
  })

  it('no member and no staff reads, lists or writes a site’s connection or a connect’s state', async () => {
    const readers = [
      ['viewer', authed(VIEWER)],
      ['author', authed(AUTHOR)],
      ['editor', authed(EDITOR)],
      ['admin', authed(OWNER)],
      ['staff', authed(STAFF, { staff: true })],
    ]
    for (const [role, db] of readers) {
      await mustDeny(`a ${role} reading a plugin connection`, getDoc(connectionDoc(db)))
      await mustDeny(`a ${role} reading a connect state`, getDoc(stateDoc(db)))
      await mustDeny(
        `a ${role} listing the site’s plugin connections`,
        getDocs(query(collection(db, 'hosts', HOST, 'pluginConnections'), limit(10))),
      )
      await mustDeny(
        `a ${role} planting a plugin connection`,
        setDoc(doc(db, 'hosts', HOST, 'pluginConnections', 'listing-2__reviews'), { kind: 'connection', sealedAccessToken: 'x' }),
      )
      await mustDeny(`a ${role} rewriting a connection’s choices`, updateDoc(connectionDoc(db), { choices: {} }))
      await mustDeny(`a ${role} deleting a plugin connection`, deleteDoc(connectionDoc(db)))
    }
    await mustDeny('a visitor reading a plugin connection', getDoc(connectionDoc(anon())))
  })

  it('no client reads or writes a listing’s OAuth app credentials: not the publisher, not staff, not a visitor', async () => {
    const callers = [
      ['the publishing workspace’s owner', authed(OWNER)],
      ['an editor', authed(EDITOR)],
      ['staff', authed(STAFF, { staff: true })],
      ['a visitor', anon()],
    ]
    for (const [who, db] of callers) {
      await mustDeny(`${who} reading listing credentials`, getDoc(credentialsDoc(db)))
      await mustDeny(`${who} listing credentials`, getDocs(query(collection(db, 'pluginConnectionCredentials'), limit(10))))
      await mustDeny(
        `${who} writing listing credentials`,
        setDoc(doc(db, 'pluginConnectionCredentials', 'listing-2__reviews'), { orgId: ORG, sealedClientSecret: 'x' }),
      )
      await mustDeny(`${who} deleting listing credentials`, deleteDoc(credentialsDoc(db)))
    }
  })
})

describe('ShippingEasy keys and order records are server-only (AGL-3633)', () => {
  const connection = (db) => doc(db, 'commerceShippingEasyConnections', HOST)
  const record = (db) => doc(db, 'commerceShippingEasyConnections', HOST, 'orders', 'order-1')

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(connection(context.firestore()), {
        hostId: HOST,
        apiKey: 'f9a7c8b6d5e4f3a2b1c0d9e8f7a6b5c4',
        sealedApiSecret: 'sb1.tss1.aaaaaaaaaaaaaaaa.bbbb.cccccccccccccccccccccc',
        secretKeyId: 'tss1',
        storeApiKey: 'c71dc6da574eea04e2c926906bcb4eec',
        createdAtMs: 1,
        createdBy: OWNER,
      })
      await setDoc(record(context.firestore()), { orderId: 'order-1', externalId: '1001', state: 'sent', updatedAtMs: 1 })
    })
  })

  it('no client reads a site’s keys or what was sent: not its admin, not staff, not a stranger', async () => {
    await mustDeny('the site owner reading the ShippingEasy connection', getDoc(connection(authed(OWNER))))
    await mustDeny('a site editor reading the ShippingEasy connection', getDoc(connection(authed(EDITOR))))
    await mustDeny('staff reading the ShippingEasy connection', getDoc(connection(authed(STAFF, { staff: true }))))
    await mustDeny('a visitor reading the ShippingEasy connection', getDoc(connection(anon())))
    await mustDeny('the site owner reading an order record', getDoc(record(authed(OWNER))))
    await mustDeny(
      'the site owner listing the order records',
      getDocs(collection(authed(OWNER), 'commerceShippingEasyConnections', HOST, 'orders')),
    )
    await mustDeny(
      'the site owner listing ShippingEasy connections',
      getDocs(collection(authed(OWNER), 'commerceShippingEasyConnections')),
    )
  })

  it('no client writes one: the console connects and disconnects on the Admin SDK', async () => {
    await mustDeny(
      'the site owner replacing the sealed secret',
      setDoc(connection(authed(OWNER)), { hostId: HOST, apiKey: 'mine', sealedApiSecret: 'x' }),
    )
    await mustDeny(
      'staff replacing the store key',
      updateDoc(connection(authed(STAFF, { staff: true })), { storeApiKey: 'x' }),
    )
    await mustDeny('the site owner disconnecting from the browser', deleteDoc(connection(authed(OWNER))))
    await mustDeny('the site owner marking an order sent', setDoc(record(authed(OWNER)), { state: 'sent' }))
    await mustDeny(
      'a stranger minting a connection for another site',
      setDoc(doc(authed('uid-stranger'), 'commerceShippingEasyConnections', 'other-host'), { apiKey: 'x' }),
    )
  })
})

describe('fulfillment network records are the server’s alone (AGL-3634)', () => {
  // A connection holds the merchant's sealed ShipBob or Amazon grant and the
  // hash of the token ShipBob's webhooks carry; a hand-off says which units
  // of an order a network holds, which a label buyer and the stock count act
  // on. All written and read by the fulfillment-networks plugin's routes,
  // event intake and job through the Admin SDK.
  const DOCS = [
    ['fulfillmentNetworkConnections', `${HOST}_shipbob`],
    ['fulfillmentNetworkConnections', `${HOST}_shipbob`, 'log', 'entry-1'],
    ['fulfillmentNetworkOrders', `${HOST}_order-1_shipbob`],
    // ShipMonk (AGL-3697): the same collections, holding a sealed API key and webhook secret.
    ['fulfillmentNetworkConnections', `${HOST}_shipmonk`],
    ['fulfillmentNetworkOrders', `${HOST}_order-1_shipmonk`],
  ]
  const PRINCIPALS = [
    ['owner', () => authed(OWNER)],
    ['editor', () => authed(EDITOR)],
    ['outsider', () => authed(OUTSIDER)],
    ['staff', () => authed(STAFF, { staff: true })],
    ['anonymous', () => anon()],
  ]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const path of DOCS) {
        await setDoc(doc(db, ...path), {
          orgId: ORG,
          hostId: HOST,
          sealedAccessToken: 'sb1.tek1.aaaaaaaaaaaaaaaa.bbbb.cccccccccccccccccccccc',
        })
      }
    })
  })

  it('no client reads, lists or writes them, staff and the owner included', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      for (const path of DOCS) {
        const name = path.join('/')
        const ref = doc(db, ...path)
        await mustDeny(`${who} reading ${name}`, getDoc(ref))
        await mustDeny(`${who} listing ${name}`, getDocs(query(collection(db, ...path.slice(0, -1)), limit(10))))
        await mustDeny(`${who} writing ${name}`, setDoc(ref, { orgId: OTHER_ORG }))
        await mustDeny(`${who} deleting ${name}`, deleteDoc(ref))
      }
    }
  })
})

describe('courier records are the server’s alone (AGL-3695)', () => {
  // A connection holds the merchant's sealed DoorDash Drive signing secret
  // and the hash of the token DoorDash's webhooks carry; a delivery record
  // decides whether a courier is booked or called off. All written and read
  // by the couriers plugin's routes, webhook, event intake and job through
  // the Admin SDK.
  const DOCS = [
    ['courierConnections', `${HOST}_doordash`],
    ['courierDeliveries', `${HOST}_order-1`],
  ]
  const PRINCIPALS = [
    ['owner', () => authed(OWNER)],
    ['editor', () => authed(EDITOR)],
    ['outsider', () => authed(OUTSIDER)],
    ['staff', () => authed(STAFF, { staff: true })],
    ['anonymous', () => anon()],
  ]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const path of DOCS) {
        await setDoc(doc(db, ...path), {
          orgId: ORG,
          hostId: HOST,
          live: { sealedSigningSecret: 'sb1.tek1.aaaaaaaaaaaaaaaa.bbbb.cccccccccccccccccccccc' },
        })
      }
    })
  })

  it('no client reads, lists or writes them, staff and the owner included', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      for (const path of DOCS) {
        const name = path.join('/')
        const ref = doc(db, ...path)
        await mustDeny(`${who} reading ${name}`, getDoc(ref))
        await mustDeny(`${who} listing ${name}`, getDocs(query(collection(db, ...path.slice(0, -1)), limit(10))))
        await mustDeny(`${who} writing ${name}`, setDoc(ref, { orgId: OTHER_ORG }))
        await mustDeny(`${who} deleting ${name}`, deleteDoc(ref))
      }
    }
  })
})

describe('marketplace records are the server’s alone (AGL-3638)', () => {
  // A connection holds the merchant's sealed marketplace grant and what each
  // listing was last sent; an imported order's record says which shipments
  // to confirm to the marketplace. All written and read by the marketplaces
  // plugin's routes, event intake and job through the Admin SDK.
  const DOCS = [
    ['marketplaceConnections', `${HOST}_ebay`],
    ['marketplaceConnections', `${HOST}_ebay`, 'log', 'entry-1'],
    ['marketplaceConnections', `${HOST}_ebay`, 'listingState', 'c00'],
    ['marketplaceOrders', `${HOST}_ebay_0123456789abcdef01234567`],
  ]
  const PRINCIPALS = [
    ['owner', () => authed(OWNER)],
    ['editor', () => authed(EDITOR)],
    ['outsider', () => authed(OUTSIDER)],
    ['staff', () => authed(STAFF, { staff: true })],
    ['anonymous', () => anon()],
  ]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const path of DOCS) {
        await setDoc(doc(db, ...path), {
          orgId: ORG,
          hostId: HOST,
          sealedAccessToken: 'sb1.tek1.aaaaaaaaaaaaaaaa.bbbb.cccccccccccccccccccccc',
        })
      }
    })
  })

  it('no client reads, lists or writes them, staff and the owner included', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      for (const path of DOCS) {
        const name = path.join('/')
        const ref = doc(db, ...path)
        await mustDeny(`${who} reading ${name}`, getDoc(ref))
        await mustDeny(`${who} listing ${name}`, getDocs(query(collection(db, ...path.slice(0, -1)), limit(10))))
        await mustDeny(`${who} writing ${name}`, setDoc(ref, { orgId: OTHER_ORG }))
        await mustDeny(`${who} deleting ${name}`, deleteDoc(ref))
      }
    }
  })
})

describe('inventory sync records are the server’s alone (AGL-3642)', () => {
  // A connection holds the merchant's sealed Cin7 Core or inFlow API keys,
  // or Brightpearl grant; a hand-off decides whether an order is recorded in
  // the merchant's system; a product link decides which system product's
  // count overwrites a store product's. All written and read by the
  // inventory-sync plugin's routes, event intake and job through the Admin SDK.
  const DOCS = [
    ['inventorySyncConnections', HOST],
    ['inventorySyncConnections', HOST, 'log', 'entry-1'],
    ['inventorySyncOrders', `${HOST}_order-1`],
    ['inventorySyncProducts', `${HOST}_cin7-core_product-1`],
  ]
  const PRINCIPALS = [
    ['owner', () => authed(OWNER)],
    ['editor', () => authed(EDITOR)],
    ['outsider', () => authed(OUTSIDER)],
    ['staff', () => authed(STAFF, { staff: true })],
    ['anonymous', () => anon()],
  ]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const path of DOCS) {
        await setDoc(doc(db, ...path), {
          orgId: ORG,
          hostId: HOST,
          sealedCredential: 'sb1.tek1.aaaaaaaaaaaaaaaa.bbbb.cccccccccccccccccccccc',
        })
      }
    })
  })

  it('no client reads, lists or writes them, staff and the owner included', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      for (const path of DOCS) {
        const name = path.join('/')
        const ref = doc(db, ...path)
        await mustDeny(`${who} reading ${name}`, getDoc(ref))
        await mustDeny(`${who} listing ${name}`, getDocs(query(collection(db, ...path.slice(0, -1)), limit(10))))
        await mustDeny(`${who} writing ${name}`, setDoc(ref, { orgId: OTHER_ORG }))
        await mustDeny(`${who} deleting ${name}`, deleteDoc(ref))
      }
    }
  })
})

describe('delivery-app records are the server’s alone (AGL-3644)', () => {
  // A store link routes a service's orders to a site's register; an order
  // record says what the service is told. All written and read by the
  // delivery-apps plugin's webhooks, register routes and job through the
  // Admin SDK.
  const DOCS = [
    ['deliveryAppStores', 'doordash_0123456789abcdef01234567'],
    ['deliveryAppOrders', 'doordash_76543210fedcba9876543210'],
  ]
  const PRINCIPALS = [
    ['owner', () => authed(OWNER)],
    ['editor', () => authed(EDITOR)],
    ['outsider', () => authed(OUTSIDER)],
    ['staff', () => authed(STAFF, { staff: true })],
    ['anonymous', () => anon()],
  ]

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const path of DOCS) {
        await setDoc(doc(db, ...path), { orgId: ORG, hostId: HOST, status: 'new', active: true })
      }
    })
  })

  it('no client reads, lists or writes them, staff and the owner included', async () => {
    for (const [who, client] of PRINCIPALS) {
      const db = client()
      for (const path of DOCS) {
        const name = path.join('/')
        const ref = doc(db, ...path)
        await mustDeny(`${who} reading ${name}`, getDoc(ref))
        await mustDeny(`${who} listing ${name}`, getDocs(query(collection(db, ...path.slice(0, -1)), limit(10))))
        await mustDeny(`${who} listing ${name} by site`, getDocs(query(collection(db, path[0]), where('hostId', '==', HOST), limit(10))))
        await mustDeny(`${who} writing ${name}`, setDoc(ref, { orgId: OTHER_ORG, hostId: HOST }))
        await mustDeny(`${who} deleting ${name}`, deleteDoc(ref))
      }
    }
  })
})

describe("a site's live chat settings are written by their route alone (AGL-3698)", () => {
  /*
   * `hosts/{hostId}/pluginSettings/live-chat` decides which vendor script a
   * published page loads and which hosts the site's policy admits, so no
   * member of the site writes it — the owner included. `/api/live-chat/settings`
   * parses every field and writes it with the Admin SDK. Staff keep the host
   * catch-all's staff write, as for every subcollection. Members still READ
   * it, like every other plugin's site settings, and the generic document
   * beside it keeps its admin write: both halves asserted, so a rule that
   * closed every plugin's settings would fail here too.
   */
  const LIVE_CHAT = ['hosts', HOST, 'pluginSettings', 'live-chat']
  const settings = {
    enabled: true,
    provider: 'tidio',
    publicKey: 'abcdefghijklmnopqrstuvwxyz123456',
    pages: 'all',
    paths: [],
    position: 'right',
    loadWithPage: false,
  }

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), ...LIVE_CHAT), settings)
    })
  })

  it("refuses every write by the site's own members, the admin included", async () => {
    for (const [who, client] of [
      ['the owner', () => authed(OWNER)],
      ['an editor', () => authed(EDITOR)],
      ['a viewer', () => authed(VIEWER)],
    ]) {
      await mustDeny(
        `${who} pointing the chat at another key`,
        setDoc(doc(client(), ...LIVE_CHAT), { ...settings, publicKey: 'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz' }),
      )
      await mustDeny(`${who} deleting the chat settings`, deleteDoc(doc(client(), ...LIVE_CHAT)))
    }
  })

  it('still lets a member read them, and the owner write another plugin’s', async () => {
    await mustAllow('the owner reading the chat settings', getDoc(doc(authed(OWNER), ...LIVE_CHAT)))
    await mustAllow(
      "the owner writing another plugin's site settings",
      setDoc(doc(authed(OWNER), 'hosts', HOST, 'pluginSettings', 'marketing'), { fromName: 'Acme' }),
    )
  })
})

/**
 * Staff-minted bundle checkout links (AGL-3955).
 *
 * A live link waives the domains plugin's invoice-age gate for one purchase,
 * so a client that could plant or rewind one could waive its own gate. The
 * console mints, reads and spends them on the Admin SDK; no client reads or
 * writes one — not the workspace owner it is for, not staff.
 */
describe('bundle checkout links are server-only (AGL-3955)', () => {
  const linkDoc = (db) => doc(db, 'bundleLinks', 'link-1')

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(linkDoc(context.firestore()), {
        mintedBy: STAFF,
        workspaceId: ORG,
        createdAt: 1,
        expiresAt: 2,
        usedAt: null,
        preclearsDomainGate: true,
        intent: { plan: 'starter', addons: { siteCare: 1 }, interval: 'year' },
      })
    })
  })

  it('no member, no staff and no visitor reads or lists a link', async () => {
    const readers = [
      ['the workspace owner', authed(OWNER)],
      ['a site editor', authed(EDITOR)],
      ['staff', authed(STAFF, { staff: true })],
      ['a visitor', anon()],
    ]
    for (const [who, db] of readers) {
      await mustDeny(`${who} reading a bundle link`, getDoc(linkDoc(db)))
      await mustDeny(
        `${who} listing bundle links`,
        getDocs(query(collection(db, 'bundleLinks'), limit(10))),
      )
    }
  })

  it('no client mints, rewinds or deletes one: the console does, on the Admin SDK', async () => {
    await mustDeny(
      'the owner minting a link that waives their own gate',
      setDoc(doc(authed(OWNER), 'bundleLinks', 'link-2'), {
        mintedBy: OWNER,
        workspaceId: ORG,
        expiresAt: Date.now() + 86_400_000,
        usedAt: null,
        preclearsDomainGate: true,
      }),
    )
    await mustDeny('the owner un-spending a used link', updateDoc(linkDoc(authed(OWNER)), { usedAt: null }))
    await mustDeny(
      'staff extending a link from the browser',
      updateDoc(linkDoc(authed(STAFF, { staff: true })), { expiresAt: Date.now() + 86_400_000 }),
    )
    await mustDeny('staff deleting a link from the browser', deleteDoc(linkDoc(authed(STAFF, { staff: true }))))
  })
})

describe('bought domains are the server’s alone (AGL-3962)', () => {
  const registrationDoc = (db) => doc(db, 'domainRegistrations', 'testbakery.com')

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(registrationDoc(context.firestore()), {
        domain: 'testbakery.com',
        orgId: ORG,
        hostId: HOST,
        status: 'active',
        autoRenew: true,
        costUsd: 11.25,
      })
    })
  })

  it('no member and no staff reads, lists or writes a registration', async () => {
    const readers = [
      ['viewer', authed(VIEWER)],
      ['editor', authed(EDITOR)],
      ['admin', authed(OWNER)],
      ['staff', authed(STAFF, { staff: true })],
    ]
    for (const [role, db] of readers) {
      await mustDeny(`a ${role} reading a registration`, getDoc(registrationDoc(db)))
      await mustDeny(
        `a ${role} listing registrations`,
        getDocs(query(collection(db, 'domainRegistrations'), limit(10))),
      )
      await mustDeny(
        `a ${role} turning a name's renewals off`,
        updateDoc(registrationDoc(db), { autoRenew: false }),
      )
      await mustDeny(
        `a ${role} moving a name to another workspace`,
        setDoc(doc(db, 'domainRegistrations', 'other.com'), { orgId: 'theirs', status: 'active' }),
      )
    }
  })
})

/**
 * Connector sign-in's five collections (AGL-4225) are the server's alone.
 *
 * A code or a token is stored as its hash, but a connection names the
 * workspace, the person and their address, and a client that could WRITE any
 * of these could forge a connection, un-revoke one, or spend another's code.
 * Nobody reads, lists or writes them from a client — staff and the workspace
 * owner included; Settings reads the connections through its route.
 */
describe('connector sign-in records are the server’s alone (AGL-4225)', () => {
  const COLLECTIONS = ['oauthClients', 'oauthCodes', 'oauthGrants', 'oauthAccessTokens', 'oauthRefreshTokens']

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const name of COLLECTIONS) {
        await setDoc(doc(db, name, 'row-1'), { orgId: ORG, uid: OWNER, revokedAt: null })
      }
    })
  })

  it('no member, no staff and no visitor reads, lists or writes any of them', async () => {
    const callers = [
      ['an anonymous visitor', env.unauthenticatedContext().firestore()],
      ['the workspace owner', authed(OWNER)],
      ['an outsider', authed(OUTSIDER)],
      ['staff', authed(STAFF, { staff: true })],
    ]
    for (const name of COLLECTIONS) {
      for (const [label, db] of callers) {
        await mustDeny(`${label} reading ${name}`, getDoc(doc(db, name, 'row-1')))
        await mustDeny(`${label} listing ${name}`, getDocs(query(collection(db, name), limit(10))))
        await mustDeny(`${label} un-revoking a row in ${name}`, updateDoc(doc(db, name, 'row-1'), { revokedAt: null, uid: OUTSIDER }))
        await mustDeny(`${label} forging a row in ${name}`, setDoc(doc(db, name, 'forged'), { orgId: ORG, uid: OUTSIDER }))
      }
    }
  })
})
