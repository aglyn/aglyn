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

import { PROFILE_TIME_ZONE_FIELD } from '@aglyn/aglyn/app-utils/digest-schedule'
import { isValidTimeZone } from '@aglyn/shared-util-timestamp/zoned-time'
import { useFirestore, useUser } from '@aglyn/tenant-feature-instance'
import { doc, getDoc, setDoc } from 'firebase/firestore'
import { useEffect } from 'react'

/** The zone this browser runs in, or `null` when it does not say one `Intl` knows. */
export function browserTimeZone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    return isValidTimeZone(zone) ? zone : null
  } catch {
    return null
  }
}

/** Uids this tab already checked, so a remount never reads the document again. */
const checked = new Set<string>()

/**
 * Records the browser's time zone as the person's PROFILE time zone
 * (`users/{uid}.timeZone`, AGL-4308) the first time a signed-in console sees
 * none, so their daily emails and notifications arrive at 6:00 AM where they
 * are without anybody opening a setting. It never overwrites a zone already
 * there: a person who travels keeps the zone they had, and a zone chosen in
 * Notification settings wins over this one anyway.
 */
export default function useRecordProfileTimeZone(): void {
  const { data: user } = useUser()
  const firestore = useFirestore()
  const uid = (user as { uid?: string } | null | undefined)?.uid

  useEffect(() => {
    if (!uid || checked.has(uid)) return
    checked.add(uid)
    const zone = browserTimeZone()
    if (!zone) return
    void (async () => {
      try {
        const ref = doc(firestore, 'users', uid)
        const snapshot = await getDoc(ref)
        if (isValidTimeZone(snapshot.get(PROFILE_TIME_ZONE_FIELD))) return
        await setDoc(ref, { [PROFILE_TIME_ZONE_FIELD]: zone }, { merge: true })
      } catch {
        // A later session tries again; the senders fall back meanwhile.
        checked.delete(uid)
      }
    })()
  }, [firestore, uid])
}
