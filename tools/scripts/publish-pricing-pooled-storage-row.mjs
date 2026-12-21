#!/usr/bin/env node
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

/**
 * Corrects how `/pricing` states plan storage: the compare table's "Storage
 * per site" row becomes "Storage, shared across your sites", and each plan's
 * cell becomes the workspace's whole allowance.
 *
 *   node tools/scripts/publish-pricing-pooled-storage-row.mjs           dry run
 *   node tools/scripts/publish-pricing-pooled-storage-row.mjs --write   publish
 *
 * Reads `FIREBASE_PROJECT_ID` / `FIREBASE_CLIENT_EMAIL` /
 * `FIREBASE_PRIVATE_KEY` from the environment, then from `.env` and
 * `apps/console/.env.production.local`.
 *
 * Storage is one allowance for the workspace: the per-site figure times the
 * sites the plan includes, drawn on by every site's library and the shared
 * library together (AGL-2075). The row printed the per-site figure, so Pro,
 * which includes three sites, read 5 GB for a plan that holds 15 GB. No
 * allowance changes; only how it is stated.
 *
 * The label and every cell are read from `tools/marketing/pricing-copy/
 * tables.json`, which is generated from `plan-entitlements.ts`, so nothing
 * here restates a plan figure.
 *
 * The row is drawn in two places and both change, or the page contradicts
 * itself on a phone:
 *
 *  - the desktop grid: the label and one cell per plan column;
 *  - the narrow layout: the label and the value in each plan's tab panel.
 *
 * Safety:
 *  - dry run by default; `--write` is required to write anything;
 *  - every cell is read first and must hold either its old text or its new
 *    one. Anything else means the page is not the one this was written
 *    against, and nothing is written;
 *  - refuses when nothing is left to change;
 *  - writes a NEW version cut from whatever is live at that moment and moves
 *    the screen's `versionId` to it, in one transaction with a `publishOutbox`
 *    entry for `/pricing`, which the console's drain turns into the tenant's
 *    refresh. The previous version stays in history as the revert path: point
 *    `versionId` back at the one this prints and add an outbox entry the same
 *    way.
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config as loadEnv } from 'dotenv'
import { decode, encode } from '@msgpack/msgpack'
import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { createResourceUid } from './lib/resource-uid.mjs'

const HOST = 'DXnRbPH4CQ' // aglyn-marketing
const SCREEN = 'v0clP6xQl-' // /pricing
const ROUTE = '/pricing'

const OLD_LABEL = 'Storage per site'
const NEW_LABEL = 'Storage, shared across your sites'

/** The plan each header on the page names, by the key `tables.json` uses. */
const PLAN_OF_HEADER = {
  Hobby: 'free',
  Free: 'free',
  Starter: 'starter',
  Pro: 'pro',
  Enterprise: 'enterprise',
  Custom: 'enterprise',
}
/** The desktop grid's columns, left to right. */
const GRID_PLANS = ['free', 'starter', 'pro', 'enterprise']

const WRITE = process.argv.includes('--write')

const here = dirname(fileURLToPath(import.meta.url))
const tables = JSON.parse(
  readFileSync(join(here, '..', 'marketing', 'pricing-copy', 'tables.json'), 'utf8'),
)
const generatedRow = tables.compare.groups
  .flatMap((group) => group.rows)
  .find((row) => row.label === NEW_LABEL)
if (!generatedRow) {
  console.error(`tables.json has no "${NEW_LABEL}" row. Regenerate it first.`)
  process.exit(1)
}
/** What each plan's cell is to read. */
const TO = generatedRow.values

loadEnv({ path: '.env', quiet: true })
loadEnv({ path: 'apps/console/.env.production.local', quiet: true })

const projectId = process.env.FIREBASE_PROJECT_ID
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL
const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n')
if (!projectId || !clientEmail || !privateKey) {
  console.error('Missing FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY')
  process.exit(1)
}
if (!getApps().length) {
  initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) })
}
const firestore = getFirestore(process.env.FIRESTORE_DATABASE_ID)

/**
 * `nodes` is stored as a plain map or as msgpack bytes; `/pricing`'s is bytes.
 * `byteOffset`/`byteLength` always, because firebase-admin hands back pooled
 * Buffers (see `tools/marketing/pour-page.mjs`).
 */
const decodeNodes = (raw) =>
  Buffer.isBuffer(raw) ? decode(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)) : raw
const encodeNodes = (nodes, wasBytes) => (wasBytes ? Buffer.from(encode(nodes)) : nodes)

const screenRef = firestore.collection('hosts').doc(HOST).collection('screens').doc(SCREEN)
const screenSnap = await screenRef.get()
if (!screenSnap.exists) {
  console.error(`hosts/${HOST}/screens/${SCREEN} does not exist`)
  process.exit(1)
}
const sourceVersionId = screenSnap.get('versionId')
if (!sourceVersionId) {
  console.error(`screen ${SCREEN} has no versionId`)
  process.exit(1)
}
const versionsRef = screenRef.collection('versions')
const sourceSnap = await versionsRef.doc(sourceVersionId).get()
if (!sourceSnap.exists) {
  console.error(`version ${sourceVersionId} does not exist under screen ${SCREEN}`)
  process.exit(1)
}
const source = sourceSnap.data()
const storedAsBytes = Buffer.isBuffer(source.nodes)
const nodes = structuredClone(decodeNodes(source.nodes))

const problems = []
/** Every text node this would set, read and checked before any is set. */
const edits = []

const childIds = (node) => (node.nodes ?? []).map((kid) => (typeof kid === 'string' ? kid : kid.$id))
const textOf = (id) => nodes[id]?.props?.children

