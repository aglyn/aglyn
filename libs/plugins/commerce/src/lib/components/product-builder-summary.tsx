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

/** What the picks toggle says: "3 picks". */
export function builderPicksLabel(count: number): string {
  return count ? `${count} pick${count === 1 ? '' : 's'}` : 'More'
}

/**
 * The sticky bar: the total, a fold-out of every pick, and the buy buttons.
 * On a phone it is one row, the total beside the main button (the child
 * marked `data-builder-primary`); the picks, the quantity and the other
 * buttons open from the picks toggle, so the bar never covers the steps.
 */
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
      data-open={open ? 'true' : 'false'}
      sx={(theme) => ({
        position: 'sticky',
        bottom: 0,
        zIndex: 2,
        mb: 2,
        px: 2,
        py: 1.5,
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: 1,
        rowGap: 1,
        // A button label never breaks onto a second line, and a button is
        // never narrower than its label: sized from the label (not from 0),
        // a button that does not fit beside the others moves to the next
        // row and fills it, whatever the bar's width or the buttons' count.
        '& .MuiButton-root': { whiteSpace: 'nowrap', flexBasis: 'auto' },
        borderRadius: 1,
        [theme.breakpoints.down('sm')]: {
          // Square at the screen's edge on a phone, as a bar.
          mx: -2,
          borderRadius: 0,
          py: 1,
          rowGap: 0.5,
          // The total keeps its width: a main button that does not fit beside it goes under it.
          '& [data-builder-head]': { order: -2, flex: '1 1 0', minWidth: 'auto', flexDirection: 'column', alignItems: 'flex-start', gap: 0 },
          '& [data-builder-head] > p': { whiteSpace: 'nowrap' },
          '& [data-builder-primary]': { order: -1, flex: 'none', minHeight: 40, px: 2, py: 0.75 },
          '& [data-builder-note]': { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
          // Closed: only the total, the toggle and the main button.
          '&[data-open="false"] [data-builder-more], &[data-open="false"] [data-builder-actions] > :not([data-builder-primary])': {
            display: 'none',
          },
        },
      })}
    >
      <Box
        data-builder-head=""
        sx={{ flex: '1 1 100%', minWidth: 0, display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 1 }}
      >
        <Typography variant="h6" component="p" aria-live="polite" sx={{ lineHeight: 1.3 }}>
          {total ? (quantity > 1 ? `Total for ${quantity}: ${total}` : `Total: ${total}`) : 'Your build'}
        </Typography>
        <Button
          size="small"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((was) => !was)}
          // A computer shows the quantity and buttons already: the toggle is only for the picks.
          sx={{ display: { xs: 'inline-flex', sm: lines.length ? 'inline-flex' : 'none' }, minWidth: 0, px: 0.5, ml: -0.5 }}
        >
          {`${builderPicksLabel(lines.length)} ${open ? '▴' : '▾'}`}
        </Button>
      </Box>
      <Collapse in={open} id={listId} sx={{ flexBasis: '100%' }}>
        <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 1.5, rowGap: 0.25 }}>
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
        <Typography data-builder-note="" title={note} variant="body2" color="text.secondary" sx={{ flexBasis: '100%', minWidth: 0 }}>
          {note}
        </Typography>
      ) : null}
      {onQuantity ? (
        <Box data-builder-more="" sx={{ display: 'flex' }}>
          <QuantityStepper value={quantity} onChange={onQuantity} disabled={quantityDisabled} />
        </Box>
      ) : null}
      <Box data-builder-actions="" sx={{ display: 'contents' }}>
        {children}
      </Box>
    </Paper>
  )
}

ProductBuilderSummary.displayName = 'ProductBuilderSummary'

export default ProductBuilderSummary
