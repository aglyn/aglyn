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
  SAMPLE_DATA_NOTE,
  SAMPLE_PEOPLE,
  type PluginSampleDataProvider,
  type SampleDataScope,
  type SampleDataSite,
} from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { firebaseAdmin } from '@aglyn/tenant-data-admin/server/firebase-admin'
import {
  countSampleDocs,
  deleteSampleDocs,
  sampleClock,
  writeSampleDocs,
} from '@aglyn/tenant-data-admin/server/sample-data'

/**
 * Bookings' sample data (AGL-4285): one service, a DRAFT so the site offers
 * it nowhere, and four bookings of it — two past, one canceled, one next
 * week — so Bookings shows a calendar with appointments on a new site.
 *
 * Written directly, never through the booking route: nothing raises
 * `booking.created`, opens a Checkout Session, captures a contact or sends a
 * confirmation; the reminder sweep's predicate skips a sample, and the
 * service's slots are its own, so a sample never takes a real customer's
 * time.
 */

type Doc = Record<string, unknown>

export const SAMPLE_SERVICE_ID = 'sample-service-consultation'
const SERVICE_NAME = 'Sample: 30-minute consultation'
const TIMEZONE = 'America/Chicago'

/** Every sample service and booking, by path. Pure, so a spec reads exactly what a seed writes. */
export function bookingsSampleDocs(site: SampleDataSite): Array<{ path: string; data: Doc }> {
  const { nowMs, ago } = sampleClock(site.now)
  const { Timestamp } = firebaseAdmin.firestore
  const host = `hosts/${site.hostId}`
  const weekday = { start: 9 * 60, end: 17 * 60 }
  const docs: Array<{ path: string; data: Doc }> = [
    {
      path: `${host}/services/${SAMPLE_SERVICE_ID}`,
      data: {
        name: SERVICE_NAME,
        description: `${SAMPLE_DATA_NOTE} A short call to talk through what a customer needs.`,
        durationMinutes: 30,
        priceUsd: 0,
        timezone: TIMEZONE,
        windows: { 1: [weekday], 2: [weekday], 3: [weekday], 4: [weekday], 5: [weekday] },
        // Offered nowhere until someone activates it (AGL-3616).
        status: 'draft',
        deletedAt: null,
        createdAt: Timestamp.fromMillis(nowMs),
        updatedAt: Timestamp.fromMillis(nowMs),
      },
    },
  ]
  const booking = (id: string, who: (typeof SAMPLE_PEOPLE)[keyof typeof SAMPLE_PEOPLE], startsAtMs: number, status: 'confirmed' | 'canceled') =>
    docs.push({
      path: `${host}/bookings/${id}`,
      data: {
        serviceId: SAMPLE_SERVICE_ID,
        serviceName: SERVICE_NAME,
        name: who.name,
        email: who.email,
        phone: who.phone,
        startsAtMs,
        endsAtMs: startsAtMs + 30 * 60_000,
        timezone: TIMEZONE,
        status,
        notes: SAMPLE_DATA_NOTE,
        createdAt: Timestamp.fromMillis(Math.min(nowMs, startsAtMs) - 3 * 86_400_000),
      },
    })
  booking('sample-booking-1', SAMPLE_PEOPLE.jordan, ago(9, 15), 'confirmed')
  booking('sample-booking-2', SAMPLE_PEOPLE.elena, ago(2, 19), 'confirmed')
  booking('sample-booking-3', SAMPLE_PEOPLE.marcus, ago(-3, 16), 'canceled')
  booking('sample-booking-4', SAMPLE_PEOPLE.priya, ago(-6, 17), 'confirmed')
  return docs
}

/** Bookings' provider behind core's `core.sample-data`. */
export function bookingsSampleDataProvider(
  firestore: () => FirebaseFirestore.Firestore = () => firebaseAdmin.app().firestore(),
): PluginSampleDataProvider {
  const collections = (scope: SampleDataScope) => {
    const host = firestore().collection('hosts').doc(scope.hostId)
    return [host.collection('bookings'), host.collection('services')]
  }
  return {
    label: 'Bookings',
    async seed(site) {
      const db = firestore()
      return writeSampleDocs(bookingsSampleDocs(site).map(({ path, data }) => ({ ref: db.doc(path), data })))
    },
    async remove(scope) {
      let removed = 0
      for (const collection of collections(scope)) removed += await deleteSampleDocs(collection, firestore())
      return removed
    },
    async count(scope) {
      let count = 0
      for (const collection of collections(scope)) count += await countSampleDocs(collection)
      return count
    },
  }
}
