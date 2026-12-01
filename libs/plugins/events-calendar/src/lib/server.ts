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
 * Server half of the events-calendar plugin (AGL-396): the reference API
 * migration. Registers the public `events/list` handler with the plugin API
 * registry; the app dispatcher serves it at the unchanged `/api/events/list`
 * URL. This module imports firebase-admin, so it is NOT re-exported from the
 * plugin's client barrel — apps import `@aglyn/plugins-events-calendar/server`
 * only from their (server-only) API dispatcher.
 */

import {
  checkEntitlement,
  isSiteEventType,
  registerPluginApiRoute,
  resolveSocialImage,
  type PluginApiHandler,
} from '@aglyn/aglyn/server'
import { firebaseAdmin, getOrgForHost } from '@aglyn/tenant-data-admin'
import { dispatchHostAutomation } from '@aglyn/tenant-runtime'
import { registerPluginConfigSchema } from '@aglyn/aglyn/plugin-manager/plugin-config'
import { EVENTS_CONFIG_SCHEMA } from './plugin-config'
import {
  eventRecurrenceOf,
  lastEventOccurrenceBefore,
  nextEventOccurrence,
} from './model/event-recurrence'
import {
  eventsEventHandler,
  eventsIcsHandler,
  eventsOccurrencesHandler,
} from './server/event-calendar.server'

// The settings the calendar doors read (AGL-4252), defaults-merged for the
// server's `getPluginConfig`, as the bookings server registers its own.
registerPluginConfigSchema(EVENTS_CONFIG_SCHEMA)

/** How many events one listing returns. */
const EVENTS_LIST_LIMIT = 50
/**
 * How many still-running events an upcoming listing reads beside the next
 * fifty to start: repeating series and events already under way, ordered by
 * when they finish, so a series with no end sorts last and needs the room.
 */
const EVENTS_LIST_RUNNING_LIMIT = 200

/** The date one listed event is shown on. */
interface ListedDate {
  startsAtMs: number
  endsAtMs: number
}

/**
 * Public event listing (AGL-145): published events for the Event List canvas
 * element. Drafts never leave the server; the paid `eventCalendar` add-on
 * gates plan-holding workspaces (dark-launch workspaces pass). Sorted by start;
 * `mode=past` flips the window.
 */
