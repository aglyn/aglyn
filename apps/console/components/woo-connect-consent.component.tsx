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

import { PLATFORM_BRAND_NAME } from '@aglyn/aglyn/app-utils/platform-brand'
import { CardDisplay } from '@aglyn/shared-ui-jsx'
import { BackgroundImageComponent } from '@aglyn/shared-ui-jsx/components/background-image.component'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'
import { useUser } from '@aglyn/tenant-feature-instance'
import { Alert, Box, Button, Chip, CircularProgress, Stack, Typography } from '@mui/material'
import { useCallback, useEffect, useRef, useState } from 'react'
import { docsHelp } from '../constants/docs-links'

/**
 * The approval screen for an app linking a store through its WooCommerce
 * connector: which app, which website receives the store's key, which store,
 * and what the link may do — then Allow or Cancel.
 *
 * Everything shown comes from `/api/oauth/woocommerce`, which checks the
 * request. The page only ever follows an address that route returned, so
 * the `return_url` in the query is never followed on its own say-so.
 */

interface Description {
  app: { name: string; sentTo: string; returnsTo: string }
  store: { name: string; address: string }
  permissions: 'read' | 'write' | 'read_write'
  abilities: string[]
  blocked: null | { reason: string; message: string }
}

type Phase =
  | { kind: 'loading' }
  | { kind: 'ready'; description: Description }
  | { kind: 'refused'; title: string; body: string }
  | { kind: 'leaving' }

export interface WooConnectConsentProps {
  /** How the page leaves. A full navigation; replaceable in a spec. */
  navigate?: (url: string) => void
}

const assignLocation = (url: string) => window.location.assign(url)

function refusalFor(status: number, payload: { error?: string; reason?: string }): Phase {
  if (payload.reason === 'request_error') {
    return {
      kind: 'refused',
      title: 'This link can’t connect an app',
      body: `${payload.error ?? ''} Start again from the app you were connecting.`.trim(),
    }
  }
  if (payload.reason === 'no_store') return { kind: 'refused', title: 'This store no longer exists', body: payload.error ?? '' }
  if (payload.reason === 'impersonation') {
    return { kind: 'refused', title: 'Only the account holder can connect an app', body: 'Sign in as yourself to connect an app to a store.' }
  }
  return {
    kind: 'refused',
    title: 'Something went wrong',
    body: status === 401 ? 'Your session has ended. Sign in again, then start again from the app.' : payload.error ?? 'Please try again in a moment.',
  }
}

export function WooConnectConsent({ navigate = assignLocation }: WooConnectConsentProps) {
  const { data: user } = useUser()
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' })
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const started = useRef(false)
  const query = typeof window === 'undefined' ? '' : window.location.search.replace(/^\?/, '')

  const send = useCallback(
    async (action: 'describe' | 'allow' | 'deny') => {
      const response = await authorizedFetch(user, '/api/oauth/woocommerce', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, query }),
      })
      const payload = await response.json().catch(() => ({}))
      return { response, payload }
    },
    [user, query],
  )

  // Opening the page never navigates; every way out is a button.
  useEffect(() => {
    if (!user || started.current) return
    started.current = true
    void (async () => {
      try {
        const { response, payload } = await send('describe')
        if (!response.ok || !payload?.app) return setPhase(refusalFor(response.status, payload))
        setPhase({ kind: 'ready', description: payload as Description })
      } catch {
        setPhase(refusalFor(0, {}))
      }
    })()
  }, [user, send])

  const decide = async (action: 'allow' | 'deny') => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      const { response, payload } = await send(action)
      if (response.ok && typeof payload.redirectTo === 'string') {
        setPhase({ kind: 'leaving' })
        return navigate(payload.redirectTo)
      }
      setProblem(payload.error ?? 'We couldn’t finish connecting. Please try again.')
    } catch {
      setProblem('We couldn’t reach the server. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <BackgroundImageComponent
      url="/_static/images/backgrounds/patterns/abstract-wave-lines.svg"
      sx={{
        minHeight: '100vh',
        bgcolor: 'background.default',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        p: { xs: 2, md: 3 },
        color: 'text.primary',
      }}
    >
      <Box sx={{ width: 520, maxWidth: 1 }}>
        {phase.kind === 'loading' || phase.kind === 'leaving' ? (
          <Stack spacing={2} sx={{ alignItems: 'center', py: 6 }}>
            <CircularProgress size={32} />
            <Typography variant="body2" color="text.secondary">
              {phase.kind === 'leaving' ? 'Taking you back…' : 'Getting things ready…'}
            </Typography>
          </Stack>
        ) : phase.kind === 'refused' ? (
          <CardDisplay header={phase.title} help={docsHelp('connectTapstitch', { anchor: '#before-you-start' })} contentGutterX contentGutterY>
            <Typography variant="body2" color="text.secondary">
              {phase.body}
            </Typography>
          </CardDisplay>
        ) : (
          <WooConsentCard
            account={user?.email ?? null}
            description={phase.description}
            busy={busy}
            problem={problem}
            onAllow={() => void decide('allow')}
            onCancel={() => void decide('deny')}
          />
        )}
      </Box>
    </BackgroundImageComponent>
  )
}
WooConnectConsent.displayName = 'WooConnectConsent'

