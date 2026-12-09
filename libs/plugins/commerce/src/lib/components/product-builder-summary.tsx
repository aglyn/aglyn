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

import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Collapse from '@mui/material/Collapse'
import IconButton from '@mui/material/IconButton'
import InputBase from '@mui/material/InputBase'
import Paper from '@mui/material/Paper'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useId, useState, type ReactNode } from 'react'
import {
  cleanWriteIn,
  modifierGroupIsWriteIn,
  modifierOptionIsQuoted,
  shownModifierGroups,
  type ModifierSelection,
  type ProductModifierGroup,
} from '../model/product-modifiers'
import { CART_MAX_QUANTITY } from '../model/commerce-cart'

/*
 * THE BUILDER'S SUMMARY BAR. On a product page that shows its choices as
 * picture cards, the total, every pick so far and the buy buttons ride in a
 * bar that stays at the bottom of the screen while the shopper works down
 * the steps, then settles under the last one. Its own chunk: only a page
 * that shows cards downloads it.
 */

/** One line of the summary: "Walls: Full back wall". */
export interface BuilderSummaryLine {
  label: string
  value: string
  /** Priced in the quote, not in the total. */
  quoted?: boolean
}

/**
 * Every pick in step order: the options as picked, then each group offered
 * with its choices (a write-in with its answer). A group with no pick is
 * left out.
 */
export function builderSummaryLines(input: {
  options: Readonly<Record<string, string>>
  optionOrder: readonly string[]
  groups: readonly ProductModifierGroup[]
  picks: readonly ModifierSelection[]
}): BuilderSummaryLine[] {
  const { options, optionOrder, groups, picks } = input
  const lines: BuilderSummaryLine[] = []
  for (const name of optionOrder) {
    if (options[name]) lines.push({ label: name, value: options[name] })
  }
  for (const group of shownModifierGroups(groups, picks)) {
    if (modifierGroupIsWriteIn(group)) {
      const text = cleanWriteIn(picks.find((pick) => pick.groupId === group.id)?.text, group)
      if (text) lines.push({ label: group.name, value: text })
      continue
    }
    const chosen = group.options.filter((option) =>
      picks.some((pick) => pick.groupId === group.id && pick.optionId === option.id),
    )
    if (!chosen.length) continue
    lines.push({
      label: group.name,
      value: chosen.map((option) => option.name).join(', '),
      ...(chosen.some(modifierOptionIsQuoted) ? { quoted: true } : {}),
    })
  }
  return lines
}

/** The − 1 + stepper the builder sells its quantity with; the number can be typed as well. */
export function QuantityStepper(props: {
  value: number
  onChange: (next: number) => void
  disabled?: boolean
}) {
  const { value, onChange, disabled } = props
  const set = (next: number) => onChange(Math.max(1, Math.min(CART_MAX_QUANTITY, next)))
  return (
    <Stack
      direction="row"
      role="group"
      aria-label="Quantity"
      sx={{ alignItems: 'center', border: 1, borderColor: 'divider', borderRadius: 1, flex: 'none' }}
    >
      <IconButton size="small" aria-label="One fewer" disabled={disabled || value <= 1} onClick={() => set(value - 1)}>
        {'−'}
      </IconButton>
      {/* Typed too: a bulk order of 150 is not 149 presses. */}
      <InputBase
        value={value}
        onChange={(event) => set(Math.round(Number(event.target.value)) || 1)}
        disabled={disabled}
        inputProps={{ 'aria-label': 'Qty', inputMode: 'numeric' }}
        sx={{ width: (theme) => theme.spacing(7), '& input': { textAlign: 'center', fontWeight: 600, p: 0.5 } }}
      />
      <IconButton
        size="small"
        aria-label="One more"
        disabled={disabled || value >= CART_MAX_QUANTITY}
        onClick={() => set(value + 1)}
      >
        {'+'}
      </IconButton>
    </Stack>
  )
}

export interface ProductBuilderSummaryProps {
  /** What {@link builderSummaryLines} reads: the picks in step order. */
  picks: Parameters<typeof builderSummaryLines>[0]
  /** The total for the quantity, formatted; absent before a price is set. */
  total?: string
  quantity: number
  /** Absent: no quantity is asked (nothing to buy yet). */
  onQuantity?: (next: number) => void
  quantityDisabled?: boolean
  /** What is still to choose, or why the buttons are off. */
  note?: string
  /** The buy buttons. */
  children: ReactNode
}

/** The sticky bar: the total, a fold-out of every pick, and the buy buttons. */
export function ProductBuilderSummary(props: ProductBuilderSummaryProps) {
  const { picks, total, quantity, onQuantity, quantityDisabled, note, children } = props
  const lines = builderSummaryLines(picks)
  const [open, setOpen] = useState(false)
  const listId = useId()
  return (
    <Paper
      elevation={6}
      aria-label="Your build"
      component="section"
      sx={{
        position: 'sticky',
        bottom: 0,
        zIndex: 2,
        mb: 2,
        px: 2,
        py: 1.5,
        // Square at the screen's edge on a phone, as a bar; rounded in the column on a computer.
        mx: { xs: -2, sm: 0 },
        borderRadius: { xs: 0, sm: 1 },
      }}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: 'baseline', justifyContent: 'space-between' }}>
        <Typography variant="h6" component="p" aria-live="polite">
          {total ? (quantity > 1 ? `Total for ${quantity}: ${total}` : `Total: ${total}`) : 'Your build'}
        </Typography>
        {lines.length ? (
          <Button size="small" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((was) => !was)}>
            {open ? 'Hide your picks' : `Your picks (${lines.length})`}
          </Button>
        ) : null}
      </Stack>
      <Collapse in={open} id={listId}>
        <Box component="dl" sx={{ m: 0, mb: 1, display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 1.5, rowGap: 0.25 }}>
          {lines.map((line) => (
            <Box key={line.label} sx={{ display: 'contents' }}>
              <Typography component="dt" variant="body2" color="text.secondary">
                {line.label}
              </Typography>
              <Typography component="dd" variant="body2" sx={{ m: 0 }}>
                {line.quoted ? `${line.value} (priced in your quote)` : line.value}
              </Typography>
            </Box>
          ))}
        </Box>
      </Collapse>
      {note ? (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {note}
        </Typography>
      ) : null}
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 1 }}>
        {onQuantity ? <QuantityStepper value={quantity} onChange={onQuantity} disabled={quantityDisabled} /> : null}
        {children}
      </Stack>
    </Paper>
  )
}

ProductBuilderSummary.displayName = 'ProductBuilderSummary'

export default ProductBuilderSummary
