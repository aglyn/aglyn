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

import { SAMPLE_DATA_NOTE, isSampleRecord } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { BlockedControl } from '@aglyn/shared-ui-jsx/components/blocked-control.component'
import { MARKETING_CAMPAIGNS_REFUSAL } from '../model/marketing-permissions'
import { useCampaignListAccess } from './use-campaign-containers-blocked'
import { buildRoute, createResourceUid, pluginDocsHelp, Route } from '@aglyn/aglyn'
/*
 * The MODULE, not the barrel, for the two PURE helpers — a spec that mocks
 * `@aglyn/tenant-feature-instance` wholesale to stage its Firestore hooks
 * would otherwise lose them, and neither is a hook.
 */
import {
  ceilingedWindow,
  collectionCeiling,
} from '@aglyn/tenant-feature-instance/hooks/host-collection-queries'
import { useListQuery } from '@aglyn/tenant-feature-instance/hooks/use-list-query'
import { mdiDeleteOutline, mdiPageNextOutline } from '@aglyn/shared-data-mdi'
import {
  AppLink,
  CardDisplay,
  MdiIcon,
  useConfirmationContext,
} from '@aglyn/shared-ui-jsx'
import ListFilterChips from '@aglyn/shared-ui-jsx/components/list-filter-chips.component'
import { ListPagination } from '@aglyn/shared-ui-jsx/components/list-pagination.component'
import ListQueryNotices, {
  listQueryRefusals,
} from '@aglyn/shared-ui-jsx/components/list-query-notices.component'
import {
  ListRowActions,
  ListTable,
  listActionsColumn,
} from '@aglyn/shared-ui-jsx/components/list-table.component'
import { hiddenFilterVisibility } from '@aglyn/shared-ui-jsx/const/list-filter'
import {
  type ListFilterClause,
  listFilterGridColumns,
} from '@aglyn/shared-ui-jsx/const/list-grid-filter'
import { useListGridFilter } from '@aglyn/shared-ui-jsx/hooks/use-list-grid-filter'
import { useListColumnSort } from '@aglyn/shared-ui-jsx/hooks/use-list-column-sort'
import type { ListQuerySort } from '@aglyn/shared-ui-jsx/const/list-query-plan'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import {
  Alert,
  Button,
  Chip,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material'
import { collection, limit, query, setDoc, where } from 'firebase/firestore'
import { useCallback, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  useConsoleHostRoute,
  useFirestore,
  useFirestoreCollection,
  useUser,
} from '@aglyn/tenant-feature-instance'
import {
  campaignAllExceptLabel,
  campaignListRows,
  campaignSharingWrite,
  campaignSiteIds,
  campaignSiteVisibleTo,
  type CampaignAggregate,
  type CampaignListRow,
  type CampaignSend,
  type EmailCampaign,
} from '../model/campaign-container'
import { CreateArtifactDrawer } from '@aglyn/shared-ui-jsx-forms'
import {
  CAMPAIGN_SITE_SEARCH_NOTICE,
  SINGLE_SENDS_BASE,
  campaignContainerSearchFields,
  campaignContainersListQuery,
  campaignContainersScope,
  campaignSendsScope,
  campaignSingleSendsListQuery,
  campaignSiteSearchClause,
} from '../model/campaign-list-query'
import {
  campaignContainerDoc,
  campaignContainersCollection,
  campaignSendsCollection,
} from './campaign-queries'
import {
  orgSiteName,
  orgSiteOptions,
  topicCatalogHostId,
  useMarketingOrgId,
  useMarketingOrgMount,
  type MarketingOrgMount,
} from './marketing-org-mount'
import { useCampaignManageApi } from './use-campaign-send-api'
import { CAMPAIGN_SHARING_FIELD, CampaignSharingFormField } from './campaign-sharing-form-field'
import type { ScopeSharingChoice } from '@aglyn/aglyn/app-utils/scope-tokens'
import { HostCampaignsZone } from './campaign-list-zones'
import { useCampaignTopicOptions } from './use-campaign-topic-options'

/**
 * How many emails one read of a page's campaigns covers, for their figures.
 *
 * A ceiling on the ROLLUP read, not on the list: the list is paged by its
 * own query, and this reads the emails of the campaigns on the page on
 * screen, thirty campaigns to a read (`in` takes thirty ids), so the largest
 * page is two reads of this many. Past it, the figures say so.
 */
const ROLLUP_CEILING = 50

/** Firestore's cap on an `in` clause's values. */
const IN_LIMIT = 30

/** Which kind of row the table shows: the two are separate queries. */
type CampaignListKind = 'campaign' | 'single'

const formatDay = (ms: number | null): string =>
  ms === null ? '' : new Date(ms).toLocaleDateString()

/** A rolled-up figure, or an em dash where nothing recorded one. */
const figure = (value: CampaignAggregate): string =>
  value.value === null ? '—' : value.value.toLocaleString()

/*
 * EVERY HEADER SORTS (AGL-3680). A campaign's name and a single send's
 * subject order the kind's query (`declaration.sorts`); what a row is drawn
 * from — its sites, its window, its lists, and its figures (a campaign's
 * summed from its emails for the page, a send's counters absent until
 * something is counted) — sorts the page.
 */
const CAMPAIGN_PAGE_SORT_HEADERS = {
  sitesLabel: 'Sites',
  windowState: 'Window',
  listIds: 'Lists',
  emails: 'Emails',
  sent: 'Mail sent',
  opens: 'Mail opens',
  clicks: 'Mail clicks',
}

const WINDOW_LABEL: Record<CampaignListRow['windowState'], string> = {
  undated: 'No dates',
  upcoming: 'Upcoming',
  running: 'Running',
  ended: 'Ended',
}

/*
 * What the campaigns grid's Filters panel offers, each clause and the search
 * on the list's Firestore query (AGL-3321, `campaignContainersListQuery` and
 * `campaignSingleSendsListQuery`). The Window column is derived from a
 * campaign's dates against the clock, which no query can ask, so it is not
 * offered; the one date range is Created, the list's own order.
 */
const CAMPAIGN_FILTER_HEADERS: Record<CampaignListKind, Readonly<Record<string, string>>> = {
  campaign: {
    name: 'Campaign',
    listIds: 'Lists',
    sitesLabel: 'Sites',
    createdAtMs: 'Created',
  },
  // A single send has no container; its `name` field filters by the subject.
  single: {
    name: 'Subject',
    sitesLabel: 'Sites',
    createdAtMs: 'Created',
  },
}
const NO_CLAUSES: Record<CampaignListKind, ListFilterClause[]> = {
  campaign: [],
  single: [],
}

/**
 * THE CAMPAIGNS LIST.
 *
 * A campaign is a container — a name, a window, the lists it is aimed at, and
 * the emails sent inside it — so this is a table of campaigns and not of
 * messages. Composing is not here: a message belongs to a campaign, and the
 * campaign's own page is where one is written.
 *
 * The rows come from two collections. `emailCampaigns` holds the
 * containers. `campaigns` holds every send, including thousands written
 * before containers existed; those carry no container (`emailCampaignId`
 * null), and `campaignListRows` presents each as a campaign of one rather
 * than dropping it. The two are two queries, so the table lists one kind at a
 * time — Campaigns or Single sends — each paged by its own query (AGL-3321).
 * No send is re-filed, so no unsubscribe link and no pasted report URL stops
 * resolving.
 *
 * ## At two levels
 *
 * Both collections are the organization's. Under a site the card lists the
 * campaigns PLACED on that site and the sends sent AS it (see
 * `campaign-queries.ts` for why those filters are what make the read legal);
 * on the org hub, with `hostId` null, it lists every campaign with the sites
 * each one is placed on, and a new campaign is placed where its creator says.
 */
export function HostCampaignsCard(props: {
  /** The site, or `null` on the org Marketing hub. */
  hostId: string | null
  /**
   * The marketing hub URL, when the caller already has it.
   *
   * Resolved from the host route when it does not: the inbox console page
   * embeds this card on a tab of its own, and its `basePath` names the INBOX
   * hub. Deriving one hub's URL from another's by string surgery is the kind
   * of link that breaks silently when a surface moves.
   */
  basePath?: string
}) {
  const { hostId, basePath } = props
  const firestore = useFirestore()
  const router = useRouter()
  const { orgSlug, subdomain } = useConsoleHostRoute(hostId)
  const hubPath =
    basePath ??
    (orgSlug && subdomain
      ? buildRoute(Route.HOST_PLUGIN, {
          orgSlug,
          host: subdomain,
          pluginSlug: 'marketing',
        })
      : null)
  const { data: user } = useUser()
  const { enqueueSnackbar } = useSnackbar()
  const { confirm } = useConfirmationContext()
  const orgMount = useMarketingOrgMount()
  const { orgId } = useMarketingOrgId(hostId)
  // "Run email campaigns" (AGL-4047): the container's create is client-direct,
  // so the rule asks it, and the button says so before the save does. Created
  // here it is placed on this site, so the site's verdict counts. A row's Delete
  // answers the manage route, which the same hook reads.
  const {
    createBlocked: containersBlocked,
    deleteBlocked,
    deleteReachRefusal,
  } = useCampaignListAccess(orgId, hostId)
  // A container is the org's, so deleting one from the org hub names the org.
  const manageApi = useCampaignManageApi(hostId, orgId)

  /*==========================================
   * TWO KINDS OF ROW, EACH ITS OWN QUERY (AGL-3321).
   *
   * A campaign is a CONTAINER (`emailCampaigns`); a single send is an email
   * filed under none (`campaigns` where `emailCampaignId == null`). The two
   * live in different collections, and one Firestore query reads one
   * collection — so a table that merged them could page neither, and every
   * filter would be matched over whatever window of each it happened to
   * hold. The toggle above the table picks the kind, and the table shows a
   * page of that kind's query: newest first on `createdAtMs`, every clause
   * and the search word on the query, paged by it. Same table, same
   * columns; a single send still reads as a campaign of one.
   *
   * Each kind keeps its own clauses (their Sites values differ: a campaign
   * is asked by scope token, a send by the site it was sent as); the search
   * words are the reader's and carry across.
   *=========================================*/
  const [kind, setKind] = useState<CampaignListKind>('campaign')
  // The header order asked of the kind on screen; a new kind starts unsorted.
  const [askedSort, setAskedSort] = useState<ListQuerySort | null>(null)
  const [clausesByKind, setClausesByKind] = useState(NO_CLAUSES)
  const [searchWords, setSearchWords] = useState<string[]>([])
  const setKindClauses = useCallback(
    (next: ListFilterClause[]) =>
      setClausesByKind((current) => ({ ...current, [kind]: next })),
    [kind],
  )
  const gridFilter = useListGridFilter({
    clauses: clausesByKind[kind],
    onChange: setKindClauses,
    selectFields: ['listIds', 'sitesLabel'],
    search: { words: searchWords, onChange: setSearchWords },
  })
  const containerDeclaration = campaignContainersListQuery(!hostId)
  const singleDeclaration = campaignSingleSendsListQuery(!hostId)
  const declaration = kind === 'campaign' ? containerDeclaration : singleDeclaration
  const filterHeaders = CAMPAIGN_FILTER_HEADERS[kind]
  /*
   * A site's campaigns are searched by the START of the name: a range beside
   * the site's scope clause, the one array clause the rules can prove for a
   * site collaborator (see `campaign-list-query.ts`). The org hub keeps the
   * word search.
   */
  const siteSearch =
    hostId && kind === 'campaign' ? campaignSiteSearchClause(gridFilter.searchWords) : null
  const containerPage = useListQuery<any>({
    collection:
      kind === 'campaign' ? campaignContainersCollection(firestore, orgId) : null,
    declaration: containerDeclaration,
    request: {
      clauses:
        kind === 'campaign'
          ? siteSearch
            ? [siteSearch, ...gridFilter.clauses]
            : gridFilter.clauses
          : [],
      search: hostId ? [] : gridFilter.searchWords,
      base: campaignContainersScope(hostId),
      sort: kind === 'campaign' ? askedSort : null,
    },
    deps: [firestore, orgId, hostId, kind],
    idField: '$id',
  })
  const singlePage = useListQuery<any>({
    collection: kind === 'single' ? campaignSendsCollection(firestore, orgId) : null,
    declaration: singleDeclaration,
    request: {
      clauses: kind === 'single' ? gridFilter.clauses : [],
      search: gridFilter.searchWords,
      base: [SINGLE_SENDS_BASE, ...campaignSendsScope(hostId)],
      sort: kind === 'single' ? askedSort : null,
    },
    deps: [firestore, orgId, hostId, kind],
    idField: '$id',
  })
  const page = kind === 'campaign' ? containerPage : singlePage
  const filtering =
    gridFilter.clauses.length > 0 ||
    gridFilter.searchWords.some((word) => word.trim())

  /*
   * THE FIGURES OF THE CAMPAIGNS ON THE PAGE ON SCREEN.
   *
   * A container stores no counters; its row sums the emails filed under it.
   * Those are read for the page's campaigns only — `emailCampaignId in` the
   * ids on screen, thirty to a read, and under a site the ones sent as it —
   * and never used to filter: the page is already the query's answer. Past
   * `ROLLUP_CEILING` emails a read stops, and the table says the figures
   * are partial.
   */
  const pageIds = useMemo(
    () =>
      kind === 'campaign'
        ? containerPage.rows.map((row: any) => String(row.$id))
        : [],
    [kind, containerPage.rows],
  )
  const rollupRead = (ids: string[]) => () => {
    const sends = campaignSendsCollection(firestore, orgId)
    if (!sends || !ids.length) return null
    return collectionCeiling(
      query(
        sends,
        where('emailCampaignId', 'in', ids),
        ...(hostId ? [where('hostId', '==', hostId)] : []),
      ),
      ROLLUP_CEILING,
    )
  }
  const firstIds = pageIds.slice(0, IN_LIMIT)
  const restIds = pageIds.slice(IN_LIMIT, IN_LIMIT * 2)
  const { data: firstSendDocs } = useFirestoreCollection<any>(
    rollupRead(firstIds),
    [firestore, orgId, hostId, firstIds.join(',')],
    { idField: '$id' },
  )
  const { data: restSendDocs } = useFirestoreCollection<any>(
    rollupRead(restIds),
    [firestore, orgId, hostId, restIds.join(',')],
    { idField: '$id' },
  )
  const firstSends = ceilingedWindow<any>(firstSendDocs, ROLLUP_CEILING)
  const restSends = ceilingedWindow<any>(restSendDocs, ROLLUP_CEILING)
  const rollupTruncated = firstSends.truncated || restSends.truncated

  // Org email lists, so a row can name what it is aimed at rather than
  // showing ids.
  const { data: listDocs } = useFirestoreCollection<any>(
    () =>
      orgId
        ? query(collection(firestore, 'orgs', orgId, 'lists'), limit(50))
        : null,
    [firestore, orgId],
    { idField: '$id' },
  )
  const [createOpen, setCreateOpen] = useState(false)
  /*
   * The org's topic catalog, read only while the CREATE DRAWER is open.
   *
   * It fills one picker in that drawer and is drawn nowhere in the table, so
   * a reader who came to look at their campaigns must not pay for it — the
   * same rule the emails list already applies to the campaigns it offers its
   * own drawer, and the one the audiences section applies to a list's
   * members. It is the largest read on this section at 200 documents, and it
   * is the only one nothing on screen needs.
   */
  const { topics, source: topicSource } = useCampaignTopicOptions(
    topicCatalogHostId(hostId, orgMount),
    { enabled: createOpen },
  )
  const topicOptions = useMemo(
    () =>
      topics.map((topic) => ({
        value: topic.id,
        label: topic.name,
      })),
    [topics],
  )

  const listNames = useMemo(() => {
    const names = new Map<string, string>()
    for (const list of listDocs ?? []) {
      names.set(String(list.$id), String(list.name ?? list.$id))
    }
    return names
  }, [listDocs])

  const listOptions = useMemo(
    () =>
      (listDocs ?? []).map((list: any) => ({
        value: String(list.$id),
        label: String(list.name ?? list.$id),
      })),
    [listDocs],
  )

  /*
   * The page's rows, in the QUERY's order. `campaignListRows` builds each
   * row — a container with its emails summed, or a single send as a
   * campaign of one — and sorts by date, which is not this list's order, so
   * the page is put back in the order the query returned it.
   */
  const rows = useMemo(() => {
    const read = page.rows as any[]
    const order = new Map(read.map((row, at) => [String(row.$id), at]))
    const built =
      kind === 'campaign'
        ? campaignListRows(
            read as EmailCampaign[],
            [...firstSends.rows, ...restSends.rows] as CampaignSend[],
            Date.now(),
          )
        : campaignListRows([], read as CampaignSend[], Date.now())
    const byId = new Map(read.map((row) => [String(row.$id), row]))
    return built
      .filter((row) => order.has(row.id))
      .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
      .map((row) => ({
        ...row,
        $id: row.id,
        sitesLabel: orgMount
          ? campaignSitesLabel(orgMount, row, byId.get(row.id))
          : '',
        /*
         * Why the site's own door would refuse this row's delete past the
         * key: a campaign on other sites too, or shared with all sites except
         * some, asks for access to every site (AGL-4047). Read off the row
         * already loaded, so it costs nothing.
         */
        deleteReach: row.legacy ? null : deleteReachRefusal(byId.get(row.id)),
        sample: isSampleRecord(byId.get(row.id) as { sample?: unknown } | undefined),
      }))
  }, [kind, page.rows, firstSends.rows, restSends.rows, orgMount, deleteReachRefusal])

  const pageSorts = useMemo(
    () => ({
      sitesLabel: (row: any) => row.sitesLabel || null,
      windowState: (row: any) => row.startAtMs ?? row.endAtMs ?? null,
      listIds: (row: any) =>
        (row.listIds as string[]).map((id) => listNames.get(id) ?? id).join(', ') || null,
      emails: (row: any) => row.rollup.sends,
      sent: (row: any) => row.rollup.sent.value,
      opens: (row: any) => row.rollup.opens.value,
      clicks: (row: any) => row.rollup.clicks.value,
    }),
    [listNames],
  )
  const columnSort = useListColumnSort<any>({
    sorts: declaration.sorts,
    sort: askedSort,
    onSortChange: setAskedSort,
    orderBy: page.plan.orderBy,
    rows,
    pageSorts,
    headers: CAMPAIGN_PAGE_SORT_HEADERS,
  })

  /*
   * The choices the picked fields offer. A campaign's Sites are asked by
   * scope token — `org` is placed on every site — and a single send's by
   * the site it was sent as.
   */
  const filterOptions = useMemo(() => {
    if (!orgMount) return {}
    const sites = orgSiteOptions(orgMount)
    return kind === 'campaign'
      ? {
          listIds: listOptions,
          sitesLabel: [
            { value: 'org', label: 'Every site' },
            ...sites.map((site) => ({
              value: `host:${site.value}`,
              label: site.label,
            })),
          ],
        }
      : { sitesLabel: sites }
  }, [kind, listOptions, orgMount])

  const [createError, setCreateError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  /** The campaign a delete is in flight for, so its row menu can say so. */
  const [deletingId, setDeletingId] = useState('')

  const openCampaign = useCallback(
    (id: string) => {
      if (hubPath) void router.push(`${hubPath}/campaigns/${id}`)
    },
    [hubPath, router],
  )

  const handleCreate = useCallback(
    async (values: Record<string, any>) => {
      if (creating) return
      /*
       * `displayName` is the shared drawer's own field, and every artifact
       * create in the console collects a name under that key. The campaign
       * stores it as `name` — the container has one name and no second
       * internal label — so the mapping happens here rather than by giving
       * this one drawer a field the others do not have.
       */
      const name = String(values.displayName ?? '').trim()
      if (!name) return
      const startAtMs = values.startAt ? Date.parse(String(values.startAt)) : null
      const endAtMs = values.endAt ? Date.parse(String(values.endAt)) : null
      // Refused here rather than stored and rendered as a campaign that ends
      // before it starts, which no window state describes.
      if (startAtMs !== null && endAtMs !== null && endAtMs < startAtMs) {
        return setCreateError('The end date is before the start date')
      }
      /*
       * Held until the org is known. A container has one home, and a write
       * that raced the site's org lookup would have nowhere to go.
       */
      if (!orgId) {
        return setCreateError('This workspace is still loading — try again')
      }
      /*
       * Where it is placed. From a site's hub, that site — the creator is
       * standing on it, and a campaign that appeared on every sibling site
       * would be a decision nobody made. From the org hub, who it is shared
       * with, as the sharing field chose (AGL-4047): a choice that cannot be
       * stored is refused with the reason, never cut short — more than thirty
       * chosen sites used to keep the first thirty and say nothing.
       *
       * "All sites except…" is created on the sites it reaches today and then
       * marked by the manage route, the one writer of the marker: the rules
       * refuse it on a client create. Until the route answers it is exactly
       * a campaign on those sites, never on a site that was left out.
       *
       * A refused choice is handed back to the sharing field, which says why
       * beside itself and stops once the choice changes; the drawer keeps
       * exactly what was chosen (production check 11/10).
       */
      const sharing = hostId
        ? null
        : ((values.sharing as ScopeSharingChoice | undefined) ?? { mode: 'all' as const })
      const orgHostIds = (orgMount?.hosts ?? []).map((site) => site.id)
      const placed = sharing ? campaignSharingWrite(sharing, orgHostIds) : null
      if (sharing && sharing.mode !== 'all' && !orgMount?.hostsReady) {
        setCreateError(null)
        return { sharing: 'This workspace’s sites are still loading — try again' }
      }
      if (placed && !placed.fields) {
        setCreateError(null)
        return { sharing: placed.problem }
      }
      const visibleTo = hostId
        ? campaignSiteVisibleTo(hostId)
        : (placed?.fields?.visibleTo ?? [])
      setCreating(true)
      setCreateError(null)
      const id = createResourceUid()
      try {
        await setDoc(campaignContainerDoc(firestore, orgId, id), {
          name,
          // What the list's search reads (AGL-3321), from the name.
          ...campaignContainerSearchFields(name),
          ...(Number.isFinite(startAtMs) && startAtMs !== null
            ? { startAtMs }
            : {}),
          ...(Number.isFinite(endAtMs) && endAtMs !== null ? { endAtMs } : {}),
          listIds: Array.isArray(values.listIds)
            ? values.listIds.map(String)
            : [],
          ...(values.topicId ? { topicId: String(values.topicId) } : {}),
          visibleTo,
          createdAtMs: Date.now(),
          createdBy: String((user as any)?.uid ?? ''),
        })
        if (sharing?.mode === 'allExcept') {
          // The campaign exists either way, so a refusal here is said, never
          // reported as a create that failed.
          const refusal = await manageApi({
            action: 'setSharing',
            campaignId: id,
            choice: sharing,
          })
            .then(({ response, payload }) =>
              response.ok ? null : String(payload?.error ?? 'the sharing was refused'),
            )
            .catch(() => 'the sharing could not be saved')
          if (refusal) {
            enqueueSnackbar(
              'The campaign was created on the sites it reaches today, but a ' +
                `new site will not get it: ${refusal}`,
              { variant: 'warning', allowDuplicate: true },
            )
          }
        }
        setCreateOpen(false)
        openCampaign(id)
      } catch (error) {
        console.error(error)
        setCreateError('The campaign could not be created')
        enqueueSnackbar('Could not create the campaign', {
          variant: 'error',
          allowDuplicate: true,
        })
      } finally {
        setCreating(false)
      }
    },
    [creating, firestore, hostId, orgId, orgMount, user, enqueueSnackbar, manageApi, openCampaign],
  )

  const campaignHref = useCallback(
    (id: string) => (hubPath ? `${hubPath}/campaigns/${id}` : null),
    [hubPath],
  )

  /*==========================================
   * DELETING A CAMPAIGN FROM ITS ROW.
   *
   * The container goes and its emails stay — the route detaches them first,
   * so each one keeps its id, its report and its unsubscribe links, and
   * reappears in this very table as a "Single send". That is not a
   * convenience: a send id is inside the HMAC of every unsubscribe footer
   * already delivered, so a delete that took the sends with it would break
   * opt-outs that must go on working.
   *
   * The confirmation names the count and says what the delete does NOT do.
   * Deleting a campaign cancels nothing — a scheduled email inside it still
   * goes out — and a merchant who reads the button as "stop this campaign"
   * has to be told before they press it.
   *
   * EDITING is deliberately not offered here. A record is edited on its own
   * page in this console; the campaign's page carries the edit drawer, and
   * this row's first entry is the way to it.
   *=========================================*/
  const handleDelete = useCallback(
    async (row: CampaignListRow) => {
      if (deletingId) return
      const emails = row.sends.length
      /*
       * Emails with mail still to go: waiting for their time, AND part way
       * through an audience larger than one batch. Counting only `scheduled`
       * would miss the case that needs the warning most — an email delivering
       * right now is stored as `scheduled` too, and `rollup.scheduled` is the
       * narrower reading that leaves it out.
       */
      const unfinished = row.rollup.scheduled + row.rollup.sending
      const agreed = await confirm({
        title: `Delete ${row.name}?`,
        description:
          (emails
            ? `The ${emails.toLocaleString()} ` +
              `${emails === 1 ? 'email' : 'emails'} in it are kept — each ` +
              'keeps its own report and its unsubscribe links, and they stay ' +
              'in this list as single sends. '
            : 'It holds no emails. ') +
          (unfinished
            ? `${unfinished.toLocaleString()} of them ${
                unfinished === 1 ? 'is' : 'are'
              } still going out or still due, and deleting the campaign does ` +
              'not stop that — the sender picks each one up from its own ' +
              'record. Stop a send from its own page. '
            : '') +
          'Any pages, forms and contacts assigned to it come out of it and ' +
          'are otherwise untouched. Only the campaign itself goes.',
        confirmationText: 'Delete campaign',
      })
        .then(() => true)
        .catch(() => false)
      if (!agreed) return
      setDeletingId(row.id)
      try {
        const { response, payload } = await manageApi({
          action: 'deleteCampaign',
          campaignId: row.id,
        })
        if (!response.ok) {
          return void enqueueSnackbar(
            payload?.error ?? 'The campaign could not be deleted',
            { variant: 'warning', allowDuplicate: true },
          )
        }
        enqueueSnackbar('Campaign deleted', {
          variant: 'success',
          persist: false,
        })
      } catch (error) {
        console.error(error)
        enqueueSnackbar('The campaign could not be deleted', {
          variant: 'error',
          allowDuplicate: true,
        })
      } finally {
        setDeletingId('')
      }
    },
    [confirm, deletingId, enqueueSnackbar, manageApi],
  )

  const columns = useMemo(
    () => [
      {
        field: 'name',
        headerName: filterHeaders.name,
        flex: 1,
        minWidth: 180,
        renderCell: ({ row }: any) => (
          <Stack
            direction="row"
            spacing={1}
            /*
              `minWidth: 0` on the row AND on the name: a flex child will not
              shrink below its content without it, so the chip beside it is
              what gets clipped instead of the name being ellipsed.
             */
            sx={{ alignItems: 'center', minWidth: 0, width: 1 }}
          >
            {/*
              The name is a real anchor as well as the row being clickable, so
              a campaign can be middle-clicked into a tab or copied out of the
              context menu — affordances a row handler cannot offer. The grid's
              own row click fires too, so the link stops the event rather than
              pushing the same route twice.
             */}
            {campaignHref(row.id) ? (
              <AppLink
                href={campaignHref(row.id) as string}
                onClick={(event: { stopPropagation: () => void }) =>
                  event.stopPropagation()
                }
                style={{ minWidth: 0 }}
              >
                <Typography variant="body2" noWrap>
                  {row.name}
                </Typography>
              </AppLink>
            ) : (
              <Typography variant="body2" noWrap sx={{ minWidth: 0 }}>
                {row.name}
              </Typography>
            )}
            {row.legacy ? (
              <Chip
                size="small"
                variant="outlined"
                label="Single send"
                // A label that reads "Single sen" is worse than a shorter name.
                sx={{ flexShrink: 0 }}
                title={
                  'Sent before campaigns grouped their emails. Its report ' +
                  'and its unsubscribe links are unchanged.'
                }
              />
            ) : null}
            {/* A new site's sample (AGL-4285). */}
            {isSampleRecord(row) ? (
              <Tooltip title={SAMPLE_DATA_NOTE}>
                <Chip label="Sample" size="small" color="info" variant="outlined" sx={{ flexShrink: 0 }} />
              </Tooltip>
            ) : null}
          </Stack>
        ),
      },
      /*
        WHERE IT IS PLACED, on the org hub only. Under a site every row is on
        that site by construction, so the column would say one thing thirty
        times.
       */
      ...(orgMount
        ? [
            {
              field: 'sitesLabel',
              headerName: 'Sites',
              width: 170,
              sortable: false,
              renderCell: ({ row }: any) => (
                <Typography variant="body2" noWrap>
                  {row.sitesLabel}
                </Typography>
              ),
            },
          ]
        : []),
      {
        field: 'windowState',
        headerName: 'Window',
        width: 170,
        renderCell: ({ row }: any) => {
          const start = formatDay(row.startAtMs)
          const end = formatDay(row.endAtMs)
          const range =
            start && end && start !== end
              ? `${start} – ${end}`
              : start || end || ''
          return (
            <Stack sx={{ minWidth: 0 }}>
              <Typography variant="body2" noWrap>
                {WINDOW_LABEL[row.windowState as CampaignListRow['windowState']]}
              </Typography>
              {range ? (
                <Typography variant="caption" color="text.secondary" noWrap>
                  {range}
                </Typography>
              ) : null}
            </Stack>
          )
        },
      },
      {
        field: 'listIds',
        headerName: 'Lists',
        width: 140,
        sortable: false,
        renderCell: ({ row }: any) => (
          <Typography variant="body2" noWrap>
            {row.listIds.length
              ? row.listIds
                  .map((id: string) => listNames.get(id) ?? id)
                  .join(', ')
              : '—'}
          </Typography>
        ),
      },
      /*
        THE FOUR COUNTS, RIGHT-ALIGNED HEAD AND BODY.
        A figure is read by its last digit, so a column of them lines up on
        the right or it does not line up at all. `headerAlign` has to be said
        as well as `align`: a grid column defaults its header to the column
        type's alignment rather than to the cell's, which is how these came to
        sit with left headers over figures nobody could compare down the page.

        EVERY ONE OF THEM MEASURES THE MAIL, and the headings say so. What a
        campaign CAUSED — the submissions, leads, contacts and bookings
        credited to it — is not a column here, because there is no figure to
        read: a container has no conversion counter of its own, so a column
        would be an aggregation per row for a campaign and a subcollection
        document per row for a single send, on a list that costs two queries
        however many campaigns it holds. Headings that named the campaign over
        figures that all described its mail were the cheaper mistake, so the
        headings name the mail and the note under the table says where the
        outcome figures are.
       */
      {
        field: 'emails',
        headerName: 'Emails',
        width: 128,
        align: 'right',
        headerAlign: 'right',
        /*
          THE COUNT, AND WHAT IS STILL HAPPENING TO IT.

          `sending` is called out apart from `scheduled` because the two are
          opposite readings of the same stored status: an email delivering an
          audience larger than one batch sits as `scheduled` between runs, and
          rolling it in with the ones that have mailed nobody reports a
          campaign that is half delivered as a campaign that has not started.

          The note sits UNDER the figure rather than beside it — the column
          would otherwise have to be wide enough for the longest sentence, and
          the figure is what the column is read for.
         */
        renderCell: ({ row }: any) => {
          const { sends, sending, scheduled } = row.rollup
          const note = [
            sending ? `${sending} sending` : '',
            scheduled ? `${scheduled} scheduled` : '',
          ]
            .filter(Boolean)
            .join(', ')
          return (
            <Stack sx={{ alignItems: 'flex-end', minWidth: 0, width: 1 }}>
              <Typography variant="body2">{String(sends)}</Typography>
              {note ? (
                <Typography variant="caption" color="text.secondary" noWrap>
                  {note}
                </Typography>
              ) : null}
            </Stack>
          )
        },
      },
      {
        field: 'sent',
        headerName: 'Mail sent',
        width: 112,
        align: 'right',
        headerAlign: 'right',
        renderCell: ({ row }: any) => (
          <Typography variant="body2">{figure(row.rollup.sent)}</Typography>
        ),
      },
      {
        field: 'opens',
        headerName: 'Mail opens',
        width: 112,
        align: 'right',
        headerAlign: 'right',
        renderCell: ({ row }: any) => (
          <Typography variant="body2">{figure(row.rollup.opens)}</Typography>
        ),
      },
      {
        field: 'clicks',
        headerName: 'Mail clicks',
        width: 112,
        align: 'right',
        headerAlign: 'right',
        renderCell: ({ row }: any) => (
          <Typography variant="body2">{figure(row.rollup.clicks)}</Typography>
        ),
      },
      /*
        THE TRAILING CLUSTER, through the grid's own actions column.
        `listActionsColumn` is what every other grid list in the console
        renders, so the reader cannot tell which family of table they are
        standing in — the hand-rolled tables on this surface reach the same
        `RowActionsMenu` from the other direction.

        Opening the campaign is restated here even though the row click does
        the same thing, for the reason the screens table restates its own: the
        menu is where a row's actions are NAMED, and an action absent from it
        reads as an action the row does not have.

        A "Single send" row is a SEND with no container — the table adopts it
        so a merchant's history is not missing — and there is no container
        under it to delete. Its entry is shown disabled with that reason
        rather than hidden, because a control that vanishes and one that does
        not apply look identical from the outside.
       */
      listActionsColumn(
        (row: any) => (
          <ListRowActions
            label={String(row.name ?? row.id)}
            items={[
              {
                key: 'details',
                label: 'Open campaign',
                icon: <MdiIcon path={mdiPageNextOutline.path} size={0.8} />,
                href: campaignHref(row.id) ?? undefined,
                disabled: !campaignHref(row.id),
                disabledReason: campaignHref(row.id)
                  ? undefined
                  : 'This site’s console URL has not resolved yet',
              },
              {
                key: 'delete',
                label: 'Delete campaign',
                icon: <MdiIcon path={mdiDeleteOutline.path} size={0.8} />,
                destructive: true,
                disabled:
                  row.legacy || deleteBlocked || Boolean(row.deleteReach) || Boolean(deletingId),
                disabledReason: row.legacy
                  ? 'This is a single send, not a campaign. Open it to ' +
                    'manage the email itself.'
                  : deleteBlocked
                    ? MARKETING_CAMPAIGNS_REFUSAL
                    : row.deleteReach
                      ? String(row.deleteReach)
                      : 'A campaign is being deleted',
                onClick: () => void handleDelete(row as CampaignListRow),
              },
            ]}
          />
        ),
        { width: 72 },
      ),
    ],
    [listNames, campaignHref, deletingId, deleteBlocked, handleDelete, orgMount, filterHeaders],
  )

  /** Nothing of this kind stored at all — not a filter that matched nothing. */
  const none =
    page.status !== 'loading' && !rows.length && !filtering && page.page === 0

  /*
   * Other ways to start a campaign, from plugins (AGL-3603): the
   * `hostCampaigns` zone this plugin declares, drawn through the shell's own
   * gated slot. On the organization's hub it is handed the sites a campaign
   * could be placed on, since there is no one site to take.
   */
  const campaignsZone = (
    <HostCampaignsZone
      hostId={hostId}
      orgId={orgId}
      sites={
        hostId
          ? []
          : (orgMount?.hosts ?? []).map((host) => ({ id: host.id, name: host.name }))
      }
    />
  )

  return (
    <CardDisplay
      header={'Campaigns'}
      help={pluginDocsHelp('emailCampaigns', {
        anchor: '#campaigns-group-emails',
        excerpt:
          'A campaign groups the emails you send to a set of lists over a ' +
          'window of dates. Open one to write and send an email inside it.',
      })}
      HeaderProps={{
        action: (
          <Stack direction="row" spacing={1}>
            {campaignsZone}
            <BlockedControl blocked={containersBlocked} reason={MARKETING_CAMPAIGNS_REFUSAL}>
              <Button
                size="small"
                variant="contained"
                disabled={creating}
                onClick={() => {
                  setCreateError(null)
                  setCreateOpen(true)
                }}
              >
                {creating ? 'Creating…' : 'Create campaign'}
              </Button>
            </BlockedControl>
          </Stack>
        ),
      }}
      contentGutterX
      contentGutterY
    >
      <Stack spacing={1.5}>
        <ToggleButtonGroup
          exclusive
          size="small"
          value={kind}
          onChange={(_event, next: CampaignListKind | null) => {
            if (next) {
              setKind(next)
              setAskedSort(null)
            }
          }}
          aria-label="Which rows the table lists"
          sx={{ alignSelf: 'flex-start' }}
        >
          <ToggleButton value="campaign">{'Campaigns'}</ToggleButton>
          <ToggleButton value="single">{'Single sends'}</ToggleButton>
        </ToggleButtonGroup>
        <ListFilterChips
          fields={declaration.fields}
          headers={filterHeaders}
          clauses={gridFilter.clauses}
          onChange={gridFilter.setClauses}
          options={filterOptions}
        />
        <ListQueryNotices
          refused={listQueryRefusals(page.plan.refused, {
            fields: declaration.fields,
            headers: filterHeaders,
            options: filterOptions,
          })}
          notices={[
            ...(siteSearch ? [CAMPAIGN_SITE_SEARCH_NOTICE] : []),
            ...page.plan.notices,
            ...columnSort.notices,
          ]}
        />
        <ListTable
          rows={columnSort.rows}
          columns={listFilterGridColumns(
            columns as any,
            declaration.fields,
            filterOptions,
            filterHeaders,
          )}
          onOpen={(id) => openCampaign(id)}
          loading={page.status === 'loading'}
          /*
           * The panel and the search are the grid's; every clause and the
           * search word are on the list's query (AGL-3321), and the grid
           * neither filters nor sorts the page it is handed: a stored
           * column's header orders the query, a drawn one the page
           * (AGL-3680).
           */
          filterMode="server"
          filterModel={gridFilter.filterModel}
          onFilterModelChange={gridFilter.onFilterModelChange}
          quickFilter
          columnSort={columnSort}
          hideFooter
          initialState={{
            columns: {
              columnVisibilityModel: hiddenFilterVisibility(
                declaration.fields,
                (columns as Array<{ field: string }>).map((column) => column.field),
              ),
            },
          }}
          noRowsLabel={
            none
              ? kind === 'campaign'
                ? 'No campaigns yet'
                : 'No single sends'
              : kind === 'campaign'
                ? 'No campaigns match these filters'
                : 'No single sends match these filters'
          }
          noRowsDescription={
            none
              ? kind === 'campaign'
                ? 'A campaign groups the emails you send to a set of lists.'
                : 'An email filed under no campaign is listed here.'
              : undefined
          }
          noRowsAction={
            none && kind === 'campaign' ? (
              <Stack direction="row" spacing={1}>
                {/* Other ways to start a campaign, the header's zone again. */}
                {campaignsZone}
                <BlockedControl blocked={containersBlocked} reason={MARKETING_CAMPAIGNS_REFUSAL}>
                  <Button variant="contained" onClick={() => setCreateOpen(true)}>
                    {'Create campaign'}
                  </Button>
                </BlockedControl>
              </Stack>
            ) : undefined
          }
        />
        <ListPagination
          page={page.page}
          pageSize={page.pageSize}
          rowCount={rows.length}
          hasMore={page.hasMore}
          onPageChange={page.setPage}
          onPageSizeChange={page.setPageSize}
        />
        {/*
          WHAT THIS TABLE MEASURES, said rather than inferred from the column
          names. Every figure in it is a fact about the campaign's mail, and a
          reader comparing rows is comparing mailings — the conversions and the
          destinations credited to a campaign are on the campaign's own page,
          because counting them for every row is a read per row on a list whose
          whole cost is two queries.
         */}
        <Typography variant="caption" color="text.secondary">
          {'These figures measure each campaign’s mail. What a campaign ' +
            'caused — the form submissions, leads, contacts and bookings ' +
            'credited to it — and the pages it sent people to are on the ' +
            'campaign’s own page.'}
        </Typography>
        {rollupTruncated ? (
          <Alert severity="info">
            {`The campaigns on this page hold more than ${ROLLUP_CEILING} ` +
              'emails between them, so their figures count the first ' +
              `${ROLLUP_CEILING} read.`}
          </Alert>
        ) : null}
      </Stack>
      {/*
        The console's own create drawer, from the shared library rather than a
        second one that looks like it. What a campaign collects beyond a name
        is its window, the lists it is aimed at and the stream its emails open
        on; the description box is left off because the container stores none,
        and a field the writer discards is worse than one never offered.
       */}
      {/* Draws nothing: the zone the topic catalog's owner answers through. */}
      {topicSource}
      <CreateArtifactDrawer
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create campaign"
        submitLabel="Create campaign"
        includeDescription={false}
        onSubmit={handleCreate}
        extraFields={campaignFields(
          listOptions,
          topicOptions,
          orgMount
            ? {
                sites: orgSiteOptions(orgMount).map((site) => ({
                  id: site.value,
                  name: site.label,
                })),
                ready: orgMount.hostsReady,
              }
            : null,
        )}
        componentMapper={CAMPAIGN_FORM_COMPONENTS}
        errorSlot={
          createError ? (
            <Alert severity="error" sx={{ mt: 2, mb: 1 }}>
              {createError}
            </Alert>
          ) : null
        }
      />
    </CardDisplay>
  )
}
/** The create drawer's one field the shared form library has no component for. */
const CAMPAIGN_FORM_COMPONENTS = { [CAMPAIGN_SHARING_FIELD]: CampaignSharingFormField }

/**
 * What a campaign collects beyond its name.
 *
 * Data-driven-forms field descriptors, built from the org's own lists and
 * topics so the drawer offers what this workspace actually has. Dates are
 * plain `date` inputs: a campaign window is a day at each end, and a time of
 * day would be a precision the model does not carry.
 */
function campaignFields(
  lists: Array<{ value: string; label: string }>,
  topics: Array<{ value: string; label: string }>,
  /** The org's sites, on the org hub only — a site hub places on itself. */
  sites: { sites: Array<{ id: string; name: string }>; ready: boolean } | null,
): any[] {
  return [
    /*
     * Who it is shared with (AGL-4047): radios and a visible list of sites,
     * never a dropdown, starting on All sites as the empty selection it
     * replaces did.
     */
    ...(sites
      ? [
          {
            component: CAMPAIGN_SHARING_FIELD,
            name: 'sharing',
            label: 'Shared with',
            initialValue: { mode: 'all' },
            helperText: 'The sites this campaign is offered on.',
            sites: sites.sites,
            sitesReady: sites.ready,
          },
        ]
      : []),
    {
      component: 'text-field',
      name: 'startAt',
      label: 'Starts',
      type: 'date',
      helperText: 'When the campaign window opens',
    },
    {
      component: 'text-field',
      name: 'endAt',
      label: 'Ends',
      type: 'date',
      helperText: 'Leave empty for an open-ended campaign',
      InputLabelProps: { shrink: true },
    },
    {
      component: 'select',
      name: 'listIds',
      label: 'Lists',
      multiple: true,
      initialValue: [],
      // A campaign with no list is legitimate: its emails can go to leads, to
      // site members, or to a segment. The lists are what it is AIMED at.
      helperText: 'The lists this campaign is aimed at',
      disableDefaultOption: true,
      options: lists,
    },
    {
      component: 'select',
      name: 'topicId',
      label: 'Topic',
      helperText: 'The stream its emails open on — each one can change it',
      disableDefaultOption: true,
      options: topics,
    },
  ]
}

/**
 * The Sites cell: where a campaign is offered.
 *
 * A container reads its `visibleTo`; a single send, which has no container,
 * is on the one site it was sent as. An empty placement is said rather than
 * left blank, because a blank cell reads as "every site" and it means none.
 */
function campaignSitesLabel(
  mount: MarketingOrgMount,
  row: CampaignListRow,
  container: EmailCampaign | undefined,
): string {
  if (row.legacy) return orgSiteName(mount, row.sends[0]?.hostId) || '—'
  // Shared with all sites except some: the sites it leaves out (AGL-4047).
  const allExcept = campaignAllExceptLabel(
    container,
    Object.fromEntries(orgSiteOptions(mount).map((site) => [site.value, site.label])),
  )
  if (allExcept) return allExcept
  const ids = campaignSiteIds(container)
  if (ids === null) return 'Every site'
  if (!ids.length) return 'No site'
  return ids.map((id) => orgSiteName(mount, id)).join(', ')
}

HostCampaignsCard.displayName = 'HostCampaignsCard'

export default HostCampaignsCard
