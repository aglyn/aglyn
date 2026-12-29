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

import Button from '@mui/material/Button'
import type { ReactNode } from 'react'

/**
 * A link out of the studio's page. What the shopper is working on is kept
 * before they leave; opened in another tab, the page stays and so does it.
 */
export function LeaveButton(props: { href: string; canvas: boolean; onLeave?: () => Promise<void>; children: ReactNode }) {
  const { href, canvas, onLeave, children } = props
  return (
    <Button
      size="small"
      variant="text"
      href={canvas ? undefined : href}
      onClick={async (event) => {
        if (canvas || !onLeave || event.metaKey || event.ctrlKey || event.shiftKey) return
        event.preventDefault()
        await onLeave().catch(() => undefined)
        globalThis.location.assign(href)
      }}
    >
      {children}
    </Button>
  )
}
