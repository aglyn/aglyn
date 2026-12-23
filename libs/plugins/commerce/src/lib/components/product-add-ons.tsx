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

import Checkbox from '@mui/material/Checkbox'
import FormControl from '@mui/material/FormControl'
import FormControlLabel from '@mui/material/FormControlLabel'
import FormGroup from '@mui/material/FormGroup'
import FormHelperText from '@mui/material/FormHelperText'
import FormLabel from '@mui/material/FormLabel'
import MenuItem from '@mui/material/MenuItem'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import {
  modifierGroupIsWriteIn,
  modifierGroupRequired,
  modifierOptionIsQuoted,
  modifierOptionPriceCents,
  shownModifierGroups,
  withoutHiddenPicks,
  writeInMaxLength,
  writeInProblem,
  type ModifierSelection,
  type ProductModifierGroup,
  type ProductModifierOption,
} from '../model/product-modifiers'

export interface ProductAddOnsProps {
  /** The groups the website shows, as the product's page received them. */
  groups: readonly ProductModifierGroup[]
  /** Draw only these groups; `groups` still carries every one, for what each depends on. */
  onlyGroupIds?: readonly string[]
  /** The variant picked: a choice priced by variant shows its price on it. */
  variantId?: string
  value: readonly ModifierSelection[]
  onChange: (next: ModifierSelection[]) => void
  /** The store's money, e.g. `$1,250.00`. */
  formatCents: (cents: number) => string
  /**
   * What a choice adds, in the shopper's currency (AGL-4248): its fixed
   * amount there when it has one. Absent: `formatCents` of its store price.
   */
  formatAddOn?: (option: ProductModifierOption, variantId?: string | null) => string
  disabled?: boolean
}

/** The picks with one group's answer replaced, in the groups' own order. */
export function withGroupAnswer(
  groups: readonly ProductModifierGroup[],
  value: readonly ModifierSelection[],
  groupId: string,
  optionIds: readonly string[],
): ModifierSelection[] {
  const others = value.filter((pick) => pick.groupId !== groupId)
  const answer = optionIds.map((optionId) => ({ groupId, optionId }))
  const order = new Map(groups.map((group, index) => [group.id, index]))
  return [...others, ...answer].sort(
    (a, b) => (order.get(a.groupId) ?? 0) - (order.get(b.groupId) ?? 0),
  )
}

/**
 * The picks with a write-in's answer replaced (write-ins): the
 * text as typed so far, kept while it is being typed; an empty answer leaves
 * the group unanswered. The server cleans and checks it.
 */
export function withWriteInAnswer(
  groups: readonly ProductModifierGroup[],
  value: readonly ModifierSelection[],
  group: ProductModifierGroup,
  text: string,
): ModifierSelection[] {
  const option = group.options[0]
  const others = value.filter((pick) => pick.groupId !== group.id)
  const answer = option && text.trim() ? [{ groupId: group.id, optionId: option.id, text }] : []
  const order = new Map(groups.map((entry, index) => [entry.id, index]))
  return [...others, ...answer].sort((x, y) => (order.get(x.groupId) ?? 0) - (order.get(y.groupId) ?? 0))
}

export interface ProductWriteInFieldProps {
  group: ProductModifierGroup
  groups: readonly ProductModifierGroup[]
  variantId?: string
  value: readonly ModifierSelection[]
  onChange: (next: ModifierSelection[]) => void
  formatCents: (cents: number) => string
  formatAddOn?: (option: ProductModifierOption, variantId?: string | null) => string
  disabled?: boolean
}

/** What a choice adds, as money: the shopper's formatter when given, else the store's. */
export function addOnMoney(
  option: ProductModifierOption,
  variantId: string | null | undefined,
  formatCents: (cents: number) => string,
  formatAddOn?: (option: ProductModifierOption, variantId?: string | null) => string,
): string {
  return formatAddOn ? formatAddOn(option, variantId) : formatCents(modifierOptionPriceCents(option, variantId))
}

/**
 * One write-in on a product's page: a text field named after the group, with
 * the merchant's note, what a filled answer adds and a count of characters
 * under it, or what is wrong with what was typed.
 */
export function ProductWriteInField(props: ProductWriteInFieldProps) {
  const { group, groups, variantId, value, onChange, formatCents, formatAddOn, disabled } = props
  const option = group.options[0]
  const text = value.find((pick) => pick.groupId === group.id)?.text ?? ''
  const limit = writeInMaxLength(group)
  const problem = writeInProblem(group, text)
  const cents = option ? modifierOptionPriceCents(option, variantId) : 0
  const hint = [option?.note, cents > 0 && option ? `Adds ${addOnMoney(option, variantId, formatCents, formatAddOn)}` : null, `${Array.from(text).length}/${limit}`]
    .filter(Boolean)
    .join(' · ')
  return (
    <TextField
      size="small"
      fullWidth
      required={modifierGroupRequired(group)}
      disabled={disabled}
      label={group.name}
      value={text}
      error={Boolean(problem)}
      onChange={(event) => onChange(withWriteInAnswer(groups, value, group, event.target.value))}
      helperText={problem ?? hint}
      slotProps={{
        htmlInput: {
          maxLength: limit,
          ...(group.digitsOnly ? { inputMode: 'numeric', pattern: '[0-9]*' } : {}),
        },
      }}
    />
  )
}

