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

/*
  The persisted component ids of the collection elements, alone: each element
  on a published page carries a copy of this file, so it holds nothing else.
*/

/**
 * Persisted component id of the "Collection entries" repeater block
 * (plugins-mui). Like `layoutSlot`, the id lives here so the tenant compose
 * pipeline can find the block without importing the component bundle.
 */
export const COLLECTION_ENTRIES_COMPONENT_ID = 'collectionEntries'

/** Persisted component id of the markdown "Entry body" block (plugins-mui). */
export const COLLECTION_ENTRY_BODY_COMPONENT_ID = 'collectionEntryBody'

/**
 * Persisted component id of the "Related posts" block (plugins-mui,
 * AGL-582). The compose pipeline stamps the related entries onto the node,
 * so the id lives here like the entries/body blocks.
 */
export const COLLECTION_RELATED_COMPONENT_ID = 'collectionRelated'

/** Persisted component id of the share-bar block (plugins-mui, AGL-582). */
export const COLLECTION_SHARE_COMPONENT_ID = 'collectionShare'

/** Persisted component id of the entry-meta block (plugins-mui, AGL-582). */
export const COLLECTION_ENTRY_META_COMPONENT_ID = 'collectionEntryMeta'

/**
 * Persisted component id of the author card that closes an article
 * (plugins-mui, AGL-2486).
 *
 * Entry Meta prints the byline — a NAME, on one line, beside the date. The
 * author record it now resolves against carries a portrait, a bio, a job
 * title and a url, and none of those have anywhere to render: a template that
 * wanted the card the article frame draws had to type the name and the blurb
 * as literal text, which then said "The Aglyn Team" under a post somebody
 * else wrote and went stale the moment the author record was edited. The id
 * lives here, with the other collection blocks, so the compose pipeline can
 * fill the card without importing the bundle.
 */
export const COLLECTION_ENTRY_AUTHOR_COMPONENT_ID = 'collectionEntryAuthor'

/**
 * Persisted component id of the "Category Pills" block (plugins-mui,
 * AGL-1321). Like the entries repeater, the id lives here so the tenant
 * compose pipeline can stamp the block's links without importing the bundle.
 */
export const COLLECTION_CATEGORIES_COMPONENT_ID = 'collectionCategories'

/**
 * Persisted component id of the standalone "Collection Search" block
 * (plugins-mui, AGL-1516).
 *
 * The Collection Entries block grew its own search box first, and it renders
 * INSIDE that block — first child of the block's own stack. Figma 494:1220
 * puts the field in the listing's toolbar row instead, beside the RSS button
 * with the category pills opposite it, and no amount of authoring can lift a
 * block's own child out of it. The pills cannot move the other way either:
 * every child of an entries block is cloned once per entry.
 *
 * So the field became a block an author can put where the frame draws it.
 * Suggestion-panel only, by construction rather than by omission — a
 * standalone box has no clones to hide, so `filter` is a thing it genuinely
 * cannot do, and the one behaviour it does have is the toolbar behaviour the
 * frame asks for.
 */
export const COLLECTION_SEARCH_COMPONENT_ID = 'collectionSearch'

/**
 * The Author Profile block (AGL-2518) — who this page is about.
 *
 * ## Why not the Entry Author card
 *
 * `collectionEntryAuthor` is the card that CLOSES an article, and everything
 * about it is downstream of a routed entry: it fills from `entry.author`, it
 * renders nothing when there is no entry, and its shape is a byline footnote
 * — portrait, name, blurb, in a row.
 *
 * An author PAGE has no routed entry, and it is not a footnote: it is the
 * page's subject. It carries what the record actually holds, including the
 * two fields the article card has no room for — `jobTitle` and `worksFor` —
 * which are precisely the fields that say who a stranger is looking at.
 * Reusing one component for both would mean a block whose meaning depends on
 * which route it happens to be dropped on, and whose Show switches half apply.
 *
 * They share the link-row rendering, which is the part that would actually
 * drift.
 */
export const CONTENT_AUTHOR_PROFILE_COMPONENT_ID = 'contentAuthorProfile'
