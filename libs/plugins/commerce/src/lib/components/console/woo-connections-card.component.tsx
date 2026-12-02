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

import { pluginDocsHelp } from '@aglyn/aglyn'
import { CardDisplay, useConfirmationContext } from '@aglyn/shared-ui-jsx'
import EmptyStateComponent from '@aglyn/shared-ui-jsx/components/empty-state.component'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'
import { useUser } from '@aglyn/tenant-feature-instance'
import { Alert, Button, List, ListItem, ListItemText, Typography } from '@mui/material'
import { useCallback, useEffect, useMemo, useState } from 'react'

/** One app linked through the WooCommerce connector, as the route shows it. */
export interface WooConnectionRow {
  grantId: string
  appName: string
  sentTo: string
  keyEnding: string | null
  connectedBy: string | null
  connectedAt: string | null
  lastUsedAt: string | null
  access: 'read' | 'read_write'
}

export interface WooConnectionsState {
  canManage: boolean
  connections: WooConnectionRow[]
}

/** The card's way to its route; a spec hands its own. */
export interface WooConnectionsApi {
  list(): Promise<WooConnectionsState>
  disconnect(grantId: string): Promise<void>
}

const ROUTE = '/api/commerce/woo-connections'

export function useWooConnectionsApi(hostId: string): WooConnectionsApi {
  const { data: user } = useUser()
  return useMemo(() => {
    const read = async <T,>(response: Response): Promise<T> => {
      const answer = (await response.json().catch(() => ({}))) as T & { error?: string }
      if (!response.ok) throw new Error(answer?.error ?? 'Something went wrong. Try again.')
      return answer
    }
    return {
      list: async () =>
        read<WooConnectionsState>(
          await authorizedFetch(user as never, `${ROUTE}?${new URLSearchParams({ hostId }).toString()}`, { method: 'GET' }),
        ),
      disconnect: async (grantId) => {
        await read(
          await authorizedFetch(user as never, ROUTE, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ hostId, grantId }),
          }),
        )
      },
    }
  }, [hostId, user])
}

export interface WooConnectionsCardProps {
  hostId: string
  /** Test seam: the API; the route by default. */
  api?: WooConnectionsApi
}

const when = (iso: string | null): string => (iso ? new Date(iso).toLocaleString() : 'Not yet')

/**
 * CONNECTED APPS on the store's Integrations page: the apps that linked this
 * store through their WooCommerce connector (print-on-demand services such
 * as Tapstitch), what each may do and when it last called, and Disconnect.
 * Draws nothing for a person who may not read the store's orders, and
 * nothing while no app is linked, so a store that never used it sees no
 * card about it.
 */
export function WooConnectionsCard(props: WooConnectionsCardProps) {
  const routeApi = useWooConnectionsApi(props.hostId)
  const api = props.api ?? routeApi
  const { confirm } = useConfirmationContext()
  const { enqueueSnackbar } = useSnackbar()
  const [state, setState] = useState<WooConnectionsState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setState(await api.list())
    } catch {
      setState(null)
    }
  }, [api])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const disconnect = useCallback(
    async (row: WooConnectionRow) => {
      const confirmed = await confirm({
        title: `Disconnect ${row.appName}?`,
        description: `${row.appName} can no longer read or change this store. Connect it again from ${row.appName} to undo this.`,
        confirmationText: 'Disconnect',
        confirmationButtonProps: { color: 'error' },
      })
        .then(() => true)
        .catch(() => false)
      if (!confirmed) return
      setBusy(row.grantId)
      setError(null)
      try {
        await api.disconnect(row.grantId)
        setState((current) =>
          current ? { ...current, connections: current.connections.filter((entry) => entry.grantId !== row.grantId) } : current,
        )
        enqueueSnackbar(`${row.appName} is disconnected.`, { variant: 'success', persist: false })
      } catch (cause) {
        setError((cause as Error).message)
      } finally {
        setBusy(null)
      }
    },
    [api, confirm, enqueueSnackbar],
  )

  if (!state || state.connections.length === 0) return null

  return (
    <CardDisplay
      header="Connected store apps"
      help={pluginDocsHelp('wooConnectApps', { anchor: '#disconnect' })}
      subheader="Apps you linked to this store from their own website, such as print-on-demand services."
      contentGutterX
      contentGutterY
    >
      {error ? (
        <Alert severity="error" onClose={() => setError(null)} sx={{ mb: 1.5 }}>
          {error}
        </Alert>
      ) : null}
      {state.connections.length ? (
        <List dense disablePadding aria-label="Connected store apps">
          {state.connections.map((row) => (
            <ListItem
              key={row.grantId}
              divider
              disableGutters
              secondaryAction={
                state.canManage ? (
                  <Button size="small" color="error" disabled={busy === row.grantId} onClick={() => void disconnect(row)}>
                    Disconnect
                  </Button>
                ) : undefined
              }
            >
              <ListItemText
                primary={row.appName}
                secondary={
                  <>
                    <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block' }}>
                      {`${row.access === 'read' ? 'Can see products and orders' : 'Can add products and ship orders'} · sends to ${row.sentTo}`}
                    </Typography>
                    <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block' }}>
                      {`Connected ${when(row.connectedAt)}${row.connectedBy ? ` by ${row.connectedBy}` : ''} · Last used: ${when(row.lastUsedAt)}`}
                    </Typography>
                  </>
                }
              />
            </ListItem>
          ))}
        </List>
      ) : (
        <EmptyStateComponent compact label="No apps are connected to this store." />
      )}
    </CardDisplay>
  )
}

export default WooConnectionsCard
