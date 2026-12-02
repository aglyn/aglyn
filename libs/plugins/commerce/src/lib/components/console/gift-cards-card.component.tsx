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

import { CardDisplay, useConfirmationContext } from '@aglyn/shared-ui-jsx'
import { ListPagination } from '@aglyn/shared-ui-jsx/components/list-pagination.component'
import { OpenableListRow } from '@aglyn/shared-ui-jsx/components/openable-list-row.component'
import type { RowActionsMenuItem } from '@aglyn/shared-ui-jsx/components/row-actions-menu.component'
import { mdiCancel, mdiLockOpenVariantOutline } from '@aglyn/shared-data-mdi'
import {
  ListQueryNotices,
  listQueryRefusals,
} from '@aglyn/shared-ui-jsx/components/list-query-notices.component'
import type { ListQueryDeclaration } from '@aglyn/shared-ui-jsx/const/list-query-plan'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import {
  Button,
  Chip,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import {
  collection,
  count,
  getAggregateFromServer,
  query,
  sum,
  where,
} from 'firebase/firestore'
import { useCallback, useEffect, useState } from 'react'
import { useFirestore, useUser } from '@aglyn/tenant-feature-instance'
import { useListQuery } from '@aglyn/tenant-feature-instance/hooks/use-list-query'
import { pluginDocsHelp } from '@aglyn/aglyn'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'
import { GIFT_CARD_SEARCH_TOKENS_PATH } from '../../model/gift-card-search'
import { EntitlementGatedCard } from './entitlement-gate.component'
import TransferHeaderActions from '../../transfer/transfer-header-actions.component'
import { COMMERCE_GIFT_CARDS_TRANSFER } from '../../transfer/transfer-keys'

export interface GiftCardsCardProps {
  hostId: string
}

const usd = (cents: number | undefined) => `$${((cents ?? 0) / 100).toFixed(2)}`

/**
 * The card list's one query (AGL-3321): newest first, and the search an
 * `array-contains` on the tokens every card writer stamps from its code and
 * its recipient's address (`giftCardSearchTokens`), so a card on page forty
 * is found exactly as one on page one is. One composite:
 * `(searchTokens CONTAINS, createdAtMs DESC)`.
 */
export const GIFT_CARD_LIST_QUERY: ListQueryDeclaration = {
  fields: [],
  sorts: [{ path: 'createdAtMs', direction: 'desc' }],
  search: { tokensPath: GIFT_CARD_SEARCH_TOKENS_PATH },
}

const giftCardsHelp = pluginDocsHelp('commerce', {
  anchor: '#gift-cards',
  title: 'Gift cards',
  excerpt:
    'Every gift card your store has issued, what is left on it, and what ' +
    'that adds up to in outstanding store credit.',
})

/**
 * Gift cards & store credit (AGL-2226).
 *
 * `hosts/{hostId}/giftCards` has existed since AGL-322 with no console at
 * either end: `billing-webhook.ts` mints a card when one is bought,
 * `cart-checkout.ts` decrements it at redemption, and nothing in the product
 * ever showed the merchant a code, a balance, or the total they owe.
 *
 * The total is the point. Outstanding gift-card balance is a real liability
 * on the merchant's books, and it was invisible — which is also why AGL-1767
 * (a redemption resurrecting a deleted card at a NEGATIVE balance,
 * understating that liability) could not have been noticed from the console.
 * The sum below deliberately floors each card at zero so a stray negative row
 * cannot flatter the number the way that bug did.
 *
 * Reads are client-side because the Firestore host catch-all already grants
 * them and the merchant wants the list live. The two operations that MOVE
 * MONEY — issue and void — go through `commerce/gift-cards`, because that same
 * catch-all would otherwise let any site admin write their own `balanceCents`
 * and redeem it at checkout.
 */
export function GiftCardsCard(props: GiftCardsCardProps) {
  const { hostId } = props
  const firestore = useFirestore()
  const { data: user } = useUser()
  const { enqueueSnackbar } = useSnackbar()
  const { confirm } = useConfirmationContext()
  const [search, setSearch] = useState('')
  /*
   * Ordered by the server and paged by it, and the search is the QUERY's
   * (AGL-3321): it used to match the code and the address over the page in
   * front of the merchant, and said so.
   */
  const {
    rows: cards,
    hasMore,
    page,
    setPage,
    pageSize,
    setPageSize,
    plan,
  } = useListQuery<any>({
    collection: collection(firestore, 'hosts', hostId, 'giftCards'),
    declaration: GIFT_CARD_LIST_QUERY,
    request: { clauses: [], search: search.trim() ? [search.trim()] : [] },
    deps: [firestore, hostId],
    idField: '$id',
  })
  const [amount, setAmount] = useState('')
  const [recipient, setRecipient] = useState('')
  const [busy, setBusy] = useState(false)


  /*==========================================
   * OUTSTANDING LIABILITY IS A SERVER AGGREGATE, not a page total.
   *
   * These two numbers are what the merchant owes their customers, and they
   * were `reduce`d over whatever the window happened to hold — 300 cards
   * chosen by code. A shop with 400 gift cards under-reported its own
   * liability and had no way to know: the chip does not say "of the cards on
   * screen", and there is no reading of "$X outstanding" under which a
   * sample is the answer.
   *
   * `where('balanceCents','>',0)` IS the per-card floor the reduce applied
   * by hand. A negative balance is a data fault (AGL-1767), not credit the
   * merchant gets back; excluding it contributes zero, exactly as flooring
   * it did. Zero-balance cards contribute nothing either way and are what
   * `liveCount` was already counting.
   *
   * An aggregation is billed per 1,000 documents scanned rather than per
   * document, so this is cheaper than the read it replaces as well as
   * correct.
   *=========================================*/
  const [totalsEpoch, setTotalsEpoch] = useState(0)
  const [totals, setTotals] = useState<{
    outstandingCents: number
    liveCount: number
    issuedCount: number
  } | null>(null)
  useEffect(() => {
    let active = true
    const cardsRef = collection(firestore, 'hosts', hostId, 'giftCards')
    void Promise.all([
      getAggregateFromServer(query(cardsRef, where('balanceCents', '>', 0)), {
        outstandingCents: sum('balanceCents'),
        liveCount: count(),
      }),
      // "Issued" is every card ever, so this one carries no predicate.
      getAggregateFromServer(cardsRef, { issuedCount: count() }),
    ])
      .then(([balances, issued]) => {
        if (!active) return
        setTotals({
          outstandingCents: Number(balances.data().outstandingCents ?? 0),
          liveCount: Number(balances.data().liveCount ?? 0),
          issuedCount: Number(issued.data().issuedCount ?? 0),
        })
      })
      .catch(() => {
        // Held at null rather than zeroed. "$0.00 outstanding" is a
        // confident wrong number in the flattering direction; an absent one
        // renders as unknown and cannot be mistaken for a settled book.
        if (active) setTotals(null)
      })
    return () => {
      active = false
    }
  }, [firestore, hostId, totalsEpoch])

  const post = useCallback(
    async (payload: Record<string, unknown>, success: (body: any) => string) => {
      setBusy(true)
      try {
        const response = await authorizedFetch(
          user,
          '/api/commerce/gift-cards',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ hostId, ...payload }),
          },
        )
        const body = await response.json().catch(() => ({}))
        if (!response.ok) {
          return void enqueueSnackbar(body?.error ?? 'Gift card action failed', {
            variant: 'error',
            allowDuplicate: true,
          })
        }
        enqueueSnackbar(success(body), { variant: 'success', persist: false })
        // Issuing, voiding or adjusting moves the liability. The list is a
        // live listener and updates itself; the aggregate is a one-shot read
        // and would otherwise keep reporting the balance from before.
        setTotalsEpoch((epoch) => epoch + 1)
      } finally {
        setBusy(false)
      }
    },
    [user, hostId, enqueueSnackbar],
  )

  const handleIssue = useCallback(async () => {
    const dollars = Number(amount)
    if (!Number.isFinite(dollars) || dollars <= 0) {
      return void enqueueSnackbar('Enter an amount above zero', {
        variant: 'error',
        allowDuplicate: true,
      })
    }
    await post(
      {
        action: 'issue',
        amountCents: Math.round(dollars * 100),
        recipientEmail: recipient.trim(),
      },
      (body) =>
        body.emailed
          ? `Issued ${body.code} — emailed to ${recipient.trim()}`
          : `Issued ${body.code}`,
    )
    setAmount('')
    setRecipient('')
  }, [amount, recipient, post, enqueueSnackbar])

  const handleVoid = useCallback(
    async (card: any) => {
      // This provider REJECTS on dismissal rather than resolving false, so
      // the `.then/.catch` pair is the read — awaiting the promise bare would
      // throw out of the handler on a cancel.
      const confirmed = await confirm({
        title: `Void ${card.$id}?`,
        description:
          `This zeroes the ${usd(card.balanceCents)} left on the card. The ` +
          'holder will no longer be able to redeem it, and it cannot be undone.',
        confirmationText: 'Void gift card',
        confirmationButtonProps: { color: 'error' },
      })
        .then(() => true)
        .catch(() => false)
      if (!confirmed) return
      await post({ action: 'void', code: card.$id }, () => `${card.$id} voided`)
    },
    [confirm, post],
  )

  // A card frozen by a fraud signal on its purchase (AGL-3363).
  const handleRelease = useCallback(
    async (card: any) => {
      const confirmed = await confirm({
        title: `Release ${card.$id}?`,
        description:
          'The payment that bought this card was questioned by the card ' +
          'issuer, held for review, or disputed. Release it only if you are ' +
          'satisfied the payment is genuine: the holder can then spend the ' +
          `${usd(card.balanceCents)} left on it.`,
        confirmationText: 'Release gift card',
      })
        .then(() => true)
        .catch(() => false)
      if (!confirmed) return
      await post({ action: 'release', code: card.$id }, () => `${card.$id} released`)
    },
    [confirm, post],
  )

  /**
   * Every action a gift card row offers, in its ⋮ menu. Both are on every
   * row; one that does not apply to this card is disabled with the reason.
   * A card has no editor, so the row itself opens nothing.
   */
  const giftCardRowActions = (card: any): RowActionsMenuItem[] => {
    const onHold = !card.voidedAtMs && Number(card.frozenAtMs) > 0
    const voidable = !card.voidedAtMs && Number(card.balanceCents ?? 0) > 0
    return [
      {
        key: 'release',
        label: 'Release',
        icon: { path: mdiLockOpenVariantOutline.path },
        disabled: busy || !onHold,
        disabledReason: !onHold ? 'Only a card on hold can be released' : busy ? 'Working…' : undefined,
        onClick: () => void handleRelease(card),
      },
      {
        key: 'void',
        label: 'Void',
        icon: { path: mdiCancel.path },
        destructive: true,
        disabled: busy || !voidable,
        disabledReason: card.voidedAtMs
          ? 'Already voided'
          : !voidable
            ? 'No balance left to void'
            : busy
              ? 'Working…'
              : undefined,
        onClick: () => void handleVoid(card),
      },
    ]
  }

  return (
    <EntitlementGatedCard
      help={giftCardsHelp}
      hostId={hostId}
      feature="giftCards"
      header={'Gift cards'}
      upsell={
        'Gift cards let shoppers buy store credit for someone else, and let ' +
        'you issue credit by hand for a goodwill gesture or a service ' +
        'recovery. Balances apply automatically at checkout.'
      }
    >
      <CardDisplay
        header={'Gift cards'}
        HeaderProps={{
          action: (
            <TransferHeaderActions resource={COMMERCE_GIFT_CARDS_TRANSFER} hostId={hostId} />
          ),
        }}
        help={giftCardsHelp}
        contentGutterX
        contentGutterY
      >
        <Stack spacing={2}>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <Chip
              size="small"
              color={totals?.outstandingCents ? 'warning' : 'default'}
              label={
                totals
                  ? `${usd(totals.outstandingCents)} outstanding`
                  : 'Outstanding unavailable'
              }
            />
            {totals ? (
              <Chip
                size="small"
                label={`${totals.liveCount} with a balance`}
              />
            ) : null}
            {totals ? (
              <Chip size="small" label={`${totals.issuedCount} issued`} />
            ) : null}
          </Stack>
          <Typography variant="caption" color="text.secondary">
            {'Outstanding balance is store credit your customers have already ' +
              'paid for and not yet spent — it is a liability, not revenue.'}
          </Typography>

          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <TextField
              label="Issue amount (USD)"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              size="small"
              type="number"
              sx={{ maxWidth: 180 }}
            />
            <TextField
              label="Email it to (optional)"
              value={recipient}
              onChange={(event) => setRecipient(event.target.value)}
              size="small"
              sx={{ minWidth: 240 }}
            />
            <Button
              variant="contained"
              size="small"
              disabled={busy || !amount}
              onClick={handleIssue}
            >
              {'Issue card'}
            </Button>
          </Stack>

          <TextField
            label="Search by code or email"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              setPage(0)
            }}
            size="small"
            sx={{ maxWidth: 320 }}
          />
          <ListQueryNotices
            refused={listQueryRefusals(plan.refused, { fields: GIFT_CARD_LIST_QUERY.fields })}
            notices={plan.notices}
          />

          {cards.length ? (
            <Stack spacing={1}>
              {cards.map((card: any) => (
                <OpenableListRow
                  key={card.$id}
                  label={card.$id}
                  items={giftCardRowActions(card)}
                >
                  <Stack
                    direction="row"
                    spacing={1}
                    useFlexGap
                    sx={{ flex: 1, minWidth: 0, flexWrap: 'wrap', alignItems: 'center' }}
                  >
                  <Typography variant="body2" sx={{ fontFamily: 'monospace' }}>
                    {card.$id}
                  </Typography>
                  <Chip
                    size="small"
                    color={
                      Number(card.balanceCents ?? 0) > 0 ? 'success' : 'default'
                    }
                    label={`${usd(card.balanceCents)} of ${usd(card.initialCents)}`}
                  />
                  {card.recipientEmail ? (
                    <Typography variant="body2" color="text.secondary">
                      {card.recipientEmail}
                    </Typography>
                  ) : null}
                  {card.orderId ? null : (
                    <Chip size="small" variant="outlined" label={'Issued by hand'} />
                  )}
                  {!card.voidedAtMs && Number(card.frozenAtMs) > 0 ? (
                    <>
                      <Chip
                        size="small"
                        color="warning"
                        variant="outlined"
                        label={'On hold: payment questioned'}
                      />
                    </>
                  ) : null}
                  {card.voidedAtMs ? (
                    <Chip
                      size="small"
                      variant="outlined"
                      label={
                        card.voidedReason === 'refund'
                          ? 'Voided: order refunded'
                          : card.voidedReason === 'dispute-lost'
                            ? 'Voided: chargeback lost'
                            : 'Voided'
                      }
                    />
                  ) : null}
                  </Stack>
                </OpenableListRow>
              ))}
            </Stack>
          ) : (
            <Typography variant="body2" color="text.secondary">
              {search.trim()
                ? 'No gift card matches that code or email.'
                : 'No gift cards yet. Sell a gift-card product, or issue one above.'}
            </Typography>
          )}
          <ListPagination
            page={page}
            pageSize={pageSize}
            rowCount={cards.length}
            hasMore={hasMore}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </Stack>
      </CardDisplay>
    </EntitlementGatedCard>
  )
}
GiftCardsCard.displayName = 'GiftCardsCard'

export default GiftCardsCard
