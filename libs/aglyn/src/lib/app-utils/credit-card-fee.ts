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
 * THE CREDIT CARD FEE ON AGLYN'S OWN INVOICES, DECIDED IN ONE PLACE.
 *
 * Listed prices are the prices for paying by bank account (ACH debit, 0.8%
 * capped at $5). A workspace that pays an invoice with a CREDIT card pays a
 * fee on top that covers what the card costs us to accept, and never more:
 *
 * - credit cards only. A debit or prepaid card, or a card whose funding is
 *   unknown, pays no fee: the card networks forbid a surcharge on those, and
 *   "unknown" is never read as "credit";
 * - the lower of {@link CREDIT_CARD_FEE.maxRate} (the card networks' cap)
 *   and our own cost to accept the card (Stripe's 2.9% + 30¢), so above about
 *   $300 the fee is our cost, not 3%;
 * - on the invoice's amount after discounts and before tax;
 * - US billing addresses only, and none in a state that forbids it or caps
 *   it lower ({@link CREDIT_CARD_FEE_STATE_CAPS});
 * - no card brand in {@link CREDIT_CARD_FEE_EXCLUDED_BRANDS};
 * - not before {@link CREDIT_CARD_FEE.startsOn}. While it is `null` the fee
 *   is off everywhere, and the checkout, the payment method card and the
 *   renewal hook all read that from here.
 *
 * The checkout quotes it and adds it to the first invoice, and the billing
 * webhook adds it to a renewal's draft invoice; both read the amount from
 * {@link creditCardFeeCents}, so the quote is what is charged.
 *
 * An invoice that carries the fee is never charged by Stripe's own invoice
 * payment: Stripe cannot flag a surcharge on an invoice's payment (its
 * support, 2026-12-08), and Visa requires the surcharge identified in the
 * transaction (Core Rules 5.5.1.7). It is paid by our own PaymentIntent with
 * `amount_details[surcharge]` set to the fee, attached to the invoice
 * (`payInvoiceWithCardSurcharge` in `@aglyn/tenant-data-admin`). Stripe then
 * enforces credit-only and the 3% cap on its side too.
 */

export const CREDIT_CARD_FEE = {
  /** The most the fee may be, as a share of the amount: the card networks' 3%. */
  maxRate: 0.03,
  /** What a card costs us to accept, as a share: Stripe's 2.9%. */
  costRate: 0.029,
  /** What a card costs us to accept, per charge: Stripe's 30¢. */
  costFixedCents: 30,
  /**
   * The first day (YYYY-MM-DD, US Central) the fee may be charged, or `null`
   * while it is off. Set only once the Terms carry the fee and the notice
   * the card networks ask for has run its course.
   */
  startsOn: null as string | null,
  /** The line's name on the quote, the invoice and the receipt. */
  label: 'Credit card fee',
} as const

/**
 * The Stripe Tax code on the fee's line: the code the plan it rides on
 * carries (software as a service, business use), so the fee is taxed exactly
 * as the sale it is part of. Texas taxes a separately stated card fee as part
 * of the sales price (Comptroller memo 202406004M, Tax Code 151.007(a)(2)).
 */
export const CREDIT_CARD_FEE_TAX_CODE = 'txcd_10103001'

/**
 * States (and territories) where the fee is capped below the card networks'
 * 3%, by two-letter code. `0` means it is not charged there at all. A state
 * missing from this map takes the 3% cap.
 */
export const CREDIT_CARD_FEE_STATE_CAPS: Readonly<Record<string, number>> = {
  // Forbidden by statute: Conn. Gen. Stat. 42-133ff, M.G.L. c.140D 28A,
  // 9-A M.R.S. 8-509, 10 L.P.R.A. 11.
  CT: 0,
  MA: 0,
  ME: 0,
  PR: 0,
  // Capped at 2% (C.R.S. 5-2-212).
  CO: 0.02,
  // Capped at 2% AND a notice on the home page (14A O.S. 2-211, from
  // 2025-11-01). The fee stays off rather than carry a home-page notice.
  OK: 0,
  // TX is charged ON PURPOSE (owner's decision, 2026-12-07). Bus. & Com.
  // Code 604A.0021 still bans a seller's credit card surcharge, but Rowell v.
  // Paxton (W.D. Tex. 2018) held it unconstitutional, and 604A.003 requires
  // notice before any action. Do not add TX here without the owner.
}

/**
 * Card brands that pay no fee, as Stripe names them (`card.brand`).
 *
 * American Express requires a surcharge on its cards to be no higher than
 * the one on "Other Payment Products", debit included, and the fee is never
 * charged on debit. Until American Express confirms how its rule applies to
 * a credit-only fee, Amex cards pay none.
 */
export const CREDIT_CARD_FEE_EXCLUDED_BRANDS: ReadonlySet<string> = new Set(['amex'])

export interface CreditCardFeeInput {
  /** The invoice's amount after discounts, before tax, in cents. */
  amountCents: number
  /** The card's funding as Stripe reports it: `credit`, `debit`, `prepaid` or `unknown`. */
  funding: string | null | undefined
  /** The card's brand as Stripe reports it (`visa`, `amex`, …). */
  brand?: string | null | undefined
  /** The billing address's country (ISO 3166-1 alpha-2). */
  country: string | null | undefined
  /** The billing address's state (`US-TX` or `TX`). */
  state: string | null | undefined
  /** When the charge happens; defaults to now. */
  at?: Date
}

/** Today's date in US Central, as YYYY-MM-DD, the zone `startsOn` is written in. */
function centralDay(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at)
}

