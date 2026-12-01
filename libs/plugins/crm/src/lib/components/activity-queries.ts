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
'use client'

import * as Aglyn from '@aglyn/aglyn'
import type { AglynOrgBilling, CrmActivityRow } from '@aglyn/aglyn'
import {
  useFirestore,
  usePagedCollection,
  useScopeTokens,
  useUser,
} from '@aglyn/tenant-feature-instance'
import {
  collection,
  limit,
  orderBy,
  query,
  where,
  type QueryConstraint,
} from 'firebase/firestore'
import { useCallback, useMemo } from 'react'
import { crmVisibleToClause, useCrmScope } from '../hooks/use-crm-scope'

/** The org document as the shell passes it: partial, and possibly absent. */
export type CrmOrg = Partial<AglynOrgBilling> | null | undefined

/**
 * Which record an activity surface is about. Exactly one is set by a record
 * page; a feed across the CRM sets none. An entry can carry several links
 * (`model/crm-activity-link.ts`), and each timeline still lists by its own.
 */
export interface ActivityRecordLink {
  contactId?: string
  companyId?: string
  dealId?: string
  /** A lead's own log (AGL-2615) — see `CrmActivityLink.leadId`. */
  leadId?: string
}

/**
 * Everything an activity surface needs to know about WHERE it is reading
 * and writing (AGL-2600), resolved once from the two props the shell hands
 * every CRM page.
 *
 * Four surfaces read activities — a record card, a contact's timeline, the
 * recent feed and the dialog that writes them — and each of them would
 * otherwise resolve the same org, the same consent group and the same token
 * set from the same two inputs. Resolved here so that a surface cannot read
 * with one group and write with another, which is the shape of leak the
 * contacts list closed (a listener with no `where` at all).
 *
 * Pure of Firestore reads: the org document is the one the shell already
 * loaded, so the group and the tokens cost nothing, and the data scope is
 * the memoized `['orgs', orgId]` tuple every host-scoped card builds.
 */
export function useActivityScope(hostId: string | null, org: CrmOrg) {
  const firestore = useFirestore()
  /*
   * The controller this surface is showing — the sites declared to be one
   * sender, or this site alone — read from the org document the shell
   * passed, by the one hook every CRM surface resolves its scope through
   * (AGL-2614). The contacts list resolves its group the same way, so an
   * activity logged from a contact's page lands in the scope that contact
   * is read under. At the organization level (AGL-2630) there is no viewing
   * site: `consentGroup` and `readTokens` are `null` — the listener carries
   * no scope clause — and a new activity is stamped with the picked site's
   * tokens and provenance.
   */
  const {
    scope: dataScope,
    orgId,
    consentGroup,
    visibleTo: readTokens,
    createHostId,
    createTokens: writeTokens,
    createNeedsSite,
  } = useCrmScope({ hostId, org })
  return useMemo(
    () => ({
      firestore,
      dataScope,
      orgId,
      /** The site a NEW activity names as provenance — the mounted site, or the picked one. */
      hostId: createHostId,
      /**
       * The site the surface is MOUNTED under, or `null` at the organization
       * level — what a dialog reads to decide whether to ask which site.
       */
      mountedHostId: hostId,
      consentGroup,
      readTokens,
      writeTokens,
      /** Whether a new activity must name a site — see `useCrmScope`'s `createNeedsSite`. */
      needsSite: createNeedsSite,
      /** The org document, for the holder a contact is read through at the org level. */
      org: (org ?? null) as Record<string, unknown> | null,
    }),
    [
      firestore,
      dataScope,
      orgId,
      createHostId,
      hostId,
      consentGroup,
      readTokens,
      writeTokens,
      createNeedsSite,
      org,
    ],
  )
}

export type ActivityScope = ReturnType<typeof useActivityScope>

