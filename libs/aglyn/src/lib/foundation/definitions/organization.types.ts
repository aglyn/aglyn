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
 * Multi-tenant organizations (AGL-233, docs/MULTI_TENANT_FIRESTORE.md):
 * the org is the tenant boundary — one subscription, one workspace
 * subdomain, one isolation subtree. Billing fields mirror `AglynOrgBilling`
 * so the plan/entitlement resolvers work on either doc during the
 * transition; org-keyed billing lands with AGL-237.
 */

import type { ITimestamp } from '@aglyn/shared-util-timestamp'
import type { AccountAcquisition } from '../../app-utils/account-acquisition'
import type {
  OrgCrmSettings,
  OrgEntitlements,
  OrgPlan,
  OrgSeatAddons,
  OrgSubscription,
  OrgUpgradeProposal,
} from './org-billing.types'
import type {
  AglynDocument,
  HostUid,
  OrgUid,
  ScopeToken,
  UserUid,
} from './platform.types'

export type { OrgUid } from './platform.types'
/** Workspace subdomain label: `{slug}.aglyn.com` (Slack-style). */
export type OrgSlug = string

/** Org-wide roles, strongest to weakest. */
export type OrgRole = 'owner' | 'admin' | 'editor' | 'viewer'

/**
 * Per-host refinement for editor/viewer members ("3 of 15 sites").
 *
 * `author` (AGL-2334) is `editor` MINUS publish: it may create and edit
 * every content document on the site, and it may not make any of it live.
 * It exists because the agency guide sells exactly that role — "a client who
 * may edit content but not publish" — and until now the narrowest thing we
 * could offer was `viewer`, which cannot edit at all.
 *
 * It is a HOST role rather than a twelfth org permission key deliberately.
 * Publishing is a set of client-direct Firestore writes, so it is enforced
 * in the security rules, and the rules resolve a host request from the
 * `memberRoles` projection with the one `get()` they already do. An org
 * permission key is on the wrong axis: rules cannot evaluate a custom role
 * without a second denormalized projection, and every publish surface would
 * need a server route it does not have.
 *
 * Ordered between `editor` and `viewer` because that is its strength, but
 * NOTHING may treat this union as ordered — `ORG_ROLE_WEIGHT` exists for the
 * org axis and has no counterpart here on purpose. Host roles are compared by
 * membership in a set (`HOST_CONTENT_WRITE_ROLES`, `HOST_PUBLISH_ROLES`), and
 * an author is not "a weaker editor" in a way any single number can express.
 */
export type HostAccessRole = 'admin' | 'editor' | 'author' | 'viewer'

/**
 * A per-site permission key a collaborator can carry (AGL-2927, AGL-2984).
 * The host role decides what a collaborator may do to the SITE; these keys
 * decide what else they may do on it. Each is a catalog key a plugin
 * declares with host-role defaults, the same dotted key the org catalog
 * names, so one label serves both rosters.
 */
export type HostPermissionKey = string

/**
 * Every host role, as a value — for `where('memberRoles.{uid}', 'in', …)`.
 *
 * `/hosts/{hostId}` is gated per document on `memberRoles.{uid}`, and
 * Firestore refuses to run a LIST that could return a denied document. So
 * every client query over `hosts` must carry this filter, and it must name
 * ALL the roles: a role missing from the array is a site the member owns and
 * cannot see, with no error to explain it (AGL-1145).
 *
 * Built from a `Record` rather than written as an array so that adding a role
 * to the union above fails to COMPILE here. A plain `HostAccessRole[]` would
 * happily stay short, which is the silent half of the bug.
 */
const HOST_ACCESS_ROLE_KEYS: Record<HostAccessRole, true> = {
  admin: true,
  editor: true,
  author: true,
  viewer: true,
}
export const HOST_ACCESS_ROLES = Object.keys(
  HOST_ACCESS_ROLE_KEYS,
) as HostAccessRole[]

export interface AglynOrganization extends AglynDocument {
  $id: OrgUid
  name?: string
  slug?: OrgSlug
  /** Current owner; ownership can move without re-keying anything. */
  ownerUid?: UserUid
  /**
   * Who CREATED the workspace — stamped once inside `createOrganization`'s
   * transaction and mutated by nothing, `transferOrgOwnership` included
   * (AGL-2265).
   *
   * `ownerUid` moves; this does not, and the difference is the whole point.
   * The free-workspace ceiling counts the UNION of the two, so handing a
   * workspace to an alt account, creating a fourth and taking the first one
   * back is not a way past the limit. Denied to client writes in the rules
   * for the same reason — a client that could clear its own attribution could
   * mint free workspaces without limit.
   *
   * Absent on every org created before AGL-2265 shipped, and every reader
   * must tolerate that: those are counted by `ownerUid` exactly as they
   * always were.
   */
  createdByUid?: UserUid
  /**
   * Where the workspace came from (AGL-3289): its creator's acquisition
   * record, copied by `createOrganization` at birth and naming the account it
   * was copied from. Written by nothing else, and denied to client writes on
   * every rules branch, for the reason `createdByUid` is: it is the
   * platform's record about the workspace, not the workspace's about itself.
   */
  acquisition?: AccountAcquisition
  /** Directory of the org's hosts (mirrors AglynOrgBilling.hosts). */
  hosts?: Record<HostUid, true>

