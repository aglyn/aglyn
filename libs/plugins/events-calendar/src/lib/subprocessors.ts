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

import type { PluginSubprocessorsAnswer } from '@aglyn/aglyn/plugin-manager/plugin-subprocessors'

/**
 * Hosts the events calendar's code names (AGL-4252). `calendar.google.com` is
 * the "Add to Google Calendar" link `model/event-calendar-feed.ts` builds for
 * an event: printed on the event page, opened only by the visitor's own
 * browser when they click it. No platform server requests it.
 */
export function eventsCalendarSubprocessors(): PluginSubprocessorsAnswer {
  return {
    hosts: [
      {
        host: 'calendar.google.com',
        disposition: 'no-request',
        reason:
          'The "Add to Google Calendar" link the events calendar builds for an event (`libs/plugins/events-calendar/src/lib/model/event-calendar-feed.ts`) and prints on the event page; only the visitor’s browser opens it, when they click.',
        dataReceived:
          'Nothing from the platform. When the visitor clicks, their own browser sends Google the event’s title, time, place and description in the link; no visitor or customer record goes with it.',
      },
    ],
  }
}
