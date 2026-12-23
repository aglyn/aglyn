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

import {
  formatFunctionIdToken,
  formatVariableIdToken,
  type ReusableComponentProp,
} from '@aglyn/aglyn'
import { describeHostTokens } from '@aglyn/aglyn/app-utils/host-tokens'
import { isEventSchemaType } from '@aglyn/aglyn/app-utils/collection-event'
import { normalizeCollectionFieldDefinitions } from '@aglyn/aglyn/app-utils/collection-fields'
import { hostCollectionKind } from '@aglyn/aglyn/app-utils/collection-kind'
import {
  NEXT_EVENT_FIELDS,
  nextEventToken,
} from '@aglyn/aglyn/app-utils/next-event-tokens'
import { EditorPluginConnectionsContext } from '@aglyn/aglyn/app-utils/plugin-connection-editor'
import { BindingPickerContext, type BindingOption } from '@aglyn/besigner-ui'
import { collection, doc, limit, query } from 'firebase/firestore'
import { useParams } from 'next/navigation'
import { useContext, useMemo } from 'react'
import { useFirestore } from '@aglyn/tenant-feature-instance'
import useFirestoreDoc from '../hooks/use-firestore-doc'
import useFirestoreCollection from '../hooks/use-firestore-collection'
import {
  bindingLookupsFromDocs,
  useHostBindingDocs,
} from '../hooks/use-host-binding-docs'

export interface BindingPickerProviderProps {
  hostId: string
  children?: JSX.Children
}

/** One shared empty list, so a component with no props keeps a stable identity. */
const EMPTY_COMPONENT_PROPS: ReusableComponentProp[] = []

/**
 * Feeds the designer's "Insert binding" menu (AGL-100) with the host's
 * variables and functions. Function tokens template every parameter name
 * so the editor sees what to fill in.
 */
