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
 *
 * @jest-environment node
 */

import {
  PAYMENTS_RECHECK_DELAYS_MS,
  paymentsDeadlineText,
  paymentsRecheckWaits,
  paymentsRequirementsNotice,
  paymentsReturnResult,
  recheckPayments,
  stripeStillChecking,
  type PaymentsSyncAnswer,
} from './payments-setup-status'

const NOW = Date.UTC(2026, 10, 24)
const LATER = Date.UTC(2026, 11, 15, 12)

describe('paymentsRequirementsNotice (AGL-4245)', () => {
  const base = {
    stripeAccountId: 'acct_1',
    stripeDetailsSubmitted: true,
    stripeChargesEnabled: true,
    stripeRequirementsDueCount: 2,
    stripeRequirementsDeadlineMs: LATER,
  }

  it('names the deadline and payouts while payments still work', () => {
    expect(paymentsRequirementsNotice(base, { now: NOW, locale: 'en-US' })).toEqual({
      severity: 'warning',
      text: `Stripe needs more details by ${paymentsDeadlineText(LATER, 'en-US')} to keep payouts running.`,
      continueSetup: true,
    })
  })

  it('says payments when card payments are already off', () => {
    expect(
      paymentsRequirementsNotice({ ...base, stripeChargesEnabled: false }, { now: NOW })?.text,
    ).toMatch(/to keep taking payments\.$/)
  })

  it('is an error, with no date, once something is past due', () => {
    const notice = paymentsRequirementsNotice(
      { ...base, stripeRequirementsPastDueCount: 1 },
      { now: NOW },
    )
    expect(notice?.severity).toBe('error')
    expect(notice?.text).toBe('Stripe needs more details to keep payouts running.')
  })

  it('says nothing before the owner has been through Stripe’s form, or with nothing due', () => {
    expect(paymentsRequirementsNotice({ ...base, stripeDetailsSubmitted: false })).toBeNull()
    expect(paymentsRequirementsNotice({ ...base, stripeRequirementsDueCount: 0 })).toBeNull()
    expect(paymentsRequirementsNotice(null)).toBeNull()
  })
})

describe('paymentsReturnResult (AGL-4245)', () => {
  it('ready', () => {
    expect(paymentsReturnResult({ stripePayoutsEnabled: true }, true)).toMatchObject({
      severity: 'success',
      continueSetup: false,
    })
  })
  it('payments on, payouts still being checked', () => {
    expect(paymentsReturnResult({ stripePayoutsEnabled: false }, true)).toMatchObject({
      severity: 'info',
      continueSetup: false,
    })
  })
  it('form sent, Stripe still checking', () => {
    expect(paymentsReturnResult({ stripeDetailsSubmitted: true }, false)).toMatchObject({
      severity: 'info',
      continueSetup: false,
    })
  })
  it('left part way: still needs a few details, with continue', () => {
    expect(paymentsReturnResult({ stripeDetailsSubmitted: false }, false)).toEqual({
      severity: 'warning',
      text: 'Stripe still needs a few details before your store can take payments.',
      continueSetup: true,
    })
  })
})

describe('asking Stripe again while it checks (AGL-4061)', () => {
  const checking: PaymentsSyncAnswer = { chargesEnabled: false, detailsSubmitted: true, verifying: true, needsDetails: false }

  async function run(answers: Array<PaymentsSyncAnswer | Error>, cancelAfter?: number) {
    const waits: number[] = []
    let syncs = 0
    const end = await recheckPayments({
      sync: async () => {
        const answer = answers[Math.min(syncs++, answers.length - 1)]
        if (answer instanceof Error) throw answer
        return answer
      },
      onChecking: () => undefined,
      onStatus: () => undefined,
      cancelled: () => cancelAfter !== undefined && waits.length >= cancelAfter,
      sleep: async (ms) => void waits.push(ms),
    })
    return { end, waits, syncs }
  }

  it('starts quick, then asks every 30 seconds, for up to 15 minutes in all', () => {
    const waits = paymentsRecheckWaits()
    expect(waits.slice(0, PAYMENTS_RECHECK_DELAYS_MS.length)).toEqual(PAYMENTS_RECHECK_DELAYS_MS)
    expect(waits.slice(PAYMENTS_RECHECK_DELAYS_MS.length).every((wait) => wait === 30_000)).toBe(true)
    const total = waits.reduce((sum, wait) => sum + wait, 0)
    expect(total).toBeLessThanOrEqual(15 * 60_000)
    expect(total + 30_000).toBeGreaterThan(15 * 60_000)
    expect(paymentsRecheckWaits([3], 5, 14)).toEqual([3, 5, 5])
  })

  it('keeps asking past the quick start until Stripe says ready', async () => {
    const { end, waits, syncs } = await run([...Array(8).fill(checking), { chargesEnabled: true }])
    expect(end).toBe('ready')
    expect(syncs).toBe(9)
    expect(waits).toEqual([...PAYMENTS_RECHECK_DELAYS_MS, 30_000, 30_000, 30_000])
  })

  it('stops at the ceiling, saying it waited out', async () => {
    const { end, waits, syncs } = await run([checking])
    expect(end).toBe('waited-out')
    expect(waits).toEqual(paymentsRecheckWaits())
    expect(syncs).toBe(paymentsRecheckWaits().length + 1)
  })

  it('stops when the page goes away', async () => {
    const { end, syncs } = await run([checking], 6)
    expect(end).toBe('cancelled')
    expect(syncs).toBe(6)
  })

  it('a dropped check keeps waiting on what Stripe said last; anything but checking ends the run', async () => {
    expect((await run([checking, new Error('offline'), { chargesEnabled: true }])).end).toBe('ready')
    expect((await run([{ needsDetails: true, detailsSubmitted: true }])).end).toBe('answered')
    expect((await run([new Error('Only the organization owner can set up payments')])).syncs).toBe(1)
    expect(stripeStillChecking({ detailsSubmitted: true })).toBe(true)
    expect(stripeStillChecking({ detailsSubmitted: true, needsDetails: true })).toBe(false)
    expect(stripeStillChecking(null)).toBe(false)
  })
})
