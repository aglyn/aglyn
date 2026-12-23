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
import { SAMPLE_DATA_NOTE, isSampleRecord } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import * as CommerceModel from '../../model'
import { CardDisplay } from '@aglyn/shared-ui-jsx'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import {
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  setDoc,
  updateDoc,
} from 'firebase/firestore'
import { useCallback } from 'react'
import { useFirestore } from '@aglyn/tenant-feature-instance'
import {
  collectionPage,
  usePagedCollection,
  writeGuardedBySeed,
} from '@aglyn/tenant-feature-instance'
import { ListPagination } from '@aglyn/shared-ui-jsx/components/list-pagination.component'
import { OpenableListRow } from '@aglyn/shared-ui-jsx/components/openable-list-row.component'
import type { RowActionsMenuItem } from '@aglyn/shared-ui-jsx/components/row-actions-menu.component'
import {
  mdiDeleteOutline,
  mdiPencilOutline,
  mdiToggleSwitchOffOutline,
  mdiToggleSwitchOutline,
} from '@aglyn/shared-data-mdi'
import { pluginDocsHelp } from '@aglyn/aglyn'
import {
  heldSaveLabel,
  isSeedChecking,
  seedCheckingText,
  useHeldSave,
} from '@aglyn/tenant-feature-instance/hooks/use-seed-edits'
import { useSeedDraft } from '@aglyn/tenant-feature-instance/hooks/use-seed-draft'
import { useTypedNumberText } from './use-typed-number-text'
import TransferHeaderActions from '../../transfer/transfer-header-actions.component'
import { COMMERCE_DISCOUNTS_TRANSFER } from '../../transfer/transfer-keys'

export interface DiscountsCardProps {
  hostId: string
}

/** The draft's decimal boxes, read the way each stores what was typed. */
const discountPct = (raw: string) => Math.min(100, Math.max(0, Number(raw) || 0))
const amountOffCents = (raw: string) => Math.round((Number(raw) || 0) * 100)
const minSubtotalCents = (raw: string) =>
  raw.trim() === '' ? undefined : Math.round((Number(raw) || 0) * 100)
const centsAsDollars = (cents: number | null | undefined) =>
  cents != null ? String(cents / 100) : ''

/**
 * Discounts hub (AGL-305): code and automatic promotions with value,
 * min-subtotal, schedule, and usage-limit controls, resolved at
 * checkout/POS by the shared engine. Supersedes the simple coupons
 * card (which keeps working for existing codes).
 */