  // Billing (mirrors AglynOrgBilling; source of truth moves here with AGL-237)
  plan?: OrgPlan
  entitlements?: OrgEntitlements
  /**
   * Per-org plugin switchboard (AGL-416): ids of plugins the workspace
   * loads (see plugin-manager/enabled-plugins). Absent = all first-party
   * plugins; always-on ids (base components) and the ids on for every
   * workspace (AI) are unioned in regardless — a site switches those off for
   * itself instead.
   */
  enabledPlugins?: string[]
  seatAddons?: OrgSeatAddons
  stripeCustomerId?: string
  subscription?: OrgSubscription
  suspendedAt?: ITimestamp | null
  /** Staff-internal rationale (AGL-202). NEVER shown to the customer. */
  suspendedReason?: string
  /**
   * Lockdown extensions (AGL-1501) on the shipped AGL-202 carrier — the org
   * scope of the panic button. `suspendedReasonCode` is the enum the notice
   * copy switches on (`security`/`billing`/`maintenance`/`manual`; absent =
   * `manual`), `suspendedMessage` is the CUSTOMER-FACING notice body (unlike
   * `suspendedReason`), and `suspendedUntilMs` is an optional expiry — once
   * it passes, the suspension is inactive with no write needed (maintenance
   * windows end on their own). Plain epoch ms, not a Timestamp, so every
   * cache serialization reads it back unchanged. All written only by
   * /api/admin/lockdown; normalized by `app-utils/lockdown.ts`.
   */
  suspendedReasonCode?: string
  suspendedMessage?: string
  suspendedUntilMs?: number
  /**
   * Whether that suspension is in force, stored for the staff list's
   * Suspended filter (AGL-3416). See `AglynOrgBilling.suspended`.
   */
  suspended?: boolean
  erasureRequestedAt?: ITimestamp | null
  /**
   * Scope applied to newly created datasets when nobody chooses (AGL-1048). `'org'` — the default
   * and today's behavior — shares them with every site. `'host'` starts them
   * private to the site they were created in, which is what an agency
   * running client sites wants: safe by default rather than safe by
   * discipline.
   *
   * Only meaningful when there IS a site in context. Created from the org
   * Data page there is no host to scope to, so those stay `'org'` either way.
   *
   * New media follows `defaultMediaScope` and new CRM records
   * `crm.defaultRecordScope` instead; each falls back to this only while it
   * is unset, because this one field decided all three before AGL-3662.
   */
  defaultResourceScope?: 'org' | 'host'
  /**
   * The same choice for new uploads and media folders (AGL-3662), set
   * separately from datasets: an org can keep its rate card on one site
   * while every site shares its photos. Unset reads `defaultResourceScope`
   * — see `defaultMediaScopeOf` — which is what every org stored before the
   * two were split.
   */
  defaultMediaScope?: 'org' | 'host'
  /**
   * Compress images on upload (AGL-4259). Absent or `true`: a JPEG, PNG or
   * WebP is stored optimized — upright, at most 2560 px on its long edge,
   * re-encoded, its location removed. `false`: every upload is stored exactly
   * as it arrived, using more storage. Server-written through
   * `/api/orgs/settings`, by a member holding `org.settings` and
   * `org.uploadUncompressedMedia`; read with `compressesImagesOnUpload`.
   */
  compressImagesOnUpload?: boolean
  /** The CRM's organization-wide settings (AGL-2613) — see `OrgCrmSettings`. */
  crm?: OrgCrmSettings
  /** The plan staff asked the workspace to move to (AGL-3466). */
  upgradeProposal?: OrgUpgradeProposal
  /**
   * When any member last used the console inside this organization —
   * stamped at creation, then by `/api/orgs/last-activity` at most once per
   * 15 minutes. Server-owned: the rules deny it to every client write. The
   * staff Organizations list sorts by it.
   */
  lastActivityAt?: ITimestamp
}

