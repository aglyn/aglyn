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
import {
  countSampleDocs,
  deleteSampleDocs,
  sampleClock,
  writeSampleDocs,
} from '@aglyn/tenant-data-admin/server/sample-data'
import { LOYALTY_COLLECTIONS } from '../constants/bundle-common'
import type { LoyaltyLedgerKind, StoredLoyaltyLedgerEntry, StoredLoyaltyMember } from '../model/loyalty-member'
import { LOYALTY_PROGRAM_DEFAULTS, type LoyaltyProgram } from '../model/loyalty-program'
import { loyaltyDb, loyaltyDocIds, memberKeyFor } from './db'

/**
 * Loyalty's sample data (AGL-4285): the rewards program set up but OFF, two
 * sample members with points, and the movements that gave them those points,
 * so the Rewards card shows what a running program looks like on a new site.
 *
 * Nothing in it can be spent or sent. The program is off, so no checkout or
 * register offers rewards and no order earns; the members hold no rewards or
 * referral code (no `loyaltyCodes` row is written), so no code reaches them;
 * and the credit provider, the order events, the connected account's refresh
 * and the console's hand adjustment all refuse or skip a sample member.
 *
 * The ids are not all `sample-…`, because loyalty addresses two of its
 * records by key: a site's program is the document named for the site
 * (written only where the site has none, and the owner's first save of it
 * writes it whole, without the marker, which makes it theirs), and a member
 * is `{hostId}__{memberKey}`, the key the console opens a member by. Both
 * keys are fixed by the site and a sample address nobody real holds. The
 * ledger rows are `sample-…`.
 */

type Doc = Record<string, unknown>

/** The two sample people who are members, and what they did. */
const MEMBERS: Array<{
  key: keyof typeof SAMPLE_PEOPLE
  joinedDaysAgo: number
  movements: Array<{ kind: LoyaltyLedgerKind; points: number; creditCents: number; daysAgo: number; note: string }>
}> = [
  {
    key: 'jordan',
    joinedDaysAgo: 30,
    movements: [
      { kind: 'welcome', points: 100, creditCents: 0, daysAgo: 30, note: 'Sample: welcome points' },
      { kind: 'earn', points: 425, creditCents: 0, daysAgo: 30, note: 'Sample: points for an $85.00 order' },
      { kind: 'earn', points: 210, creditCents: 0, daysAgo: 9, note: 'Sample: points for a $42.00 order' },
    ],
  },
  {
    key: 'elena',
    joinedDaysAgo: 12,
    movements: [
      { kind: 'earn', points: 150, creditCents: 0, daysAgo: 12, note: 'Sample: points for a $30.00 order' },
      { kind: 'adjust', points: 0, creditCents: 500, daysAgo: 4, note: 'Sample: store credit for a late delivery' },
    ],
  },
]

/** The draft program: what a store would set up, left off. */
export const SAMPLE_LOYALTY_PROGRAM: LoyaltyProgram = {
  ...LOYALTY_PROGRAM_DEFAULTS,
  enabled: false,
  welcomePoints: 100,
}

/** Every sample record, by path. Pure, so a spec reads exactly what a seed writes. */
export function loyaltySampleDocs(site: SampleDataSite): Array<{ path: string; data: Doc }> {
  const { nowMs, ago } = sampleClock(site.now)
  const org = `orgs/${site.orgId}`
  const docs: Array<{ path: string; data: Doc }> = [
    {
      path: `${org}/${LOYALTY_COLLECTIONS.programs}/${site.hostId}`,
      data: { ...SAMPLE_LOYALTY_PROGRAM, orgId: site.orgId, hostId: site.hostId, updatedAtMs: nowMs, updatedBy: site.uid },
    },
  ]
  for (const plan of MEMBERS) {
    const person = SAMPLE_PEOPLE[plan.key]
    const memberKey = memberKeyFor(site.hostId, person.email)
    const points = plan.movements.reduce((sum, movement) => sum + movement.points, 0)
    const creditCents = plan.movements.reduce((sum, movement) => sum + movement.creditCents, 0)
    const orders = plan.movements.filter((movement) => movement.kind === 'earn')
    const member: StoredLoyaltyMember = {
      orgId: site.orgId,
      hostId: site.hostId,
      memberKey,
      email: person.email,
      name: person.name,
      points,
      creditCents,
      lifetimePoints: points,
      ordersCount: orders.length,
      // No code: nothing can be redeemed, at a checkout or a register.
      rewardsCode: '',
      referralCode: '',
      referredBy: null,
      holds: {},
      createdAtMs: ago(plan.joinedDaysAgo),
      updatedAtMs: nowMs,
      lastOrderAtMs: orders.length ? ago(Math.min(...orders.map((movement) => movement.daysAgo))) : null,
    }
    docs.push({
      path: `${org}/${LOYALTY_COLLECTIONS.members}/${loyaltyDocIds.member(site.hostId, memberKey)}`,
      data: member as unknown as Doc,
    })
    plan.movements.forEach((movement, index) => {
      const entry: StoredLoyaltyLedgerEntry = {
        orgId: site.orgId,
        hostId: site.hostId,
        memberKey,
        kind: movement.kind,
        points: movement.points,
        creditCents: movement.creditCents,
        // No order: the order dialog never shows a sample movement on a real sale.
        orderId: null,
        channel: null,
        note: movement.kind === 'adjust' ? `${movement.note}. ${SAMPLE_DATA_NOTE}` : movement.note,
        actorUid: movement.kind === 'adjust' ? site.uid : null,
        atMs: ago(movement.daysAgo, 16 + index),
      }
      docs.push({
        path: `${org}/${LOYALTY_COLLECTIONS.ledger}/sample-${site.hostId}-${plan.key}-${index + 1}`,
        data: entry as unknown as Doc,
      })
    })
  }
  return docs
}

/** Loyalty's provider behind core's `core.sample-data`. */
export function loyaltySampleDataProvider(
  firestore: () => FirebaseFirestore.Firestore = () => loyaltyDb(),
): PluginSampleDataProvider {
  const queries = (scope: SampleDataScope): FirebaseFirestore.Query[] => {
    const org = firestore().collection('orgs').doc(scope.orgId)
    return [LOYALTY_COLLECTIONS.ledger, LOYALTY_COLLECTIONS.members, LOYALTY_COLLECTIONS.programs].map((name) =>
      org.collection(name).where('hostId', '==', scope.hostId),
    )
  }
  return {
    label: 'A rewards program, members and points',
    async seed(site) {
      const db = firestore()
      return writeSampleDocs(loyaltySampleDocs(site).map(({ path, data }) => ({ ref: db.doc(path), data })))
    },
    async remove(scope) {
      let removed = 0
      for (const query of queries(scope)) removed += await deleteSampleDocs(query, firestore())
      return removed
    },
    async count(scope) {
      const counts = await Promise.all(queries(scope).map((query) => countSampleDocs(query)))
      return counts.reduce((sum, count) => sum + count, 0)
    },
  }
}
