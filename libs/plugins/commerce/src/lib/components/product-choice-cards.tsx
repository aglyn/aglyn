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
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import CardActionArea from '@mui/material/CardActionArea'
import CardContent from '@mui/material/CardContent'
import CardMedia from '@mui/material/CardMedia'
import Chip from '@mui/material/Chip'
import Collapse from '@mui/material/Collapse'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemText from '@mui/material/ListItemText'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useId, useState, type ReactNode } from 'react'
import {
  modifierGroupIsWriteIn,
  modifierGroupRequired,
  modifierOptionIsCombo,
  modifierOptionIsQuoted,
  modifierOptionPriceCents,
  shownModifierGroups,
  withoutHiddenPicks,
  type ModifierSelection,
  type ProductModifierGroup,
  type ProductModifierOption,
} from '../model/product-modifiers'
import { addOnGroupHint, addOnMoney, ProductWriteInField, withGroupAnswer } from './product-add-ons'
import { storeImageSizing } from './store-image-sizing'

/*
 * THE PRODUCT BUILDER'S PICTURE CARDS (AGL-4205).
 *
 * A Product detail block set to show its choices as picture cards draws each
 * of the product's options (size, style) and each of its add-on groups as a
 * row of cards: the choice's picture, its name, what it costs, and the
 * owner's short note. A combo's card folds out what it includes. A group
 * that takes one choice behaves as radio buttons, one that takes several as
 * check boxes up to its maximum, and a required group is marked and cannot
 * be emptied. Its own chunk: only a page that shows cards downloads it.
 *
 * THE STEPS. Each option and group is a numbered step in the product's
 * order, under its heading and the owner's line, with a row of steps above
 * that jumps to each and ticks the answered ones. A group set to show only
 * with a choice appears once that choice is picked, and un-picking the
 * choice takes its picks with it.
 */

/** A step as the row of steps above the cards draws it. */
export interface BuilderStep {
  /** The section's element id, for the jump. */
  anchorId: string
  label: string
  answered: boolean
  required: boolean
}

/** The section id of a step, unique on the page. */
export function builderStepAnchor(prefix: string, key: string): string {
  return `${prefix}-${key.replace(/[^A-Za-z0-9_-]/g, '_')}`
}

/** A variant as the cards read it. */
export interface CardVariant {
  id: string
  options?: Record<string, string>
  priceUsd: number | null
  /** The merchant's own price per currency (AGL-4248). */
  fixedPrices?: Record<string, number>
  soldOut?: boolean
  imageUrl?: string
  note?: string
}

/**
 * The variant a card for one option value stands for: the one the shopper's
 * other picks make with this value, else the first that carries the value.
 */
export function variantForOptionValue<V extends CardVariant>(
  variants: readonly V[],
  selections: Readonly<Record<string, string>>,
  optionName: string,
  value: string,
): V | undefined {
  const wanted = { ...selections, [optionName]: value }
  return (
    variants.find((variant) =>
      Object.entries(wanted).every(([name, picked]) => (variant.options?.[name] ?? picked) === picked),
    ) ?? variants.find((variant) => variant.options?.[optionName] === value)
  )
}

/**
 * A group's answer after a card is pressed. One-choice groups act as radio
 * buttons (an optional one can be cleared by pressing its pick again); a
 * several-choice group adds or removes the choice, never past its maximum.
 * The answer keeps the group's own order.
 */
export function pressChoice(
  group: Pick<ProductModifierGroup, 'min' | 'max' | 'options'>,
  chosen: readonly string[],
  optionId: string,
): string[] {
  const picked = chosen.includes(optionId)
  if (group.max === 1) {
    if (picked) return group.min > 0 ? [...chosen] : []
    return [optionId]
  }
  if (picked) return chosen.filter((id) => id !== optionId)
  if (chosen.length >= group.max) return [...chosen]
  return group.options.map((option) => option.id).filter((id) => id === optionId || chosen.includes(id))
}