/**
 * `orgs/{orgId}/members/{uid}` — THE authorization doc: rules resolve a
 * request with this single read. Owner/admin span every host; editor and
 * viewer see `hostAccess` (or `allHosts`).
 */
export interface AglynOrgMember extends AglynDocument {
  $id: UserUid
  role?: OrgRole
  /**
   * Custom role reference (AGL-243): id of an `orgs/{orgId}/roles` doc
   * whose permission map overrides the org role's defaults.
   */
  roleId?: string
  /** Per-member permission overrides (AGL-243); win over every layer. */
  permissions?: Record<string, boolean>
  /** Org-wide host access shortcut; otherwise `hostAccess` decides. */
  allHosts?: boolean
  hostAccess?: Record<HostUid, HostAccessRole>
  /**
   * Per-site permission overrides for a COLLABORATOR (AGL-2927), keyed by
   * the host the grant is for. Absent keys resolve by the host role's
   * default, so a document written before this field existed reads the same
   * as one written after it. Org-wide members are consulted here only on a
   * site where their access is narrower than their workspace role, and only
   * for the keys such a site narrows (AGL-4047, `narrowPermissionsToSite`);
   * everywhere else their org role, custom role and `permissions` map decide.
   */
  hostPermissions?: Record<HostUid, Partial<Record<HostPermissionKey, boolean>>>
  /**
   * Per key a site can narrow (AGL-4047): `true` follows the site role on a
   * site where this member's access is narrower than their workspace role,
   * `false` keeps the permission there. A key it leaves out follows their
   * custom role's `siteNarrowing`, then the built-in role's default. Read
   * only for a member who works across the whole workspace.
   */
  siteNarrowing?: Partial<Record<string, boolean>>
  /**
   * Denormalized reach as scope tokens (AGL-1038), so rules can intersect
   * it with a resource's `visibleTo` — they cannot derive it from
   * `hostAccess` because the rules language has no `.map()`. Written only
   * by `syncOrgAuthProjections`; never edit it by hand.
   */
  scopeTokens?: ScopeToken[]
  /**
   * Denormalized THREE-LAYER permission verdict, so rules can honor a custom
   * role they cannot resolve.
   *
   * `roleId` points at another document and `permissions` is only the top
   * layer, so a rule reading either alone answers a different question from
   * the server — and reproducing the precedence in CEL needs a second
   * cross-document get() plus correct handling of a dangling id. This is
   * `resolveOrgPermissions(member, customRole)`, already applied.
   *
   * ⚠️ ABSENT IS NOT EMPTY, and the rules must never treat it as either
   * "everything allowed" or "nothing allowed". Documents predating this
   * field, and any written by a path that bypasses
   * `syncOrgAuthProjections`, carry no map at all; the rules fall back to
   * the layers they CAN read — the role and the per-member overrides — which
   * is exactly the verdict they gave before this field existed. Written only
   * by `syncOrgAuthProjections` and by `createOrganization`'s inline stamp;
   * never edit it by hand.
   */
  resolvedPermissions?: Record<string, boolean>
  /** Denormalized for member lists without N user lookups. */
  displayName?: string
  email?: string
  invitedBy?: UserUid
  joinedAt?: ITimestamp
  /**
   * Denormalized org suspension flag (AGL-210) so host writes stay a
   * single rules read; maintained by the staff suspension API.
   */
  orgSuspended?: boolean
  /**
   * The row belongs to platform staff and takes none of the customer's seats
   * (AGL-3466).
   *
   * Stamped by the server whenever it writes a row for an account that holds
   * the `staff` claim at that moment — `createOrganization`, `upsertOrgMember`,
   * `grantHostAccess` — and cleared on every row the account holds when the
   * claim is revoked. Every seat counter and every seat gate skips a stamped
   * row, so a staff member who builds a workspace for a prospect, or joins one
   * to help, never fills the seat the customer is paying for. The rules refuse
   * client writes to `members`, so nobody can stamp themselves.
   */
  staffSeat?: boolean
}

/**
 * What happens to the outgoing owner when an owner handoff is accepted
 * (AGL-3466): `stay` keeps them on as an admin, `leave` takes them off the
 * roster.
 */
export type OwnerHandoffPreviousOwner = 'stay' | 'leave'

/** The handoff half of an owner-handoff invite (AGL-3466). */
export interface AglynOrgOwnerHandoff {
  previousOwner: OwnerHandoffPreviousOwner
}