/** What a group asks for, said under it. */
export function addOnGroupHint(group: Pick<ProductModifierGroup, 'min' | 'max'>): string {
  if (group.max === 1) return group.min > 0 ? 'Choose one' : 'Optional'
  if (group.min > 0 && group.min === group.max) return `Choose ${group.min}`
  if (group.min > 0) return `Choose ${group.min} to ${group.max}`
  return `Choose up to ${group.max}`
}

/**
 * The add-ons a product's page offers (AGL-4100): a group that takes one
 * choice is a select, one that takes several is a set of checkboxes, each
 * choice with what it adds on the picked variant. A required group is marked
 * as the form builder marks a required field. Its own chunk, loaded only by a
 * product that has add-ons on the website.
 */
export function ProductAddOns(props: ProductAddOnsProps) {
  const { groups, onlyGroupIds, variantId, value, onChange: setValue, formatCents, formatAddOn, disabled } = props
  const shown = shownModifierGroups(groups, value).filter((group) => !onlyGroupIds || onlyGroupIds.includes(group.id))
  // Only when: a group waits for its choice, and un-picking it takes its picks along.
  const onChange = (next: ModifierSelection[]) => setValue(withoutHiddenPicks(groups, next))
  const priceLabel = (option: ProductModifierOption) => {
    if (modifierOptionIsQuoted(option)) return `${option.name} (priced in your quote)`
    const cents = modifierOptionPriceCents(option, variantId)
    return cents > 0
      ? `${option.name} (+${addOnMoney(option, variantId, formatCents, formatAddOn)})`
      : option.name
  }
  return (
    <Stack spacing={1.5} sx={{ mb: 1.5 }}>
      {shown.map((group) => {
        if (modifierGroupIsWriteIn(group)) {
          return (
            <ProductWriteInField
              key={group.id}
              group={group}
              groups={groups}
              variantId={variantId}
              value={value}
              onChange={onChange}
              formatCents={formatCents}
              formatAddOn={formatAddOn}
              disabled={disabled}
            />
          )
        }
        const chosen = value
          .filter((pick) => pick.groupId === group.id)
          .map((pick) => pick.optionId)
        const required = modifierGroupRequired(group)
        if (group.max === 1) {
          return (
            <TextField
              key={group.id}
              select
              size="small"
              fullWidth
              required={required}
              disabled={disabled}
              label={group.name}
              value={chosen[0] ?? ''}
              onChange={(event) =>
                onChange(
                  withGroupAnswer(
                    groups,
                    value,
                    group.id,
                    event.target.value ? [String(event.target.value)] : [],
                  ),
                )
              }
              helperText={addOnGroupHint(group)}
            >
              {required ? null : (
                <MenuItem value="">
                  <em>{'None'}</em>
                </MenuItem>
              )}
              {group.options.map((option) => (
                <MenuItem key={option.id} value={option.id}>
                  {priceLabel(option)}
                </MenuItem>
              ))}
            </TextField>
          )
        }
        const full = chosen.length >= group.max
        return (
          <FormControl
            key={group.id}
            component="fieldset"
            required={required}
            disabled={disabled}
            variant="standard"
          >
            <FormLabel component="legend">{group.name}</FormLabel>
            <FormGroup>
              {group.options.map((option) => {
                const checked = chosen.includes(option.id)
                return (
                  <FormControlLabel
                    key={option.id}
                    control={
                      <Checkbox
                        size="small"
                        checked={checked}
                        disabled={disabled || (!checked && full)}
                        onChange={(event) =>
                          onChange(
                            withGroupAnswer(
                              groups,
                              value,
                              group.id,
                              event.target.checked
                                ? group.options
                                    .map((entry) => entry.id)
                                    .filter((id) => id === option.id || chosen.includes(id))
                                : chosen.filter((id) => id !== option.id),
                            ),
                          )
                        }
                      />
                    }
                    label={priceLabel(option)}
                  />
                )
              })}
            </FormGroup>
            <FormHelperText>{addOnGroupHint(group)}</FormHelperText>
          </FormControl>
        )
      })}
    </Stack>
  )
}

ProductAddOns.displayName = 'ProductAddOns'

export default ProductAddOns
