/**
 * @license
 * Copyright 2027 Aglyn LLC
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

import type { AuthResultError } from '@aglyn/shared-data-enums'
import { useEffect } from 'react'
import { SIGN_IN_INTERRUPTED_PARAM } from '../utils/auth-handler-guard'
import { describeInterruptedSignIn } from '../utils/sso-errors'

/**
 * Says why the person is back on a sign-in page when Firebase's handler had
 * no record of the trip they returned from (AGL-4355), then takes the marker
 * off the address so a reload or a shared link does not say it again.
 *
 * @param onInterrupted - a state setter, so its identity does not change.
 */
export function useInterruptedSignIn(
  onInterrupted: (error: AuthResultError) => void,
): void {
  useEffect(() => {
    const url = new URL(window.location.href)
    if (!url.searchParams.has(SIGN_IN_INTERRUPTED_PARAM)) return
    url.searchParams.delete(SIGN_IN_INTERRUPTED_PARAM)
    window.history.replaceState(window.history.state, '', url.toString())
    onInterrupted(describeInterruptedSignIn() as unknown as AuthResultError)
  }, [onInterrupted])
}

export default useInterruptedSignIn