/** `orgs/{orgId}/invites/{inviteId}` — pending email invites. */
export interface AglynOrgInvite extends AglynDocument {
  $id: string
  email?: string
  /**
   * `owner` only on an owner-handoff invite, which always carries `handoff`
   * beside it (AGL-3466). Every other invite is admin, editor or viewer.
   */
  role?: OrgRole
  allHosts?: boolean
  hostAccess?: Record<HostUid, HostAccessRole>
  /**
   * Accepting this invite moves the workspace to the invitee (AGL-3466). It
   * reserves no seat: the owner seat moves rather than being added, and the
   * send-time check refuses a `stay` that would need a seat the plan lacks.
   */
  handoff?: AglynOrgOwnerHandoff
  /**
   * The address belongs to an account holding the `staff` claim, checked when
   * the invite is sent, so it reserves no seat (AGL-3466). Checked again at
   * acceptance, against the account that actually accepts.
   */
  staffSeat?: boolean
  invitedBy?: UserUid
  createdAt?: ITimestamp
  acceptedAt?: ITimestamp | null
  acceptedBy?: UserUid
}

/**
 * `orgSlugs/{slug}` — transactional uniqueness reservation; created and
 * deleted only by the org APIs (Admin SDK), publicly readable so the
 * console can resolve a workspace subdomain client-side.
 */
export interface OrgSlugReservation {
  orgId: OrgUid
  /**
   * Set when the previous holder renamed away — the tombstone that keeps old
   * workspace URLs redirecting until somebody else wants the name.
   */
  movedTo?: string
  /**
   * Epoch millis at which a PENDING reservation lapses (AGL-2585).
   *
   * Present only on a workspace created by an owner whose email was not yet
   * verified, which is every password signup: the address is held for them,
   * not granted to them, and the hold ends unless they confirm the address.
   * Absent means granted, and a grant never expires — so every workspace made
   * by a verified owner, and every one that predates this field, is outside
   * the rule entirely.
   *
   * Cleared by `reap-unverified-orgs` once the owner verifies. Public, like
   * the rest of this document, which is why nothing identifying the owner is
   * written beside it.
   */
  reservedUntil?: number
}

/**
 * `hostIndex/{hostId}` — server-written host → org resolver so the tenant
 * renderer and middleware find a host's org without scanning.
 */
export interface HostIndexEntry {
  orgId: OrgUid
  subdomain?: string
}

/**
 * `users/{uid}/orgs/{orgId}` — reverse index for "my organizations",
 * maintained transactionally with the member doc by the membership API.
 */
export interface UserOrgMembership extends AglynDocument {
  $id: OrgUid
  role?: OrgRole
  orgName?: string
  slug?: OrgSlug
  /**
   * Mirror of `isOrgWideMember(orgs/{orgId}/members/{uid})` (AGL-1032): does
   * this membership reach the whole org, or only a list of sites?
   *
   * `role` alone cannot answer it — `grantHostAccess` writes `role: 'viewer'`
   * here for a site collaborator, exactly what a genuine org-wide viewer
   * carries, so the console could not tell them apart without a second read
   * of the member doc on every org route. Denormalized because the console
   * navigation guard has to be synchronous: an async answer flashes the org
   * chrome before hiding it.
   *
   * ABSENT means org-wide. Rows predating the mirror carry no flag, and a
   * missing field must never lock a real member out of their own workspace
   * (the same legacy shape `isOrgWideMember` handles). Only an explicit
   * `false` scopes the console — see `isOrgWideMembership`.
   *
   * Navigation only. The Firestore rules are the access boundary (AGL-1026);
   * a stale mirror at worst shows a page whose reads then come back empty.
   */
  orgWide?: boolean
}

/**
 * `users/{uid}/hostMemberships/{hostId}` — reverse index of the sites a user
 * can reach, mirroring `hosts/{hostId}.memberRoles` (AGL-844). Denormalizes the
 * host name so the site switcher and subdomain→id routing query a user's own
 * sites, ordered and name-prefix-searched, without scanning the `hosts`
 * collection. Admin-SDK-maintained beside `memberRoles`; a best-effort
 * convenience index, never an authorization source (the rules still gate host
 * reads on `memberRoles`). NOT named `hosts` — that would collide with the
 * top-level `hosts` collection for collection-group rules/indexes.
 */
export interface UserHostMembership extends AglynDocument {
  $id: HostUid
  orgId?: OrgUid
  subdomain?: string
  displayName?: string
  nameLower?: string
  /**
   * Mirror of the host's `seo.favicon` (AGL-1071). The site switcher renders
   * from this projection rather than the host doc, so without the mirror it
   * showed the generic glyph for every site — the favicon feature worked in
   * the sites list and nowhere else. Absent when the site has none; writers
   * must DELETE it on clear rather than omit it, since the rows are written
   * with `{ merge: true }` and an omitted field would keep the old icon.
   */
  favicon?: string
  role?: HostAccessRole
  updatedAt?: ITimestamp
}