/** Queue `id` to read `to`, or record why it cannot. */
function plan(id, from, to, where) {
  const now = textOf(id)
  if (now === to) return
  if (now !== from) {
    problems.push(`${where} ${id} reads "${now}", expected "${from}" or "${to}"`)
    return
  }
  edits.push({ id, from, to, where })
}

/**
 * A cell's text before this change: the generated row's own value, except
 * where the per-site figure and the total differ, and there it is whatever the
 * frame extraction recorded the page as drawing.
 */
const stale = JSON.parse(
  readFileSync(join(here, '..', 'marketing', 'pricing-copy', 'copy-desktop.json'), 'utf8'),
)
const staleRow = JSON.stringify(stale).match(
  /"Storage per site","([^"]+)","([^"]+)","([^"]+)","([^"]+)"/,
)
if (!staleRow) {
  problems.push('copy-desktop.json has no "Storage per site" row to read the old cells from')
}
const FROM = Object.fromEntries(GRID_PLANS.map((p, index) => [p, staleRow?.[index + 1]]))

const labels = Object.values(nodes).filter(
  (node) =>
    (node?.props?.children === OLD_LABEL || node?.props?.children === NEW_LABEL) &&
    nodes[node.parentId],
)

// ---- the desktop grid: a label and one cell per plan ------------------------
const gridLabels = labels.filter(
  (label) => childIds(nodes[label.parentId]).length === GRID_PLANS.length + 1,
)
if (gridLabels.length !== 1) {
  problems.push(`expected one desktop grid row for storage, found ${gridLabels.length}`)
} else {
  const [label] = gridLabels
  const row = nodes[label.parentId]
  const where = `desktop grid, row ${row.$id},`
  plan(label.$id, OLD_LABEL, NEW_LABEL, `${where} label`)
  childIds(row)
    .slice(1)
    .forEach((id, index) => {
      const p = GRID_PLANS[index]
      plan(id, FROM[p], TO[p], `${where} ${p} cell`)
    })
}

// ---- the narrow layout: one row in each plan's tab panel -------------------
const panelLabels = labels.filter((label) => {
  const row = nodes[label.parentId]
  return childIds(row).length === 2 && nodes[row.parentId]?.componentId === 'muiTabPanel'
})
const seenPlans = new Set()
for (const label of panelLabels) {
  const row = nodes[label.parentId]
  const header = nodes[row.parentId].props?.label
  const p = PLAN_OF_HEADER[header]
  if (!p) {
    problems.push(`a storage row sits in a tab panel labelled "${header}", which is no plan this knows`)
    continue
  }
  seenPlans.add(p)
  const where = `${header} tab, row ${row.$id},`
  plan(label.$id, OLD_LABEL, NEW_LABEL, `${where} label`)
  plan(childIds(row)[1], FROM[p], TO[p], `${where} value`)
}
for (const p of GRID_PLANS) {
  if (!seenPlans.has(p)) problems.push(`no tab panel carries the storage row for ${p}`)
}

// Any other node still saying "per site" about storage would contradict the
// row after this runs, so it is named rather than left for a reader to find.
const strays = labels.filter((label) => !gridLabels.includes(label) && !panelLabels.includes(label))
for (const stray of strays) {
  problems.push(`node ${stray.$id} reads "${textOf(stray.$id)}" outside the grid and the plan tabs`)
}

if (!problems.length && !edits.length) {
  problems.push(`the row already reads "${NEW_LABEL}" with the generated cells — nothing to change`)
}
if (problems.length) {
  console.error(`REFUSED — nothing written:\n${problems.map((p) => `  • ${p}`).join('\n')}`)
  process.exit(1)
}

console.log(`/pricing → hosts/${HOST}/screens/${SCREEN}`)
console.log(`  source version: ${sourceVersionId}`)
console.log(`  row "${NEW_LABEL}": ${GRID_PLANS.map((p) => `${p} ${TO[p]}`).join(' | ')}`)
for (const { id, from, to, where } of edits) {
  nodes[id] = { ...nodes[id], props: { ...nodes[id].props, children: to } }
  console.log(`  ~ ${where} ${id}: "${from}" → "${to}"`)
}

if (!WRITE) {
  console.log(`\nDry run. ${edits.length} text node(s) to change. Pass --write to publish.`)
  process.exit(0)
}

const newVersionRef = versionsRef.doc(createResourceUid())
const outboxRef = firestore.collection('publishOutbox').doc(createResourceUid())
const { $id: _id, createdAt: _createdAt, ...carried } = source
await firestore.runTransaction(async (tx) => {
  const live = await tx.get(screenRef)
  if (live.get('versionId') !== sourceVersionId) {
    throw new Error(`the live version moved to ${live.get('versionId')} while this ran; nothing written`)
  }
  tx.create(newVersionRef, {
    ...carried,
    nodes: encodeNodes(nodes, storedAsBytes),
    hostId: HOST,
    screenId: SCREEN,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  })
  tx.update(screenRef, { versionId: newVersionRef.id, updatedAt: FieldValue.serverTimestamp() })
  // The page is cached for days, and a version moved by a script announces
  // nothing. The outbox entry is what the console's drain turns into the
  // tenant's refresh of this route.
  tx.create(outboxRef, {
    hostId: HOST,
    paths: [ROUTE],
    createdAt: FieldValue.serverTimestamp(),
    attempts: 0,
  })
})

console.log(`\nPublished NEW version ${newVersionRef.id} (was ${sourceVersionId}).`)
console.log(`Announced ${ROUTE} in publishOutbox/${outboxRef.id}; the console's drain refreshes it.`)
console.log(
  `Revert: set hosts/${HOST}/screens/${SCREEN}.versionId back to ${sourceVersionId}, ` +
    `then add a publishOutbox entry { hostId: '${HOST}', paths: ['${ROUTE}'], attempts: 0 }.`,
)