/** What a card says a quoted choice costs: the shop prices it in the quote. */
export const QUOTED_PRICE_LABEL = 'Priced in your quote'

/**
 * What a card says a choice adds: its price, that the shop prices it in the
 * quote, or that it adds nothing.
 */
export function addOnPriceLabel(
  cents: number,
  formatCents: (cents: number) => string,
  quoted = false,
): string {
  if (quoted) return QUOTED_PRICE_LABEL
  return cents > 0 ? `+${formatCents(cents)}` : 'No extra charge'
}

/**
 * A choice's name split at its first word (AGL-4312): "Nova Black Out" is
 * the family "Nova" and the card "Black Out". A one-word name is both.
 */
export function splitFirstWord(value: string): { family: string; rest: string } {
  const clean = value.trim().replace(/\s+/g, ' ')
  const at = clean.indexOf(' ')
  return at < 0 ? { family: clean, rest: clean } : { family: clean.slice(0, at), rest: clean.slice(at + 1) }
}

/** The families of an option's values, in their first-seen order. */
export function firstWordFamilies(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => splitFirstWord(value).family))]
}

interface ChoiceCardProps {
  name: string
  /** Absent: the card shows no price (AGL-4312). */
  price?: string
  note?: string
  imageUrl?: string
  selected: boolean
  disabled?: boolean
  role: 'radio' | 'checkbox'
  onPress: () => void
  badge?: ReactNode
  /** The owner's tag on the card: "Most popular". */
  tag?: string
  includes?: readonly string[]
  /** `contain` shows the whole picture on a tint; `cover` (the default) fills the frame. */
  pictureFit?: 'cover' | 'contain'
}

