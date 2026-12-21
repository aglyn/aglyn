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

import { pluginDocsHelp } from '@aglyn/aglyn'
import { CardDisplay } from '@aglyn/shared-ui-jsx'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import { useFirestore, useFirestoreDoc, useUser } from '@aglyn/tenant-feature-instance'
import { writeSiteWideChange } from '@aglyn/tenant-feature-instance/hooks/helpers/site-wide-change'
import { FormControlLabel, Stack, Switch, Typography } from '@mui/material'
import { doc } from 'firebase/firestore'
import { useCallback, useState } from 'react'
import * as CommerceModel from '../../model'

export interface OnlineOrdersCardProps {
  hostId: string
}

/**
 * Pause online orders, store-wide, on
 * `hosts/{hostId}/settings/store.onlineOrdersPaused`. The switch writes only
 * its own key, so it never overwrites the store settings card's fields beside
 * it, and carries the site's cache drop: every product page changes with it.
 */
export function OnlineOrdersCard(props: OnlineOrdersCardProps) {
  const { hostId } = props
  const firestore = useFirestore()
  const { data: user } = useUser()
  const { enqueueSnackbar } = useSnackbar()
  const { data: store } = useFirestoreDoc<any>(
    () => doc(firestore, 'hosts', hostId, 'settings', 'store'),
    [firestore, hostId],
  )
  const paused = CommerceModel.onlineOrdersPaused(store)
  const [saving, setSaving] = useState(false)

  const save = useCallback(
    async (value: boolean) => {
      setSaving(true)
      try {
        await writeSiteWideChange({
          firestore,
          user,
          hostId,
          write: (batch) =>
            batch.set(
              doc(firestore, 'hosts', hostId, 'settings', 'store'),
              { [CommerceModel.ONLINE_ORDERS_PAUSED_FIELD]: value },
              { merge: true },
            ),
        })
      } catch (error) {
        console.error(error)
        enqueueSnackbar('That setting could not be saved. Try again.', { variant: 'error' })
      } finally {
        setSaving(false)
      }
    },
    [enqueueSnackbar, firestore, hostId, user],
  )

  return (
    <CardDisplay
      header={'Online orders'}
      help={pluginDocsHelp('commerce', { anchor: '#pause-online-orders' })}
      contentGutterX
      contentGutterY
    >
      <FormControlLabel
        control={
          <Switch
            size="small"
            checked={paused}
            disabled={saving}
            onChange={(change) => void save(change.target.checked)}
          />
        }
        label={
          <Stack>
            <Typography variant="body2">{'Pause online orders'}</Typography>
            <Typography variant="caption" color="text.secondary">
              {"Your products and prices stay on your site, but customers can't check out " +
                'online. In-person sales, invoices and quotes keep working.'}
            </Typography>
          </Stack>
        }
      />
    </CardDisplay>
  )
}
OnlineOrdersCard.displayName = 'OnlineOrdersCard'

export default OnlineOrdersCard
