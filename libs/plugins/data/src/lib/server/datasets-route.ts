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

import { isOrgWideMember } from '@aglyn/aglyn/app-utils/organizations'
import { type ScopeSharingChoice, sharingFromChoice } from '@aglyn/aglyn/app-utils/scope-tokens'
import {
  defaultScopeForNewResource,
  newResourceScopeFields,
  pluginRequestFromWeb,
  type PluginWebApiHandler,
} from '@aglyn/aglyn/server'
import {
  checkDatasetQuota,
  checkEntitlement,
  checkQuota,
  createResourceUid,
  ensureDeclaredCustomFieldTypes,
  memberCanSee,
} from '@aglyn/aglyn/server'
import {
  emailUnverifiedResponse,
  firebaseAdmin,
  dataStorageRefusal,
  isImpersonationSession,
  isServerReleaseFlagOnForOrg,
  lockdownRefusal,
  memberHasOrgPermission,
  resolveOrgIdForHost,
  resolveOrgMembership,
} from '@aglyn/tenant-data-admin'
import { isRefusedIdToken } from '@aglyn/tenant-data-admin/server/id-token-refusal'
import { fieldsToWrite, orgHostIdsFromDoc } from '@aglyn/tenant-data-admin/server/scope-sharing-sweep'
import { FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore'
import { dataPermissionRefusal } from '../model/dataset-access'
import { announceDatasetRecords as announceDatasetChange } from './announce-dataset-records'
import { datasetRefusalPermission, memberMayActOnDataset } from './dataset-access.server'
import { coerceDocumentValues, datasetIntegrityFields, datasetIntegrityUpdate, effectiveDatasetModel, validateDocument } from '../model/dataset-models'
import { datasetNameLower, defaultDatasetFieldId } from '../model/datasets'
import { planReferenceFixups, referencingFieldIds, restrictedDeleteMessage } from '../model/dataset-record-delete-plan'
import {
  RECORD_PAGE_ADDRESS_FIELD_TYPE,
  fillRecordAddresses,
  isRecordAddressField,
  recordAddressFieldIds,
  recordAddressOf,
  uniqueRecordAddresses,
} from '../record-pages/record-pages'
import { isSampleRecord } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { countHeldDatasets } from './held-datasets'

/**
 * `dataStorageMbPerOrg` for this route, rendered as the console's 403.
 *
 * The VERDICT moved to `utils/server/data-storage-gate` (AGL-2253) — it was
 * defined here, so `/v1` and the tenant form path, which write dataset bytes
 * through their own code, enforced nothing. Only the console wording is left
 * behind, because the other two callers answer different shapes.
 */
async function refuseIfDataStorageBlocked(
  org: unknown,
  orgRef: FirebaseFirestore.DocumentReference,
): Promise<Response | null> {
  const refusal = await dataStorageRefusal(org, orgRef)
  if (!refusal) return null
  return Response.json(
    {
      error:
        refusal.basis === 'always'
          ? 'Dataset storage is not included on this plan — upgrade in Billing'
          : `Dataset storage limit reached (${refusal.includedMb} MB) — ` +
            'upgrade in Billing',
    },
    { status: 403 },
  )
}

/**
 * The key every action here asks (AGL-4047): "Manage data", whose default is
 * the owner, admin and editor, as the rules' `canWriteOrgDatasets()` asks it.
 */
const DATASETS_PERMISSION = 'data.manage'

/** The 403 for a member without it, naming the permission, never a role. */
function datasetsPermissionRefusal(permission: string = DATASETS_PERMISSION): Response {
  return Response.json(
    {
      error: dataPermissionRefusal(permission),
      reason: 'permission',
      permission,
    },
    { status: 403 },
  )
}

/**
 * The actions on one existing dataset, whose answer depends on where it is
 * placed (AGL-4047): `memberMayActOnDataset`, asked once the dataset is read.
 * Every other action asks "Manage data" up front.
 */
const DATASET_ACTIONS: ReadonlySet<string> = new Set([
  'create-record',
  'import-records',
  'announce-records',
  'add-address-field',
  'update-record',
  'delete-record',
])

/** The most site ids one sharing choice may name: far past any workspace. */
const SHARING_CHOICE_MAX_IDS = 1000

/** A sharing choice off the wire, or null for anything else. Ids are checked against the workspace after. */
function sharingChoiceFrom(value: unknown): ScopeSharingChoice | null {
  const choice = (value ?? {}) as { mode?: unknown; hostIds?: unknown; exceptHostIds?: unknown }
  const ids = (list: unknown): string[] | null =>
    Array.isArray(list) &&
    list.length <= SHARING_CHOICE_MAX_IDS &&
    list.every((id) => typeof id === 'string' && /^[^:/]+$/.test(id))
      ? (list as string[])
      : null
  if (choice.mode === 'all') return { mode: 'all' }
  if (choice.mode === 'selected') {
    const hostIds = ids(choice.hostIds)
    return hostIds && { mode: 'selected', hostIds }
  }
  if (choice.mode === 'allExcept') {
    const exceptHostIds = ids(choice.exceptHostIds)
    return exceptHostIds && { mode: 'allExcept', exceptHostIds }
  }
  return null
}

/**
 * Rows written per import transaction.
 *
 * Firestore allows at most 500 writes in one transaction, and this is the
 * chunk size the route already used for its batches, so nothing about the
 * shape of an import changed when the batches became transactions (AGL-2371).
 */
const IMPORT_CHUNK = 400

/**
 * How many records one "give it page addresses" call fills (AGL-3475). Far
 * past a services or locations dataset; a larger one reports `truncated`, and
 * the next call fills the next records, since a filled record is skipped.
 */
const ADDRESS_FILL_MAX = 5000

/**
 * Dataset/record creation API (AGL-473): creates moved out of the client
 * SDK so quotas and entitlements are enforced server-side — Firestore
 * rules deny client-side `create` on `orgs/{orgId}/datasets/**` (updates
 * and deletes stay client-direct, they don't consume quota). Actions:
 *
 * - `create-dataset`: `dataStore` entitlement + `checkDatasetQuota`
 *   (addon-aware, org-scoped). An optional `hostId` names the site the
 *   dataset is created from, which the org's Default sharing can narrow it
 *   to.
 * - `create-record`:  `recordsPerDataset` quota; values are re-coerced
 *   and re-validated against the dataset's model server-side.
 * - `import-records`: batch create with the whole batch fitting the cap.
 * - `add-address-field`: a "Page address" field that fills in from a text
 *   field, and a unique address on every record that has none (AGL-3475).
 * - `update-record` / `delete-record`: the Data card's record edit and
 *   delete (with its reference integrity) for the native apps, which have no
 *   browser to write from (AGL-3668).
 * - `set-sharing`: who a dataset is shared with: all sites, the sites chosen, or
 *   all sites except some (AGL-4047).
 *
 * Since AGL-2163 both record actions ALSO enforce `checkDataStorageQuota`.
 * See {@link refuseIfDataStorageBlocked}: that check's `allowed` field had no
 * reader anywhere in the platform while its docblock said free "hard-blocks
 * at the included size", so the byte band was documentation. `recordsPerDataset`
 * counts ROWS and does not bound their size, so it was never the same limit.
 */
export const datasetsHandler: PluginWebApiHandler = async (request) => {
  const { method, body, headers: rawHeaders } = await pluginRequestFromWeb(request)
  const headers = rawHeaders as Partial<Record<string, string>>
  if (method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 })
  }
  const authorization = headers.authorization ?? ''
  const idToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : undefined
  if (!idToken) return Response.json({ error: 'Unauthenticated' }, { status: 401 })

  const orgId = String(body?.orgId ?? '')
  const action = String(body?.action ?? '')
  if (!orgId) return Response.json({ error: 'Missing orgId' }, { status: 400 })

  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    if (!decoded.email_verified && !isImpersonationSession(decoded)) {
      return emailUnverifiedResponse()
    }
    const membership = await resolveOrgMembership(decoded.uid, orgId)
    const member = membership?.member as any
    if (!member) return datasetsPermissionRefusal()
    /*==========================================
     * "Manage data" (`data.manage`), and nothing about the role (AGL-2444,
     * AGL-4047).
     *
     * `data.manage` had ZERO consumers: an owner could build a custom role
     * with "Manage data" unticked, assign it, and the member kept creating,
     * editing and deleting datasets — because this gate read the raw role,
     * exactly the defect AGL-2350 fixed one route over on `hosts.create`.
     *
     * It then sat BESIDE a role gate (owner, admin or editor), so the key
     * could narrow but never widen: a viewer granted it was still refused.
     * The key's default is exactly those three roles, so with no custom role
     * or override deciding it nobody's access moves; a grant now opens the
     * route as it opens the rules' `canWriteOrgDatasets()`, and a refusal
     * names the permission. Staff keep their bypass, as the rules' `isStaff()`
     * does, and still need a membership.
     *
     * The actions on one dataset ask below, once it is read (AGL-4047): a
     * dataset placed on one site answers to that site as well.
     *=========================================*/
    if (
      decoded['staff'] !== true &&
      !DATASET_ACTIONS.has(action) &&
      !(await memberHasOrgPermission(orgId, member, DATASETS_PERMISSION))
    ) {
      return datasetsPermissionRefusal()
    }

    // Release gate (AGL-1653). `<FeatureGate flag="release_data_store">` on
    // the org Data page was the only gate, so org-level dataset
    // administration kept working with the flag off — the milder sibling of
    // the add-on store leak above it in the same issue. Same staff bypass as
    // `FeatureGate`'s `visible`, same 404: released-off means absent.
    if (
      decoded['staff'] !== true &&
      !(await isServerReleaseFlagOnForOrg('release_data_store', orgId))
    ) {
      return Response.json({ error: 'Not available' }, { status: 404 })
    }

    const firestore = firebaseAdmin.app().firestore()
    const orgRef = firestore.collection('orgs').doc(orgId)
    const orgSnapshot = await orgRef.get()
    if (!orgSnapshot.exists) {
      return Response.json({ error: 'Unknown organization' }, { status: 404 })
    }
    const org = orgSnapshot.data() as any

    // Lockdown verdict (AGL-1506): subsumes the bare `orgSuspended`
    // projection check this route used to make — the org doc is read just
    // above anyway, so the full verdict (platform/org/user scopes, staff
    // bypass, distinct 423 body) costs no extra org read here.
    const locked = await lockdownRefusal({
      request,
      staff: decoded['staff'] === true,
      uid: decoded.uid,
      org,
    })
    if (locked) return locked

    if (action === 'create-dataset') {
      if (!checkEntitlement(org, 'dataStore')) {
        return Response.json({
          error: 'Datasets require a Starter plan or higher',
        }, { status: 403 })
      }
      const displayName = String(body?.displayName ?? '').trim().slice(0, 120)
      const fields = Array.isArray(body?.fields)
        ? (body.fields as unknown[]).map((field) => String(field)).slice(0, 100)
        : []
      if (!displayName || fields.length === 0) {
        return Response.json({ error: 'Missing displayName or fields' }, { status: 400 })
      }
      /**
       * The site the dataset is created from — null on the organization Data
       * page, which has none.
       *
       * It reaches the document only through the org's Default sharing: with
       * `defaultResourceScope: 'host'` the new dataset is visible to this site
       * alone. That makes it a client claim deciding who can see the result,
       * so it is honored only when it holds on both counts:
       *
       *  * The site is one of THIS org's. `hostIndex` is the mirror the Data
       *    card resolved `orgId` from in the first place, so a create made
       *    from a real site page cannot disagree with it. Another org's site
       *    would stamp a token that no site and no scoped member of this org
       *    holds: a dataset only the org's admins could ever find.
       *  * The caller's own access reaches the scope it produces. A scoped
       *    member naming a site outside their access would create a dataset
       *    they cannot see afterwards, which is the create the rules'
       *    `canCreateScoped()` refuses on the collections clients create.
       *
       * Both are refused rather than widened to All sites. Widening is the
       * direction that shows a dataset to sites nobody chose.
       */
      const hostId = String(body?.hostId ?? '').trim() || null
      if (
        hostId &&
        (hostId.includes('/') || (await resolveOrgIdForHost(hostId)) !== orgId)
      ) {
        return Response.json(
          { error: 'That site is not one of this organization’s' },
          { status: 400 },
        )
      }
      // Honors the org's `defaultResourceScope` (AGL-1048), falling back to
      // org-wide — which is also the only answer with no site in context.
      const visibleTo = defaultScopeForNewResource({
        defaultResourceScope: (org as {
          defaultResourceScope?: 'org' | 'host'
        })?.defaultResourceScope,
        hostId,
      })
      if (
        hostId &&
        decoded['staff'] !== true &&
        !memberCanSee(member, visibleTo)
      ) {
        return Response.json(
          { error: 'Your access to this organization does not reach that site' },
          { status: 403 },
        )
      }
      const datasetsRef = orgRef.collection('datasets')
      const overDatasetQuota = (quota: ReturnType<typeof checkDatasetQuota>) =>
        quota.upgradeRequired
          ? `Dataset limit reached (${quota.limit}) — upgrade in Billing`
          : `Dataset limit reached (${quota.limit}) — add extra datasets ` +
            `for $${quota.addonPriceUsd}/mo each or upgrade in Billing`
      // The fast refusal. NOT the enforcement point — that is the transaction
      // below — but it answers a caller who is simply over their limit before
      // the request builds anything.
      // A new site's sample dataset (AGL-4285) never uses the allowance.
      const quota = checkDatasetQuota(org, await countHeldDatasets(datasetsRef))
      if (!quota.allowed) {
        return Response.json({ error: overDatasetQuota(quota) }, { status: 403 })
      }
      const id = createResourceUid()
      // The model rides from the console (deriveModelFromFields output or
      // the join-collection template). `model` is independent of `fields`,
      // so cap its serialized size explicitly (a legit model is well under
      // this — 64 KB covers hundreds of typed fields).
      const model = body?.model && typeof body.model === 'object' ? body.model : null
      if (model && JSON.stringify(model).length > 64 * 1024) {
        return Response.json({ error: 'Dataset model too large' }, { status: 413 })
      }
      /**
       * THE ENFORCEMENT POINT (AGL-2371, the AGL-2231 treatment): the count,
       * the decision and the create in ONE transaction.
       *
       * The check above counted, then the request went on awaiting, and only
       * then created — and every await is a yield, so N concurrent creates
       * each read the same pre-count, each found room, and each landed.
       * Nothing re-counts afterwards, so the extra datasets were permanent and
       * billed nothing. `tx.get` on the aggregate takes a pessimistic lock on
       * the documents the query matched, so the loser of a race retries,
       * re-reads the higher count and is refused.
       *
       * The ORG document is deliberately read outside: the plan and the
       * purchased add-ons are the other input to this decision, but neither is
       * client-writable, so locking the org doc on every dataset create would
       * buy contention rather than correctness. That is the AGL-2369 lesson
       * applied, not skipped — there the routing map *was* client-writable and
       * *did* change the count.
       *
       * The refusal comes back as data and is rendered outside: building a
       * response inside a body that can run several times reads as if the
       * transaction were a place effects happen.
       */
      const refusal = await firestore.runTransaction<string | null>(
        async (tx) => {
          const live = await countHeldDatasets(datasetsRef, (aggregate) => tx.get(aggregate))
          const authoritative = checkDatasetQuota(org, live)
          if (!authoritative.allowed) return overDatasetQuota(authoritative)
          tx.create(datasetsRef.doc(id), {
            displayName,
            nameLower: datasetNameLower(displayName),
            fields,
            ...(model ? { model } : {}),
            // The scope decided above. Stamping SOMETHING is mandatory: an
            // `array-contains-any` matches nothing on a doc missing the field,
            // so an unstamped dataset renders on no site at all (AGL-1044).
            //
            // Through `newResourceScopeFields` since AGL-1484: AGL-1478 built
            // that helper as the type-level gate for exactly the collections
            // with no document constructor of their own — `datasets` named
            // first among them — and then only the marketplace fork used it,
            // while the two ordinary dataset creates went on writing the field
            // by hand. A required argument that three of four callers bypass
            // is a convention, not a guarantee.
            ...newResourceScopeFields(visibleTo),
            createdAt: Timestamp.now(),
          })
          return null
        },
      )
      if (refusal) return Response.json({ error: refusal }, { status: 403 })
      return Response.json({ ok: true, id }, { status: 200 })
    }

    /**
     * Who a dataset is shared with (AGL-4047).
     *
     * Who may do it is what the rule on a client's `visibleTo` write asks: "Manage
     * data", asked above, with every site in reach. A site's verdict writes a
     * dataset and never moves it.
     *
     * The `scopeMode` and `scopeExcept` of a dataset shared with all sites except
     * some are the server's alone (the rules' `scopeMarkerUnchanged`), so this is
     * the one door that sets or removes them, and removing them is a field delete.
     *
     * The workspace's sites are read in the transaction: a site being created
     * writes the same document, so it either lands first and is on this list, or
     * lands after and its sweep finds this dataset. A sweep can't miss it.
     *
     * A site this workspace doesn't hold is dropped from a choice, never refused
     * and never stored: it may be one that has just gone, and a token no site
     * holds would make a dataset nobody could reach.
     */
    if (action === 'set-sharing') {
      if (decoded['staff'] !== true && !isOrgWideMember(member)) {
        return Response.json(
          { error: 'Changing who a dataset is shared with takes access to every site in the workspace.', reason: 'reach' },
          { status: 403 },
        )
      }
      const datasetId = String(body?.datasetId ?? '')
      const choice = sharingChoiceFrom(body?.choice)
      if (!datasetId || datasetId.includes('/') || !choice) {
        return Response.json({ error: 'Missing datasetId or sharing choice' }, { status: 400 })
      }
      const datasetRef = orgRef.collection('datasets').doc(datasetId)
      const answer = await firestore.runTransaction(async (tx) => {
        const [liveOrg, dataset] = await tx.getAll(orgRef, datasetRef)
        if (!dataset.exists) return { status: 404, error: 'Unknown dataset' }
        const orgHostIds = orgHostIdsFromDoc(liveOrg.data())
        const shared = sharingFromChoice(
          choice.mode === 'selected'
            ? { mode: 'selected', hostIds: choice.hostIds.filter((id) => orgHostIds.includes(id)) }
            : choice,
          orgHostIds,
        )
        if (!shared.fields) return { status: 400, error: shared.problem }
        tx.update(datasetRef, { ...fieldsToWrite(shared.fields), updatedAt: Timestamp.now() })
        return { status: 200, visibleTo: shared.fields.visibleTo, scopeExcept: shared.fields.scopeExcept }
      })
      if (answer.status !== 200) {
        return Response.json({ error: answer.error }, { status: answer.status })
      }
      return Response.json({ ok: true, visibleTo: answer.visibleTo, scopeExcept: answer.scopeExcept }, { status: 200 })
    }

    if (DATASET_ACTIONS.has(action)) {
      const datasetId = String(body?.datasetId ?? '')
      if (!datasetId) {
        return Response.json({ error: 'Missing datasetId' }, { status: 400 })
      }
      const datasetRef = orgRef.collection('datasets').doc(datasetId)
      const datasetSnapshot = await datasetRef.get()
      if (!datasetSnapshot.exists) {
        return Response.json({ error: 'Unknown dataset' }, { status: 404 })
      }
      /**
       * The caller has to be able to SEE the dataset they add rows to.
       *
       * "Manage data" is about the org, and a member scoped to one site can
       * hold it. The rules hold every record update and
       * delete to the parent dataset being visible (`parentDatasetVisible()`),
       * and refuse client record creates outright, so this route is the one
       * place a member's create can be held to the same condition. Without it,
       * a collaborator on one client's site could add rows, by id alone, to an
       * internal dataset shared only with other sites.
       *
       * The Admin SDK evaluates no rules, so `memberCanSee` IS the enforcement
       * here, as on the export route beside this one. Answered with the same
       * 404 as a dataset that does not exist: whether one outside the caller's
       * reach exists is not theirs to learn either.
       */
      if (
        decoded['staff'] !== true &&
        !memberCanSee(
          member,
          (datasetSnapshot.data() as { visibleTo?: string[] } | undefined)
            ?.visibleTo,
        )
      ) {
        return Response.json({ error: 'Unknown dataset' }, { status: 404 })
      }
      /**
       * Who may write THIS dataset (AGL-4047), the rules' `canWriteDatasetOn`:
       * "Manage data", unless a site narrows the member on the one site it is
       * placed on; or that one site's verdict.
       */
      const placedOn = datasetSnapshot.data()
      if (
        decoded['staff'] !== true &&
        !(await memberMayActOnDataset({ firestore, orgId, uid: decoded.uid, member, dataset: placedOn, act: 'write' }))
      ) {
        return datasetsPermissionRefusal(datasetRefusalPermission('write', placedOn))
      }
      /**
       * A record the BROWSER wrote, announcing itself (AGL-3113).
       *
       * Record edits and deletes stay client-direct on purpose — they consume
       * no quota, so AGL-473 left them out of the server leg — which also left
       * them with nothing to announce from. They are the same staleness as a
       * create: a page listing the rows goes on showing the old one.
       *
       * A drop, and only a drop. It moves no pointer, writes nothing and
       * registers no route, so it grants nothing the rules withhold — and it
       * is gated by the same org membership and the same `memberCanSee` the
       * create is, which is what stops a collaborator on one site from
       * learning that another site's dataset exists.
       */
      if (action === 'announce-records') {
        const announced = await announceDatasetChange({
          firestore,
          orgId,
          datasetId,
        })
        return Response.json({ ok: true, announced }, { status: 200 })
      }
      const model = effectiveDatasetModel(datasetSnapshot.data() as any)
      /**
       * Gives the dataset a page address (AGL-3475): a "Page address" field
       * that fills in from `sourceField`, and an address on every record that
       * has none yet, unique within the dataset (`roofing`, `roofing-2`).
       *
       * Server-side because it writes every record, and each write has to
       * carry the filter fields the record template's lookup reads — the
       * address is found through `filterValues`, so a record written without
       * them would have a page nobody can reach. A dataset that already has
       * an address field keeps it: the call fills that field's empty
       * addresses instead of adding a second one.
       */
      if (action === 'add-address-field') {
        const sourceField = String(body?.sourceField ?? '').trim()
        const source = model.fields[sourceField]
        if (!source || source.type !== 'text' || isRecordAddressField(source)) {
          return Response.json(
            { error: 'Pick a text field to fill page addresses from' },
            { status: 400 },
          )
        }
        const held = recordAddressFieldIds(model)[0]
        const fieldId = held ?? defaultDatasetFieldId('slug', new Set(model.order))
        const nextModel = held
          ? model
          : {
              fields: {
                ...model.fields,
                [fieldId]: {
                  name: 'Page address',
                  type: 'text' as const,
                  customType: RECORD_PAGE_ADDRESS_FIELD_TYPE,
                  slugFrom: sourceField,
                },
              },
              order: [...model.order, fieldId],
            }
        if (!held) {
          await datasetRef.update({ model: nextModel, updatedAt: Timestamp.now() })
        }
        const snapshot = await datasetRef
          .collection('records')
          .orderBy(FieldPath.documentId())
          .limit(ADDRESS_FILL_MAX + 1)
          .get()
        const docs = snapshot.docs.slice(0, ADDRESS_FILL_MAX)
        const valuesOf = (doc: FirebaseFirestore.QueryDocumentSnapshot) =>
          (doc.get('values') ?? {}) as Record<string, unknown>
        const taken = docs
          .map((doc) => recordAddressOf(valuesOf(doc), fieldId))
          .filter(Boolean)
        const assigned = uniqueRecordAddresses(
          docs
            .filter((doc) => !recordAddressOf(valuesOf(doc), fieldId))
            .map((doc) => ({ id: doc.id, source: valuesOf(doc)[sourceField] })),
          taken,
        )
        const writes = docs.filter((doc) => assigned.has(doc.id))
        for (let start = 0; start < writes.length; start += IMPORT_CHUNK) {
          const batch = firestore.batch()
          for (const doc of writes.slice(start, start + IMPORT_CHUNK)) {
            const values = { ...valuesOf(doc), [fieldId]: assigned.get(doc.id) }
            batch.update(doc.ref, {
              values,
              ...datasetIntegrityUpdate(nextModel, values, FieldValue.delete()),
              updatedAt: Timestamp.now(),
            })
          }
          await batch.commit()
        }
        if (writes.length || !held) {
          await announceDatasetChange({ firestore, orgId, datasetId })
        }
        return Response.json(
          {
            ok: true,
            fieldId,
            filled: writes.length,
            truncated: snapshot.docs.length > ADDRESS_FILL_MAX,
          },
          { status: 200 },
        )
      }
      // Before either validation below: a plugin's field validator only runs
      // once its plugin's server entry has registered it.
      await ensureDeclaredCustomFieldTypes(model)
      const recordsRef = datasetRef.collection('records')

      /**
       * A record edit (AGL-3668): the Data card's Save on an existing record,
       * for a caller that is not a browser. The card writes it straight to
       * Firestore — it consumes no quota — with the values coerced, filled
       * and validated against the model and the integrity and filter index
       * moved with them; the native apps reach the same write here, under
       * the same write and visibility gates as a create.
       * `values` is replaced whole, so a removed field's value strips here,
       * as it does on the card (the AGL-178 policy).
       */
      if (action === 'update-record') {
        const recordId = String(body?.recordId ?? '')
        if (!recordId) {
          return Response.json({ error: 'Missing recordId' }, { status: 400 })
        }
        const recordRef = recordsRef.doc(recordId)
        if (!(await recordRef.get()).exists) {
          return Response.json({ error: 'Unknown record' }, { status: 404 })
        }
        const coerced = fillRecordAddresses(
          model,
          coerceDocumentValues(model, body?.values ?? {}),
        )
        const errors = validateDocument(model, coerced)
        if (Object.keys(errors).length) {
          return Response.json({ error: 'Record failed validation', errors }, { status: 400 })
        }
        await recordRef.update({
          values: coerced,
          ...datasetIntegrityUpdate(model, coerced, FieldValue.delete()),
          // A sample saved is the owner's row now (AGL-4065, AGL-4285).
          sample: FieldValue.delete(),
          updatedAt: Timestamp.now(),
        })
        const announced = await announceDatasetChange({ firestore, orgId, datasetId })
        return Response.json({ ok: true, id: recordId, announced }, { status: 200 })
      }

      /**
       * A record delete (AGL-3668), with the card's delete integrity
       * (AGL-180): every dataset the caller can see whose model references
       * this one is asked, by its `referencedIds` index, whether it still
       * points at the record. `restrict` refuses the delete and writes
       * nothing; `setNull` strips the reference from each holder first. The
       * verdict is `planReferenceFixups`, the one the card applies. The
       * datasets consulted are the ones the caller can see, exactly the set
       * the card reads, so the app is refused exactly when the console is.
       */
      if (action === 'delete-record') {
        const recordId = String(body?.recordId ?? '')
        if (!recordId) {
          return Response.json({ error: 'Missing recordId' }, { status: 400 })
        }
        const recordRef = recordsRef.doc(recordId)
        if (!(await recordRef.get()).exists) {
          return Response.json({ error: 'Unknown record' }, { status: 404 })
        }
        const others = (await orgRef.collection('datasets').get()).docs.filter(
          (other) =>
            decoded['staff'] === true ||
            memberCanSee(member, (other.data() as { visibleTo?: string[] }).visibleTo),
        )
        const fixups: Array<{ datasetId: string; model: ReturnType<typeof effectiveDatasetModel>; updates: Array<{ id: string; values: Record<string, unknown> }> }> = []
        for (const other of others) {
          const otherModel = effectiveDatasetModel(other.data() as any)
          if (!referencingFieldIds(otherModel, datasetId).length) continue
          const holders = await other.ref
            .collection('records')
            .where('referencedIds', 'array-contains', recordId)
            .get()
          const plan = planReferenceFixups(
            otherModel,
            datasetId,
            recordId,
            holders.docs.map((holder) => ({ id: holder.id, values: holder.get('values') })),
          )
          if (plan.kind === 'restricted') {
            const name = String((other.data() as any)?.displayName ?? (other.data() as any)?.name ?? '').trim()
            return Response.json(
              { error: restrictedDeleteMessage(plan.holders, name) },
              { status: 409 },
            )
          }
          if (plan.kind === 'strip') {
            // Stripping a reference writes THAT dataset, so it asks what writing
            // it asks, as the card's client-direct batch does at the rule (AGL-4047).
            const otherPlacedOn = other.data()
            if (
              decoded['staff'] !== true &&
              !(await memberMayActOnDataset({ firestore, orgId, uid: decoded.uid, member, dataset: otherPlacedOn, act: 'write' }))
            ) {
              return datasetsPermissionRefusal(datasetRefusalPermission('write', otherPlacedOn))
            }
            fixups.push({ datasetId: other.id, model: otherModel, updates: plan.updates })
          }
        }
        for (const fixup of fixups) {
          const holdersRef = orgRef.collection('datasets').doc(fixup.datasetId).collection('records')
          for (let start = 0; start < fixup.updates.length; start += IMPORT_CHUNK) {
            const batch = firestore.batch()
            for (const update of fixup.updates.slice(start, start + IMPORT_CHUNK)) {
              batch.update(holdersRef.doc(update.id), {
                values: update.values,
                ...datasetIntegrityUpdate(fixup.model, update.values, FieldValue.delete()),
              })
            }
            await batch.commit()
          }
        }
        await recordRef.delete()
        for (const changed of [datasetId, ...fixups.map((fixup) => fixup.datasetId)]) {
          await announceDatasetChange({ firestore, orgId, datasetId: changed })
        }
        return Response.json(
          { ok: true, id: recordId, fixed: fixups.reduce((total, fixup) => total + fixup.updates.length, 0) },
          { status: 200 },
        )
      }

      const recordCount = (await recordsRef.count().get()).data().count
      const overRecordQuota = (limit: number) =>
        `Record limit reached (${limit}) — upgrade in Billing`

      if (action === 'create-record') {
        const coerced = fillRecordAddresses(
          model,
          coerceDocumentValues(model, body?.values ?? {}),
        )
        const errors = validateDocument(model, coerced)
        if (Object.keys(errors).length) {
          return Response.json({ error: 'Record failed validation', errors }, { status: 400 })
        }
        // The fast refusal. NOT the enforcement point — that is the
        // transaction below — but it keeps the refusal ORDER on this route
        // intact: a caller over BOTH the row cap and the byte band is told
        // about the rows, as they always were.
        const quota = checkQuota(org, 'recordsPerDataset', recordCount)
        if (!quota.allowed) {
          return Response.json({
            error: overRecordQuota(quota.limit),
          }, { status: 403 })
        }
        // Bytes, not rows (AGL-2163). Before the write, like every other
        // quota on this route.
        const storageRefusal = await refuseIfDataStorageBlocked(org, orgRef)
        if (storageRefusal) return storageRefusal
        const id = createResourceUid()
        /**
         * THE ENFORCEMENT POINT (AGL-2371, the AGL-2231 treatment): the count,
         * the decision and the create in ONE transaction.
         *
         * The check above counted, then `refuseIfDataStorageBlocked` awaited,
         * and only then did the row land. Every await is a yield, so N
         * concurrent creates each read the same pre-count, each found room,
         * and each landed — permanently, since nothing re-counts afterwards. A
         * free-with-rows-granted org's thousand rows became twenty thousand by
         * sending twenty requests at once.
         *
         * `tx.get` on the aggregate takes a pessimistic lock on the documents
         * the query matched, so the loser retries, re-reads the higher count
         * and is refused. `order` is taken from the transaction's own count
         * for the same reason: the pre-count is what made two concurrent rows
         * share an order.
         *
         * The BYTE gate stays outside. It is a different quota with its own
         * reads, it is not a function of the rows this transaction writes, and
         * re-running it on every retry attempt would put a multi-document read
         * inside a lock.
         */
        const refusal = await firestore.runTransaction<string | null>(
          async (tx) => {
            const live = (await tx.get(recordsRef.count())).data().count
            const authoritative = checkQuota(org, 'recordsPerDataset', live)
            if (!authoritative.allowed) return overRecordQuota(authoritative.limit)
            tx.create(recordsRef.doc(id), {
              values: coerced,
              // The integrity index the delete check queries. Written on the
              // same write as the values it describes — an index that lags
              // them reports a reference the record no longer holds, or
              // misses one it does.
              ...datasetIntegrityFields(model, coerced),
              order: live,
              createdAt: Timestamp.now(),
              updatedAt: Timestamp.now(),
            })
            // A row of the owner's own in a new site's sample dataset
            // (AGL-4285) makes the dataset theirs: it counts, exports and is
            // kept when the samples are removed.
            if (isSampleRecord(placedOn)) tx.update(datasetSnapshot.ref, { sample: FieldValue.delete() })
            return null
          },
        )
        if (refusal) return Response.json({ error: refusal }, { status: 403 })
        // The record is stored; now the pages that repeat over it are told
        // (AGL-3113). Awaited so the site is already serving the new row by the
        // time the editor's save returns, and reported so a refused drop can
        // say the live pages are behind rather than leaving it to be noticed.
        const announced = await announceDatasetChange({
          firestore,
          orgId,
          datasetId,
        })
        return Response.json({ ok: true, id, announced }, { status: 200 })
      }

      // import-records: the console sends only the NEW rows (updates to
      // existing ids stay client-direct — they don't consume quota).
      const rows = Array.isArray(body?.records)
        ? (body.records as Array<{ values?: unknown }>)
        : []
      if (rows.length === 0) {
        return Response.json({ error: 'No records to import' }, { status: 400 })
      }
      const overImportQuota = (limit: number, needed: number) =>
        `This import needs ${needed} record slots — your plan ` +
        `allows ${limit} per dataset. See Billing to upgrade.`
      // The fast refusal, on the whole import. NOT the enforcement point —
      // that is the per-chunk transaction below — but it is what answers an
      // import that never fitted, before a single row is written.
      const quota = checkQuota(
        org,
        'recordsPerDataset',
        recordCount + rows.length - 1,
      )
      if (!quota.allowed) {
        return Response.json({
          error: overImportQuota(quota.limit, rows.length),
        }, { status: 403 })
      }
      // Bytes, not rows (AGL-2163). An import is the path that moves the
      // most bytes in one request, so leaving it out would have left the
      // enforcement exactly where the customer does not meet it.
      const importStorageRefusal = await refuseIfDataStorageBlocked(org, orgRef)
      if (importStorageRefusal) return importStorageRefusal
      const prepared = rows.map((row, index) => {
        const coerced = fillRecordAddresses(
          model,
          coerceDocumentValues(
            model,
            (row?.values ?? {}) as Record<string, unknown>,
          ),
        )
        const errors = validateDocument(model, coerced)
        return { index, coerced, valid: Object.keys(errors).length === 0 }
      })
      const invalid = prepared.filter((row) => !row.valid)
      if (invalid.length) {
        return Response.json({
          error: `${invalid.length} rows failed validation`,
          rows: invalid.map((row) => row.index),
        }, { status: 400 })
      }
      /**
       * THE ENFORCEMENT POINT (AGL-2371): each chunk counts, decides and
       * writes inside ONE transaction.
       *
       * The import used to count once, decide once, and then commit a series
       * of `WriteBatch`es. A batch is atomic but NOT conditional on a read
       * taken before it, so two concurrent imports each priced themselves off
       * the same pre-count and both landed in full — the create leg's defect,
       * multiplied by the batch size.
       *
       * It cannot be ONE transaction for every import the way the single-row
       * create can: `recordsPerDataset` runs to a million, and a transaction
       * carries at most 500 writes. So the chunk is the unit, and each chunk's
       * count is re-read under the lock and re-checked against the plan. The
       * cap therefore holds ABSOLUTELY at every size — what a race can cost is
       * a partial import, not an overshoot, and a partial import was already
       * possible the moment a mid-import batch could fail.
       *
       * The ids are minted before the transaction so a retry re-creates the
       * SAME documents rather than a second copy of the chunk.
       *
       * This is not AGL-2370's problem in miniature. There the whole bundle
       * must land or none of it, so chunking cannot be the unit and a lease is
       * needed; here rows are independent and "fewer rows than asked for" is a
       * reportable outcome.
       */
      const ids: string[] = []
      let refusedAt: string | null = null
      for (
        let start = 0;
        start < prepared.length && refusedAt === null;
        start += IMPORT_CHUNK
      ) {
        const chunk = prepared.slice(start, start + IMPORT_CHUNK)
        const chunkIds = chunk.map(() => createResourceUid())
        refusedAt = await firestore.runTransaction<string | null>(async (tx) => {
          const live = (await tx.get(recordsRef.count())).data().count
          const authoritative = checkQuota(
            org,
            'recordsPerDataset',
            live + chunk.length - 1,
          )
          if (!authoritative.allowed) {
            return overImportQuota(authoritative.limit, rows.length)
          }
          chunk.forEach((row, offset) => {
            tx.create(recordsRef.doc(chunkIds[offset]), {
              values: row.coerced,
              ...datasetIntegrityFields(model, row.coerced),
              order: live + offset,
              createdAt: Timestamp.now(),
              updatedAt: Timestamp.now(),
            })
          })
          return null
        })
        if (refusedAt === null) ids.push(...chunkIds)
      }
      /**
       * ONE announce for the whole import, after the loop (AGL-3113).
       *
       * Not per chunk and certainly not per row: a thousand rows arrive as one
       * import and make the same pages stale once, so the pages are worked out
       * once and dropped once. The refusal path announces too — rows that
       * landed before the quota bit are live records, and leaving them out of
       * the refresh would make a partial import look like no import at all.
       */
      if (ids.length) {
        await announceDatasetChange({ firestore, orgId, datasetId })
      }
      if (refusedAt !== null) {
        // What landed is reported alongside the refusal. Rows are independent,
        // so silently discarding the created ids would tell the caller nothing
        // was written while the dataset says otherwise.
        return Response.json(
          { error: refusedAt, ids, created: ids.length },
          { status: 403 },
        )
      }
      return Response.json({ ok: true, ids, created: ids.length }, { status: 200 })
    }

    return Response.json({ error: 'Unknown action' }, { status: 400 })
  } catch (error) {
    // A refused credential is a 401, not a fault of ours (AGL-1993); anything
    // else keeps the answer below.
    if (isRefusedIdToken(error)) {
      return Response.json({ error: 'Unauthenticated' }, { status: 401 })
    }
    console.error(error)
    return Response.json({ error: 'Dataset operation failed' }, { status: 500 })
  }
}
