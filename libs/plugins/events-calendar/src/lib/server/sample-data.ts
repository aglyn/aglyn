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

import {
  SAMPLE_PEOPLE,
  type PluginSampleDataProvider,
  type SampleDataSite,
} from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { firebaseAdmin } from '@aglyn/tenant-data-admin/server/firebase-admin'
import {
  countSampleDocs,
  deleteSampleDocs,
  sampleClock,
  writeSampleDocs,
} from '@aglyn/tenant-data-admin/server/sample-data'
import { eventWrite } from '../model/event-write'

/**
 * The Event Calendar's sample data (AGL-4285): three upcoming events, so the
 * Events page shows what an event is on a new site.
 *
 * Inert. Every one is a DRAFT, which no visitor sees, and on top of that the
 * calendar's every public read (the calendar, an event's page, the feed, site
 * search, the site chat) refuses a sample whatever its status says, and the
 * events export leaves them out. Saving one on the Events page makes it the
 * owner's, and publishing it then puts it on the live calendar.
 *
 * Written directly, through the stored form's own rule (`eventWrite`), never
 * through a route: nothing is announced and no page is revalidated.
 */

type Doc = Record<string, unknown>

const EVENTS: Array<{
  key: string
  title: string
  daysAhead: number
  hourUtc: number
  hours: number
  location: string
  description: string
}> = [
  {
    key: 'open-house',
    title: 'Sample: Open house',
    daysAhead: 10,
    hourUtc: 22,
    hours: 2,
    location: '100 Sample St, Austin, TX 78701',
    description: 'Come meet the team, see what we do and ask anything. Light refreshments.',
  },
  {
    key: 'workshop',
    title: 'Sample: Beginner workshop',
    daysAhead: 17,
    hourUtc: 15,
    hours: 3,
    location: '100 Sample St, Austin, TX 78701',
    description: 'A hands-on morning for first-timers. Everything you need is provided.',
  },
  {
    key: 'community-day',
    title: 'Sample: Community day',
    daysAhead: 31,
    hourUtc: 16,
    hours: 5,
    location: 'Sample Park, Austin, TX 78701',
    description: 'Games, food trucks and live music for the whole family.',
  },
]

/** Every sample event, by path. Pure, so a spec reads exactly what a seed writes. */
export function eventsSampleDocs(site: SampleDataSite): Array<{ path: string; data: Doc }> {
  const { nowMs, ago } = sampleClock(site.now)
  const { Timestamp } = firebaseAdmin.firestore
  return EVENTS.map((event) => {
    const startsAtMs = ago(-event.daysAhead, event.hourUtc)
    const write = eventWrite({
      title: event.title,
      startsAtMs,
      endsAtMs: startsAtMs + event.hours * 3_600_000,
      location: event.location,
      organizer: SAMPLE_PEOPLE.priya.name,
      description: event.description,
      // Never on the live calendar.
      status: 'draft',
    })
    return {
      path: `hosts/${site.hostId}/events/sample-event-${event.key}`,
      data: {
        ...write.fields,
        createdAt: Timestamp.fromMillis(nowMs),
        updatedAt: Timestamp.fromMillis(nowMs),
        createdBy: site.uid,
      },
    }
  })
}

/** The Event Calendar's provider behind core's `core.sample-data`. */
export function eventsSampleDataProvider(
  firestore: () => FirebaseFirestore.Firestore = () => firebaseAdmin.app().firestore(),
): PluginSampleDataProvider {
  const eventsOf = (hostId: string) => firestore().collection('hosts').doc(hostId).collection('events')
  return {
    label: 'Events',
    async seed(site) {
      const db = firestore()
      return writeSampleDocs(eventsSampleDocs(site).map(({ path, data }) => ({ ref: db.doc(path), data })))
    },
    remove: async (scope) => deleteSampleDocs(eventsOf(scope.hostId), firestore()),
    count: async (scope) => countSampleDocs(eventsOf(scope.hostId)),
  }
}
