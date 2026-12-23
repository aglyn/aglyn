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

import type { HostAnnouncementBar } from '@aglyn/aglyn'
import { isEventSchemaType } from '@aglyn/aglyn/app-utils/collection-event'
import {
  NEXT_EVENT_TOKEN_PATTERN,
  nextEventToken,
} from '@aglyn/aglyn/app-utils/next-event-tokens'
import { resolveSiteTheme } from '@aglyn/aglyn/app-utils/site-theme'
import {
  paletteTokenToCssVar,
  parsePaletteTokenCssVar,
} from '@aglyn/shared-data-enums'
import {
  ColorPickerInput,
  SiteColorTokensProvider,
  useColorPickerTokenOptions,
} from '@aglyn/shared-ui-jsx-forms'
import {
  useFirestore,
  useFirestoreCollection,
  useFirestoreDoc,
} from '@aglyn/tenant-feature-instance'
import { Chip, MenuItem, Stack, TextField, Typography } from '@mui/material'
import { collection, doc, limit, query } from 'firebase/firestore'
import { useMemo } from 'react'
import {
  OVERLAY_COPY_HELPER_TEXT,
  type OverlayCopyEditor,
  shownAsTypedHelperText,
} from './use-overlay-copy-editor'

/** The event fields a bar's text can name, as the owner reads them. */
export const BAR_EVENT_FIELDS: ReadonlyArray<{
  field: string
  label: string
  sample: string
}> = [
  { field: 'title', label: 'Event name', sample: 'Spring Open' },
  { field: 'eventDates', label: 'Dates', sample: 'Mar 14, 2027' },
  { field: 'eventStartTime', label: 'Start time', sample: '9:00 AM' },
  { field: 'eventVenue', label: 'Venue', sample: 'Riverside Arena' },
  { field: 'eventPrice', label: 'Price', sample: '$25' },
]

/** The text a bar starts with when it begins following a collection. */
export const defaultNextEventBarText = (slug: string) =>
  `Next: ${nextEventToken(slug, 'title')} · ${nextEventToken(slug, 'eventDates')}`

/** Copy with every next-event token shown as a sample, for the preview. */
export function sampleNextEventText(text: string | undefined): string {
  return String(text ?? '').replace(
    NEXT_EVENT_TOKEN_PATTERN,
    (_, _slug: string, field: string) =>
      BAR_EVENT_FIELDS.find((entry) => entry.field === field)?.sample ?? '',
  )
}

/**
 * The event collections of a site, as `{ slug, name }`, for "Follow the next
 * event". A collection publishing as Event or Sports event is one.
 */
function useEventCollections(hostId: string) {
  const firestore = useFirestore()
  const { data } = useFirestoreCollection<any>(
    () => query(collection(firestore, 'hosts', hostId, 'collections'), limit(50)),
    [firestore, hostId],
    { idField: '$id' },
  )
  return useMemo(
    () =>
      (data ?? [])
        .filter(
          (entry: any) =>
            !entry.deletedAt && entry.slug && isEventSchemaType(entry.schemaType),
        )
        .map((entry: any) => ({
          slug: String(entry.slug),
          name: String(entry.name || entry.slug),
        })),
    [data],
  )
}

const BARE_PALETTE_PATH = /^[a-z]+(\.[a-zA-Z0-9]+)+$/

/**
 * A bar colour field: the Besigner's own colour picker, with the site's theme
 * colours as swatches. A theme colour is stored as `var(--mui-palette-…,
 * <colour>)`, the form the published bar resolves against the site's theme
 * and that still paints the right colour if it ever does not.
 */
function BarColorField(props: {
  label: string
  placeholder: string
  value: string | undefined
  onChange: (value: string) => void
}) {
  const { label, placeholder, value, onChange } = props
  const options = useColorPickerTokenOptions()
  const token = parsePaletteTokenCssVar(value)
  return (
    <ColorPickerInput
      label={label}
      size="small"
      placeholder={placeholder}
      clearable
      value={token ? token.path : (value ?? '')}
      onChange={(next) => {
        if (!BARE_PALETTE_PATH.test(next)) return onChange(next)
        const option = options.find((entry) => entry.value === next)
        onChange(paletteTokenToCssVar(next, option?.light ?? option?.dark))
      }}
      FormFieldGridProps={{ sx: { flex: 1, minWidth: 0 } }}
    />
  )
}

export interface AnnouncementBarFieldsProps {
  hostId: string
  /** The site document, for its theme colours. */
  host?: Record<string, unknown> | null
  value: Partial<HostAnnouncementBar>
  onChange: (patch: Partial<HostAnnouncementBar>) => void
  copy: OverlayCopyEditor
  required?: boolean
}

/**
 * The fields of an announcement bar (AGL-4292), the same in the site's bar
 * card and in a scheduled bar overlay: text, link, the next event it follows,
 * what it says when nothing is coming up, and its two colours.
 *
 * Each field has a full row of its own, so a long link or text is never cut
 * off, and the two colour pickers share the last row.
 */
