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

import * as CommerceModel from '../../model'
import { CardDisplay } from '@aglyn/shared-ui-jsx'
import { ListPagination } from '@aglyn/shared-ui-jsx/components/list-pagination.component'
import { OpenableListRow } from '@aglyn/shared-ui-jsx/components/openable-list-row.component'
import { mdiToggleSwitchOffOutline, mdiToggleSwitchOutline } from '@aglyn/shared-data-mdi'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import { Timestamp } from '@aglyn/shared-util-timestamp'
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { collection, doc, limit, query, setDoc, updateDoc } from 'firebase/firestore'
import { useCallback, useState } from 'react'
import { useFirestore } from '@aglyn/tenant-feature-instance'
import { usePagedCollection } from '@aglyn/tenant-feature-instance'
import { pluginDocsHelp } from '@aglyn/aglyn'
import TransferHeaderActions from '../../transfer/transfer-header-actions.component'
import { COMMERCE_COUPONS_TRANSFER } from '../../transfer/transfer-keys'

export interface HostCouponsCardProps {
  hostId: string
}

/**
 * Coupon codes (AGL-96), extracted from the retired Commerce Starter
 * card when the products hub landed (AGL-279). Percent-off codes at
 * `hosts/{hostId}/coupons/{CODE}`; the discounts engine (AGL-305)
 * supersedes these.
 */