/**
 * Whether the signed-in user may EDIT or DELETE a given activity (AGL-2600).
 *
 * The author may, and so may an org-wide member — the person who administers
 * the org can correct or remove anything logged in it. Nobody else: a scoped
 * colleague may read a call log they did not write, and may not rewrite it.
 *
 * ⚠️ This is a UI verdict, not an enforced one. The Firestore rules on
 * `crmActivities` admit any member who may write scoped org data, and they
 * do not distinguish the author from anybody else — there is no `byUid`
 * clause in them. The controls are hidden here so that the console does not
 * offer a colleague's log for editing, and a caller who bypasses the console
 * is a caller the rules already admit. Tightening the rules to the author is
 * a decision about what the API permits, not something a card takes on its
 * own.
 *
 * `useScopeTokens` answers org-wide while it loads, so the verdict for a
 * NON-author waits for `loaded` — a scoped colleague must not see edit
 * controls flash on for one paint and then vanish.
 *
 * Called ONCE by the list that draws the rows, never by a row. The verdict
 * costs a read of the member document, and a hundred rows each asking would
 * be a hundred reads of one document on every mount — the shape of cost the
 * console pays nowhere else. `enabled` is for a surface that offers no
 * controls at all, the feed: `useScopeTokens` opens nothing for an undefined
 * org, so a disabled verdict reads nothing and answers no.
 */
export function useCanEditActivity(
  orgId: string | undefined,
  enabled = true,
) {
  const { data: user } = useUser()
  const uid = user?.uid
  const membership = useScopeTokens(enabled ? orgId : undefined)
  return useCallback(
    (activity: Pick<CrmActivityRow, 'byUid'>): boolean => {
      if (!enabled || !uid) return false
      if (activity.byUid === uid) return true
      return membership.loaded && membership.orgWide
    },
    [enabled, uid, membership.loaded, membership.orgWide],
  )
}

/**
 * A record's own rows and the calls it is one of the others on, as one list:
 * newest first, each entry once, and only the rows `readTokens` may see (the
 * second list was read without the `visibleTo` clause; see
 * `useActivityWindow`). `null` tokens is the organization level, which sees
 * all of them.
 */
export function mergeActivityWindows(
  own: readonly CrmActivityRow[],
  participating: readonly CrmActivityRow[],
  readTokens: readonly string[] | null,
): CrmActivityRow[] {
  if (!participating.length) return [...own]
  const visible = (row: CrmActivityRow) => {
    if (!readTokens) return true
    return (row.visibleTo ?? []).some((token) => readTokens.includes(token))
  }
  const byId = new Map<string, CrmActivityRow>()
  for (const row of own) byId.set(row.$id, row)
  for (const row of participating) if (!byId.has(row.$id) && visible(row)) byId.set(row.$id, row)
  const atOf = (row: CrmActivityRow) => (typeof row.atMs === 'number' ? row.atMs : 0)
  return [...byId.values()].sort((a, b) => atOf(b) - atOf(a))
}

/** How many rows a "show more" step adds, and how many the first paint reads. */
export const ACTIVITY_PAGE_SIZE = 100

/**
 * The activities filed against one record, or across the CRM, newest-first
 * and bounded (AGL-2600).
 *
 * The window is the query. `usePagedCollection` widens the listener by one
 * page each time the reader asks for more, so a record with three hundred
 * calls costs a hundred documents until somebody wants the next hundred —
 * and `hasMore` is a fact from the probe row, not a guess from the length.
 * The rows handed back are the WHOLE window so far, not the last page alone,
 * because a log reads as one list that grows at the bottom rather than as
 * numbered pages.
 *
 * Filtered by `array-contains-any` over the reader's tokens, which is the
 * predicate the rules evaluate with `hasAny`: a filtered query is provable
 * per document, and an unfiltered one is refused outright rather than
 * quietly returning everything. The record filter is one equality on top of
 * it — the four indexes `(visibleTo, contactId|companyId|dealId|leadId, atMs
 * DESC)` exist for exactly these queries, and `(visibleTo, atMs DESC)` for the
 * feed that names no record.
 *
 * Each record filter is indexed twice. An organization-level reader has no
 * tokens, so `crmVisibleToClause` contributes no constraint and the query
 * arrives as `(<record>, atMs DESC)` with the array field gone — a different
 * index, not a prefix of the one above it. Adding a record kind here means
 * adding BOTH halves; one of them alone leaves the other audience unserved.
 *
 * These are all DESCENDING because this window asks for `desc` outright. A
 * read over the same rows that names no order is not served by them: Firestore
 * orders such a query by its range field ascending, and an index serves one
 * direction or its exact reverse. That is why the report counts carry their
 * own ascending indexes rather than borrowing these.
 */