interface WooConsentCardProps {
  account: string | null
  description: Description
  busy: boolean
  problem: string | null
  onAllow: () => void
  onCancel: () => void
}

function WooConsentCard({ account, description, busy, problem, onAllow, onCancel }: WooConsentCardProps) {
  const { app, store, abilities, blocked } = description
  return (
    <CardDisplay
      header={'Connect an app to your store'}
      subheader={`An app wants to link your ${PLATFORM_BRAND_NAME} store.`}
      help={docsHelp('connectTapstitch', { anchor: '#connect' })}
      contentGutterX
      contentGutterY
    >
      <Stack spacing={3}>
        <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 2 }} data-testid="woo-connect-destination">
          <Typography variant="overline" color="text.secondary" component="p">
            {'The store’s key will be sent to'}
          </Typography>
          <Typography variant="h6" component="p" sx={{ wordBreak: 'break-word' }} data-testid="woo-connect-sent-to">
            {app.sentTo}
          </Typography>
          <Stack direction="row" spacing={1} sx={{ mt: 1.5, alignItems: 'center', flexWrap: 'wrap', rowGap: 0.5 }}>
            <Typography variant="body2" color="text.secondary">
              {'The name the app gave itself:'}
            </Typography>
            <Chip label={app.name} size="small" variant="outlined" sx={{ maxWidth: 1 }} />
          </Stack>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
            {'Anyone can give an app any name, so check the address above.'}
          </Typography>
        </Box>

        <Box>
          <Typography variant="subtitle2">{'Store'}</Typography>
          <Typography variant="body2">{store.name}</Typography>
          {store.address && store.address !== store.name ? (
            <Typography variant="body2" color="text.secondary">
              {store.address}
            </Typography>
          ) : null}
        </Box>

        <Stack spacing={1}>
          {account ? (
            <Typography variant="body2">
              {'Signed in as '}
              <strong>{account}</strong>
            </Typography>
          ) : null}
          <Alert severity="warning">
            {'Only continue if you started connecting this app yourself, just now. If you didn’t, choose Cancel.'}
          </Alert>
        </Stack>

        <Box>
          <Typography variant="subtitle2">{'The app will be able to'}</Typography>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {abilities.map((ability) => (
              <Typography key={ability} component="li" variant="body2" color="text.secondary">
                {ability}
              </Typography>
            ))}
          </Box>
        </Box>

        {blocked ? <Alert severity="info">{blocked.message}</Alert> : null}

        <Typography variant="caption" color="text.secondary">
          {'You can disconnect it at any time from the store’s Setup, under Integrations.'}
        </Typography>

        {problem ? <Alert severity="error">{problem}</Alert> : null}

        <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
          <Button color="inherit" onClick={onCancel} disabled={busy}>
            {'Cancel'}
          </Button>
          <Button variant="contained" color="primary" onClick={onAllow} disabled={busy || Boolean(blocked)}>
            {busy ? 'Connecting…' : 'Allow'}
          </Button>
        </Stack>
      </Stack>
    </CardDisplay>
  )
}

export default WooConnectConsent
