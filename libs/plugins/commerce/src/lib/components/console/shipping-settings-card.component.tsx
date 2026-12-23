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
import * as CommerceModel from '../../model'
import { CardDisplay } from '@aglyn/shared-ui-jsx'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import {
  Alert,
  AlertTitle,
  Autocomplete,
  Button,
  Divider,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'
import { doc, setDoc } from 'firebase/firestore'
import { useCallback, useEffect, useState } from 'react'
import { useFirestore, useUser } from '@aglyn/tenant-feature-instance'
import {
  useFirestoreDoc,
  writeGuardedBySeed,
} from '@aglyn/tenant-feature-instance'
import { pluginDocsHelp } from '@aglyn/aglyn'
import {
  heldSaveLabel,
  isSeedChecking,
  seedCheckingText,
  useHeldSave,
  useSeedEdits,
} from '@aglyn/tenant-feature-instance/hooks/use-seed-edits'
import { useCurrencySetup } from './use-currency-setup'
import { useTypedNumberText } from './use-typed-number-text'

export interface ShippingSettingsCardProps {
  hostId: string
}

/** Every country checkout can ship to, plus rest of world, for a zone. */
const ZONE_COUNTRY_OPTIONS: string[] = [
  '*',
  ...[...CommerceModel.STRIPE_SHIPPING_COUNTRY_CODES].sort((a, b) =>
    zoneCountryLabel(a).localeCompare(zoneCountryLabel(b)),
  ),
]

function zoneCountryLabel(code: string): string {
  if (code === '*') return 'Rest of world'
  return CommerceModel.CHECKOUT_SHIPPING_COUNTRY_NAMES[code] ?? code
}

/**
 * Shipping settings (AGL-288): zones (countries, '*' = rest of world)
 * and rates (flat / free-over / subtotal or weight tiers), stored on
 * `hosts/{hostId}/settings/store` under `shipping`. Cart checkout (AGL-1707)
 * and buy-now (AGL-1720) both read this document and declare the rates as
 * Stripe `shipping_options` (`planCheckoutShipping`) — until those landed
 * nothing read it, and everything saved here was charged to nobody. Buy-now
 * resolves only for physical one-time sales; draft orders and POS still
 * resolve no shipping at all.
 *
 * WHAT A ZONE LAYOUT COSTS THE SHOPPER (AGL-1721). A session's rates are
 * charged as picked and never re-checked against the address, so the checkout
 * can only offer rates that hold for every country it will ship to. Saving
 * zones whose rates DIFFER therefore makes the storefront ask the shopper
 * where the parcel is going before it can price one, and a destination no
 * zone covers is refused outright rather than shipped for free. One zone, or
 * one '*' zone, needs neither: the shopper is asked nothing.
 *
 * AND THE MERCHANT HAS TO BE ABLE TO SEE IT (AGL-1791). Both consequences
 * were invisible here: a merchant saved zones and the checkouts they refused
 * were refused with nothing on this page saying so, which is a support ticket
 * from someone who did nothing wrong. The coverage block reads
 * `summarizeShippingCoverage` off the same `current` object the save writes,
 * so it moves as the form is typed rather than after a round trip.
 *
 * It escalates to a warning ONLY for a merchant who priced some destinations
 * and not others. A merchant whose rates reach nowhere is not misconfigured —
 * that store charges no shipping and refuses nobody — and warning them would
 * nag every store selling downloads.
 */
export function ShippingSettingsCard(props: ShippingSettingsCardProps) {
  const { hostId } = props
  // What was typed in the dollar boxes, so `4.` keeps its dot (AGL-4311).
  const typedNumbers = useTypedNumberText()
  const firestore = useFirestore()
  const { enqueueSnackbar } = useSnackbar()
  const {
    data: store,
    status: storeStatus,
    /**
     * The settings doc this form is seeded from is unconfirmed by the server
     * (AGL-1358). `current` is `draft ?? store?.shipping ?? {}` and the save
     * writes `{shipping: current}`, so `merge: true` protects the doc's other
     * maps and nothing inside this one — `zones` and `rates` are arrays, and
     * a merge replaces an array wholesale. Against a cached read, adding one
     * rate restores that snapshot's whole price table, and a zone that
     * disappears with it means `resolveShippingRates` matches nothing, which
     * is a checkout offering no shipping option at all.
     */
    fromCache: storeFromCache,
    listen: storeListen,
  } = useFirestoreDoc<any>(
    () => doc(firestore, 'hosts', hostId, 'settings', 'store'),
    [firestore, hostId],
  )
  // What was typed, kept as edits over the stored settings, and Save held
  // until the server has confirmed them (AGL-4047).
  const form = useSeedEdits<CommerceModel.ShippingSettings>(store?.shipping ?? {})
  const current = form.values
  const checking = isSeedChecking({ fromCache: storeFromCache, unreadable: storeStatus === 'error' })
  /*
   * Live carrier rates (AGL-3612) are offered only where a plugin quotes
   * carriers for this site — the server asks core's quoter seam. A rate
   * already saved as `carrier` stays editable either way, so a merchant can
   * still see and change what checkout falls back to.
   */
  const { data: user } = useUser()
  const [carrier, setCarrier] = useState<{
    available: boolean
    services: Array<{ serviceKey: string; label: string }>
  }>({ available: false, services: [] })
  useEffect(() => {
    let live = true
    authorizedFetch(user, `/api/commerce/shipping/carrier-rates?hostId=${encodeURIComponent(hostId)}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((answer) => {
        if (live && answer) setCarrier({ available: Boolean(answer.available), services: answer.services ?? [] })
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [hostId, user])
  const update = (patch: Partial<CommerceModel.ShippingSettings>) =>
    form.edit(patch)
  /*
   * The store's other currencies (AGL-4248), from the same settings doc, and
   * the day's rates for the converted figure each blank field stands for.
   */
  const { rates: fxRates } = useCurrencySetup(hostId)
  const storeBase = CommerceModel.storeBaseCurrency(store)
  const otherCurrencies = CommerceModel.otherStoreCurrencies(store?.currencies, storeBase)

  const updateZone = (
    index: number,
    patch: Partial<CommerceModel.ShippingZone> | null,
  ) => {
    const zones = [...(current.zones ?? [])]
    if (patch === null) {
      const removed = zones.splice(index, 1)[0]
      update({
        zones,
        rates: (current.rates ?? []).filter(
          (rate) => rate.zoneId !== removed?.id,
        ),
      })
      return
    }
    zones[index] = {
      id: Aglyn.createResourceUid(),
      name: '',
      countries: [],
      ...zones[index],
      ...patch,
    }
    update({ zones })
  }

  const updateRate = (
    index: number,
    patch: Partial<CommerceModel.ShippingRate> | null,
  ) => {
    const rates = [...(current.rates ?? [])]
    if (patch === null) rates.splice(index, 1)
    else {
      const next: CommerceModel.ShippingRate = {
        id: Aglyn.createResourceUid(),
        zoneId: current.zones?.[0]?.id ?? '',
        name: '',
        kind: 'flat',
        ...rates[index],
        ...patch,
      }
      // A field emptied on screen is taken off the rate, not stored as
      // `undefined`: this Firestore client rejects the whole save on one.
      for (const key of Object.keys(next) as (keyof CommerceModel.ShippingRate)[]) {
        if (next[key] === undefined) delete next[key]
      }
      rates[index] = next
    }
    update({ rates })
  }

  /**
   * One rate's price, or free-over threshold, in another currency
   * (AGL-4248). Blank is converted from the store-currency figure, and drops
   * the key: an emptied map is removed rather than stored as `undefined`.
   */
  const updateRateCurrency = (
    index: number,
    field: CurrencyMapField,
    code: string,
    raw: string,
  ) => {
    const rate = current.rates?.[index]
    if (!rate) return
    const major = CommerceModel.parseMajorInput(raw)
    if (major === null) return
    const map = CommerceModel.withCurrencyAmount(
      rate[field],
      code,
      major === undefined ? undefined : CommerceModel.majorToMinor(major, code),
    )
    const next: CommerceModel.ShippingRate = { ...rate }
    if (map) next[field] = map
    else delete next[field]
    const rates = [...(current.rates ?? [])]
    rates[index] = next
    update({ rates })
  }

  const handleSave = useCallback(async () => {
    /**
     * Refuse a save whose seed the server never confirmed (AGL-1358).
     *
     * No create path to exempt: this is a FIXED document path, so the empty
     * `{}` that `store?.shipping ?? {}` yields when the cache has never seen
     * the map is not the harmless blank a fresh uid would be — it replaces
     * the real zones and rates with nothing.
     *
     * The guard WRAPS the write — an early return is a shape you can keep
     * while losing the protection.
     */
    const written = form.edits
    const verdict = await writeGuardedBySeed(
      {
        subject: 'shipping settings',
        unreadable: storeStatus === 'error',
        fromCache: storeFromCache,
        listen: storeListen,
      },
      async () => {
        await setDoc(
          doc(firestore, 'hosts', hostId, 'settings', 'store'),
          { shipping: current },
          { merge: true },
        )
      },
    )
    // Before `settle`, so a refusal keeps every zone and rate that
    // was typed on screen.
    if (!verdict.ok) {
      return void enqueueSnackbar(verdict.message, {
        variant: 'warning',
        persist: false,
      })
    }
    form.settle(written)
    enqueueSnackbar('Shipping settings saved', {
      variant: 'success',
      persist: false,
    })
  }, [current, form, firestore, hostId, enqueueSnackbar, storeStatus, storeFromCache, storeListen])

  /**
   * Recomputed from `current` on every render, so the block answers for what
   * is typed rather than for what was last saved — a merchant deleting the
   * zone that covered France should see France go uncovered before they
   * commit it, not after.
   */
  const coverage = CommerceModel.summarizeShippingCoverage(current)
  const words = CommerceModel.describeShippingCoverage(coverage)
  /**
   * The one-click half of the fix: a zone claiming everywhere the merchant
   * has not named. It adds the ZONE only — a rate on it prices the parcel,
   * and choosing that price is the merchant's call, not ours. A rate row
   * defaulted here would post at whatever we picked, and a blank flat rate
   * resolves to free.
   */
  const addRestOfWorldZone = () =>
    updateZone(current.zones?.length ?? 0, {
      name: 'Rest of world',
      countries: ['*'],
    })

  const usd = (cents: number | undefined) =>
    cents == null ? '' : String(cents / 100)
  const cents = (raw: string) =>
    raw.trim() === '' ? undefined : Math.round(Number(raw) * 100)
  const tierCents = (raw: string) => Math.round((Number(raw) || 0) * 100)
  const tierUpTo = (kind: CommerceModel.ShippingRate['kind'], raw: string) => {
    const value = Number(raw) || 0
    return kind === 'weight_tiers' ? Math.round(value) : Math.round(value * 100)
  }

  // A press while Save is held is kept, and saves once confirmed (AGL-4047).
  const held = useHeldSave(handleSave, {
    checking,
    subject: 'shipping settings',
    onRefused: (message) => enqueueSnackbar(message, { variant: 'warning', persist: false }),
  })

  return (
    <CardDisplay
      header={'Shipping'}
      help={pluginDocsHelp('shipping', { anchor: '#zones-and-rates' })}
      contentGutterX
      contentGutterY
    >
      <Stack spacing={1.5}>
        <Typography variant="subtitle2">{'Zones'}</Typography>
        {(current.zones ?? []).map((zone, index) => (
          <Stack key={zone.id} direction="row" spacing={1}>
            <TextField
              label="Zone name"
              value={zone.name}
              onChange={(event) =>
                updateZone(index, { name: event.target.value })
              }
              size="small"
              sx={{ width: 180 }}
            />
            <Autocomplete
              multiple
              size="small"
              sx={{ flex: 1, minWidth: 240 }}
              options={ZONE_COUNTRY_OPTIONS}
              value={zone.countries}
              filterSelectedOptions
              getOptionLabel={zoneCountryLabel}
              onChange={(_event, countries) =>
                updateZone(index, {
                  // Rest of world stands alone: a zone that names it AND a
                  // country says the same thing twice.
                  countries:
                    countries.at(-1) === '*'
                      ? ['*']
                      : countries.filter((code) => code !== '*'),
                })
              }
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Countries"
                  placeholder={zone.countries.length ? '' : 'Search countries, or Rest of world'}
                />
              )}
            />
            <Button
              size="small"
              color="error"
              onClick={() => updateZone(index, null)}
            >
              {'✕'}
            </Button>
          </Stack>
        ))}
        <Button
          size="small"
          sx={{ alignSelf: 'flex-start' }}
          onClick={() => updateZone(current.zones?.length ?? 0, {})}
        >
          {'Add zone'}
        </Button>

        <Divider />
        <Typography variant="subtitle2">{'Rates'}</Typography>
        {(current.rates ?? []).map((rate, index) => (
          <Stack key={rate.id} spacing={1}>
            <Stack direction="row" spacing={1}>
              <TextField
                label="Zone"
                value={rate.zoneId}
                onChange={(event) =>
                  updateRate(index, { zoneId: event.target.value })
                }
                size="small"
                select
                sx={{ width: 150 }}
              >
                {(current.zones ?? []).map((zone) => (
                  <MenuItem key={zone.id} value={zone.id}>
                    {zone.name || zone.countries.join(',')}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                label="Name"
                value={rate.name}
                onChange={(event) =>
                  updateRate(index, { name: event.target.value })
                }
                size="small"
                sx={{ flex: 1 }}
                placeholder="Standard"
                /**
                 * A rate with no name is DROPPED at checkout, silently
                 * (AGL-1791): Stripe requires a `display_name`, so
                 * `resolveCheckoutShippingOptions` skips the row rather than
                 * emit a session Stripe would reject. Saved blank it looks
                 * like a priced rate on this page and is not one anywhere
                 * else, which is the same invisibility the coverage block
                 * below exists to end — said on the row that causes it,
                 * because the block can only report the destination it costs.
                 */
                error={!rate.name.trim()}
                helperText={
                  rate.name.trim() ? undefined : 'Needed — checkout drops it'
                }
              />
              <TextField
                label="Type"
                value={rate.kind}
                onChange={(event) =>
                  updateRate(index, {
                    kind: event.target.value as CommerceModel.ShippingRate['kind'],
                  })
                }
                size="small"
                select
                sx={{ width: 170 }}
              >
                <MenuItem value="flat">{'Flat'}</MenuItem>
                <MenuItem value="free_over">{'Free over subtotal'}</MenuItem>
                <MenuItem value="price_tiers">{'Subtotal tiers'}</MenuItem>
                <MenuItem value="weight_tiers">{'Weight tiers'}</MenuItem>
                {carrier.available || rate.kind === 'carrier' ? (
                  <MenuItem value="carrier">{'Carrier rates'}</MenuItem>
                ) : null}
              </TextField>
              <Button
                size="small"
                color="error"
                onClick={() => updateRate(index, null)}
              >
                {'✕'}
              </Button>
            </Stack>
            {rate.kind === 'carrier' ? (
              <CarrierRateFields
                rate={rate}
                services={carrier.services}
                available={carrier.available}
                fallbacks={(current.rates ?? []).filter(
                  (other) =>
                    other.id !== rate.id &&
                    other.zoneId === rate.zoneId &&
                    other.kind !== 'carrier',
                )}
                onChange={(patch) => updateRate(index, patch)}
              />
            ) : rate.kind === 'flat' || rate.kind === 'free_over' ? (
              <Stack direction="row" spacing={1}>
                <TextField
                  label="Price ($)"
                  value={typedNumbers.show(`amount-${index}`, rate.amountCents, cents, usd)}
                  onChange={(event) => {
                    typedNumbers.type(`amount-${index}`, event.target.value)
                    updateRate(index, { amountCents: cents(event.target.value) })
                  }}
                  size="small"
                  sx={{ width: 120 }}
                  slotProps={{ htmlInput: { inputMode: 'decimal' } }}
                />
                {rate.kind === 'free_over' ? (
                  <TextField
                    label="Free at subtotal ($)"
                    value={typedNumbers.show(`free-over-${index}`, rate.freeOverCents, cents, usd)}
                    onChange={(event) => {
                      typedNumbers.type(`free-over-${index}`, event.target.value)
                      updateRate(index, {
                        freeOverCents: cents(event.target.value),
                      })
                    }}
                    size="small"
                    sx={{ width: 160 }}
                    slotProps={{ htmlInput: { inputMode: 'decimal' } }}
                  />
                ) : null}
              </Stack>
            ) : null}
            {(rate.kind === 'flat' || rate.kind === 'free_over') && otherCurrencies.length ? (
              <RateCurrencyFields
                rate={rate}
                base={storeBase}
                currencies={otherCurrencies}
                rates={fxRates}
                onChange={(field, code, raw) => updateRateCurrency(index, field, code, raw)}
              />
            ) : null}
            {rate.kind === 'carrier' || rate.kind === 'flat' || rate.kind === 'free_over' ? null : (
              <Stack spacing={1} sx={{ pl: 2 }}>
                {(rate.tiers ?? []).map((tier, tierIndex) => (
                  <Stack key={tierIndex} direction="row" spacing={1}>
                    <TextField
                      label={
                        rate.kind === 'weight_tiers'
                          ? 'Up to (g)'
                          : 'Up to subtotal ($)'
                      }
                      value={typedNumbers.show(
                        `tier-up-to-${index}-${tierIndex}`,
                        tier.upTo,
                        (text) => tierUpTo(rate.kind, text),
                        (upTo) => String(rate.kind === 'weight_tiers' ? upTo : upTo / 100),
                      )}
                      onChange={(event) => {
                        typedNumbers.type(`tier-up-to-${index}-${tierIndex}`, event.target.value)
                        const tiers = [...(rate.tiers ?? [])]
                        tiers[tierIndex] = {
                          ...tier,
                          upTo: tierUpTo(rate.kind, event.target.value),
                        }
                        updateRate(index, { tiers })
                      }}
                      size="small"
                      sx={{ width: 160 }}
                      slotProps={{ htmlInput: { inputMode: 'decimal' } }}
                    />
                    <TextField
                      label="Price ($)"
                      value={typedNumbers.show(
                        `tier-price-${index}-${tierIndex}`,
                        tier.amountCents,
                        tierCents,
                        (amountCents) => String(amountCents / 100),
                      )}
                      onChange={(event) => {
                        typedNumbers.type(`tier-price-${index}-${tierIndex}`, event.target.value)
                        const tiers = [...(rate.tiers ?? [])]
                        tiers[tierIndex] = {
                          ...tier,
                          amountCents: tierCents(event.target.value),
                        }
                        updateRate(index, { tiers })
                      }}
                      size="small"
                      sx={{ width: 120 }}
                      slotProps={{ htmlInput: { inputMode: 'decimal' } }}
                    />
                    <Button
                      size="small"
                      color="error"
                      onClick={() =>
                        updateRate(index, {
                          tiers: (rate.tiers ?? []).filter(
                            (_item, itemIndex) => itemIndex !== tierIndex,
                          ),
                        })
                      }
                    >
                      {'✕'}
                    </Button>
                  </Stack>
                ))}
                <Button
                  size="small"
                  sx={{ alignSelf: 'flex-start' }}
                  onClick={() =>
                    updateRate(index, {
                      tiers: [
                        ...(rate.tiers ?? []),
                        { upTo: 0, amountCents: 0 },
                      ],
                    })
                  }
                >
                  {'Add tier'}
                </Button>
              </Stack>
            )}
            {rate.kind === 'carrier' ? null : (
              <RateConditionFields
                rate={rate}
                currencies={otherCurrencies}
                onChange={(patch) => updateRate(index, patch)}
                onCurrencyChange={(field, code, raw) => updateRateCurrency(index, field, code, raw)}
              />
            )}
          </Stack>
        ))}
        <Button
          size="small"
          disabled={(current.zones?.length ?? 0) === 0}
          sx={{ alignSelf: 'flex-start' }}
          onClick={() => updateRate(current.rates?.length ?? 0, {})}
        >
          {'Add rate'}
        </Button>

        <Stack spacing={0}>
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={Boolean(current.localPickup)}
                onChange={(event) =>
                  update({ localPickup: event.target.checked })
                }
              />
            }
            label="Offer free local pickup"
          />
          {/*
            What the toggle does NOT do, said on the toggle (AGL-2325). It
            used to silently switch off every "we don't ship there" refusal,
            because pickup resolved for every destination and checkout read a
            non-empty list as coverage. It no longer does — but a merchant
            reading one line of label still has to be told that turning
            collection on is not the same as adding a destination.
          */}
          <Typography variant="caption" color="text.secondary">
            {
              'A free collection choice at checkout. It does not widen where ' +
              'you ship — a destination none of your rates reaches is still ' +
              'turned away. To let buyers choose WHERE to collect, with hours ' +
              'and a ready-for-pickup email, turn on pickup for a location ' +
              'under Inventory locations; this choice then gives way to it.'
            }
          </Typography>
        </Stack>

        <Divider />
        <Typography variant="subtitle2">{'Coverage'}</Typography>
        {coverage.unserved.length > 0 ? (
          <Alert
            severity="warning"
            action={
              coverage.hasRestOfWorldZone ? undefined : (
                <Button
                  size="small"
                  color="inherit"
                  onClick={addRestOfWorldZone}
                >
                  {'Add rest-of-world zone'}
                </Button>
              )
            }
          >
            <AlertTitle>{words.headline}</AlertTitle>
            {words.detail}
          </Alert>
        ) : (
          <Typography variant="caption" color="text.secondary">
            {words.note}
          </Typography>
        )}
        {words.asks ? (
          <Typography variant="caption" color="text.secondary">
            {words.asks}
          </Typography>
        ) : null}
        {(current.rates ?? []).some((rate) => rate.kind !== 'carrier' && CommerceModel.rateHasConditions(rate)) ? (
          <Typography variant="caption" color="text.secondary">
            {
              'Rates with conditions are offered only to orders that meet them, so the destinations above are covered for some orders. An order that meets no rate of its zone is told shipping is not available.'
            }
          </Typography>
        ) : null}

        <Button
          variant="contained"
          color="primary"
          size="small"
          disabled={!form.dirty || held.saving}
          onClick={held.press}
          sx={{ alignSelf: 'flex-start' }}
        >
          {heldSaveLabel(held, 'Save shipping settings')}
        </Button>
        {form.dirty && checking ? (
          <Typography variant="body2" color="text.secondary" role="status">
            {seedCheckingText('shipping settings')}
          </Typography>
        ) : null}
      </Stack>
    </CardDisplay>
  )
}
ShippingSettingsCard.displayName = 'ShippingSettingsCard'

export default ShippingSettingsCard

interface CarrierRateFieldsProps {
  rate: CommerceModel.ShippingRate
  services: Array<{ serviceKey: string; label: string }>
  available: boolean
  /** The zone's other rates, any of which checkout may fall back to. */
  fallbacks: CommerceModel.ShippingRate[]
  onChange: (patch: Partial<CommerceModel.ShippingRate>) => void
}

/**
 * A carrier rate's options (AGL-3612): which services checkout offers, what
 * is added to each quote, and the zone's rate offered when no live quote is.
 */
function CarrierRateFields(props: CarrierRateFieldsProps) {
  const { rate, services, available, fallbacks, onChange } = props
  const options = rate.carrier ?? {}
  const set = (patch: Partial<CommerceModel.CarrierRateSettings>) =>
    onChange({ carrier: { ...options, ...patch } })
  // What was typed, so `2.` keeps its dot (AGL-4311).
  const typedNumbers = useTypedNumberText()
  const markupPct = (raw: string) => {
    const pct = Number(raw)
    return Number.isFinite(pct) && pct > 0 ? Math.min(pct, 500) : 0
  }
  const handlingCents = (raw: string) => {
    const dollars = Number(raw)
    return Number.isFinite(dollars) && dollars > 0 ? Math.round(dollars * 100) : 0
  }
  const picked = new Set(options.services ?? [])
  return (
    <Stack spacing={1} sx={{ pl: 2 }}>
      {!available ? (
        <Alert severity="info">
          {'Live carrier rates are not available on this site right now, so checkout offers the fallback rate.'}
        </Alert>
      ) : null}
      <Typography variant="caption" color="text.secondary">
        {'Shoppers see each carrier’s price for their address. Leave every service unticked to offer all of them.'}
      </Typography>
      <Stack direction="row" sx={{ flexWrap: 'wrap', columnGap: 2 }}>
        {services.map((service) => (
          <FormControlLabel
            key={service.serviceKey}
            control={
              <Switch
                size="small"
                checked={picked.has(service.serviceKey)}
                onChange={(event) =>
                  set({
                    services: event.target.checked
                      ? [...picked, service.serviceKey]
                      : [...picked].filter((key) => key !== service.serviceKey),
                  })
                }
              />
            }
            label={service.label}
          />
        ))}
      </Stack>
      <Stack direction="row" spacing={1}>
        <TextField
          label="Markup (%)"
          value={typedNumbers.show('markup', options.markupPct, markupPct)}
          onChange={(event) => {
            typedNumbers.type('markup', event.target.value)
            set({ markupPct: markupPct(event.target.value) })
          }}
          size="small"
          sx={{ width: 120 }}
          slotProps={{ htmlInput: { inputMode: 'decimal' } }}
        />
        <TextField
          label="Handling fee ($)"
          value={typedNumbers.show('handling', options.handlingCents, handlingCents, (stored) =>
            stored ? String(stored / 100) : '',
          )}
          onChange={(event) => {
            typedNumbers.type('handling', event.target.value)
            set({ handlingCents: handlingCents(event.target.value) })
          }}
          size="small"
          sx={{ width: 150 }}
          slotProps={{ htmlInput: { inputMode: 'decimal' } }}
        />
        <TextField
          select
          label="If no live rate"
          value={options.fallbackRateId ?? ''}
          onChange={(event) => set({ fallbackRateId: event.target.value })}
          size="small"
          sx={{ minWidth: 200 }}
          error={!options.fallbackRateId}
          helperText={
            options.fallbackRateId ? undefined : 'Pick a rate of this zone, or checkout can’t price without a quote'
          }
        >
          <MenuItem value="">{'None'}</MenuItem>
          {fallbacks.map((fallback) => (
            <MenuItem key={fallback.id} value={fallback.id}>
              {fallback.name || 'Unnamed rate'}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
    </Stack>
  )
}

/** The per-currency maps a rate carries (AGL-4248, AGL-4255). */
type CurrencyMapField =
  | 'amountsByCurrency'
  | 'freeOverByCurrency'
  | 'minSubtotalByCurrency'
  | 'maxSubtotalByCurrency'

/** Every condition field, cleared together when the merchant removes them (AGL-4255). */
const NO_CONDITIONS: Partial<CommerceModel.ShippingRate> = {
  minSubtotalCents: undefined,
  maxSubtotalCents: undefined,
  minSubtotalByCurrency: undefined,
  maxSubtotalByCurrency: undefined,
  minGrams: undefined,
  maxGrams: undefined,
}

interface RateConditionFieldsProps {
  rate: CommerceModel.ShippingRate
  currencies: CommerceModel.StoreCurrency[]
  onChange: (patch: Partial<CommerceModel.ShippingRate>) => void
  onCurrencyChange: (field: CurrencyMapField, code: string, raw: string) => void
}

/**
 * A rate's conditions (AGL-4255), as Shopify sets them: offered only to
 * carts whose order price, or whose item weight, falls between a minimum and
 * a maximum. One basis at a time; switching clears the other's figures.
 */
function RateConditionFields(props: RateConditionFieldsProps) {
  const { rate, currencies, onChange, onCurrencyChange } = props
  const byWeight = rate.minGrams != null || rate.maxGrams != null
  const has = CommerceModel.rateHasConditions(rate)
  const [adding, setAdding] = useState<null | 'price' | 'weight'>(null)
  // What was typed, so `25.` keeps its dot (AGL-4311).
  const typedNumbers = useTypedNumberText()
  const basis: 'price' | 'weight' = has ? (byWeight ? 'weight' : 'price') : (adding ?? 'price')
  const usd = (cents: number | undefined) => (cents == null ? '' : String(cents / 100))
  const cents = (raw: string) => (raw.trim() === '' || !Number.isFinite(Number(raw)) ? undefined : Math.max(0, Math.round(Number(raw) * 100)))
  const grams = (raw: string) => (raw.trim() === '' || !Number.isFinite(Number(raw)) ? undefined : Math.max(0, Math.round(Number(raw))))
  // Emptying every figure keeps the block open while the merchant types.
  const keep = (patch: Partial<CommerceModel.ShippingRate>) => {
    setAdding(basis)
    onChange(patch)
  }
  if (!has && adding === null) {
    return (
      <Button size="small" sx={{ alignSelf: 'flex-start' }} onClick={() => setAdding('price')}>
        {'Add conditions'}
      </Button>
    )
  }
  const minMax =
    rate.minSubtotalCents != null && rate.maxSubtotalCents != null && rate.minSubtotalCents > rate.maxSubtotalCents
      ? 'The minimum is above the maximum, so no order gets this rate.'
      : rate.minGrams != null && rate.maxGrams != null && rate.minGrams > rate.maxGrams
        ? 'The minimum is above the maximum, so no order gets this rate.'
        : ''
  return (
    <Stack spacing={1} sx={{ pl: 2 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <TextField
          label="Conditions"
          value={basis}
          onChange={(event) => {
            const next = event.target.value as 'price' | 'weight'
            setAdding(next)
            if (next !== basis) onChange(NO_CONDITIONS)
          }}
          size="small"
          select
          sx={{ width: 220 }}
        >
          <MenuItem value="price">{'Based on order price'}</MenuItem>
          <MenuItem value="weight">{'Based on item weight'}</MenuItem>
        </TextField>
        <Button
          size="small"
          color="error"
          onClick={() => {
            setAdding(null)
            onChange(NO_CONDITIONS)
          }}
        >
          {'Remove conditions'}
        </Button>
      </Stack>
      {basis === 'price' ? (
        <Stack direction="row" spacing={1}>
          <TextField
            label="Minimum order price ($)"
            value={typedNumbers.show('min', rate.minSubtotalCents, cents, usd)}
            onChange={(event) => {
              typedNumbers.type('min', event.target.value)
              keep({ minSubtotalCents: cents(event.target.value) })
            }}
            size="small"
            sx={{ width: 200 }}
            slotProps={{ htmlInput: { inputMode: 'decimal' } }}
          />
          <TextField
            label="Maximum order price ($)"
            value={typedNumbers.show('max', rate.maxSubtotalCents, cents, usd)}
            onChange={(event) => {
              typedNumbers.type('max', event.target.value)
              keep({ maxSubtotalCents: cents(event.target.value) })
            }}
            size="small"
            sx={{ width: 200 }}
            slotProps={{ htmlInput: { inputMode: 'decimal' } }}
          />
        </Stack>
      ) : (
        <Stack direction="row" spacing={1}>
          <TextField
            label="Minimum weight (g)"
            value={rate.minGrams ?? ''}
            onChange={(event) => keep({ minGrams: grams(event.target.value) })}
            size="small"
            sx={{ width: 200 }}
            slotProps={{ htmlInput: { inputMode: 'numeric' } }}
          />
          <TextField
            label="Maximum weight (g)"
            value={rate.maxGrams ?? ''}
            onChange={(event) => keep({ maxGrams: grams(event.target.value) })}
            size="small"
            sx={{ width: 200 }}
            slotProps={{ htmlInput: { inputMode: 'numeric' } }}
          />
        </Stack>
      )}
      {basis === 'price' && currencies.length
        ? currencies.map((entry) => (
            <Stack key={entry.code} direction="row" spacing={1}>
              <TextField
                key={`${rate.id}-min-${entry.code}`}
                label={`Minimum (${entry.code})`}
                defaultValue={CommerceModel.minorToInput(rate.minSubtotalByCurrency?.[entry.code], entry.code)}
                placeholder="Converted"
                onBlur={(event) => onCurrencyChange('minSubtotalByCurrency', entry.code, event.target.value)}
                size="small"
                sx={{ width: 200 }}
                slotProps={{ htmlInput: { inputMode: 'decimal' } }}
              />
              <TextField
                key={`${rate.id}-max-${entry.code}`}
                label={`Maximum (${entry.code})`}
                defaultValue={CommerceModel.minorToInput(rate.maxSubtotalByCurrency?.[entry.code], entry.code)}
                placeholder="Converted"
                onBlur={(event) => onCurrencyChange('maxSubtotalByCurrency', entry.code, event.target.value)}
                size="small"
                sx={{ width: 200 }}
                slotProps={{ htmlInput: { inputMode: 'decimal' } }}
              />
            </Stack>
          ))
        : null}
      <Typography variant="caption" color={minMax ? 'error' : 'text.secondary'}>
        {minMax ||
          (basis === 'price'
            ? 'Checkout offers this rate only when the order, before discounts, is within these amounts. Leave one blank for no limit.'
            : 'Checkout offers this rate only when the items weigh within these amounts. Leave one blank for no limit.')}
      </Typography>
    </Stack>
  )
}

interface RateCurrencyFieldsProps {
  rate: CommerceModel.ShippingRate
  base: string
  currencies: CommerceModel.StoreCurrency[]
  rates: CommerceModel.FxRates | undefined
  onChange: (
    field: CurrencyMapField,
    code: string,
    raw: string,
  ) => void
}

/**
 * A flat or free-over rate in each other currency the store sells in
 * (AGL-4248). A blank field is converted at the day's rate, and shows the
 * converted figure as its placeholder; a typed one is charged as typed.
 */
function RateCurrencyFields(props: RateCurrencyFieldsProps) {
  const { rate, base, currencies, rates, onChange } = props
  const converted = (minor: number | undefined, entry: CommerceModel.StoreCurrency) =>
    minor == null
      ? ''
      : CommerceModel.minorToInput(
          CommerceModel.amountMinorIn(minor, base, entry, rates),
          entry.code,
        )
  return (
    <Stack spacing={1} sx={{ pl: 2 }}>
      <Typography variant="caption" color="text.secondary">
        {'In other currencies. Leave one blank to convert it from the price above.'}
      </Typography>
      {currencies.map((entry) => (
        <Stack key={entry.code} direction="row" spacing={1}>
          <TextField
            key={`${rate.id}-amount-${entry.code}`}
            label={`Price (${entry.code})`}
            defaultValue={CommerceModel.minorToInput(rate.amountsByCurrency?.[entry.code], entry.code)}
            placeholder={converted(rate.amountCents ?? 0, entry)}
            onBlur={(event) => onChange('amountsByCurrency', entry.code, event.target.value)}
            size="small"
            sx={{ width: 140 }}
            slotProps={{ htmlInput: { inputMode: 'decimal' } }}
          />
          {rate.kind === 'free_over' ? (
            <TextField
              key={`${rate.id}-free-${entry.code}`}
              label={`Free at subtotal (${entry.code})`}
              defaultValue={CommerceModel.minorToInput(rate.freeOverByCurrency?.[entry.code], entry.code)}
              placeholder={converted(rate.freeOverCents, entry)}
              onBlur={(event) => onChange('freeOverByCurrency', entry.code, event.target.value)}
              size="small"
              sx={{ width: 190 }}
              slotProps={{ htmlInput: { inputMode: 'decimal' } }}
            />
          ) : null}
        </Stack>
      ))}
    </Stack>
  )
}