export function useActivityWindow(
  scope: ActivityScope,
  link: ActivityRecordLink,
  pageSize: number = ACTIVITY_PAGE_SIZE,
) {
  const { firestore, dataScope, readTokens } = scope
  const { contactId, companyId, dealId, leadId } = link
  const paged = usePagedCollection<CrmActivityRow>(
    (pageLimit) => {
      if (!dataScope) return null
      const record: QueryConstraint[] = contactId
        ? [where('contactId', '==', contactId)]
        : companyId
          ? [where('companyId', '==', companyId)]
          : dealId
            ? [where('dealId', '==', dealId)]
            : leadId
              ? [where('leadId', '==', leadId)]
              : []
      return query(
        collection(
          firestore,
          dataScope[0],
          dataScope[1],
          Aglyn.CRM_COLLECTIONS.activities,
        ),
        ...crmVisibleToClause(readTokens),
        ...record,
        orderBy('atMs', 'desc'),
        limit(pageLimit),
      )
    },
    [firestore, dataScope, readTokens, contactId, companyId, dealId, leadId],
    { idField: '$id', pageSize },
  )
  /*
   * EVERYONE ELSE ON A CALL (AGL-4258). A contact's timeline also lists the calls and
   * meetings that name them among `participantIds`, the ones whose **Name**
   * is somebody else. That listener cannot carry the `visibleTo` clause:
   * Firestore takes one array filter per query, and both are arrays. So it
   * opens only for a reader the rules admit without the clause, an org-wide
   * member, and a site's view keeps to that site's tokens by filtering the
   * rows here, the same predicate the clause states. A member scoped to some
   * sites still sees the call on its Name's timeline, the company's and the
   * deal's. Indexed by `(participantIds CONTAINS, atMs DESC)`.
   */
  const membership = useScopeTokens(contactId ? scope.orgId : undefined)
  const participantsReadable = Boolean(contactId) && membership.loaded && membership.orgWide
  const participating = usePagedCollection<CrmActivityRow>(
    (pageLimit) => {
      if (!dataScope || !contactId || !participantsReadable) return null
      return query(
        collection(firestore, dataScope[0], dataScope[1], Aglyn.CRM_COLLECTIONS.activities),
        where('participantIds', 'array-contains', contactId),
        orderBy('atMs', 'desc'),
        limit(pageLimit),
      )
    },
    [firestore, dataScope, contactId, participantsReadable],
    { idField: '$id', pageSize },
  )
  const windowSize = paged.pageSize * (paged.page + 1)
  // The probe row is the one past the window; it says "more exists" and is
  // never shown.
  const rows = useMemo(
    () =>
      mergeActivityWindows(
        paged.data ?? [],
        participantsReadable ? (participating.data ?? []) : [],
        readTokens,
      ).slice(0, windowSize),
    [paged.data, participating.data, participantsReadable, readTokens, windowSize],
  )
  const showMore = useCallback(() => {
    paged.setPage(paged.page + 1)
    participating.setPage(participating.page + 1)
  }, [paged, participating])
  return {
    rows,
    hasMore: paged.hasMore || (participantsReadable && participating.hasMore),
    showMore,
    status: paged.status,
    /** Whether the listener has a scope to read at all. */
    ready: Boolean(dataScope),
  }
}