export function AnnouncementBarFields(props: AnnouncementBarFieldsProps) {
  const { hostId, host, value, onChange, copy, required } = props
  const eventCollections = useEventCollections(hostId)
  const following = String(value.nextEventCollection ?? '')
  const textShownAsTyped = copy.shownAsTyped(value.text)
  // The site's own document when the caller has not read it: its theme is
  // what the colour swatches show.
  const firestore = useFirestore()
  const { data: readHost } = useFirestoreDoc<any>(
    () => (host === undefined ? doc(firestore, 'hosts', hostId) : null),
    [firestore, hostId, host === undefined],
  )
  const siteHost = host === undefined ? readHost : host
  const siteTheme = useMemo(() => resolveSiteTheme(siteHost as any), [siteHost])
  const hidesWhenNone = following && !String(value.noEventText ?? '').length

  const follow = (slug: string) => {
    const text = String(value.text ?? '')
    onChange({
      nextEventCollection: slug,
      ...(slug && !text.includes(`{{next.${slug}.`)
        ? { text: defaultNextEventBarText(slug) }
        : {}),
    })
  }

  return (
    <Stack spacing={2}>
      <TextField
        select
        size="small"
        label="Follow the next event"
        value={following}
        onChange={(event) => follow(event.target.value)}
        helperText={
          following
            ? 'When an event ends, the bar moves to the following one on its own.'
            : eventCollections.length
              ? 'Pick an event collection to keep the bar on its next event.'
              : 'Set a collection to publish as Event to follow its next event.'
        }
        fullWidth
      >
        <MenuItem value="">Off: show the text below as written</MenuItem>
        {eventCollections.map((entry) => (
          <MenuItem key={entry.slug} value={entry.slug}>
            {entry.name}
          </MenuItem>
        ))}
        {following && !eventCollections.some((entry) => entry.slug === following) ? (
          <MenuItem value={following}>{following}</MenuItem>
        ) : null}
      </TextField>
      <TextField
        label="Text"
        size="small"
        required={required}
        value={copy.editable(value.text)}
        onChange={(event) => onChange({ text: copy.stored(event.target.value) })}
        error={textShownAsTyped.length > 0}
        helperText={
          shownAsTypedHelperText(textShownAsTyped) ?? OVERLAY_COPY_HELPER_TEXT
        }
        multiline
        minRows={1}
        fullWidth
      />
      {following ? (
        <Stack direction="row" useFlexGap spacing={1} sx={{ flexWrap: 'wrap' }}>
          <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>
            {'Add from the event:'}
          </Typography>
          {BAR_EVENT_FIELDS.map((entry) => (
            <Chip
              key={entry.field}
              size="small"
              label={entry.label}
              onClick={() =>
                onChange({
                  text: `${String(value.text ?? '').trimEnd()} ${nextEventToken(following, entry.field)}`.trim(),
                })
              }
            />
          ))}
        </Stack>
      ) : null}
      <TextField
        label="Link (optional)"
        size="small"
        placeholder="/sale or https://…"
        value={value.href ?? ''}
        onChange={(event) => onChange({ href: event.target.value })}
        helperText={
          following ? "Leave empty to link to the event's own page." : undefined
        }
        fullWidth
      />
      {following ? (
        <>
          <TextField
            select
            size="small"
            label="When nothing is coming up"
            value={hidesWhenNone ? 'hide' : 'text'}
            onChange={(event) =>
              onChange({
                noEventText:
                  event.target.value === 'hide'
                    ? ''
                    : value.noEventText || 'More events coming soon',
              })
            }
            fullWidth
          >
            <MenuItem value="text">Show other text</MenuItem>
            <MenuItem value="hide">Hide the bar</MenuItem>
          </TextField>
          {hidesWhenNone ? null : (
            <>
              <TextField
                label="Text while nothing is coming up"
                size="small"
                value={value.noEventText ?? ''}
                onChange={(event) => onChange({ noEventText: event.target.value })}
                multiline
                fullWidth
              />
              <TextField
                label="Link while nothing is coming up (optional)"
                size="small"
                value={value.noEventHref ?? ''}
                onChange={(event) => onChange({ noEventHref: event.target.value })}
                fullWidth
              />
            </>
          )}
        </>
      ) : null}
      <SiteColorTokensProvider theme={siteTheme}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <BarColorField
            label="Background"
            placeholder="#111827"
            value={value.backgroundColor}
            onChange={(next) => onChange({ backgroundColor: next })}
          />
          <BarColorField
            label="Text color"
            placeholder="#ffffff"
            value={value.textColor}
            onChange={(next) => onChange({ textColor: next })}
          />
        </Stack>
      </SiteColorTokensProvider>
    </Stack>
  )
}
AnnouncementBarFields.displayName = 'AnnouncementBarFields'

export default AnnouncementBarFields
