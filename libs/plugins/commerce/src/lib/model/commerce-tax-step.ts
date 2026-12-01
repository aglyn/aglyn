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

import { isUsableFlatTaxPct, type TaxSettings } from './commerce-tax'
import {
  storefrontTaxDecision,
  storefrontTaxMisconfiguration,
} from './commerce-tax-decision'

/*==========================================
 * DECIDING SALES TAX BEFORE THE FIRST SALE (AGL-4061)
 *
 * A store that never chose how it handles sales tax has every sale refused
 * (`storefrontTaxDecision` → `undecided`). The refusal stays as the backstop;
 * these rules put the question in front of the store earlier: the Card
 * readers screen's "Sales tax" row, a notice above Charge at the register,
 * the web register, and one question when a site is created.
 *=========================================*/

/**
 * Whether anyone has answered how the store handles sales tax, from
 * `hosts/{hostId}/settings/store.tax`. A product's own exemption is not the
 * store's answer, so it is not asked here.
 */
export function storeTaxDecided(settings: TaxSettings | undefined | null): boolean {
  return storefrontTaxDecision({ settings }).kind !== 'undecided'
}

/**
 * Why the register refuses every sale although the store has decided, or
 * null when it can take one: the in-person refusal `pos-order.ts` makes
 * (AGL-2145), Stripe Tax at the register or Manual with no store address, in
 * that refusal's own words. Null for an undecided store, which
 * {@link storeTaxDecided} answers.
 */
export function registerTaxRefusal(settings: TaxSettings | undefined | null): string | null {
  if (!storeTaxDecided(settings)) return null
  return storefrontTaxMisconfiguration(settings, { inPerson: true })
}

/**
 * Who may decide it: the permission that governs writing the store's tax
 * settings. `hosts/{hostId}/settings/store` is written by the console's Taxes
 * card and the app's Taxes screen under the site catch-all rule,
 * `canWriteHostContent` ("Edit the site", `site.edit`).
 */
export const STORE_TAX_DECIDE_PERMISSION = 'site.edit'

/** Whether a member's permissions, as resolved for the site, let them decide. */
export function mayDecideStoreTax(
  permissions: Readonly<Record<string, boolean | undefined>> | null | undefined,
): boolean {
  return permissions?.[STORE_TAX_DECIDE_PERMISSION] === true
}

/** The action that opens Taxes. */
export const DECIDE_SALES_TAX_LABEL = 'Decide sales tax'

/** What someone who may not decide is told, wherever they meet it. */
export const ASK_OWNER_SALES_TAX_TEXT = 'Ask the store owner to set up sales tax.'

/** The register's sentence while undecided: the refusal's own words, said before any tap. */
export const REGISTER_TAX_UNDECIDED_TEXT =
  'This store has not set up sales tax yet, so the register can’t take a sale.'

/** What the register says, and whether it offers {@link DECIDE_SALES_TAX_LABEL}. */
export interface RegisterTaxNotice {
  text: string
  /** The person may decide: the notice carries "Decide sales tax". */
  decides: boolean
}

/**
 * The register's notice above Charge, or null once the store has decided.
 * `taxDecided` absent (an older console that does not say) draws nothing:
 * the server's refusal still stands behind every sale.
 */
export function registerTaxNotice(input: {
  taxDecided: boolean | null | undefined
  canDecide: boolean
  /** Decided, but the register refuses it: {@link registerTaxRefusal}'s sentence. */
  refusal?: string | null
}): RegisterTaxNotice | null {
  if (input.taxDecided === true && input.refusal) return { text: input.refusal, decides: input.canDecide }
  if (input.taxDecided !== false) return null
  return input.canDecide
    ? { text: `${REGISTER_TAX_UNDECIDED_TEXT} Decide how it handles sales tax first.`, decides: true }
    : { text: `${REGISTER_TAX_UNDECIDED_TEXT} ${ASK_OWNER_SALES_TAX_TEXT}`, decides: false }
}

/**
 * The Card readers screen's "Sales tax" row: Ready once decided; Needed
 * before, with what to do. It is information only: card readiness and
 * Tap to Pay never read it.
 */
export interface SalesTaxRowState {
  chip: 'Ready' | 'Needed'
  detail: string | null
  /** Offers "Decide sales tax". */
  decides: boolean
}

export const SALES_TAX_ROW_TITLE = 'Sales tax'

