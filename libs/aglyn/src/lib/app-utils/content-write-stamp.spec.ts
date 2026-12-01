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

import {
  contentActorFromActivity,
  contentEditStamp,
  contentWriterLabel,
  isTrackedContentPath,
  parentPublishStamp,
  storedEditWriter,
  storedPublishWriter,
  systemContentActor,
  versionPublishStamp,
  withoutParentPublishStamp,
  withoutVersionPublishStamp,
} from './content-write-stamp'

describe('content write stamp', () => {
  it('tracks screens, layouts and components, their versions and drafts, and nothing else', () => {
    for (const path of [
      'hosts/h1/screens/s1',
      'hosts/h1/screens/s1/versions/v1',
      'hosts/h1/screens/s1/versions/v1/draft/current',
      'hosts/h1/layouts/l1/versions/v1',
      'hosts/h1/components/c1',
    ]) {
      expect(isTrackedContentPath(path)).toBe(true)
    }
    for (const path of [
      'hosts/h1',
      'hosts/h1/forms/f1',
      'hosts/h1/templates/t1',
      'hosts/h1/screens/s1/translations/fr',
      'hosts/h1/activity/a1',
      'orgs/o1/screens/s1',
    ]) {
      expect(isTrackedContentPath(path)).toBe(false)
    }
  })

  it('always writes updatedVia, null for the console, so a merge never keeps an older channel', () => {
    expect(contentEditStamp({ uid: 'u1' }, 'T')).toEqual({ updatedBy: 'u1', updatedVia: null, updatedAt: 'T' })
    expect(versionPublishStamp({ uid: 'u1', via: 'ai-job:j1' }, 'T')).toEqual({
      publishedBy: 'u1',
      publishedVia: 'ai-job:j1',
      publishedAt: 'T',
    })
    expect(parentPublishStamp({ uid: 'u1' }, 'T')).toEqual({ publishedBy: 'u1', publishedVia: null, lastPublishedAt: 'T' })
  })

  it('names an API key or a connected app as the channel, and a person as none', () => {
    expect(contentActorFromActivity({ uid: 'u1' })).toEqual({ uid: 'u1', via: null })
    expect(contentActorFromActivity({ uid: 'u1', apiKeyName: 'Zapier' })).toEqual({ uid: 'u1', via: 'api-key:Zapier' })
    expect(contentActorFromActivity({ uid: 'u1', connectedAppName: 'Cursor' })).toEqual({
      uid: 'u1',
      via: 'connected-app:Cursor',
    })
    expect(contentActorFromActivity({ uid: 'u1', apiKeyName: 'Zapier' }, 'assistant')).toEqual({ uid: 'u1', via: 'assistant' })
    expect(systemContentActor('media-move')).toEqual({ uid: 'system:media-move', via: 'system:media-move' })
  })

  it('drops the publish stamp from a copy', () => {
    expect(withoutVersionPublishStamp({ nodes: 1, publishedBy: 'u', publishedVia: null, publishedAt: 'T' })).toEqual({ nodes: 1 })
    expect(withoutParentPublishStamp({ slug: 'a', publishedAt: 'P', publishedBy: 'u', publishedVia: null, lastPublishedAt: 'T' })).toEqual({
      slug: 'a',
      publishedAt: 'P',
    })
  })

  it('reads the writer back, falling back to the creator for a version never saved since', () => {
    expect(storedEditWriter({ createdBy: 'c1' })).toEqual({ by: 'c1', via: null })
    expect(storedEditWriter({ createdBy: 'c1', updatedBy: 'u1', updatedVia: 'api-key:Zapier' })).toEqual({
      by: 'u1',
      via: 'api-key:Zapier',
    })
    expect(storedPublishWriter({ createdBy: 'c1' })).toEqual({ by: null, via: null })
    expect(storedPublishWriter({ publishedBy: 'u1' })).toEqual({ by: 'u1', via: null })
  })

  it('labels a writer for a history list', () => {
    const emailOf = (uid: string) => (uid === 'u2' ? 'dev@example.test' : undefined)
    expect(contentWriterLabel({ by: null, via: null }, {})).toBeNull()
    expect(contentWriterLabel({ by: 'u1', via: null }, { selfUid: 'u1' })).toBe('you')
    expect(contentWriterLabel({ by: 'u2', via: null }, { selfUid: 'u1', emailOf })).toBe('dev@example.test')
    expect(contentWriterLabel({ by: 'u2', via: 'ai-job:j1' }, { emailOf })).toBe('dev@example.test via Aglyn AI')
    expect(contentWriterLabel({ by: 'api', via: 'api-key:Zapier' }, {})).toBe('an integration via API key Zapier')
    expect(contentWriterLabel({ by: 'system:media-move', via: 'system:media-move' }, {})).toBe('Aglyn')
    expect(contentWriterLabel({ by: 'u3', via: null }, {})).toBe('u3')
    expect(contentWriterLabel({ by: 'u1', via: 'system:publish-schedule' }, { selfUid: 'u1' })).toBe('you, applied by Aglyn')
  })
})
