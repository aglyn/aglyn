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
 * Every card payment Aglyn opens asks for 3-D Secure through ONE seam
 * (AGL-3360).
 *
 * The platform's own SetupIntent requested 3DS after the 9/26 fraud
 * (AGL-3356); the Checkout Sessions every plugin opens for a site's
 * customers — storefront, cart, draft order, POS, reservation, booking
 * deposit, marketplace — sent nothing, so a tenant's shoppers got whatever
 * Stripe's default happened to be. They now share
 * `stripe-card-authentication.ts`, and this sweep keeps it that way: a file
 * that creates a Checkout Session, a SetupIntent or a PaymentIntent without
 * calling the helper fails here, including one written after this spec.
 *
 * Path-keyed on purpose: it reads source and imports nothing, so a plugin
 * added tomorrow is covered the day it lands.
 */

import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative, resolve } from 'path'
import {
  cardAuthenticationParams,
  INVOICE_REQUEST_THREE_D_SECURE_PARAM,
  invoiceCardAuthenticationParams,
  checkoutSessionCardAuthenticationParams,
  REQUEST_THREE_D_SECURE_PARAM,
  requestThreeDSecureFor,
} from '@aglyn/tenant-data-admin/server/stripe-card-authentication'

const REPO_ROOT = resolve(__dirname, '../../..')

/** Every shipped `.ts` under `dir`, specs and generated files excluded. */
function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      out.push(...sourceFiles(path))
    } else if (
      /\.tsx?$/.test(name) &&
      !/\.(spec|test)\.tsx?$/.test(name) &&
      !name.endsWith('.d.ts')
    ) {
      out.push(path)
    }
  }
  return out
}

/**
 * A request that CREATES a card payment or a saved card: the bare
 * collection URL of a Checkout Session, SetupIntent or PaymentIntent, as a
 * direct `fetch` or through a route's own `stripeRequest(…, 'setup_intents')`.
 * `…/checkout/sessions/${id}/expire` and reads by id do not match.
 */
const CREATES_A_CARD_PAYMENT =
  /api\.stripe\.com\/v1\/(checkout\/sessions|setup_intents|payment_intents)['`]|['`](setup_intents|payment_intents)['`]/

const SCANNED = ['libs/plugins', 'apps/console/app', 'apps/tenant/app', 'libs/tenant']

function creators(): string[] {
  return SCANNED.flatMap((root) => sourceFiles(resolve(REPO_ROOT, root)))
    .filter((file) => CREATES_A_CARD_PAYMENT.test(readFileSync(file, 'utf8')))
    .map((file) => relative(REPO_ROOT, file))
    .sort()
}

/**
 * Creators whose every PaymentIntent is `card_present`: the card is in a
 * Stripe Terminal reader, chip or tap, so there is no 3-D Secure to request
 * and `payment_method_options[card]` names a type the intent does not take.
 * Held below to that claim: the file must ask for `card_present` and must
 * not offer the online `card` type anywhere.
 */
const CARD_PRESENT_ONLY: Record<string, string> = {
  'libs/plugins/bookings/src/lib/server/in-person-payment.ts':
    'A booking paid in person on the native POS app\'s reader (AGL-3654).',
}