export function DiscountsCard(props: DiscountsCardProps) {
  const { hostId } = props
  const firestore = useFirestore()
  const { enqueueSnackbar } = useSnackbar()
  // What was typed in the decimal boxes, so `12.` keeps its dot (AGL-4311).
  const typedNumbers = useTypedNumberText()
  const {
    status: discountsStatus,
    /**
     * The row this dialog is seeded from is unconfirmed by the server
     * (AGL-1358). `redemptions` is a LIVE counter the checkout engine
     * increments, and editing a discount copies it out of the seed and
     * writes it straight back — so a cached seed rolls the count backwards
     * and hands out redemptions that were already spent.
     */
    fromCache: discountsFromCache,
    listen: discountsListen,
    rows: discounts,
    hasMore,
    page,
    setPage,
    pageSize,
    setPageSize,
  } = usePagedCollection<any>(
    /*
     * SERVER-PAGED, and ordered (AGL-2501).
     *
     * `limit(100)` alone is answered in DOCUMENT-ID order and the ids are
     * `createResourceUid()`, so the hundred were a pseudo-random sample of the
     * shop's promotions — and the hundred-and-first was UNREACHABLE, because
     * nothing rendered it and no control asked for more.
     *
     * The query can be paged here, unlike the cards carrying a duplicate-name
     * check: a discount's identity is its document id, `code` is an ordinary
     * field with no uniqueness test on this surface, and nothing on the card
     * is computed from rows that are off the page.
     *
     * `collectionPage` orders on the document NAME. `orderBy('code')` is the
     * tempting one and would be wrong twice: an AUTOMATIC promotion is stored
     * with `code: null`, so ordering on it would hide every automatic discount
     * the shop has, and a merchant reading "no automatic promotions" would be
     * reading a query artifact.
     */
    (pageLimit) =>
      collectionPage(
        collection(firestore, 'hosts', hostId, 'discounts'),
        pageLimit,
      ),
    [firestore, hostId],
    { idField: '$id' },
  )
  /*
   * The dialog's draft, kept as EDITS over the discount as the list has it
   * now (AGL-4047): opened from the cache's row, the server's copy replaces
   * it under every field nobody touched, and Save is held until it has.
   */
  const [draft, setDraft] = useSeedDraft<
    Partial<CommerceModel.HostDiscount> & { id: string | null }
  >((opened) => {
    const row = opened.id
      ? discounts.find((discount: any) => discount.$id === opened.id)
      : undefined
    return row ? { id: row.$id, ...row } : undefined
  })
  const checking =
    Boolean(draft?.id) &&
    isSeedChecking({
      fromCache: discountsFromCache,
      unreadable: discountsStatus === 'error',
    })

  const handleSave = useCallback(async () => {
    if (!draft) return
    /**
     * `$id` comes off with `id` (AGL-1374).
     *
     * The editor is seeded `{ id: discount.$id, ...discount }`, and that
     * spread carries the listener's SYNTHETIC `$id` — `idField: '$id'`
     * stamps the document id onto the in-memory row, where nothing persists
     * it. Destructuring only `id` left `$id` in `data`, so every save wrote
     * it into the stored document as a real field. Nothing reads it; it is
     * the listener's bookkeeping leaking into storage, and once there no
     * reader can tell it from a field the card meant to write.
     */
    const seeded = draft as typeof draft & { $id?: string }
    // `sample` comes off too: a sample discount saved is the owner's (AGL-4285).
    const { id, $id: _syntheticId, sample: wasSample, ...data } = seeded as typeof seeded & { sample?: unknown }
    const code = data.code?.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '')
    /**
     * Refuse an EDIT whose seed the server never confirmed (AGL-1358).
     *
     * `merge: true` protects nothing here — `{...data}` carries every field
     * of the seeded row, `redemptions` included, so it is written back
     * whether or not anyone touched it. Under `persistentLocalCache` that
     * seed can be arbitrarily old, and a redemption cap silently regains
     * uses that buyers already spent.
     *
     * Only the edit path is guarded: a NEW discount is built from blanks at
     * a fresh uid and can overwrite nothing.
     */
    const verdict = await writeGuardedBySeed(
      {
        subject: 'discount',
        unreadable: Boolean(id) && discountsStatus === 'error',
        fromCache: Boolean(id) && discountsFromCache,
        listen: discountsListen,
      },
      async () => {
        await setDoc(
          doc(
            firestore,
            'hosts',
            hostId,
            'discounts',
            id ?? Aglyn.createResourceUid(),
          ),
          {
            ...data,
            ...(code ? { code } : { code: null }),
            enabled: data.enabled !== false,
            redemptions: data.redemptions ?? 0,
            // Saved, a new site's sample discount (AGL-4285) is the owner's,
            // and checkout reads it from now on.
            ...(id && wasSample === true ? { sample: deleteField() } : {}),
          },
          { merge: true },
        )
      },
    )
    // Keep the dialog open with what was typed rather than failing silently.
    if (!verdict.ok) {
      return void enqueueSnackbar(verdict.message, {
        variant: 'warning',
        persist: false,
      })
    }
    setDraft(null)
    enqueueSnackbar('Discount saved', { variant: 'success', persist: false })
  }, [
    setDraft,
    draft,
    firestore,
    hostId,
    enqueueSnackbar,
    discountsFromCache,
    discountsListen,
    discountsStatus,
  ])

  /**
   * Switches a discount on or off (AGL-3774). Imported and AI-proposed
   * discounts start switched off, and Save keeps `enabled` as it was, so
   * without this a disabled discount could never be turned back on here.
   *
   * Writes ONLY `enabled`: unlike Save it carries no copy of the seeded row,
   * so it cannot roll back the live `redemptions` counter (AGL-1358).
   */
  const handleToggle = useCallback(
    async (discount: any) => {
      const enabled = discount.enabled === false
      try {
        await updateDoc(
          doc(firestore, 'hosts', hostId, 'discounts', discount.$id),
          // Switching on a new site's sample discount (AGL-4285) makes it the
          // owner's: checkout never reads one still marked.
          isSampleRecord(discount) ? { enabled, sample: deleteField() } : { enabled },
        )
        enqueueSnackbar(enabled ? 'Discount enabled' : 'Discount disabled', {
          variant: 'success',
          persist: false,
        })
      } catch {
        enqueueSnackbar('Could not change the discount. Try again.', {
          variant: 'error',
          persist: false,
        })
      }
    },
    [firestore, hostId, enqueueSnackbar],
  )

  const describe = (discount: any) => {
    const value =
      discount.kind === 'percent'
        ? `${discount.valuePct}% off`
        : discount.kind === 'fixed'
          ? `$${((discount.valueCents ?? 0) / 100).toFixed(2)} off`
          : 'Free shipping'
    const scopeCount = Array.isArray(discount.productIds)
      ? discount.productIds.length
      : 0
    const extras = [
      // THE SCOPE, SAID OUT LOUD. A discount can cover named
      // products rather than the catalog, and the card showed no sign of it —
      // so a merchant could not tell a store-wide discount from a scoped one,
      // and had no way to understand why a scoped one takes less off than the
      // basket total. "Store-wide" is stated rather than left blank, because a
      // silent absence is what a narrower scope would also look like.
      scopeCount > 0
        ? `${scopeCount} product${scopeCount === 1 ? '' : 's'} only`
        : 'store-wide',
      discount.minSubtotalCents
        ? `min $${(discount.minSubtotalCents / 100).toFixed(0)}`
        : '',
      // Held slots are NAMED, not folded into the used figure (AGL-2453). A
      // live checkout now consumes a slot for as long as it can still be paid,
      // so `redemptions` alone would show a cap of 100 sitting at 100 against
      // 97 orders with nothing to explain the other three.
      discount.maxRedemptions
        ? CommerceModel.promotionUsageLabel(discount, Date.now())
        : '',
    ]
      .filter(Boolean)
      .join(' · ')
    return `${value}${extras ? ` · ${extras}` : ''}`
  }

  /** Every action a discount row offers, in its ⋮ menu. */
  const discountRowActions = (discount: any): RowActionsMenuItem[] => [
    {
      key: 'edit',
      label: 'Edit',
      icon: { path: mdiPencilOutline.path },
      onClick: () => setDraft({ id: discount.$id, ...discount }),
    },
    discount.enabled === false
      ? {
          key: 'enable',
          label: 'Enable',
          icon: { path: mdiToggleSwitchOutline.path },
          onClick: () => void handleToggle(discount),
        }
      : {
          key: 'disable',
          label: 'Disable',
          icon: { path: mdiToggleSwitchOffOutline.path },
          onClick: () => void handleToggle(discount),
        },
    {
      key: 'delete',
      label: 'Delete',
      icon: { path: mdiDeleteOutline.path },
      destructive: true,
      onClick: () =>
        void deleteDoc(doc(firestore, 'hosts', hostId, 'discounts', discount.$id)),
    },
  ]

  // A press while Save is held is kept, and saves once confirmed (AGL-4047).
  const held = useHeldSave(handleSave, {
    checking,
    subject: 'discount',
    onRefused: (message) => enqueueSnackbar(message, { variant: 'warning', persist: false }),
  })

  return (
    <CardDisplay
      header={'Discounts'}
      HeaderProps={{
        action: <TransferHeaderActions resource={COMMERCE_DISCOUNTS_TRANSFER} hostId={hostId} />,
      }}
      help={pluginDocsHelp('discountsAndCoupons', { anchor: '#add-a-discount' })}
      contentGutterX
      contentGutterY
    >
      <Stack spacing={1}>
        {discounts.length === 0 && page === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {'Codes buyers enter at checkout, or automatic promotions that ' +
              'apply on their own.'}
          </Typography>
        ) : (
          discounts.map((discount: any) => (
            <OpenableListRow
              key={discount.$id}
              label={discount.code || discount.name || 'Automatic'}
              onOpen={() => setDraft({ id: discount.$id, ...discount })}
              items={discountRowActions(discount)}
            >
              <Chip
                label={discount.code || discount.name || 'Automatic'}
                size="small"
                variant="outlined"
                color={discount.code ? 'primary' : 'info'}
              />
              <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>
                {describe(discount)}
                {discount.enabled === false ? ' · disabled' : ''}
              </Typography>
              {/* A new site's sample discount (AGL-4285). */}
              {isSampleRecord(discount) ? (
                <Tooltip title={SAMPLE_DATA_NOTE}>
                  <Chip label="Sample" size="small" color="info" variant="outlined" />
                </Tooltip>
              ) : null}
            </OpenableListRow>
          ))
        )}
        {discounts.length === 0 && page === 0 ? null : (
          <ListPagination
            page={page}
            pageSize={pageSize}
            rowCount={discounts.length}
            // No `count`: a server window does not know the collection's
            // total, and `hasMore` is the probe row's answer rather than a
            // comparison against the cap.
            hasMore={hasMore}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        )}
        <Button
          size="small"
          sx={{ alignSelf: 'flex-start' }}
          onClick={() =>
            setDraft({ id: null, kind: 'percent', valuePct: 10, enabled: true })
          }
        >
          {'Add discount'}
        </Button>
      </Stack>
      <Dialog
        open={Boolean(draft)}
        onClose={() => setDraft(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>{draft?.id ? 'Edit discount' : 'New discount'}</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <TextField
            label="Code (blank = automatic)"
            value={draft?.code ?? ''}
            onChange={(event) =>
              setDraft((prev) =>
                prev ? { ...prev, code: event.target.value } : prev,
              )
            }
            size="small"
            sx={{ mt: 1 }}
            placeholder="SAVE10"
          />
          {!draft?.code ? (
            <TextField
              label="Promotion name"
              value={draft?.name ?? ''}
              onChange={(event) =>
                setDraft((prev) =>
                  prev ? { ...prev, name: event.target.value } : prev,
                )
              }
              size="small"
              placeholder="Summer sale"
            />
          ) : null}
          <Stack direction="row" spacing={1}>
            <TextField
              label="Type"
              value={draft?.kind ?? 'percent'}
              onChange={(event) =>
                setDraft((prev) =>
                  prev
                    ? { ...prev, kind: event.target.value as CommerceModel.DiscountKind }
                    : prev,
                )
              }
              size="small"
              select
              sx={{ minWidth: 150 }}
            >
              <MenuItem value="percent">{'Percent off'}</MenuItem>
              <MenuItem value="fixed">{'Fixed amount off'}</MenuItem>
              <MenuItem value="free_shipping">{'Free shipping'}</MenuItem>
            </TextField>
            {draft?.kind === 'percent' ? (
              <TextField
                label="%"
                value={typedNumbers.show('pct', draft?.valuePct, discountPct)}
                onChange={(event) => {
                  typedNumbers.type('pct', event.target.value)
                  setDraft((prev) =>
                    prev
                      ? { ...prev, valuePct: discountPct(event.target.value) }
                      : prev,
                  )
                }}
                size="small"
                sx={{ width: 90 }}
                slotProps={{ htmlInput: { inputMode: 'decimal' } }}
              />
            ) : null}
            {draft?.kind === 'fixed' ? (
              <TextField
                label="$ off"
                value={typedNumbers.show('off', draft?.valueCents, amountOffCents, centsAsDollars)}
                onChange={(event) => {
                  typedNumbers.type('off', event.target.value)
                  setDraft((prev) =>
                    prev
                      ? { ...prev, valueCents: amountOffCents(event.target.value) }
                      : prev,
                  )
                }}
                size="small"
                sx={{ width: 110 }}
                slotProps={{ htmlInput: { inputMode: 'decimal' } }}
              />
            ) : null}
          </Stack>
          <Stack direction="row" spacing={1}>
            <TextField
              label="Min subtotal ($)"
              placeholder="None"
              value={typedNumbers.show('min', draft?.minSubtotalCents, minSubtotalCents, centsAsDollars)}
              onChange={(event) => {
                typedNumbers.type('min', event.target.value)
                setDraft((prev) =>
                  prev
                    ? { ...prev, minSubtotalCents: minSubtotalCents(event.target.value) }
                    : prev,
                )
              }}
              size="small"
              slotProps={{ htmlInput: { inputMode: 'decimal' } }}
            />
            <TextField
              label="Max uses"
              placeholder="Unlimited"
              value={draft?.maxRedemptions ?? ''}
              onChange={(event) => {
                const raw = event.target.value.trim()
                setDraft((prev) =>
                  prev
                    ? {
                        ...prev,
                        maxRedemptions:
                          raw === ''
                            ? undefined
                            : Math.max(1, Math.round(Number(raw))),
                      }
                    : prev,
                )
              }}
              size="small"
              slotProps={{ htmlInput: { inputMode: 'numeric' } }}
            />
          </Stack>
          <Stack direction="row" spacing={1}>
            <TextField
              label="Starts"
              type="date"
              value={
                draft?.startAtMs
                  ? new Date(draft.startAtMs).toISOString().slice(0, 10)
                  : ''
              }
              onChange={(event) =>
                setDraft((prev) =>
                  prev
                    ? {
                        ...prev,
                        startAtMs: event.target.value
                          ? Date.parse(`${event.target.value}T00:00:00Z`)
                          : undefined,
                      }
                    : prev,
                )
              }
              size="small"
              fullWidth
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <TextField
              label="Ends"
              type="date"
              value={
                draft?.endAtMs
                  ? new Date(draft.endAtMs).toISOString().slice(0, 10)
                  : ''
              }
              onChange={(event) =>
                setDraft((prev) =>
                  prev
                    ? {
                        ...prev,
                        endAtMs: event.target.value
                          ? Date.parse(`${event.target.value}T23:59:59Z`)
                          : undefined,
                      }
                    : prev,
                )
              }
              size="small"
              fullWidth
              slotProps={{ inputLabel: { shrink: true } }}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          {checking ? (
            <Typography variant="body2" color="text.secondary" role="status" sx={{ mr: 'auto' }}>
              {seedCheckingText('discount')}
            </Typography>
          ) : null}
          <Button onClick={() => setDraft(null)}>{'Cancel'}</Button>
          <Button
            variant="contained"
            color="primary"
            disabled={
              (draft?.kind === 'percent' && !((draft?.valuePct ?? 0) > 0)) ||
              (draft?.kind === 'fixed' && !((draft?.valueCents ?? 0) > 0)) ||
              held.saving
            }
            onClick={held.press}
          >
            {heldSaveLabel(held, 'Save')}
          </Button>
        </DialogActions>
      </Dialog>
    </CardDisplay>
  )
}
DiscountsCard.displayName = 'DiscountsCard'

export default DiscountsCard