/** One card: picture, name, price and note, pressed to pick; a combo's contents fold out below. */
function ChoiceCard(props: ChoiceCardProps) {
  const { name, price, note, imageUrl, selected, disabled, role, onPress, badge, tag, includes, pictureFit = 'cover' } = props
  const { hostId } = Aglyn.useSite()
  const [open, setOpen] = useState(false)
  const contentsId = useId()
  const src = imageUrl ? Aglyn.siteRelativeMediaSrc(imageUrl, { hostId }) : undefined
  return (
    <Card
      variant="outlined"
      sx={{
        display: 'flex',
        flexDirection: 'column',
        borderWidth: 2,
        borderColor: selected ? 'primary.main' : 'divider',
        bgcolor: selected ? 'action.selected' : 'background.paper',
        opacity: disabled && !selected ? 0.6 : 1,
      }}
    >
      <CardActionArea
        role={role}
        aria-checked={selected}
        disabled={disabled}
        onClick={onPress}
        sx={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}
      >
        {src ? (
          <CardMedia
            component="img"
            image={src}
            alt=""
            sx={
              pictureFit === 'contain'
                ? { aspectRatio: '4 / 3', objectFit: 'contain', bgcolor: 'action.hover', p: 1 }
                : { aspectRatio: '4 / 3', objectFit: 'cover' }
            }
            {...storeImageSizing(src, '(min-width: 600px) 240px, 50vw')}
            {...Aglyn.DEFERRED_IMAGE_ATTRIBUTES}
          />
        ) : null}
        <CardContent sx={{ flex: 1, p: 1.5, '&:last-child': { pb: 1.5 } }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
            <Typography variant="subtitle2" component="span">
              {name}
            </Typography>
            {badge}
          </Stack>
          {tag ? (
            <Chip size="small" color="primary" variant="outlined" label={tag} sx={{ my: 0.5, maxWidth: '100%' }} />
          ) : null}
          {price ? (
            <Typography variant="body2" color={selected ? 'primary' : 'text.primary'} sx={{ fontWeight: 600 }}>
              {price}
            </Typography>
          ) : null}
          {note ? (
            <Typography variant="caption" color="text.secondary" component="p">
              {note}
            </Typography>
          ) : null}
        </CardContent>
      </CardActionArea>
      {includes?.length ? (
        <Box sx={{ px: 1, pb: 1 }}>
          <Button
            size="small"
            aria-expanded={open}
            aria-controls={contentsId}
            onClick={() => setOpen((was) => !was)}
          >
            {open ? 'Hide what’s included' : 'What’s included'}
          </Button>
          <Collapse in={open} id={contentsId}>
            <List dense disablePadding aria-label={`${name} includes`}>
              {includes.map((item) => (
                <ListItem key={item} disableGutters sx={{ py: 0 }}>
                  <ListItemText primary={item} slotProps={{ primary: { variant: 'body2' } }} />
                </ListItem>
              ))}
            </List>
          </Collapse>
        </Box>
      ) : null}
    </Card>
  )
}

/** A step's number in a small circle before its heading. */
function StepNumber(props: { step: number; done: boolean }) {
  return (
    <Box
      aria-hidden
      sx={{
        width: 24,
        height: 24,
        flex: 'none',
        borderRadius: '50%',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        typography: 'caption',
        fontWeight: 700,
        bgcolor: props.done ? 'primary.main' : 'action.selected',
        color: props.done ? 'primary.contrastText' : 'text.primary',
      }}
    >
      {props.done ? '✓' : props.step}
    </Box>
  )
}

/** A heading, its hint, and the grid of cards under it. */
function CardGroup(props: {
  label: string
  hint: string
  required: boolean
  role: 'radiogroup' | 'group'
  /** The step's number; absent draws no number. */
  step?: number
  answered?: boolean
  /** The owner's line under the heading. */
  note?: string
  anchorId?: string
  children: ReactNode
}) {
  const { label, hint, required, role, step, answered, note, anchorId, children } = props
  const labelId = useId()
  return (
    <Box component="section" aria-labelledby={labelId} id={anchorId} sx={{ scrollMarginTop: 80 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: note ? 0.25 : 1 }}>
        {step ? <StepNumber step={step} done={Boolean(answered)} /> : null}
        <Typography id={labelId} variant="subtitle1" component="h2">
          {label}
        </Typography>
        <Chip
          size="small"
          variant="outlined"
          color={required ? 'primary' : 'default'}
          label={hint}
        />
      </Stack>
      {note ? (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {note}
        </Typography>
      ) : null}
      <Box
        role={role}
        aria-labelledby={labelId}
        aria-required={required || undefined}
        sx={{
          display: 'grid',
          gridTemplateColumns: (theme) => `repeat(auto-fill, minmax(${theme.spacing(19)}, 1fr))`,
          gap: 1.5,
        }}
      >
        {children}
      </Box>
    </Box>
  )
}

/** The row of steps above the cards: each jumps to its section, answered ones ticked. */
export function BuilderStepRow(props: { steps: readonly BuilderStep[] }) {
  const { steps } = props
  if (steps.length < 2) return null
  return (
    <Box
      component="nav"
      aria-label="Steps"
      sx={{ display: 'flex', gap: 1, overflowX: 'auto', pb: 0.5, scrollbarWidth: 'thin' }}
    >
      {steps.map((step, index) => (
        <Chip
          key={step.anchorId}
          clickable
          size="small"
          color={step.answered ? 'primary' : 'default'}
          variant={step.answered ? 'filled' : 'outlined'}
          label={`${step.answered ? '✓' : index + 1} ${step.label}`}
          aria-label={`Step ${index + 1}: ${step.label}${step.answered ? ', chosen' : step.required ? ', to choose' : ', optional'}`}
          onClick={() =>
            document.getElementById(step.anchorId)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
          }
          sx={{ flex: 'none' }}
        />
      ))}
    </Box>
  )
}

export interface ProductChoiceCardsProps {
  /** The options the shopper chooses among (size, style), with their values. */
  options: ReadonlyArray<{ name: string; values: readonly string[] }>
  variants: readonly CardVariant[]
  selections: Readonly<Record<string, string>>
  onSelect: (optionName: string, value: string) => void
  /** The add-on groups the website offers; empty draws none. */
  groups: readonly ProductModifierGroup[]
  /**
   * Draw only these groups. `groups` still carries every one, so a group
   * offered by a pick made in another element knows that pick.
   */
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
  /** A variant's price in the shopper's currency (AGL-4248); absent: `formatCents`. */
  formatVariant?: (variant: { priceUsd?: number | null; fixedPrices?: Record<string, number> }) => string
  /** What a card says where a variant has no price yet. */
  unpricedLabel: string
  disabled?: boolean
  /** Number the steps and draw the row of steps above them; on unless false. */
  steps?: boolean
  /** How a card's picture sits in its frame (AGL-4312): fill it, or show all of it. */
  pictureFit?: 'cover' | 'contain'
  /** A price on each option's card; on unless false (AGL-4312). */
  showPrices?: boolean
  /**
   * Group an option's cards by the first word of their names (AGL-4312): a
   * button per family ("Nova", "Strike") over the cards of the one in view,
   * each card named by the rest ("Black Out").
   */
  groupByFirstWord?: boolean
}

/** Buttons for an option's families over the cards of the one in view (AGL-4312). */
function FamilyCards(props: {
  label: string
  values: readonly string[]
  picked?: string
  children: (values: readonly string[]) => ReactNode
}) {
  const { label, values, picked, children } = props
  const families = firstWordFamilies(values)
  const pickedFamily = picked ? splitFirstWord(picked).family : undefined
  const [viewing, setViewing] = useState<string | undefined>(undefined)
  const current = viewing && families.includes(viewing) ? viewing : (pickedFamily ?? families[0])
  if (families.length < 2) return <>{children(values)}</>
  return (
    <>
      <Stack direction="row" role="group" aria-label={`${label} families`} sx={{ gridColumn: '1 / -1', flexWrap: 'wrap', gap: 1 }}>
        {families.map((family) => (
          <Button
            key={family}
            size="small"
            variant={family === current ? 'contained' : 'outlined'}
            aria-pressed={family === current}
            onClick={() => setViewing(family)}
          >
            {family}
          </Button>
        ))}
      </Stack>
      {children(values.filter((value) => splitFirstWord(value).family === current))}
    </>
  )
}

/** The product's options and add-ons as picture cards (AGL-4205). */
export function ProductChoiceCards(props: ProductChoiceCardsProps) {
  const {
    options,
    variants,
    selections,
    onSelect,
    groups,
    onlyGroupIds,
    variantId,
    value,
    onChange,
    formatCents,
    formatAddOn,
    formatVariant,
    unpricedLabel,
    disabled,
    steps: numbered = true,
    pictureFit = 'cover',
    showPrices = true,
    groupByFirstWord = false,
  } = props
  const prefix = useId().replace(/:/g, '')
  // Only when: groups whose choice is not picked are not offered yet.
  const shown = shownModifierGroups(groups, value).filter((group) => !onlyGroupIds || onlyGroupIds.includes(group.id))
  const change = (next: ModifierSelection[]) => onChange(withoutHiddenPicks(groups, next))
  const groupAnswered = (group: ProductModifierGroup) =>
    value.some((pick) => pick.groupId === group.id && (!modifierGroupIsWriteIn(group) || Boolean(pick.text?.trim())))
  const steps: BuilderStep[] = [
    ...options.map((option) => ({
      anchorId: builderStepAnchor(prefix, `o-${option.name}`),
      label: option.name,
      answered: Boolean(selections[option.name]),
      required: true,
    })),
    ...shown.map((group) => ({
      anchorId: builderStepAnchor(prefix, `g-${group.id}`),
      label: group.name,
      answered: groupAnswered(group),
      required: modifierGroupRequired(group),
    })),
  ]
  const optionCard = (optionName: string, choice: string) => {
    const variant = variantForOptionValue(variants, selections, optionName, choice)
    const price = !showPrices
      ? undefined
      : typeof variant?.priceUsd === 'number'
        ? formatVariant
          ? formatVariant(variant)
          : formatCents(Math.round(variant.priceUsd * 100))
        : unpricedLabel
    return (
      <ChoiceCard
        key={choice}
        name={groupByFirstWord ? splitFirstWord(choice).rest : choice}
        price={price}
        pictureFit={pictureFit}
        note={variant?.note}
        imageUrl={variant?.imageUrl}
        selected={selections[optionName] === choice}
        role="radio"
        badge={variant?.soldOut ? <Chip size="small" variant="outlined" label="Sold out" /> : null}
        onPress={() => onSelect(optionName, choice)}
      />
    )
  }
  const addOnCard = (group: ProductModifierGroup, option: ProductModifierOption, chosen: string[]) => {
    const selected = chosen.includes(option.id)
    const full = group.max > 1 && chosen.length >= group.max
    const quoted = modifierOptionIsQuoted(option)
    const cents = modifierOptionPriceCents(option, variantId)
    // Prices off drops "No extra charge"; a choice that costs more always says so.
    const priced = showPrices || quoted || cents > 0
    return (
      <ChoiceCard
        key={option.id}
        name={option.name}
        price={
          priced
            ? addOnPriceLabel(cents, () => addOnMoney(option, variantId, formatCents, formatAddOn), quoted)
            : undefined
        }
        note={option.note}
        imageUrl={option.imageUrl}
        selected={selected}
        disabled={disabled || (!selected && full)}
        role={group.max === 1 ? 'radio' : 'checkbox'}
        badge={modifierOptionIsCombo(option) ? <Chip size="small" color="secondary" label="Combo" /> : null}
        tag={option.badge?.trim() || undefined}
        includes={modifierOptionIsCombo(option) ? option.includes : undefined}
        onPress={() => change(withGroupAnswer(groups, value, group.id, pressChoice(group, chosen, option.id)))}
      />
    )
  }
  return (
    <Stack spacing={3} sx={{ mb: 2 }}>
      {numbered ? <BuilderStepRow steps={steps} /> : null}
      {options.map((option, index) => (
        <CardGroup
          key={option.name}
          label={option.name}
          hint="Choose one"
          required
          role="radiogroup"
          step={numbered ? index + 1 : undefined}
          answered={steps[index]?.answered}
          anchorId={steps[index]?.anchorId}
        >
          {groupByFirstWord ? (
            <FamilyCards label={option.name} values={option.values} picked={selections[option.name]}>
              {(values) => values.map((choice) => optionCard(option.name, choice))}
            </FamilyCards>
          ) : (
            option.values.map((choice) => optionCard(option.name, choice))
          )}
        </CardGroup>
      ))}
      {shown.map((group, index) => {
        const step = steps[options.length + index]
        // A write-in (write-ins) is a text field among the cards: there is nothing to picture.
        if (modifierGroupIsWriteIn(group)) {
          return (
            <Box key={group.id} id={step?.anchorId} sx={{ scrollMarginTop: 80 }}>
              {group.note ? (
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                  {group.note}
                </Typography>
              ) : null}
              <ProductWriteInField
                group={group}
                groups={groups}
                variantId={variantId}
                value={value}
                onChange={change}
                formatCents={formatCents}
                formatAddOn={formatAddOn}
                disabled={disabled}
              />
            </Box>
          )
        }
        const chosen = value.filter((pick) => pick.groupId === group.id).map((pick) => pick.optionId)
        return (
          <CardGroup
            key={group.id}
            label={group.name}
            hint={addOnGroupHint(group)}
            required={modifierGroupRequired(group)}
            role={group.max === 1 ? 'radiogroup' : 'group'}
            step={numbered ? options.length + index + 1 : undefined}
            answered={step?.answered}
            note={group.note}
            anchorId={step?.anchorId}
          >
            {group.options.map((option) => addOnCard(group, option, chosen))}
          </CardGroup>
        )
      })}
    </Stack>
  )
}

ProductChoiceCards.displayName = 'ProductChoiceCards'

export default ProductChoiceCards
