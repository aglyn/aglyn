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

/**
 * The event fields of an entry (AGL-4292), shown when its collection
 * publishes events (Event or Sports event).
 *
 * Plain form fields — date and time pickers, a venue, an address, rows of
 * prices — so an owner adds a race by filling in one entry. The page's
 * structured data, the Upcoming/Past lists and the `{{entry.event*}}` tokens
 * all read what this writes; nobody edits a page for it.
 *
 * The buffer is FLAT strings, like every other field of the entry editor,
 * because the editor's dirty check compares its fields with `!==`. Prices are
 * the one list, carried as rows and serialized to a string for that check.
 */

// Leaf module, not the barrel: the entry specs mock the barrel as a closed
// world (see `entry-detail-page.component.tsx`).
import {
  COLLECTION_EVENT_CURRENCY_DEFAULT,
  COLLECTION_EVENT_OFFERS_MAX,
  COLLECTION_EVENT_STATUSES,
  type CollectionEntryEvent,
  type CollectionEventAddress,
  normalizeCollectionEntryEvent,
} from '@aglyn/aglyn/app-utils/collection-event'
import { supportedTimeZones } from '@aglyn/aglyn/app-utils/collection-entry-date'
import { mdiDeleteOutline, mdiPlus } from '@aglyn/shared-data-mdi'
import { MdiIcon } from '@aglyn/shared-ui-jsx'
import {
  Button,
  IconButton,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import { useMemo } from 'react'

/** The editor's buffer for the event, every field a string. */
export interface EntryEventEditorState {
  eventStartDate: string
  eventStartTime: string
  eventEndDate: string
  eventEndTime: string
  eventTimeZone: string
  eventVenueName: string
  eventStreetAddress: string
  eventLocality: string
  eventRegion: string
  eventPostalCode: string
  eventCountry: string
  /** JSON of `{ label, price }[]`, prices as typed. */
  eventOffers: string
  eventCurrency: string
  eventStatus: string
  eventRegistrationUrl: string
}

export const BLANK_ENTRY_EVENT_EDITOR: EntryEventEditorState = {
  eventStartDate: '',
  eventStartTime: '',
  eventEndDate: '',
  eventEndTime: '',
  eventTimeZone: '',
  eventVenueName: '',
  eventStreetAddress: '',
  eventLocality: '',
  eventRegion: '',
  eventPostalCode: '',
  eventCountry: '',
  eventOffers: '[]',
  eventCurrency: '',
  eventStatus: 'scheduled',
  eventRegistrationUrl: '',
}

interface OfferRow {
  label: string
  price: string
}

const parseOffers = (value: string): OfferRow[] => {
  try {
    const rows = JSON.parse(value)
    return Array.isArray(rows)
      ? rows.map((row) => ({
          label: String(row?.label ?? ''),
          price: String(row?.price ?? ''),
        }))
      : []
  } catch {
    return []
  }
}

/** The buffer for a stored entry's `event` map. */
export function eventEditorStateFor(value: unknown): EntryEventEditorState {
  const event = normalizeCollectionEntryEvent(value)
  if (!event) return { ...BLANK_ENTRY_EVENT_EDITOR }
  return {
    eventStartDate: event.startDate,
    eventStartTime: event.startTime ?? '',
    eventEndDate: event.endDate ?? '',
    eventEndTime: event.endTime ?? '',
    eventTimeZone: event.timeZone ?? '',
    eventVenueName: event.venueName ?? '',
    eventStreetAddress: event.address?.streetAddress ?? '',
    eventLocality: event.address?.addressLocality ?? '',
    eventRegion: event.address?.addressRegion ?? '',
    eventPostalCode: event.address?.postalCode ?? '',
    eventCountry: event.address?.addressCountry ?? '',
    eventOffers: JSON.stringify(
      (event.offers ?? []).map((offer) => ({
        label: offer.label ?? '',
        price: offer.price === undefined ? '' : String(offer.price),
      })),
    ),
    eventCurrency: event.currency ?? '',
    eventStatus: event.status ?? 'scheduled',
    eventRegistrationUrl: event.registrationUrl ?? '',
  }
}

/**
 * The buffer for a NEW entry: the venue starts as the business's own
 * address, which is where most of a small promoter's events happen. An owner
 * whose event is elsewhere types over it.
 */
export function eventEditorStateForNewEntry(
  businessName: string | undefined,
  businessAddress: CollectionEventAddress | undefined,
): EntryEventEditorState {
  return {
    ...BLANK_ENTRY_EVENT_EDITOR,
    ...addressPatch(businessAddress),
    eventVenueName: businessAddress ? (businessName ?? '').trim() : '',
  }
}

const addressPatch = (
  address: CollectionEventAddress | undefined,
): Partial<EntryEventEditorState> => ({
  eventStreetAddress: (address?.streetAddress ?? '').trim(),
  eventLocality: (address?.addressLocality ?? '').trim(),
  eventRegion: (address?.addressRegion ?? '').trim(),
  eventPostalCode: (address?.postalCode ?? '').trim(),
  eventCountry: (address?.addressCountry ?? '').trim(),
})

/**
 * What the save writes as `event`, or `null` when no start date is set —
 * an entry with no date is not an event, so the field is removed.
 */
export function eventPayloadFrom(
  state: EntryEventEditorState,
): CollectionEntryEvent | null {
  const draft = {
    startDate: state.eventStartDate,
    startTime: state.eventStartTime,
    endDate: state.eventEndDate,
    endTime: state.eventEndTime,
    timeZone: state.eventTimeZone,
    venueName: state.eventVenueName,
    address: {
      streetAddress: state.eventStreetAddress,
      addressLocality: state.eventLocality,
      addressRegion: state.eventRegion,
      postalCode: state.eventPostalCode,
      addressCountry: state.eventCountry,
    },
    offers: parseOffers(state.eventOffers),
    currency: state.eventCurrency,
    status: state.eventStatus,
    registrationUrl: state.eventRegistrationUrl,
  }
  return normalizeCollectionEntryEvent(draft) ?? null
}

/** Why the start date is required, said where it is typed. */
export function eventFieldsProblem(
  state: EntryEventEditorState,
): string | undefined {
  if (!state.eventStartDate) {
    return 'Add a start date. Without one this entry is not listed as an event.'
  }
  if (state.eventEndDate && state.eventEndDate < state.eventStartDate) {
    return 'The end date is before the start date.'
  }
  const link = state.eventRegistrationUrl.trim()
  if (link && !/^https?:\/\/\S+$/i.test(link)) {
    return 'The registration link must start with https://'
  }
  return undefined
}

export interface EntryEventFieldsProps {
  value: EntryEventEditorState
  onChange: (patch: Partial<EntryEventEditorState>) => void
  /** The site's zone, named in the time zone picker's default option. */
  siteTimeZone?: string
  /** Business details → address, offered as the venue. */
  businessName?: string
  businessAddress?: CollectionEventAddress
}

export default function EntryEventFields(props: EntryEventFieldsProps) {
  const { value, onChange, siteTimeZone, businessName, businessAddress } =
    props
  const zones = useMemo(() => supportedTimeZones(), [])
  const offers = parseOffers(value.eventOffers)
  const setOffers = (rows: OfferRow[]) =>
    onChange({ eventOffers: JSON.stringify(rows) })
  const problem = eventFieldsProblem(value)
  const hasBusinessAddress = Boolean(
    businessAddress &&
      Object.values(businessAddress).some(
        (field) => typeof field === 'string' && field.trim(),
      ),
  )
  const field = (
    key: keyof EntryEventEditorState,
    label: string,
    extra?: Partial<Parameters<typeof TextField>[0]>,
  ) => (
    <TextField
      size="small"
      fullWidth
      label={label}
      value={value[key]}
      onChange={(event) => onChange({ [key]: event.target.value })}
      {...extra}
    />
  )
  const dateProps = {
    type: 'date',
    slotProps: { inputLabel: { shrink: true } },
  } as const
  const timeProps = {
    type: 'time',
    slotProps: { inputLabel: { shrink: true } },
  } as const

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        {field('eventStartDate', 'Start date', {
          ...dateProps,
          required: true,
          error: !value.eventStartDate,
        })}
        {field('eventStartTime', 'Start time', {
          ...timeProps,
          helperText: 'Blank for all day',
        })}
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        {field('eventEndDate', 'End date', {
          ...dateProps,
          helperText: 'Blank for a one-day event',
        })}
        {field('eventEndTime', 'End time', {
          ...timeProps,
          helperText: 'Blank to run to the end of the day',
        })}
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        {field('eventTimeZone', 'Time zone', {
          select: true,
          helperText: 'Where the event happens',
          children: [
            <MenuItem key="" value="">
              {siteTimeZone
                ? `The site's time zone (${siteTimeZone})`
                : "The site's time zone"}
            </MenuItem>,
            ...zones.map((zone) => (
              <MenuItem key={zone} value={zone}>
                {zone}
              </MenuItem>
            )),
          ],
        })}
        {field('eventStatus', 'Status', {
          select: true,
          helperText: 'Search results show a canceled or postponed event as one',
          children: COLLECTION_EVENT_STATUSES.map((status) => (
            <MenuItem key={status.value} value={status.value}>
              {status.label}
            </MenuItem>
          )),
        })}
      </Stack>

      <Typography variant="subtitle2">Venue</Typography>
      {field('eventVenueName', 'Venue name')}
      {field('eventStreetAddress', 'Street address')}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        {field('eventLocality', 'City')}
        {field('eventRegion', 'State or region')}
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        {field('eventPostalCode', 'Postal code')}
        {field('eventCountry', 'Country')}
      </Stack>
      <Stack
        direction="row"
        spacing={1}
        sx={{ alignItems: 'center', justifyContent: 'space-between' }}
      >
        <Typography variant="caption" color="text.secondary">
          A blank address uses your business address from Business details.
        </Typography>
        {hasBusinessAddress && (
          <Button
            size="small"
            onClick={() =>
              onChange({
                ...addressPatch(businessAddress),
                ...(value.eventVenueName || !businessName
                  ? {}
                  : { eventVenueName: businessName }),
              })
            }
          >
            Use business address
          </Button>
        )}
      </Stack>

      <Typography variant="subtitle2">Prices</Typography>
      {offers.map((offer, index) => (
        <Stack
          // Rows have no identity beyond their position.
          key={index}
          direction="row"
          spacing={1}
          sx={{ alignItems: 'flex-start' }}
        >
          <TextField
            size="small"
            fullWidth
            label="What it is for"
            placeholder="Adult entry"
            value={offer.label}
            onChange={(event) =>
              setOffers(
                offers.map((row, at) =>
                  at === index ? { ...row, label: event.target.value } : row,
                ),
              )
            }
          />
          <TextField
            size="small"
            label="Price"
            placeholder="20"
            value={offer.price}
            sx={{ width: 140, flexShrink: 0 }}
            slotProps={{ htmlInput: { inputMode: 'decimal' } }}
            onChange={(event) =>
              setOffers(
                offers.map((row, at) =>
                  at === index
                    ? { ...row, price: event.target.value.replace(/[^\d.]/g, '') }
                    : row,
                ),
              )
            }
          />
          <Tooltip title="Remove this price">
            <IconButton
              aria-label="Remove this price"
              onClick={() => setOffers(offers.filter((_, at) => at !== index))}
            >
              <MdiIcon path={mdiDeleteOutline.path} />
            </IconButton>
          </Tooltip>
        </Stack>
      ))}
      <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
        <Button
          size="small"
          startIcon={<MdiIcon path={mdiPlus.path} />}
          disabled={offers.length >= COLLECTION_EVENT_OFFERS_MAX}
          onClick={() => setOffers([...offers, { label: '', price: '' }])}
        >
          Add a price
        </Button>
        {offers.length > 0 &&
          field('eventCurrency', 'Currency', {
            fullWidth: false,
            placeholder: COLLECTION_EVENT_CURRENCY_DEFAULT,
            sx: { width: 120 },
            slotProps: { htmlInput: { maxLength: 3 } },
            onChange: (event) =>
              onChange({
                eventCurrency: event.target.value
                  .toUpperCase()
                  .replace(/[^A-Z]/g, ''),
              }),
          })}
      </Stack>

      {field('eventRegistrationUrl', 'Registration or tickets link', {
        placeholder: 'https://',
        helperText: 'Where visitors sign up or buy tickets',
      })}

      {problem && (
        <Typography variant="caption" color="warning.main" role="status">
          {problem}
        </Typography>
      )}
    </Stack>
  )
}