export function salesTaxRowState(input: {
  taxDecided: boolean
  canDecide: boolean
  refusal?: string | null
}): SalesTaxRowState {
  if (input.taxDecided && input.refusal) {
    return { chip: 'Needed', detail: input.refusal, decides: input.canDecide }
  }
  if (input.taxDecided) return { chip: 'Ready', detail: null, decides: false }
  return input.canDecide
    ? { chip: 'Needed', detail: 'Decide how this store handles sales tax before its first sale.', decides: true }
    : { chip: 'Needed', detail: ASK_OWNER_SALES_TAX_TEXT, decides: false }
}

/*==========================================
 * THE NEW-STORE QUESTION
 *=========================================*/

/** "Do you charge sales tax?": the three answers, the Taxes editor's three modes. */
export type NewStoreTaxChoice = 'none' | 'manual' | 'stripe'

/** What the question collected. Unanswered is "decide later": nothing is written. */
export interface NewStoreTaxAnswer {
  choice: NewStoreTaxChoice
  /** A fixed rate: the percentage, as typed. */
  pct?: number | string | null
  /** A fixed rate: where the store sells from, ISO-3166 alpha-2. */
  country?: string | null
  /** A fixed rate: the state or region, optional. */
  state?: string | null
}

export const NEW_STORE_TAX_COPY = {
  question: 'Do you charge sales tax?',
  lede: 'Your store can’t take a sale until this is decided. You can change it any time in Products → Taxes.',
  none: 'No',
  noneHelp: 'This store adds no sales tax to any order.',
  manual: 'A fixed rate',
  manualHelp: 'One rate, charged on sales in your country or state.',
  stripe: 'Stripe Tax',
  /**
   * The register refuses Stripe Tax in person (`STOREFRONT_TAX_POS_STRIPE_MESSAGE`),
   * so the option says so, in that refusal's words.
   */
  stripeHelp:
    'Stripe Tax works out the tax for each buyer’s location at checkout. ' +
    'The register can’t calculate it for an in-person sale.',
  rate: 'Rate %',
  country: 'Country',
  state: 'State',
  later: 'Not sure yet? Leave it, and decide in Products → Taxes before your first sale.',
} as const

const COUNTRY = /^[A-Z]{2}$/
const STATE = /^[A-Z0-9]{1,3}$/

const upper = (value: unknown) =>
  String(value ?? '')
    .trim()
    .toUpperCase()

/** What is wrong with an answer, in the words the form shows; null when it can be saved. */
export function newStoreTaxProblem(answer: NewStoreTaxAnswer | null | undefined): string | null {
  if (!answer || answer.choice !== 'manual') return null
  const pctText = String(answer.pct ?? '').trim()
  if (!pctText || !isUsableFlatTaxPct(Number(pctText))) {
    return 'Enter a rate above 0 and up to 100, like 8.25.'
  }
  if (!COUNTRY.test(upper(answer.country))) {
    return 'Enter the two-letter country code, like US.'
  }
  const state = upper(answer.state)
  if (state && !STATE.test(state)) return 'Enter the state code, like TX, or leave it blank.'
  return null
}

/**
 * The tax settings an answer saves, as the Taxes editor writes them, or null
 * for no write ("decide later", or an answer that is not one). Reads an
 * untrusted body, so anything it does not recognise is no answer.
 *
 * A fixed rate is the editor's Manual mode: the store's origin, and one rate
 * for that same place (country, and state when given), so the register,
 * which taxes by the store's origin, applies it, and so do online orders to
 * that place.
 */
export function newStoreTaxSettings(raw: unknown): TaxSettings | null {
  if (!raw || typeof raw !== 'object') return null
  const answer = raw as Record<string, unknown>
  const choice = answer['choice']
  if (choice === 'none') return { mode: 'none' }
  if (choice === 'stripe') return { mode: 'stripe' }
  if (choice !== 'manual') return null
  const typed: NewStoreTaxAnswer = {
    choice,
    pct: answer['pct'] as number | string | null,
    country: answer['country'] as string | null,
    state: answer['state'] as string | null,
  }
  if (newStoreTaxProblem(typed)) return null
  const country = upper(typed.country)
  const state = upper(typed.state)
  const pct = Number(String(typed.pct).trim())
  return {
    mode: 'manual',
    origin: { country, ...(state ? { state } : {}) },
    rates: [{ country, ...(state ? { state } : {}), pct }],
  }
}