export function BindingPickerProvider(props: BindingPickerProviderProps) {
  const { hostId, children } = props
  const firestore = useFirestore()
  // The same lists every save converts typed names against (AGL-3481).
  const { variableDocs, functionDocs } = useHostBindingDocs(hostId)
  // What the site's plugin connections give it (AGL-4196), when the plugin
  // that runs them provides it.
  const connections = useContext(EditorPluginConnectionsContext)
  // The site itself, for `host.*` tokens (AGL-1023). One doc, already cached
  // by every other surface on the page.
  const { data: hostDoc } = useFirestoreDoc<any>(
    () => doc(firestore, 'hosts', hostId),
    [firestore, hostId],
    { idField: '$id' },
  )
  /**
   * The site's event collections (AGL-4292), for "the next event" of each: a
   * header button or footer link bound to one moves to the following event
   * on its own. One small list per editor, the same the content pages read.
   */
  const { data: collectionDocs } = useFirestoreCollection<any>(
    () =>
      hostId
        ? query(collection(firestore, 'hosts', hostId, 'collections'), limit(50))
        : null,
    [firestore, hostId],
    { idField: '$id' },
  )
  /**
   * The reusable component or shared layout being edited, for its declared
   * props (AGL-1335, AGL-2893).
   *
   * Read from the ROUTE rather than passed in, because that is the only
   * thing that actually distinguishes the surfaces: this provider wraps five
   * editors and only the component and layout ones have a `componentId` or a
   * `layoutId`, so the null ref below is what keeps the other three from
   * subscribing to anything. The page already listens to this exact
   * document, and the Firestore SDK shares one listener per ref — so this is
   * a second reader, not a second read.
   *
   * Deliberately WITHOUT the version converter: only `props` is wanted here,
   * and the converter exists to decompress `nodes`, which would be pure cost
   * for a picker list.
   */
  const params = useParams<{
    componentId?: string
    layoutId?: string
    versionId?: string
  }>()
  const componentId =
    typeof params?.componentId === 'string' ? params.componentId : ''
  const layoutId =
    !componentId && typeof params?.layoutId === 'string' ? params.layoutId : ''
  const versionId = typeof params?.versionId === 'string' ? params.versionId : ''
  const owner: 'component' | 'layout' | undefined = componentId
    ? 'component'
    : layoutId
      ? 'layout'
      : undefined
  const { data: ownerVersionDoc } = useFirestoreDoc<any>(
    () =>
      hostId && owner && versionId
        ? doc(
            firestore,
            'hosts',
            hostId,
            owner === 'component' ? 'components' : 'layouts',
            owner === 'component' ? componentId : layoutId,
            'versions',
            versionId,
          )
        : null,
    [firestore, hostId, owner, componentId, layoutId, versionId],
  )
  // An empty list, not `undefined`, for a component or layout that has
  // declared nothing yet: `undefined` is how every other editor says "not a
  // component", and a new one is still one — its switches offer a binding and
  // explain where properties come from, rather than hiding the feature until
  // the first property exists.
  const componentProps = Array.isArray(ownerVersionDoc?.props)
    ? (ownerVersionDoc.props as ReusableComponentProp[])
    : owner && versionId
      ? EMPTY_COMPONENT_PROPS
      : undefined

  const value = useMemo(() => {
    // Inserted tokens carry doc ids (AGL-186) so they survive renames;
    // labels stay the friendly names.
    const options: BindingOption[] = []
    for (const variable of variableDocs ?? []) {
      if (variable.deletedAt || !variable.name) continue
      // Live value preview (AGL-262): show what the binding resolves to.
      const preview = String(variable.value ?? '').slice(0, 60)
      options.push({
        group: 'Variables',
        label: variable.name,
        token: formatVariableIdToken(variable.$id),
        ...(preview ? { preview } : {}),
      })
    }
    // A connected service's fields (AGL-4196): by the connection's name and
    // the field's, never the id the token carries.
    for (const variable of connections?.variables ?? []) {
      options.push({
        group: 'Connections',
        groupHint: 'Filled in from a connected service each time it syncs',
        label: variable.label,
        token: formatVariableIdToken(variable.id),
        // Synced but empty is the service having nothing there (a Google
        // profile with no reviews has no rating), not a sync to wait for.
        preview: variable.value
          ? variable.value.slice(0, 60)
          : variable.synced
            ? 'Empty in the last sync — renders as nothing'
            : 'Not synced yet — renders as nothing',
      })
    }
    for (const definition of functionDocs ?? []) {
      if (definition.deletedAt || !definition.name) continue
      const parameters = (definition.parameters ?? []).map(
        (parameter: any) => parameter.name,
      )
      options.push({
        group: 'Functions',
        label: `${definition.name}(${parameters.join(', ')})`,
        token: formatFunctionIdToken(definition.$id, parameters),
        preview: parameters.length
          ? `Runs with ${parameters.length} argument${
              parameters.length === 1 ? '' : 's'
            }`
          : 'Runs with no arguments',
      })
    }
    /**
     * Host variables (AGL-1023), from the SAME registry that resolves them at
     * render — so the list cannot go stale against what actually substitutes.
     *
     * Image-typed tokens are withheld here rather than offered and validated
     * afterwards. This menu inserts into free text, and `{{host.logo}}` in a
     * sentence is a URL sitting mid-paragraph — the wrong-slot mistake
     * `validateHostTokens` exists to catch. Not offering it in a slot that
     * cannot take it is the same rule enforced one step earlier, where the
     * author never has to be corrected.
     */
    for (const token of describeHostTokens(hostDoc)) {
      if (token.type === 'image') continue
      options.push({
        group: 'Site',
        groupHint: 'Filled in from this site when the page renders or an email sends',
        label: token.label,
        token: token.token,
        // The empty case, visible at the moment of choosing — "what does this
        // look like for a site with no support email" is exactly what an
        // author never checks otherwise.
        preview: token.set
          ? String(token.value).slice(0, 60)
          : 'Not set on this site — renders as nothing',
      })
    }
    /*
      Each content collection's own entry fields (AGL-4292 follow-up), from
      its settings: `{{entry.<name>}}` in its entry template and its cards,
      and the Collection Entries block's Sort by.
    */
    const collectionFields: Record<
      string,
      ReturnType<typeof normalizeCollectionFieldDefinitions>
    > = {}
    for (const entry of collectionDocs ?? []) {
      if (entry.deletedAt || !entry.slug) continue
      if (hostCollectionKind(entry) !== 'content') continue
      const fields = normalizeCollectionFieldDefinitions(entry.fields)
      if (!fields.length) continue
      collectionFields[String(entry.slug)] = fields
      const name = entry.displayName || entry.name || entry.slug
      for (const field of fields) {
        options.push({
          group: `Entry fields: ${name}`,
          groupHint: `Resolves in ${name} entries: its entry pages and Collection Entries blocks`,
          label: field.label,
          token: `{{entry.${field.name}}}`,
          preview: `A ${field.type} field of ${name}`,
        })
      }
    }
    // "The next event" of each event collection (AGL-4292).
    for (const entry of collectionDocs ?? []) {
      if (entry.deletedAt || !entry.slug || !isEventSchemaType(entry.schemaType)) {
        continue
      }
      const nextFields = [
        ...NEXT_EVENT_FIELDS,
        // Its own fields too (AGL-4292 follow-up): `{{next.races.raceClass}}`.
        ...(collectionFields[String(entry.slug)] ?? []).map((field) => ({
          field: field.name,
          label: field.label,
        })),
      ]
      for (const { field, label } of nextFields) {
        options.push({
          group: `Next event: ${entry.name || entry.slug}`,
          groupHint:
            'The next upcoming event. When it ends, this moves to the following one by itself.',
          label,
          token: nextEventToken(String(entry.slug), field),
        })
      }
    }
    // Live canvas resolution (AGL-97): id keys serve resolveBindings;
    // name keys stay ONLY for typed-name normalization (normalizeBindingTokens
    // looks names up as map keys) — the retired legacy pass (AGL-194) no
    // longer reads them at render.
    const { variables, functions } = bindingLookupsFromDocs(
      variableDocs,
      functionDocs,
      connections,
    )
    // The same document the Site options above preview, so the canvas fills
    // `{{host.*}}` in with exactly the values the picker promised (AGL-2881).
    return {
      options,
      variables,
      functions,
      componentProps,
      ...(owner ? { componentPropsOwner: owner } : {}),
      host: hostDoc,
      hostId,
      collectionFields,
    }
  }, [variableDocs, functionDocs, connections, hostDoc, collectionDocs, hostId, componentProps, owner])

  return (
    <BindingPickerContext.Provider value={value}>
      {children}
    </BindingPickerContext.Provider>
  )
}
BindingPickerProvider.displayName = 'BindingPickerProvider'

export default BindingPickerProvider