/** Whether the fee is switched on at `at` (it says nothing about one payer). */
export function creditCardFeeIsOn(at: Date = new Date(), startsOn = CREDIT_CARD_FEE.startsOn): boolean {
  return typeof startsOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(startsOn) && centralDay(at) >= startsOn
}

/** The rate cap for a billing address, or `0` where the fee is not charged. */
export function creditCardFeeRateCap(country: string | null | undefined, state: string | null | undefined): number {
  if (String(country ?? '').trim().toUpperCase() !== 'US') return 0
  const code = String(state ?? '')
    .trim()
    .toUpperCase()
    .replace(/^US-/, '')
  // An address with no state cannot be checked against the state rules, so
  // it pays nothing rather than a fee a state might forbid.
  if (!/^[A-Z]{2}$/.test(code)) return 0
  const cap = CREDIT_CARD_FEE_STATE_CAPS[code]
  return Math.min(CREDIT_CARD_FEE.maxRate, cap ?? CREDIT_CARD_FEE.maxRate)
}

/**
 * The fee in cents for one invoice: `0` unless every condition in the module
 * comment holds.
 */
export function creditCardFeeCents(input: CreditCardFeeInput, startsOn = CREDIT_CARD_FEE.startsOn): number {
  if (!creditCardFeeIsOn(input.at ?? new Date(), startsOn)) return 0
  if (String(input.funding ?? '').toLowerCase() !== 'credit') return 0
  if (CREDIT_CARD_FEE_EXCLUDED_BRANDS.has(String(input.brand ?? '').toLowerCase())) return 0
  const amount = Math.floor(Number(input.amountCents))
  if (!Number.isFinite(amount) || amount <= 0) return 0
  const rate = creditCardFeeRateCap(input.country, input.state)
  if (rate <= 0) return 0
  const byRate = Math.round(amount * rate)
  const byCost = Math.round(amount * CREDIT_CARD_FEE.costRate) + CREDIT_CARD_FEE.costFixedCents
  return Math.max(0, Math.min(byRate, byCost))
}

/**
 * The fee as a percentage of the amount it is charged on, to two decimals,
 * for the checkout's "Credit card fee (3%)" label: the card networks ask for
 * the exact rate at checkout, and above about $300 it is below 3%.
 */
export function creditCardFeePercent(feeCents: number, amountCents: number): number {
  if (!(feeCents > 0) || !(amountCents > 0)) return 0
  return Math.round((feeCents / amountCents) * 10000) / 100
}

/**
 * One line for where a payment method is chosen or shown, or `null` while
 * the fee is off. It names the cap, not an amount: the amount depends on the
 * invoice and is quoted before each payment.
 */
export function creditCardFeeNotice(at: Date = new Date(), startsOn = CREDIT_CARD_FEE.startsOn): string | null {
  if (!creditCardFeeIsOn(at, startsOn)) return null
  return (
    'We add a fee of up to 3% to payments by credit card, no more than what accepting the card costs us. ' +
    'Bank accounts and debit cards have no fee.'
  )
}
