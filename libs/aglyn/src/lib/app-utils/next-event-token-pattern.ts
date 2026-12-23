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

/**
 * "The next event" anywhere on a site (AGL-4292).
 *
 * `{{next.<collection>.<field>}}` names a field of the next upcoming entry of
 * one event collection: `{{next.races.title}}`, `{{next.races.url}}`,
 * `{{next.races.eventDates}}`. It works in ANY text or link: a header button,
 * a footer link, a section heading, the announcement bar. The field names are
 * the entry template's own (`{{entry.title}}` → `{{next.races.title}}`), so
 * nothing new has to be learned.
 *
 * Nothing about it is stored on the element: the page resolves the token
 * when it renders, and holds its cache only until that event is over. So when
 * an event passes, every button and bar that named "the next race" moves to
 * the following one without anyone editing anything.
 *
 * With no upcoming event a token renders as nothing, and `exists` is empty,
 * so copy can tell the two cases apart.
 */
export const NEXT_EVENT_TOKEN_PATTERN =
  /\{\{\s*next\.([a-z0-9][a-z0-9_-]*)\.([A-Za-z][A-Za-z0-9]*)\s*\}\}/g