const eventsListHandler: PluginApiHandler = async (req, res) => {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const hostId = String(req.query['hostId'] ?? '')
  const mode = req.query['mode'] === 'past' ? 'past' : 'upcoming'
  if (!hostId) return res.status(400).json({ error: 'Missing hostId' })

  try {
    const firestore = firebaseAdmin.app().firestore()
    const hostRef = firestore.collection('hosts').doc(hostId)
    const hostSnapshot = await hostRef.get()
    if (!hostSnapshot.exists) {
      return res.status(404).json({ error: 'Unknown site' })
    }
    {
      // Plan/quota gates ride the owning org's doc (AGL-238).
      const org = (await getOrgForHost(hostId))?.org
      if (!checkEntitlement(org as never, 'eventCalendar')) {
        return res.status(200).json({ events: [] })
      }
    }

    /*
     * Only published events, ON THE QUERY, so the fifty it returns are fifty
     * a visitor may see rather than fifty by start time with the drafts then
     * dropped. `status` is written by every save (the console's one event
     * writer), and the delete writes `status: 'deleted'` beside `deletedAt`,
     * so `== 'published'` is both "published" and "not deleted". Served by
     * the `events (status, startsAtMs)` composites, one per direction, in
     * `cloud/firebase-firestore.indexes.json`.
     */
    const nowMs = Date.now()
    const published = hostRef
      .collection('events')
      .where('status', '==', 'published')
    /*
     * A repeating event stores its FIRST date, so a start-time read alone
     * lists a weekly practice once and drops it the day after it began
     * (AGL-4252). Upcoming therefore also reads what is still running now
     * (`seriesEndsAtMs`, written by every save since calendar v2; the
     * `events (status, seriesEndsAtMs)` composite) and lists each event on
     * the date that is next for it. Past lists a series on the last date it
     * has finished.
     */
    const reads =
      mode === 'past'
        ? [
            published
              .where('startsAtMs', '<', nowMs)
              .orderBy('startsAtMs', 'desc')
              .limit(EVENTS_LIST_LIMIT),
          ]
        : [
            published
              .where('startsAtMs', '>=', nowMs)
              .orderBy('startsAtMs', 'asc')
              .limit(EVENTS_LIST_LIMIT),
            published
              .where('seriesEndsAtMs', '>=', nowMs)
              .orderBy('seriesEndsAtMs', 'asc')
              .limit(EVENTS_LIST_RUNNING_LIMIT),
          ]
    // The site's own identity, for absolutizing the cover below (AGL-1351).
    // The host doc is already in hand — this costs no read.
    const host = {
      $id: hostId,
      cname: hostSnapshot.get('cname') ?? null,
      subdomain: hostSnapshot.get('subdomain') ?? null,
    }

    const snapshots = await Promise.all(reads.map((read) => read.get()))
    const seen = new Set<string>()
    const events = snapshots
      .flatMap((snapshot) => snapshot.docs)
      .filter((doc) => {
        if (seen.has(doc.id)) return false
        seen.add(doc.id)
        return true
      })
      // An event deleted before its delete also wrote `status` still reads
      // `published`; its `deletedAt` keeps it off the page.
      .filter((doc) => !doc.get('deletedAt'))
      .flatMap((doc): Array<{ doc: typeof doc; date: ListedDate }> => {
        const schedule = {
          startsAtMs: Number(doc.get('startsAtMs') ?? 0),
          endsAtMs: Number(doc.get('endsAtMs') ?? 0),
          timeZone: doc.get('timeZone') ?? null,
          recurrence: doc.get('recurrence') ?? null,
        }
        if (mode === 'upcoming') {
          const next = nextEventOccurrence(schedule, nowMs)
          return next ? [{ doc, date: next }] : []
        }
        if (eventRecurrenceOf(schedule.recurrence)) {
          const last = lastEventOccurrenceBefore(schedule, nowMs)
          return last ? [{ doc, date: last }] : []
        }
        // Still under way: the upcoming listing shows it.
        if (Number(doc.get('seriesEndsAtMs') ?? 0) > nowMs) return []
        return [{ doc, date: schedule }]
      })
      .sort((a, b) =>
        mode === 'past'
          ? b.date.startsAtMs - a.date.startsAtMs
          : a.date.startsAtMs - b.date.startsAtMs,
      )
      .slice(0, EVENTS_LIST_LIMIT)
      .map(({ doc, date }) => ({
        $id: doc.id,
        title: doc.get('title') ?? '',
        // The date this listing shows it on: the next (or, past, the last)
        // of a repeating event's dates; a one-off event's own.
        startsAtMs: date.startsAtMs,
        endsAtMs: date.endsAtMs,
        location: doc.get('location') ?? null,
        organizer: doc.get('organizer') ?? null,
        description: doc.get('description') ?? null,
        // ABSOLUTE, resolved here rather than shipped as stored (AGL-1351).
        //
        // "Cover image URL" is a free text field, so what an author types is
        // frequently a site-relative path — which the browser resolves against
        // the page and a crawler reading the `Event` JSON-LD cannot resolve at
        // all. That is the AGL-1337/AGL-1343 defect a third time over, and it
        // is fixed HERE because this is the only place that knows which site
        // the events belong to: `EventList` is a client block whose
        // `useSite()` carries a `hostId` and no origin, and in Preview the
        // page origin is the console's, not the site's.
        //
        // Absolutizing also repairs the visible thumbnail on that surface: a
        // relative cover in Preview resolved against the console and 404'd.
        coverImage:
          resolveSocialImage({
            sources: [{ image: doc.get('coverImage') }],
            host,
          })?.url ?? null,
        // The author's description of that cover (AGL-2418). Passed through
        // as stored — unlike the URL beside it there is nothing to resolve,
        // and the renderer owns the "blank means decorative" decision.
        coverImageAlt: doc.get('coverImageAlt') ?? null,
      }))
    // Cacheable: published events change rarely; CDN may hold for a minute.
    res.setHeader('Cache-Control', 'public, s-maxage=60')
    return res.status(200).json({ events })
  } catch (error) {
    console.error(error)
    return res.status(500).json({ error: 'Event listing failed' })
  }
}

/** Registers the events-calendar plugin's API routes with the dispatcher. */
/**
 * Site-event dispatch (AGL-256): the page runtime evaluates client-side
 * trigger conditions (scroll thresholds, selectors, dwell time) and posts
 * the fired action here so its SERVER steps run. Only site-event actions
 * dispatch this way — server events keep their own emitters. Payload
 * fields are bounded strings; the run cap and `actions` entitlement gate
 * inside the runner.
 */
const eventsDispatchHandler: PluginApiHandler = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const hostId = String(req.body?.hostId ?? '')
  const actionId = String(req.body?.actionId ?? '')
  const event = String(req.body?.event ?? '')
  if (!hostId || !actionId || !isSiteEventType(event)) {
    return res.status(400).json({ error: 'Bad dispatch' })
  }
  const raw = req.body?.payload
  const payload: Record<string, string> = {}
  if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw).slice(0, 20)) {
      if (/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(key)) {
        payload[key] = String(value).slice(0, 500)
      }
    }
  }
  // A visitor on the published page fired it (AGL-3376).
  const alerts = await dispatchHostAutomation(hostId, actionId, event, payload, {
    actor: { kind: 'visitor' },
  })
  return res.status(200).json({ ok: true, alerts })
}

export function registerEventsCalendarApi(): void {
  registerPluginApiRoute('events/list', eventsListHandler)
  registerPluginApiRoute('events/dispatch', eventsDispatchHandler)
  // Calendar v2 (AGL-4252), each answering only where its flag is on: the
  // Calendar element's date range, the Event details element's one event,
  // and the site's calendar as a subscribable or downloadable `.ics`.
  registerPluginApiRoute('events/occurrences', eventsOccurrencesHandler)
  registerPluginApiRoute('events/event', eventsEventHandler)
  registerPluginApiRoute('events/ics', eventsIcsHandler)
}
