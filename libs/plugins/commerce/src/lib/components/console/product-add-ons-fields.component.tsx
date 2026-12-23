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

import {
  Box,
  Button,
  Checkbox,
  Collapse,
  FormControlLabel,
  FormGroup,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material'
import { memo, useCallback, useId, useState } from 'react'
import * as CommerceModel from '../../model'
import {
  PRODUCT_CHOICE_BADGE_MAX,
  PRODUCT_CHOICE_NOTE_MAX,
  PRODUCT_COMBO_ITEM_MAX,
  PRODUCT_COMBO_MAX_ITEMS,
  PRODUCT_GROUP_NOTE_MAX,
} from '../../model/product-card-rules'
import { CardPictureField, type ProductMediaPick } from './product-builder-fields.component'
import type { ConsoleCurrencySetup } from './use-currency-setup'

type Patch = Partial<CommerceModel.HostProduct>

export interface ProductAddOnsFieldsProps {
  modifierGroups: readonly CommerceModel.ProductModifierGroup[]
  /** The product's options, to name what a choice is priced by. */
  options: readonly CommerceModel.ProductOption[]
  /** The product's variants, each of which a choice may be priced on. */
  variants: readonly Pick<CommerceModel.ProductVariant, 'id' | 'options'>[]
  update: (patch: Patch) => void
  /** Opens the media browser for a choice's picture (AGL-4205); without it, no picture is chosen. */
  pick?: ProductMediaPick
  /**
   * The store's other currencies (AGL-4248): with any, each choice may carry
   * a fixed amount in them. Without, nothing currency-related is drawn.
   */
  currencies?: ConsoleCurrencySetup
}

function newId(prefix: string): string {
  return `${prefix}${Math.random().toString(36).slice(2, 10)}`
}

/** Dollars as typed, to whole cents; blank is free. */
function centsFromDollars(value: string): number {
  const number = Math.round(Number(String(value).replace(/[^0-9.]/g, '')) * 100)
  return Number.isFinite(number) && number > 0 ? number : 0
}

/** Cents as the price field shows them; blank for free. */
function dollarsFromCents(cents: number | undefined): string {
  return cents ? (cents / 100).toFixed(2) : ''
}

/**
 * What a choice's per-variant prices are called (AGL-4100): by the one
 * option a product varies by ("Price by size"), else by variant.
 */
export function priceByLabel(options: readonly Pick<CommerceModel.ProductOption, 'name'>[]): string {
  const named = options.filter((option) => option.name?.trim())
  return named.length === 1 ? `Price by ${named[0].name.trim().toLowerCase()}` : 'Price by variant'
}

/** A new group, as the console makes it from now on: shown on the website (AGL-4100). */
export function newAddOnGroup(): CommerceModel.ProductModifierGroup {
  return {
    id: newId('g'),
    name: '',
    min: 0,
    max: 1,
    online: true,
    options: [{ id: newId('o'), name: '', priceCents: 0 }],
  }
}

/**
 * A new write-in (write-ins): one field the shopper types into,
 * such as a name to print or an engraving. Required, shown on the website,
 * free until the merchant sets what it adds.
 */
export function newWriteInGroup(): CommerceModel.ProductModifierGroup {
  return {
    id: newId('g'),
    name: '',
    kind: 'text',
    min: 1,
    max: 1,
    maxLength: CommerceModel.DEFAULT_WRITE_IN_LENGTH,
    online: true,
    options: [{ id: newId('o'), name: '', priceCents: 0 }],
  }
}

/**
 * The groups with every "Only show when" that no longer holds taken off: a
 * group whose choices were removed, or that now sits above the group it
 * depends on, is offered always again. Choices that are gone are dropped
 * from the condition; a condition with none left is dropped.
 */
export function withConditionsKept(
  groups: readonly CommerceModel.ProductModifierGroup[],
): CommerceModel.ProductModifierGroup[] {
  return groups.map((group, index) => {
    if (!group.showWhen) return group
    const parent = groups.slice(0, index).find((entry) => entry.id === group.showWhen?.groupId)
    const optionIds = (group.showWhen.optionIds ?? []).filter((id) =>
      parent?.options.some((option) => option.id === id),
    )
    if (!parent || CommerceModel.modifierGroupIsWriteIn(parent) || !optionIds.length) {
      const { showWhen: _gone, ...rest } = group
      return rest
    }
    return optionIds.length === group.showWhen.optionIds.length
      ? group
      : { ...group, showWhen: { groupId: parent.id, optionIds } }
  })
}

/**
 * The groups with one moved up (-1) or down (+1): the order the product's
 * page asks them in, its steps. Unchanged at either end, and never past the
 * group it depends on or one that depends on it.
 */
export function withGroupMoved(
  groups: readonly CommerceModel.ProductModifierGroup[],
  index: number,
  by: -1 | 1,
): CommerceModel.ProductModifierGroup[] {
  const other = index + by
  if (index < 0 || index >= groups.length || other < 0 || other >= groups.length) return [...groups]
  const [first, second] = by < 0 ? [groups[other], groups[index]] : [groups[index], groups[other]]
  if (second.showWhen?.groupId === first.id) return [...groups]
  const next = [...groups]
  next[index] = groups[other]
  next[other] = groups[index]
  return next
}

/**
 * The groups with a copy of one right after it: new ids for the group and
 * its choices, the same settings, "(copy)" on its name. One wall group
 * becomes left, back and right walls in two presses.
 */
export function withGroupCopied(
  groups: readonly CommerceModel.ProductModifierGroup[],
  index: number,
): CommerceModel.ProductModifierGroup[] {
  const group = groups[index]
  if (!group || groups.length >= CommerceModel.POS_MAX_MODIFIER_GROUPS) return [...groups]
  const copy: CommerceModel.ProductModifierGroup = {
    ...(JSON.parse(JSON.stringify(group)) as CommerceModel.ProductModifierGroup),
    id: newId('g'),
    name: group.name ? `${group.name} (copy)` : '',
    options: group.options.map((option) => ({
      ...(JSON.parse(JSON.stringify(option)) as CommerceModel.ProductModifierOption),
      id: newId('o'),
    })),
  }
  return [...groups.slice(0, index + 1), copy, ...groups.slice(index + 1)]
}

/** A group's "Only show when" set to these choices of an earlier group, or cleared. */
export function withShowWhen(
  group: CommerceModel.ProductModifierGroup,
  groupId: string,
  optionIds: readonly string[],
): CommerceModel.ProductModifierGroup {
  const { showWhen: _was, ...rest } = group
  return groupId && optionIds.length ? { ...rest, showWhen: { groupId, optionIds: [...optionIds] } } : rest
}

/**
 * A group's line under its heading set or cleared, and its pick shown as
 * the main picture or not. A cleared value is dropped, never stored empty.
 */
export function withGroupDisplay(
  group: CommerceModel.ProductModifierGroup,
  patch: { note?: string | null; previewOnPick?: boolean },
): CommerceModel.ProductModifierGroup {
  const next = { ...group }
  if ('note' in patch) {
    const note = String(patch.note ?? '').trim().slice(0, PRODUCT_GROUP_NOTE_MAX)
    if (note) next.note = note
    else delete next.note
  }
  if ('previewOnPick' in patch) {
    if (patch.previewOnPick) next.previewOnPick = true
    else delete next.previewOnPick
  }
  return next
}

/**
 * "Only show when": the earlier group of choices this group waits for, and
 * which of its choices show it. Offered from the second group on.
 */
function ShowWhenField(props: {
  group: CommerceModel.ProductModifierGroup
  earlier: readonly CommerceModel.ProductModifierGroup[]
  replace: (next: CommerceModel.ProductModifierGroup) => void
}) {
  const { group, earlier, replace } = props
  const parents = earlier.filter((entry) => !CommerceModel.modifierGroupIsWriteIn(entry))
  if (!parents.length) return null
  const parent = parents.find((entry) => entry.id === group.showWhen?.groupId)
  const chosen = group.showWhen?.optionIds ?? []
  return (
    <Stack spacing={1}>
      <TextField
        select
        size="small"
        label="Show this group"
        value={parent?.id ?? ''}
        onChange={(event) => {
          const id = String(event.target.value)
          const next = parents.find((entry) => entry.id === id)
          // A new group to wait for starts with all its choices; untick the ones that should not show this.
          replace(withShowWhen(group, id, next ? next.options.map((option) => option.id) : []))
        }}
        helperText={
          parent
            ? `Shown on the product’s page and at the register once one of these is picked. Its picks are dropped if that choice is taken back.`
            : 'Or wait for a choice in a group above, like a wall print that only shows with a wall.'
        }
        sx={{ maxWidth: (theme) => theme.spacing(48) }}
      >
        <MenuItem value="">{'Always'}</MenuItem>
        {parents.map((entry) => (
          <MenuItem key={entry.id} value={entry.id}>
            {`Only with a choice in “${entry.name || 'Untitled group'}”`}
          </MenuItem>
        ))}
      </TextField>
      {parent ? (
        <FormGroup row aria-label={`Choices in ${parent.name || 'the group'} that show ${group.name || 'this group'}`}>
          {parent.options.map((option) => (
            <FormControlLabel
              key={option.id}
              control={
                <Checkbox
                  size="small"
                  checked={chosen.includes(option.id)}
                  onChange={(event) =>
                    replace(
                      withShowWhen(
                        group,
                        parent.id,
                        parent.options
                          .map((entry) => entry.id)
                          .filter((id) => (id === option.id ? event.target.checked : chosen.includes(id))),
                      ),
                    )
                  }
                />
              }
              label={option.name || 'Untitled choice'}
            />
          ))}
        </FormGroup>
      ) : null}
    </Stack>
  )
}

/**
 * A write-in renamed: its one option carries the same name, so every reader
 * that names a pick by its option names the field.
 */
export function withWriteInName(
  group: CommerceModel.ProductModifierGroup,
  name: string,
): Partial<CommerceModel.ProductModifierGroup> {
  return { name, options: group.options.map((option, at) => (at === 0 ? { ...option, name } : option)) }
}

/**
 * A choice's prices by variant with one variant's price set or cleared. A
 * cleared price follows the choice's own; with none left the field is
 * dropped, never stored as `undefined` (the save is a client-direct write,
 * which refuses one).
 */
export function withVariantPrice(
  option: CommerceModel.ProductModifierOption,
  variantId: string,
  raw: string,
): CommerceModel.ProductModifierOption {
  const { priceCentsByVariant, ...rest } = option
  const next = { ...(priceCentsByVariant ?? {}) }
  if (raw.trim() === '') delete next[variantId]
  else next[variantId] = centsFromDollars(raw)
  return Object.keys(next).length ? { ...rest, priceCentsByVariant: next } : rest
}

/**
 * A choice's fixed amount in another currency (AGL-4248), set or cleared, in
 * minor units of that currency. A cleared amount converts again; with none
 * left the field is dropped, never stored as `undefined`. Something that is
 * not a price changes nothing.
 */
export function withCurrencyPrice(
  option: CommerceModel.ProductModifierOption,
  code: string,
  raw: string,
): CommerceModel.ProductModifierOption {
  const major = CommerceModel.parseMajorInput(raw)
  if (major === null) return option
  const { fixedPriceCents, ...rest } = option
  const next = CommerceModel.withCurrencyAmount(
    fixedPriceCents,
    code,
    major === undefined ? undefined : CommerceModel.majorToMinor(major, code),
  )
  return next ? { ...rest, fixedPriceCents: next } : rest
}

/**
 * A choice switched to "Priced in your quote" or back. Switched on, it loses
 * every price it had (its own, by option and by currency): the shop prices it
 * in the quote, and a priced quoted choice cannot be saved.
 */
export function withQuoted(
  option: CommerceModel.ProductModifierOption,
  quoted: boolean,
): CommerceModel.ProductModifierOption {
  const { quoted: _was, priceCentsByVariant, fixedPriceCents, ...rest } = option
  if (!quoted) {
    return {
      ...rest,
      ...(priceCentsByVariant ? { priceCentsByVariant } : {}),
      ...(fixedPriceCents ? { fixedPriceCents } : {}),
    }
  }
  return { ...rest, priceCents: 0, quoted: true }
}

/**
 * A group's choices with one marked "Picked to start" or not (AGL-4335). In a
 * group that allows one choice, marking one unmarks the others.
 */
export function withStartingPick(
  group: CommerceModel.ProductModifierGroup,
  optionId: string,
  on: boolean,
): CommerceModel.ProductModifierOption[] {
  return group.options.map((option) => {
    const next: CommerceModel.ProductModifierOption = { ...option }
    const picked = option.id === optionId ? on : group.max === 1 && on ? false : option.startsPicked === true
    if (picked) next.startsPicked = true
    else delete next.startsPicked
    return next
  })
}

/**
 * A choice with its card changed (AGL-4205): its picture, its note, or what
 * it includes as a combo, typed one item per line. A cleared field is
 * dropped, never stored as `undefined`.
 */
export function withChoiceCard(
  option: CommerceModel.ProductModifierOption,
  patch: { imageUrl?: string | null; note?: string | null; includes?: string | null; badge?: string | null },
): CommerceModel.ProductModifierOption {
  const next: CommerceModel.ProductModifierOption = { ...option }
  if ('imageUrl' in patch) {
    const url = String(patch.imageUrl ?? '').trim()
    if (url) next.imageUrl = url
    else delete next.imageUrl
  }
  if ('note' in patch) {
    const note = String(patch.note ?? '').trim().slice(0, PRODUCT_CHOICE_NOTE_MAX)
    if (note) next.note = note
    else delete next.note
  }
  if ('badge' in patch) {
    const badge = String(patch.badge ?? '').trim().slice(0, PRODUCT_CHOICE_BADGE_MAX)
    if (badge) next.badge = badge
    else delete next.badge
  }
  if ('includes' in patch) {
    const items = String(patch.includes ?? '')
      .split('\n')
      .map((item) => item.trim().slice(0, PRODUCT_COMBO_ITEM_MAX))
      .filter(Boolean)
      .slice(0, PRODUCT_COMBO_MAX_ITEMS)
    if (items.length) next.includes = items
    else delete next.includes
  }
  return next
}

interface WriteInFieldsProps {
  group: CommerceModel.ProductModifierGroup
  edit: (patch: Partial<CommerceModel.ProductModifierGroup>) => void
  remove: () => void
}

/**
 * One write-in in the editor (write-ins): what the field is
 * called, how long an answer can be, what a filled one adds, the note under
 * it, and whether it is required, numbers only and asked on the website.
 */
function WriteInFields(props: WriteInFieldsProps) {
  const { group, edit, remove } = props
  const option = group.options[0]
  const editOption = (next: CommerceModel.ProductModifierOption) =>
    edit({ options: group.options.map((entry, at) => (at === 0 ? next : entry)) })
  const example = `${group.name || 'Engraving'}: ${group.digitsOnly ? '27' : 'For Sam'}`
  return (
    <Stack spacing={1.5}>
      <Typography variant="overline" color="text.secondary">
        {'Write-in'}
      </Typography>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start', flexWrap: 'wrap', rowGap: 1 }}>
        <TextField
          label="Field name"
          size="small"
          value={group.name}
          placeholder="Engraving"
          onChange={(event) => edit(withWriteInName(group, event.target.value))}
          sx={{ flex: 1, minWidth: (theme) => theme.spacing(20) }}
        />
        <TextField
          label="Longest answer"
          size="small"
          value={group.maxLength ?? CommerceModel.DEFAULT_WRITE_IN_LENGTH}
          onChange={(event) =>
            edit({
              maxLength: Math.min(
                CommerceModel.MAX_WRITE_IN_LENGTH,
                Math.max(1, Math.round(Number(event.target.value) || 1)),
              ),
            })
          }
          helperText="Characters"
          sx={{ width: (theme) => theme.spacing(15) }}
          slotProps={{ htmlInput: { inputMode: 'numeric' } }}
        />
        <TextField
          label="Adds ($)"
          size="small"
          defaultValue={dollarsFromCents(option?.priceCents)}
          placeholder="0.00"
          onBlur={(event) => option && editOption({ ...option, priceCents: centsFromDollars(event.target.value) })}
          helperText="When filled in"
          sx={{ width: (theme) => theme.spacing(15) }}
          slotProps={{ htmlInput: { inputMode: 'decimal' } }}
        />
        <Button color="error" onClick={remove}>
          {'Remove write-in'}
        </Button>
      </Stack>
      <TextField
        label="Note"
        size="small"
        defaultValue={option?.note ?? ''}
        placeholder="Exactly as it should read"
        onBlur={(event) => option && editOption(withChoiceCard(option, { note: event.target.value }))}
        helperText="Shown under the field on the product’s page."
        slotProps={{ htmlInput: { maxLength: PRODUCT_CHOICE_NOTE_MAX } }}
      />
      <Stack direction="row" spacing={2} sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
        <FormControlLabel
          control={<Switch checked={group.min > 0} onChange={(event) => edit({ min: event.target.checked ? 1 : 0 })} />}
          label="Required"
        />
        <FormControlLabel
          control={
            <Switch checked={group.digitsOnly === true} onChange={(event) => edit({ digitsOnly: event.target.checked })} />
          }
          label="Numbers only"
        />
        <FormControlLabel
          control={<Switch checked={group.online === true} onChange={(event) => edit({ online: event.target.checked })} />}
          label="Show on the website"
        />
      </Stack>
      <Typography variant="caption" color="text.secondary">
        {`The answer goes on the order, the receipt and your order emails, like “${example}”.` +
          (group.online === true ? '' : ' Asked at the register only.')}
      </Typography>
    </Stack>
  )
}

/**
 * The product's add-ons (AGL-4100, from the register's modifiers of
 * AGL-3607): choices added to the item that are not stocked variants — walls
 * and printing on a canopy, a milk in a latte — each free or adding to the
 * price, and able to cost more on one variant than another. A group with a
 * minimum of 1 or more must be answered before the item is added. Each group
 * says whether the website's product page offers it; the register always
 * does.
 *
 * Offered on every store, with or without the point of sale, and saved with
 * the product, so editing it takes exactly what editing the product takes.
 * Memoized on its own props like every section of this editor (AGL-3423).
 */
export const ProductAddOnsFields = memo(function ProductAddOnsFields(
  props: ProductAddOnsFieldsProps,
) {
  const { modifierGroups, options, variants, update, pick, currencies } = props
  const helpId = useId()
  const [pricedByVariant, setPricedByVariant] = useState<Record<string, boolean>>({})
  const [inCurrenciesOpen, setInCurrenciesOpen] = useState<Record<string, boolean>>({})
  const others = currencies?.others ?? []
  const [cardOpen, setCardOpen] = useState<Record<string, boolean>>({})
  const setGroups = useCallback(
    // Every change keeps the "Only show when" conditions that still hold, and drops the rest.
    (groups: CommerceModel.ProductModifierGroup[]) => update({ modifierGroups: withConditionsKept(groups) }),
    [update],
  )
  const replaceGroup = (index: number, next: CommerceModel.ProductModifierGroup) =>
    setGroups(modifierGroups.map((group, at) => (at === index ? next : group)))
  const editGroup = (index: number, patch: Partial<CommerceModel.ProductModifierGroup>) =>
    setGroups(modifierGroups.map((group, at) => (at === index ? { ...group, ...patch } : group)))
  const replaceOption = (
    groupIndex: number,
    optionIndex: number,
    next: CommerceModel.ProductModifierOption,
  ) => {
    const group = modifierGroups[groupIndex]
    editGroup(groupIndex, {
      options: group.options.map((option, at) => (at === optionIndex ? next : option)),
    })
  }
  const editOption = (
    groupIndex: number,
    optionIndex: number,
    patch: Partial<CommerceModel.ProductModifierOption>,
  ) => replaceOption(groupIndex, optionIndex, { ...modifierGroups[groupIndex].options[optionIndex], ...patch })
  const problem = CommerceModel.modifierGroupsProblem(modifierGroups)
  const variesByVariant = variants.length > 1
  const byLabel = priceByLabel(options)

  return (
    <Stack spacing={2}>
      <Typography id={helpId} variant="body2" color="text.secondary">
        {'Add-ons are choices added to the item that don’t need their own stock, such as walls or ' +
          'printing on a canopy, or a milk in a latte. Each can be free or add to the price, and can ' +
          'cost more on a larger size. Show a group on the website to offer it on the product’s page; ' +
          'the register offers every group. A write-in asks the customer to type an answer, such as ' +
          'a name to print, an engraving or a cake message, and puts it on the order. A choice ' +
          'priced in your quote has no price yet: the customer can pick it and send it with a free ' +
          'mockup request, and it cannot be bought until you quote it.'}
      </Typography>
      {modifierGroups.map((group, groupIndex) => (
        <Box
          key={group.id}
          role="group"
          aria-label={group.name || 'Add-on group'}
          sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 2 }}
        >
          <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', mb: 1, flexWrap: 'wrap' }}>
            <Typography variant="overline" color="text.secondary" sx={{ mr: 'auto' }}>
              {`Group ${groupIndex + 1} of ${modifierGroups.length}`}
            </Typography>
            <Button
              size="small"
              aria-label={`Move ${group.name || 'group'} up`}
              disabled={groupIndex === 0 || group.showWhen?.groupId === modifierGroups[groupIndex - 1]?.id}
              onClick={() => setGroups(withGroupMoved(modifierGroups, groupIndex, -1))}
            >
              {'Move up'}
            </Button>
            <Button
              size="small"
              aria-label={`Move ${group.name || 'group'} down`}
              disabled={
                groupIndex === modifierGroups.length - 1 ||
                modifierGroups[groupIndex + 1]?.showWhen?.groupId === group.id
              }
              onClick={() => setGroups(withGroupMoved(modifierGroups, groupIndex, 1))}
            >
              {'Move down'}
            </Button>
            <Button
              size="small"
              aria-label={`Duplicate ${group.name || 'group'}`}
              disabled={modifierGroups.length >= CommerceModel.POS_MAX_MODIFIER_GROUPS}
              onClick={() => setGroups(withGroupCopied(modifierGroups, groupIndex))}
            >
              {'Duplicate'}
            </Button>
          </Stack>
          {CommerceModel.modifierGroupIsWriteIn(group) ? (
            <WriteInFields
              group={group}
              edit={(patch) => editGroup(groupIndex, patch)}
              remove={() => setGroups(modifierGroups.filter((_group, at) => at !== groupIndex))}
            />
          ) : (
          <Stack spacing={1.5}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start', flexWrap: 'wrap', rowGap: 1 }}>
              <TextField
                label="Group name"
                size="small"
                value={group.name}
                onChange={(event) => editGroup(groupIndex, { name: event.target.value })}
                sx={{ flex: 1, minWidth: (theme) => theme.spacing(20) }}
              />
              <TextField
                label="At least"
                size="small"
                value={group.min}
                onChange={(event) =>
                  editGroup(groupIndex, { min: Math.max(0, Math.round(Number(event.target.value) || 0)) })
                }
                helperText={group.min > 0 ? 'Required' : 'Optional'}
                sx={{ width: (theme) => theme.spacing(12) }}
                slotProps={{ htmlInput: { inputMode: 'numeric' } }}
              />
              <TextField
                label="At most"
                size="small"
                value={group.max}
                onChange={(event) =>
                  editGroup(groupIndex, { max: Math.max(1, Math.round(Number(event.target.value) || 1)) })
                }
                sx={{ width: (theme) => theme.spacing(12) }}
                slotProps={{ htmlInput: { inputMode: 'numeric' } }}
              />
              <Button
                color="error"
                onClick={() => setGroups(modifierGroups.filter((_group, at) => at !== groupIndex))}
              >
                {'Remove group'}
              </Button>
            </Stack>
            <FormControlLabel
              control={
                <Switch
                  checked={group.online === true}
                  onChange={(event) => editGroup(groupIndex, { online: event.target.checked })}
                />
              }
              label="Show on the website"
            />
            <Typography variant="caption" color="text.secondary">
              {group.online === true
                ? 'Offered on the product’s page and at the register.'
                : 'Offered at the register only.'}
            </Typography>
            <FormControlLabel
              control={
                <Switch
                  checked={group.nameOnOrder === true}
                  onChange={(event) => editGroup(groupIndex, { nameOnOrder: event.target.checked })}
                />
              }
              label="Name the group on the order"
            />
            <TextField
              label="Line under the heading"
              size="small"
              defaultValue={group.note ?? ''}
              placeholder="Pick the wall that shows off your brand"
              helperText="Shown under the group’s name when the product page shows picture cards."
              onBlur={(event) =>
                replaceGroup(groupIndex, withGroupDisplay(modifierGroups[groupIndex], { note: event.target.value }))
              }
              slotProps={{ htmlInput: { maxLength: PRODUCT_GROUP_NOTE_MAX } }}
            />
            <FormControlLabel
              control={
                <Switch
                  checked={group.previewOnPick === true}
                  onChange={(event) =>
                    replaceGroup(groupIndex, withGroupDisplay(group, { previewOnPick: event.target.checked }))
                  }
                />
              }
              label="Show the picked choice’s picture as the main picture"
            />
            <Typography variant="caption" color="text.secondary">
              {group.nameOnOrder === true
                ? `The order says “${group.name || 'Size'}: ${group.options[0]?.name || 'M'}”.`
                : `The order says “${group.options[0]?.name || 'M'}”. Turn this on when a choice ` +
                  'doesn’t say what it is on its own, like a size.'}
            </Typography>
            {group.options.map((option, optionIndex) => {
              const optionKey = `${group.id}:${option.id}`
              const byVariantOpen =
                pricedByVariant[optionKey] ?? Object.keys(option.priceCentsByVariant ?? {}).length > 0
              const hasCard = Boolean(option.imageUrl || option.note || option.badge || option.includes?.length)
              const cardShown = cardOpen[optionKey] ?? hasCard
              const currenciesShown =
                inCurrenciesOpen[optionKey] ?? Object.keys(option.fixedPriceCents ?? {}).length > 0
              const choiceLabel = option.name || 'this choice'
              return (
                <Box key={option.id}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 1 }}>
                    <TextField
                      label="Choice"
                      size="small"
                      value={option.name}
                      onChange={(event) => editOption(groupIndex, optionIndex, { name: event.target.value })}
                      sx={{ flex: 1, minWidth: (theme) => theme.spacing(20) }}
                    />
                    <TextField
                      // Remounted when the switch below clears the price.
                      key={option.quoted ? 'quoted' : 'priced'}
                      label="Adds ($)"
                      size="small"
                      disabled={option.quoted === true}
                      defaultValue={option.quoted ? '' : dollarsFromCents(option.priceCents)}
                      placeholder={option.quoted ? 'In quote' : '0.00'}
                      onBlur={(event) =>
                        editOption(groupIndex, optionIndex, { priceCents: centsFromDollars(event.target.value) })
                      }
                      sx={{ width: (theme) => theme.spacing(15) }}
                      slotProps={{ htmlInput: { inputMode: 'decimal' } }}
                    />
                    <FormControlLabel
                      control={
                        <Switch
                          checked={option.quoted === true}
                          onChange={(event) =>
                            replaceOption(groupIndex, optionIndex, withQuoted(option, event.target.checked))
                          }
                        />
                      }
                      label="Priced in your quote"
                    />
                    <FormControlLabel
                      control={
                        <Switch
                          checked={option.startsPicked === true}
                          onChange={(event) =>
                            editGroup(groupIndex, {
                              options: withStartingPick(group, option.id, event.target.checked),
                            })
                          }
                        />
                      }
                      label="Picked to start"
                    />
                    {variesByVariant && !option.quoted ? (
                      <Button
                        size="small"
                        aria-expanded={byVariantOpen}
                        onClick={() =>
                          setPricedByVariant((open) => ({ ...open, [optionKey]: !byVariantOpen }))
                        }
                      >
                        {byLabel}
                      </Button>
                    ) : null}
                    {others.length && !option.quoted ? (
                      <Button
                        size="small"
                        aria-expanded={currenciesShown}
                        onClick={() =>
                          setInCurrenciesOpen((open) => ({ ...open, [optionKey]: !currenciesShown }))
                        }
                      >
                        {'Other currencies'}
                      </Button>
                    ) : null}
                    <Button
                      size="small"
                      aria-expanded={cardShown}
                      onClick={() => setCardOpen((open) => ({ ...open, [optionKey]: !cardShown }))}
                    >
                      {'Picture, tag & combo'}
                    </Button>
                    <IconButton
                      aria-label={`Remove ${option.name || 'choice'}`}
                      onClick={() =>
                        editGroup(groupIndex, {
                          options: group.options.filter((_option, at) => at !== optionIndex),
                          max: Math.max(1, Math.min(group.max, group.options.length - 1)),
                        })
                      }
                    >
                      {'✕'}
                    </IconButton>
                  </Stack>
                  {variesByVariant ? (
                    <Collapse in={byVariantOpen && !option.quoted} unmountOnExit>
                      <Stack spacing={1} sx={{ pl: 2, pt: 1.5 }}>
                        <Typography variant="caption" color="text.secondary">
                          {`What “${option.name || 'this choice'}” adds on each. Leave one blank to use ` +
                            'the price above.'}
                        </Typography>
                        <Box
                          sx={{
                            display: 'grid',
                            gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' },
                            gap: 1,
                          }}
                        >
                          {variants.map((variant) => (
                            <TextField
                              key={variant.id}
                              label={CommerceModel.variantPriceLabel(variant)}
                              size="small"
                              defaultValue={dollarsFromCents(option.priceCentsByVariant?.[variant.id])}
                              placeholder={dollarsFromCents(option.priceCents) || '0.00'}
                              onBlur={(event) =>
                                replaceOption(
                                  groupIndex,
                                  optionIndex,
                                  withVariantPrice(
                                    modifierGroups[groupIndex].options[optionIndex],
                                    variant.id,
                                    event.target.value,
                                  ),
                                )
                              }
                              slotProps={{ htmlInput: { inputMode: 'decimal' } }}
                            />
                          ))}
                        </Box>
                      </Stack>
                    </Collapse>
                  ) : null}
                  {others.length && currencies ? (
                    <Collapse in={currenciesShown && !option.quoted} unmountOnExit>
                      <Stack spacing={1} sx={{ pl: 2, pt: 1.5 }}>
                        <Typography variant="caption" color="text.secondary">
                          {`What “${choiceLabel}” adds in each currency. Leave one blank to convert ` +
                            'the price above at the day’s rate.'}
                        </Typography>
                        <Box
                          sx={{
                            display: 'grid',
                            gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, minmax(0, 1fr))' },
                            gap: 1,
                          }}
                        >
                          {others.map((entry) => (
                            <TextField
                              key={entry.code}
                              label={`Adds (${entry.code})`}
                              size="small"
                              defaultValue={CommerceModel.minorToInput(
                                option.fixedPriceCents?.[entry.code],
                                entry.code,
                              )}
                              placeholder={CommerceModel.minorToInput(
                                CommerceModel.amountMinorIn(
                                  option.priceCents ?? 0,
                                  currencies.base,
                                  entry,
                                  currencies.rates,
                                ),
                                entry.code,
                              )}
                              onBlur={(event) =>
                                replaceOption(
                                  groupIndex,
                                  optionIndex,
                                  withCurrencyPrice(
                                    modifierGroups[groupIndex].options[optionIndex],
                                    entry.code,
                                    event.target.value,
                                  ),
                                )
                              }
                              slotProps={{ htmlInput: { inputMode: 'decimal' } }}
                            />
                          ))}
                        </Box>
                      </Stack>
                    </Collapse>
                  ) : null}
                  <Collapse in={cardShown} unmountOnExit>
                    <Stack spacing={1} sx={{ pl: 2, pt: 1.5 }}>
                      <Typography variant="caption" color="text.secondary">
                        {`What “${choiceLabel}” shows on its picture card. List what it includes to make it ` +
                          'a combo: shoppers can open the list on its card.'}
                      </Typography>
                      <CardPictureField
                        imageUrl={option.imageUrl}
                        label={choiceLabel}
                        pick={pick}
                        onChange={(imageUrl) =>
                          replaceOption(
                            groupIndex,
                            optionIndex,
                            withChoiceCard(modifierGroups[groupIndex].options[optionIndex], { imageUrl }),
                          )
                        }
                      />
                      <TextField
                        label="Note"
                        size="small"
                        defaultValue={option.note ?? ''}
                        placeholder="Blocks wind on one side"
                        onBlur={(event) =>
                          replaceOption(
                            groupIndex,
                            optionIndex,
                            withChoiceCard(modifierGroups[groupIndex].options[optionIndex], {
                              note: event.target.value,
                            }),
                          )
                        }
                        slotProps={{ htmlInput: { maxLength: PRODUCT_CHOICE_NOTE_MAX } }}
                      />
                      <TextField
                        label="Tag"
                        size="small"
                        defaultValue={option.badge ?? ''}
                        placeholder="Most popular"
                        helperText="A short tag on the card, like “Best value” or “10-year warranty”."
                        onBlur={(event) =>
                          replaceOption(
                            groupIndex,
                            optionIndex,
                            withChoiceCard(modifierGroups[groupIndex].options[optionIndex], {
                              badge: event.target.value,
                            }),
                          )
                        }
                        slotProps={{ htmlInput: { maxLength: PRODUCT_CHOICE_BADGE_MAX } }}
                      />
                      <TextField
                        label="Combo: what it includes"
                        size="small"
                        multiline
                        minRows={2}
                        defaultValue={Array.isArray(option.includes) ? option.includes.join('\n') : ''}
                        placeholder={'Full wall ×2\nSteel weights ×4\nRoller bag'}
                        helperText={`One item per line, up to ${PRODUCT_COMBO_MAX_ITEMS}. Leave it empty for a single choice.`}
                        onBlur={(event) =>
                          replaceOption(
                            groupIndex,
                            optionIndex,
                            withChoiceCard(modifierGroups[groupIndex].options[optionIndex], {
                              includes: event.target.value,
                            }),
                          )
                        }
                      />
                    </Stack>
                  </Collapse>
                </Box>
              )
            })}
            <Box>
              <Button
                onClick={() =>
                  editGroup(groupIndex, {
                    options: [...group.options, { id: newId('o'), name: '', priceCents: 0 }],
                  })
                }
                disabled={group.options.length >= CommerceModel.POS_MAX_MODIFIER_OPTIONS}
              >
                {'Add choice'}
              </Button>
            </Box>
          </Stack>
          )}
          <Box sx={{ mt: 1.5 }}>
            <ShowWhenField
              group={group}
              earlier={modifierGroups.slice(0, groupIndex)}
              replace={(next) => replaceGroup(groupIndex, next)}
            />
          </Box>
        </Box>
      ))}
      <Box>
        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          <Button
            variant="outlined"
            aria-describedby={helpId}
            onClick={() => setGroups([...modifierGroups, newAddOnGroup()])}
            disabled={modifierGroups.length >= CommerceModel.POS_MAX_MODIFIER_GROUPS}
          >
            {'New add-on group'}
          </Button>
          <Button
            variant="outlined"
            aria-describedby={helpId}
            onClick={() => setGroups([...modifierGroups, newWriteInGroup()])}
            disabled={modifierGroups.length >= CommerceModel.POS_MAX_MODIFIER_GROUPS}
          >
            {'New write-in'}
          </Button>
        </Stack>
      </Box>
      {problem && modifierGroups.length ? (
        <Typography variant="body2" color="warning.main">
          {problem}
        </Typography>
      ) : null}
    </Stack>
  )
})
