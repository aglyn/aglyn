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

import * as Aglyn from '@aglyn/aglyn'
import {
  embedHandoffResult,
  ensureEmbedHandoffPlugins,
  planEmbedHandoff,
  readEmbedHandoffMessage,
  type EmbedHandoffAllowance,
  type EmbedHandoffCommit,
  type EmbedHandoffError,
  type EmbedHandoffSummary,
} from '@aglyn/aglyn/plugin-manager/embed-handoff'
import { pluginEntityPicker } from '@aglyn/aglyn/plugin-manager/plugin-entity-pickers'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Divider from '@mui/material/Divider'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useEffect, useRef, useState } from 'react'

/**
 * The page's own sheet for an embed's hand-off: it reads the message, loads
 * the plugins that answer it, shows what each action would do, and runs them
 * only when the shopper taps its button. The embed is answered exactly once:
 * `ok`, or the reason it did not happen. Loaded only when a hand-off
 * arrives, so a page whose embed never sends one never downloads it.
 */
export interface CustomHtmlHandoffSheetProps {
  /** The message's data, already known to come from this block's frame. */
  data: unknown
  /** The block's frame: the one window the answer goes to. */
  frameRef: { readonly current: HTMLIFrameElement | null }
  /** What the block allows: per picker kind, the one record it chose. */
  allowance: EmbedHandoffAllowance
  hostId: string
  /** Where the Checkout button goes once an item is in the cart. */
  checkoutHref: string
  onClose(): void
}

type Phase =
  | { kind: 'loading' }
  | { kind: 'review'; summaries: EmbedHandoffSummary[]; commits: EmbedHandoffCommit[] }
  | { kind: 'running'; summaries: EmbedHandoffSummary[] }
  | { kind: 'done'; cart: boolean }
  | { kind: 'refused'; message: string }

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

/** The plugins answering what a block allows, from the compiled picker declarations. */
export function allowancePluginIds(allowance: EmbedHandoffAllowance): string[] {
  const ids = new Set<string>()
  for (const [kind, id] of Object.entries(allowance)) {
    if (!id) continue
    const pluginId = pluginEntityPicker(kind)?.pluginId
    if (pluginId) ids.add(pluginId)
  }
  return [...ids]
}

export default function CustomHtmlHandoffSheet(props: CustomHtmlHandoffSheetProps) {
  const { data, frameRef, allowance, hostId, checkoutHref, onClose } = props
  const siteFetch = Aglyn.useSiteFetch()
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' })
  const idRef = useRef<string | null>(null)
  const answered = useRef(false)

  // The embed hears once, and nothing but `ok` or a code.
  const answer = (error?: EmbedHandoffError) => {
    if (answered.current) return
    answered.current = true
    frameRef.current?.contentWindow?.postMessage(embedHandoffResult(idRef.current, error), '*')
  }

  useEffect(() => {
    let live = true
    void (async () => {
      const read = readEmbedHandoffMessage(data)
      if (!read) return onClose()
      if ('error' in read) {
        idRef.current = read.id
        answer(read.error)
        return onClose()
      }
      idRef.current = read.message.id
      await ensureEmbedHandoffPlugins(allowancePluginIds(allowance))
      if (!live) return
      const plan = planEmbedHandoff(read.message, allowance)
      if ('error' in plan) {
        answer(plan.error)
        return onClose()
      }
      const summaries: EmbedHandoffSummary[] = []
      const commits: EmbedHandoffCommit[] = []
      for (const { definition, value } of plan.planned) {
        const prepared = await definition.prepare(value, { hostId, siteFetch })
        if (!live) return
        if ('error' in prepared) {
          answer(prepared.error)
          return setPhase({ kind: 'refused', message: prepared.message })
        }
        summaries.push(prepared.summary)
        commits.push(prepared.commit)
      }
      setPhase({ kind: 'review', summaries, commits })
    })()
    return () => {
      live = false
    }
    // The sheet is mounted once per hand-off; its inputs do not change under it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const close = () => {
    // Closed before the tap, or while still loading: nothing ran.
    if (phase.kind === 'loading' || phase.kind === 'review') answer('cancelled')
    onClose()
  }

  const confirm = async () => {
    if (phase.kind !== 'review') return
    const { summaries, commits } = phase
    setPhase({ kind: 'running', summaries })
    let cart = false
    for (const commit of commits) {
      const outcome = await commit()
      if ('message' in outcome) {
        answer('failed')
        return setPhase({ kind: 'refused', message: outcome.message })
      }
      if (outcome.done?.cart) cart = true
    }
    answer()
    setPhase({ kind: 'done', cart })
  }

  const summaries = phase.kind === 'review' || phase.kind === 'running' ? phase.summaries : []
  const confirmLabel =
    summaries.find((summary) => summary.confirmLabel === 'Add to cart')?.confirmLabel ??
    summaries.find((summary) => summary.confirmLabel)?.confirmLabel ??
    'Confirm'

  if (phase.kind === 'loading') return null

  return (
    <Dialog open onClose={phase.kind === 'running' ? undefined : close} fullWidth maxWidth="xs">
      {phase.kind === 'done' ? (
        <>
          <DialogTitle>{phase.cart ? 'Added to your cart' : 'Sent'}</DialogTitle>
          <DialogContent>
            <Typography variant="body2" color="text.secondary">
              {phase.cart
                ? 'Your design is in your cart. You can review it there before you pay.'
                : 'The shop has your design.'}
            </Typography>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>Keep designing</Button>
            {phase.cart ? (
              <Button variant="contained" href={checkoutHref}>
                Checkout
              </Button>
            ) : null}
          </DialogActions>
        </>
      ) : phase.kind === 'refused' ? (
        <>
          <DialogTitle>This didn’t go through</DialogTitle>
          <DialogContent>
            <Alert severity="warning">{phase.message}</Alert>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>Close</Button>
          </DialogActions>
        </>
      ) : (
        <>
          <DialogTitle>Check your design</DialogTitle>
          <DialogContent>
            <Stack spacing={2} divider={<Divider flexItem />}>
              {summaries.map((summary, index) => (
                <Box key={index}>
                  <Stack direction="row" spacing={2} sx={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <Typography variant="subtitle1">{summary.title}</Typography>
                    {summary.priceLabel ? (
                      <Typography variant="subtitle1">{summary.priceLabel}</Typography>
                    ) : null}
                  </Stack>
                  {summary.lines.map((line, lineIndex) => (
                    <Typography key={lineIndex} variant="body2" color="text.secondary">
                      {line}
                    </Typography>
                  ))}
                  {summary.files?.map((file, fileIndex) => (
                    <Typography key={`f${fileIndex}`} variant="body2" color="text.secondary">
                      {`Attached: ${file.name} (${formatBytes(file.size)})`}
                    </Typography>
                  ))}
                </Box>
              ))}
            </Stack>
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 2 }}>
              {`Nothing happens until you tap ${confirmLabel}.`}
            </Typography>
          </DialogContent>
          <DialogActions>
            <Button onClick={close} disabled={phase.kind === 'running'}>
              Cancel
            </Button>
            <Button
              variant="contained"
              onClick={() => void confirm()}
              disabled={phase.kind === 'running'}
              startIcon={phase.kind === 'running' ? <CircularProgress size={16} color="inherit" /> : undefined}
            >
              {confirmLabel}
            </Button>
          </DialogActions>
        </>
      )}
    </Dialog>
  )
}
