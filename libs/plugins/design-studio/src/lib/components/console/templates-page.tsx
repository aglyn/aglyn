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

import { pluginStorageFor, type ConsolePluginPageProps, type PluginRecordView } from '@aglyn/aglyn'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import CardActionArea from '@mui/material/CardActionArea'
import CardContent from '@mui/material/CardContent'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import Stack from '@mui/material/Stack'
import Tab from '@mui/material/Tab'
import Tabs from '@mui/material/Tabs'
import Typography from '@mui/material/Typography'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { STORAGE_PLUGIN_ID, TEMPLATES_COLLECTION } from '../../constants/bundle-common'
import { cleanDesignTemplate } from '../../model/template'
import { useCatalogProducts } from './catalog'
import { SavedDesignsList } from './saved-designs-list'
import { TemplateEditor } from './template-editor'

/**
 * The Design Studio's console page (AGL-4288): the site's design templates.
 * A template is what a shopper designs on; it is kept in the platform's
 * plugin storage as a staff record, live on the site once published. Beside
 * them, the designs shoppers saved (AGL-4352).
 */
export default function DesignStudioTemplatesPage(props: ConsolePluginPageProps) {
  const hostId = props.hostId ?? ''
  const storage = useMemo(() => (hostId ? pluginStorageFor(hostId, STORAGE_PLUGIN_ID) : null), [hostId])
  const [records, setRecords] = useState<PluginRecordView[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [tab, setTab] = useState<'templates' | 'designs'>('templates')
  const [creating, setCreating] = useState(false)
  const { products } = useCatalogProducts(hostId)

  const load = useCallback(async () => {
    if (!storage) return
    const answer = await storage.list(TEMPLATES_COLLECTION)
    if ('error' in answer) setError(answer.error)
    else setRecords(answer.value)
  }, [storage])

  useEffect(() => {
    void load()
  }, [load])

  const create = async () => {
    if (!storage) return
    setCreating(true)
    try {
      const answer = await storage.create({
        collection: TEMPLATES_COLLECTION,
        data: cleanDesignTemplate({ name: 'New template' }) as unknown as Record<string, unknown>,
      })
      if ('error' in answer) {
        setError(answer.error)
        return
      }
      setRecords((current) => [answer.value, ...(current ?? [])])
      setOpenId(answer.value.id)
    } finally {
      setCreating(false)
    }
  }

  const open = records?.find((record) => record.id === openId) ?? null
  if (!storage) return <Alert severity="info">Open a site to see its design templates.</Alert>
  if (open) {
    return (
      <TemplateEditor
        key={open.id}
        hostId={hostId}
        storage={storage}
        record={open}
        onClose={() => setOpenId(null)}
        onSaved={(saved) => setRecords((current) => (current ?? []).map((record) => (record.id === saved.id ? saved : record)))}
      />
    )
  }

  const tabs = (
    <Tabs value={tab} onChange={(_, next) => setTab(next)}>
      <Tab value="templates" label="Templates" />
      <Tab value="designs" label="Saved designs" />
    </Tabs>
  )
  if (tab === 'designs') {
    return (
      <Stack spacing={2}>
        {tabs}
        <SavedDesignsList storage={storage} />
      </Stack>
    )
  }

  return (
    <Stack spacing={2}>
      {tabs}
      <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
        <Typography variant="body1" color="text.secondary" sx={{ flex: 1 }}>
          A template is the artwork a shopper designs on: one view for each printed piece, and the spots they fill with a name, a number,
          logos or colors.
        </Typography>
        <Button variant="contained" disabled={creating} onClick={() => void create()}>
          New template
        </Button>
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
      {!records && !error && <CircularProgress aria-label="Loading templates" />}
      {records && !records.length && (
        <Alert severity="info">
          No templates yet. Make one, then put a Design Studio on the product’s page in the site builder.
        </Alert>
      )}
      <Stack spacing={1}>
        {(records ?? []).map((record) => {
          const template = cleanDesignTemplate(record.data)
          const names = template.productIds.map((id) => products.find((product) => product.id === id)?.name).filter(Boolean)
          return (
            <Card key={record.id} variant="outlined">
              <CardActionArea onClick={() => setOpenId(record.id)}>
                <CardContent>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    <Typography variant="subtitle1" sx={{ flex: 1 }}>
                      {template.name}
                    </Typography>
                    <Chip size="small" color={record.published ? 'success' : 'default'} label={record.published ? 'Live' : 'Draft'} />
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {`${template.views.length} ${template.views.length === 1 ? 'view' : 'views'}, ${template.zones.length} ${template.zones.length === 1 ? 'zone' : 'zones'}`}
                    {names.length ? ` · ${names.join(', ')}` : ' · no products yet'}
                  </Typography>
                </CardContent>
              </CardActionArea>
            </Card>
          )
        })}
      </Stack>
    </Stack>
  )
}