export function HostCouponsCard(props: HostCouponsCardProps) {
  const { hostId } = props
  const firestore = useFirestore()
  const { enqueueSnackbar } = useSnackbar()
  /*
   * A growing window rather than a hard hundred, which a shop with more
   * codes than that could not see past.
   *
   * No `orderBy`: a coupon's document ID is its CODE, and document-ID order
   * is what Firestore returns by default — so the window is already the
   * alphabetical front of the list, which is what the sort below wants. The
   * sort is kept because it makes that dependency explicit rather than
   * relying on the default holding.
   */
  const {
    rows: couponDocs,
    hasMore,
    page,
    setPage,
    pageSize,
    setPageSize,
  } = usePagedCollection<any>(
    (pageLimit) =>
      query(collection(firestore, 'hosts', hostId, 'coupons'), limit(pageLimit)),
    [firestore, hostId],
    { idField: '$id' },
  )
  const coupons = [...couponDocs].sort((a: any, b: any) =>
    String(a.$id).localeCompare(String(b.$id)),
  )
  const [couponDraft, setCouponDraft] = useState<{
    code: string
    percentOff: string
    maxRedemptions: string
    /** `YYYY-MM-DD` from a native date input, or '' for no expiry. */
    expiresOn: string
  } | null>(null)

  const handleCouponSave = useCallback(async () => {
    if (!couponDraft) return
    const code = couponDraft.code
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 40)
    const percentOff = Math.round(Number(couponDraft.percentOff))
    if (!code || !(percentOff > 0 && percentOff <= 100)) return
    // An unparseable value is dropped rather than written: a NaN here would
    // be a coupon that never expires or one that is born dead, depending on
    // how the server coerced it, and neither is what anyone typed.
    const expiresOn = couponDraft.expiresOn.trim()
    const parsedExpiry = expiresOn
      ? Date.parse(`${expiresOn}T23:59:59.999`)
      : NaN
    const expiresAtMs = Number.isFinite(parsedExpiry) ? parsedExpiry : null
    await setDoc(doc(firestore, 'hosts', hostId, 'coupons', code), {
      percentOff,
      enabled: true,
      redemptions: 0,
      ...(couponDraft.maxRedemptions.trim()
        ? {
            maxRedemptions: Math.max(
              1,
              Math.round(Number(couponDraft.maxRedemptions)),
            ),
          }
        : {}),
      // THE FIELD THE CHECKOUTS ALREADY GATE ON.
      //
      // `checkout.ts` and `cart-checkout.ts` both refuse a coupon whose
      // `expiresAtMs` has passed, and nothing wrote it — so the gate read as
      // enforcement while every coupon ever created was immortal. A launch
      // code stays redeemable forever, which is a discount the merchant
      // believed they had withdrawn.
      //
      // The END of the chosen day, in the merchant's own timezone: "expires
      // September 5th" has to mean the 5th still works. The comparison on the
      // server is absolute epoch, so the local end-of-day is what carries that
      // meaning across.
      ...(expiresAtMs != null ? { expiresAtMs } : {}),
      createdAt: Timestamp.now(),
    })
    setCouponDraft(null)
    enqueueSnackbar(`Coupon ${code} created`, {
      variant: 'success',
      persist: false,
    })
  }, [couponDraft, firestore, hostId, enqueueSnackbar])

  const handleCouponToggle = useCallback(
    (coupon: any) => () =>
      updateDoc(doc(firestore, 'hosts', hostId, 'coupons', coupon.$id), {
        enabled: coupon.enabled === false,
      }),
    [firestore, hostId],
  )

  return (
    <CardDisplay
      header={'Coupons'}
      HeaderProps={{
        action: <TransferHeaderActions resource={COMMERCE_COUPONS_TRANSFER} hostId={hostId} />,
      }}
      help={pluginDocsHelp('discountsAndCoupons', { anchor: '#coupons' })}
      contentGutterX
      contentGutterY
    >
      <Stack spacing={1}>
        {coupons.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {'Percent-off codes buyers can enter at checkout.'}
          </Typography>
        ) : (
          coupons.map((coupon: any) => (
            // A coupon has no editor, so the row opens nothing and its ⋮
            // menu holds the one action it has.
            <OpenableListRow
              key={coupon.$id}
              label={coupon.$id}
              items={[
                coupon.enabled === false
                  ? {
                      key: 'enable',
                      label: 'Enable',
                      icon: { path: mdiToggleSwitchOutline.path },
                      onClick: () => void handleCouponToggle(coupon)(),
                    }
                  : {
                      key: 'disable',
                      label: 'Disable',
                      icon: { path: mdiToggleSwitchOffOutline.path },
                      onClick: () => void handleCouponToggle(coupon)(),
                    },
              ]}
            >
              <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>
                {`${coupon.$id} · ${coupon.percentOff}% off · ` +
                  // Held slots are named separately (AGL-2453) — see the
                  // discounts card for why the used figure alone now misleads.
                  CommerceModel.promotionUsageLabel(coupon, Date.now()) +
                  // An expiry nobody can see is one the merchant cannot act
                  // on, and an EXPIRED coupon still listed as live is the
                  // question this card exists to answer.
                  (coupon.expiresAtMs != null
                    ? Number(coupon.expiresAtMs) < Date.now()
                      ? ' · expired'
                      : ` · expires ${new Date(
                          Number(coupon.expiresAtMs),
                        ).toLocaleDateString()}`
                    : '') +
                  (coupon.enabled === false ? ' · disabled' : '')}
              </Typography>
            </OpenableListRow>
          ))
        )}
        <ListPagination
          page={page}
          pageSize={pageSize}
          rowCount={coupons.length}
          hasMore={hasMore}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
        <Button
          size="small"
          sx={{ alignSelf: 'flex-start' }}
          onClick={() =>
            setCouponDraft({
              code: '',
              percentOff: '',
              maxRedemptions: '',
              expiresOn: '',
            })
          }
        >
          {'Add coupon'}
        </Button>
      </Stack>
      <Dialog
        open={Boolean(couponDraft)}
        onClose={() => setCouponDraft(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>{'New coupon'}</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <TextField
            label="Code"
            value={couponDraft?.code ?? ''}
            onChange={(event) =>
              setCouponDraft((prev) =>
                prev ? { ...prev, code: event.target.value } : prev,
              )
            }
            size="small"
            autoFocus
            sx={{ mt: 1 }}
            helperText="Letters/numbers; stored uppercase, e.g. LAUNCH20"
          />
          <TextField
            label="Percent off"
            type="number"
            value={couponDraft?.percentOff ?? ''}
            onChange={(event) =>
              setCouponDraft((prev) =>
                prev ? { ...prev, percentOff: event.target.value } : prev,
              )
            }
            size="small"
          />
          <TextField
            label="Max redemptions"
            type="number"
            placeholder="Blank = unlimited"
            value={couponDraft?.maxRedemptions ?? ''}
            onChange={(event) =>
              setCouponDraft((prev) =>
                prev ? { ...prev, maxRedemptions: event.target.value } : prev,
              )
            }
            size="small"
          />
          <TextField
            label="Expires"
            type="date"
            value={couponDraft?.expiresOn ?? ''}
            onChange={(event) =>
              setCouponDraft((prev) =>
                prev ? { ...prev, expiresOn: event.target.value } : prev,
              )
            }
            size="small"
            slotProps={{ inputLabel: { shrink: true } }}
            helperText="Blank = never expires. The code works through this day."
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCouponDraft(null)}>{'Cancel'}</Button>
          <Button
            variant="contained"
            color="primary"
            disabled={
              !couponDraft?.code.trim() ||
              !(Number(couponDraft?.percentOff) > 0) ||
              Number(couponDraft?.percentOff) > 100
            }
            onClick={handleCouponSave}
          >
            {'Create'}
          </Button>
        </DialogActions>
      </Dialog>
    </CardDisplay>
  )
}
HostCouponsCard.displayName = 'HostCouponsCard'

export default HostCouponsCard