describe('3-D Secure is requested by every card payment, at one seam', () => {
  it('exempts only creators that really take the card in a reader', () => {
    for (const file of Object.keys(CARD_PRESENT_ONLY)) {
      const source = readFileSync(resolve(REPO_ROOT, file), 'utf8')
      expect([file, /['"]card_present['"]/.test(source)]).toEqual([file, true])
      expect([file, /['"]card['"]/.test(source)]).toEqual([file, false])
    }
  })

  it('finds the payment creators it is meant to guard', () => {
    // Pinned so a regex that stops matching cannot pass vacuously.
    const found = creators()
    for (const expected of [
      'apps/console/app/api/billing/profile/route.ts',
      'libs/plugins/bookings/src/lib/server.ts',
      'libs/plugins/commerce/src/lib/server/cart-checkout.ts',
      'libs/plugins/commerce/src/lib/server/checkout.ts',
      'libs/plugins/commerce/src/lib/server/draft-order.ts',
      'libs/plugins/commerce/src/lib/server/pos-order.ts',
      'libs/plugins/commerce/src/lib/server/quote-pay.ts',
      'libs/plugins/commerce/src/lib/server/reserve.ts',
      'libs/plugins/marketplace/src/lib/server/checkout.ts',
    ]) {
      expect(found).toContain(expected)
    }
  })

  it('every creator builds its params through the shared helper', () => {
    const offenders = creators().filter((file) => {
      const source = readFileSync(resolve(REPO_ROOT, file), 'utf8')
      if (file in CARD_PRESENT_ONLY) return false
      return !/\b(checkoutSessionCardAuthenticationParams|cardAuthenticationParams)\(/.test(
        source,
      )
    })
    // Confirming an EXISTING intent (the platform checkout confirms the
    // invoice's own PaymentIntent, whose card the SetupIntent above already
    // authenticated) reads it by id and never matches the pattern, so it is
    // not asked to challenge the customer a second time.
    expect(offenders).toEqual([])
  })

  it('no creator hand-writes the 3DS param instead of asking the helper', () => {
    const handWritten = creators().filter((file) =>
      readFileSync(resolve(REPO_ROOT, file), 'utf8').includes(
        REQUEST_THREE_D_SECURE_PARAM,
      ),
    )
    expect(handWritten).toEqual([])
  })
})

describe('stripe-card-authentication', () => {
  it('an Invoice asks the same question, under its own param (AGL-4049)', () => {
    expect(invoiceCardAuthenticationParams('one-time')).toEqual({
      'payment_settings[payment_method_options][card][request_three_d_secure]': 'automatic',
    })
    expect(invoiceCardAuthenticationParams('off-session')).toEqual({
      [INVOICE_REQUEST_THREE_D_SECURE_PARAM]: 'any',
    })
    const door = readFileSync(
      resolve(REPO_ROOT, 'libs/plugins/marketplace/src/lib/server/pay.ts'),
      'utf8',
    )
    expect(door).toContain("invoiceCardAuthenticationParams('one-time')")
    expect(door).not.toContain('request_three_d_secure')
  })

  it('asks for automatic 3DS on a one-time payment', () => {
    expect(requestThreeDSecureFor('one-time')).toBe('automatic')
    expect(checkoutSessionCardAuthenticationParams('payment')).toEqual({
      'payment_method_options[card][request_three_d_secure]': 'automatic',
    })
  })

  it('asks for 3DS on every capable card that is kept for later', () => {
    expect(cardAuthenticationParams('off-session')).toEqual({
      'payment_method_options[card][request_three_d_secure]': 'any',
    })
    expect(checkoutSessionCardAuthenticationParams('subscription')).toEqual({
      'payment_method_options[card][request_three_d_secure]': 'any',
    })
    expect(checkoutSessionCardAuthenticationParams('setup')).toEqual({
      'payment_method_options[card][request_three_d_secure]': 'any',
    })
  })
})

/*==========================================
 * EVERY PAYMENT DOOR IS CLASSIFIED (AGL-3363).
 *
 * A file that creates a card payment is either a VISITOR door — anyone on a
 * published site can open it — or a door only a signed-in merchant, member
 * or the platform reaches. A visitor door must be registered with
 * `{ cardPayment: true }`, so the tenant dispatcher holds it to the
 * card-testing counters, and must build Stripe's return URL through
 * `siteReturnUrl`/`siteReturnOrigin`, never from a `Referer` or `Origin`
 * header. A new creator fails here until it is classified.
 *=========================================*/

interface VisitorDoor {
  surface: 'visitor'
  /** The plugin barrel that registers the door, and the door's path. */
  barrel: string
  paths: string[]
}

type DoorClass = VisitorDoor | { surface: 'signed-in'; why: string }

const PAYMENT_DOORS: Record<string, DoorClass> = {
  'libs/plugins/commerce/src/lib/server/checkout.ts': {
    surface: 'visitor',
    barrel: 'libs/plugins/commerce/src/lib/server.ts',
    paths: ['commerce/checkout'],
  },
  'libs/plugins/commerce/src/lib/server/cart-checkout.ts': {
    surface: 'visitor',
    barrel: 'libs/plugins/commerce/src/lib/server.ts',
    paths: ['commerce/cart-checkout'],
  },
  'libs/plugins/commerce/src/lib/server/reserve.ts': {
    surface: 'visitor',
    barrel: 'libs/plugins/commerce/src/lib/server.ts',
    paths: ['commerce/reserve'],
  },
  'libs/plugins/bookings/src/lib/server.ts': {
    surface: 'visitor',
    barrel: 'libs/plugins/bookings/src/lib/server.ts',
    paths: ['bookings/book'],
  },
  // A quote's Pay button (AGL-4094), for whoever holds the signed pay link.
  'libs/plugins/commerce/src/lib/server/quote-pay.ts': {
    surface: 'visitor',
    barrel: 'libs/plugins/commerce/src/lib/server.ts',
    paths: ['commerce/quote-pay'],
  },
  'libs/plugins/commerce/src/lib/server/draft-order.ts': {
    surface: 'signed-in',
    why: 'a site editor creates the draft on the console surface',
  },
  'libs/plugins/commerce/src/lib/server/pos-order.ts': {
    surface: 'signed-in',
    why: 'a register operator rings it up on the console surface',
  },
  'libs/plugins/commerce/src/lib/server/pos-terminal.ts': {
    surface: 'signed-in',
    why: 'a register operator takes the card through commerce/pos-payment, behind authorizePosStaff',
  },
  'libs/plugins/bookings/src/lib/server/in-person-payment.ts': {
    surface: 'signed-in',
    why: "a site admin or editor takes the booking's card on the POS reader, behind the in-person gate",
  },
  'libs/plugins/marketplace/src/lib/server/checkout.ts': {
    surface: 'signed-in',
    why: 'a workspace member buys a listing on the console surface',
  },
  'apps/console/app/api/billing/profile/route.ts': {
    surface: 'signed-in',
    why: "the workspace's own card, behind the console session",
  },
  'libs/plugins/domains/src/lib/server/stripe.ts': {
    surface: 'signed-in',
    why: "holds a domain's price on the workspace's own saved card, from a domain order a member places on the console surface",
  },
  'libs/tenant/data/admin/src/lib/server/credit-card-fee.ts': {
    surface: 'signed-in',
    why: "pays Aglyn's own invoice that carries the credit card fee: from the console checkout, or the billing webhook on a renewal",
  },
}

/**
 * The two shapes a door used to take its return URL from the caller in: a
 * `Referer` accepted because it starts with `http`, and an `Origin` header
 * preferred over the site. Reading the header as a CANDIDATE for
 * `siteReturnUrl` is fine; trusting it is not.
 */
const HEADER_RETURN_URL = /referer\.startsWith\(['"]http|headers\.origin\s*\?\?/

describe('every payment door is classified, and a visitor door is guarded (AGL-3363)', () => {
  it('classifies exactly the files that create a card payment', () => {
    expect(creators()).toEqual(Object.keys(PAYMENT_DOORS).sort())
  })

  const visitorDoors = Object.entries(PAYMENT_DOORS).filter(
    (entry): entry is [string, VisitorDoor] => entry[1].surface === 'visitor',
  )

  it.each(visitorDoors)('%s is registered as a card-payment door', (_file, door) => {
    const barrel = readFileSync(resolve(REPO_ROOT, door.barrel), 'utf8')
    for (const path of door.paths) {
      const registration = new RegExp(
        `registerPluginApiRoute\\(\\s*'${path}',\\s*\\w+,\\s*(CARD_PAYMENT_DOOR|\\{\\s*cardPayment:\\s*true\\s*\\})`,
      )
      expect(barrel).toMatch(registration)
    }
  })

  it.each(visitorDoors)('%s returns the shopper to the site, not to a header', (file) => {
    const source = readFileSync(resolve(REPO_ROOT, file), 'utf8')
    expect(source).toMatch(/\bsiteReturn(Url|Origin)\(/)
    expect(source).not.toMatch(HEADER_RETURN_URL)
  })

  it('the subscription portal returns the member to the site, not to a header', () => {
    const source = readFileSync(
      resolve(REPO_ROOT, 'libs/plugins/commerce/src/lib/server/subscription-portal.ts'),
      'utf8',
    )
    expect(source).toMatch(/\bsiteReturnUrl\(/)
    expect(source).not.toMatch(HEADER_RETURN_URL)
  })
})
