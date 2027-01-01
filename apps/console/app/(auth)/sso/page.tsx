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

import { trackEventBeforeNavigation } from '@aglyn/aglyn/app-utils/analytics-events'
import { FIELD_SCHEMA_EMAIL } from '@aglyn/shared-data-forms'
import { AppLink, useLoading } from '@aglyn/shared-ui-jsx'
import { isSafeContinueUrl, useContinueHref } from '@aglyn/shared-util-next'
import { LoadingTextComponent } from '@aglyn/shared-ui-jsx/components/loading-text.component'
import type { FormSchema } from '@aglyn/shared-ui-jsx-forms'
import { FormRenderer, simpleComponentMapper } from '@aglyn/shared-ui-jsx-forms'
import { CircularProgress, Typography } from '@mui/material'
import {
  browserLocalPersistence,
  getRedirectResult,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
} from 'firebase/auth'
import { useCallback, useEffect, useState } from 'react'
import { useAuth, useSigninCheck } from '@aglyn/tenant-feature-instance'
import { AuthAppErrorCodes } from '@aglyn/shared-data-enums'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'
import AuthErrorAlertComponent from '../../../components/auth-error-alert.component'
import AuthFormTemplateComponent from '../../../components/auth-form-template.component'
import AuthFormComponent from '../../../components/auth-form.component'
import { currentFirstTouch } from '../../../utils/account-acquisition'
import { markInteractiveSignIn } from '../../../utils/interactive-signin'
import isMobileBrowser from '@aglyn/shared-util-dom/is-mobile-browser'
import { createAuthProvider } from '../../../utils/oauth-providers'
import { describeSsoError } from '../../../utils/sso-errors'
import { useInterruptedSignIn } from '../../../hooks/use-interrupted-signin'

// Enterprise SSO (AGL-1101): the SAML redirect leaves and returns here, so the
// tenant is stashed across the hop and restored before getRedirectResult.
const SSO_PENDING_KEY = 'aglyn.sso.pending'

/**
 * Put the stashed `continue` back on the URL after a SAML redirect (AGL-2486).
 *
 * The mobile leg leaves the browser entirely. Firebase records the full
 * `location.href` and normally returns to it query intact, so this is usually
 * a no-op — but "usually" is not a guarantee across an EXTERNAL IdP, and when
 * the query does not come back the destination is gone with no trace of why.
 * The value therefore also rides in the pending stash, and this restores it.
 *
 * ## The returned value is untrusted, and it is treated that way
 *
 * We put it in `sessionStorage`, which is enough for it to be worth carrying
 * and not nearly enough to trust: same-origin script, an extension, or an
 * earlier flow can have written anything there. So it is re-validated with
 * the same predicate that guards every other continue, and a value that
 * fails is dropped rather than corrected — {@link isSafeContinueUrl} already
 * rejects protocol-relative `//host`, `javascript:`, off-origin absolutes,
 * and (AGL-2486) backslash forms that the URL parser resolves off-site.
 *
 * A `continue` ALREADY on the URL always wins: it survived the round trip, it
 * is what the layout is about to read, and overwriting it from a stale stash
 * would be this function inventing a destination.
 *
 * Runs synchronously at the top of the effect, before any `await`, so the URL
 * is repaired before the layout's signed-in branch can read it. `replaceState`
 * rather than a router navigation: this is correcting the address of the page
 * already showing, not going anywhere, and a navigation here would race the
 * redirect result it is meant to support.
 */
function restoreContinueFromStash(stashed?: string): void {
  if (!stashed || !isSafeContinueUrl(stashed)) return
  const current = new URL(window.location.href)
  const onUrl = current.searchParams.get('continue') ?? ''
  if (isSafeContinueUrl(onUrl)) return
  current.searchParams.set('continue', stashed)
  window.history.replaceState(window.history.state, '', current.toString())
}

const ssoSchema: FormSchema & { submitLabel?: string } = {
  fields: [FIELD_SCHEMA_EMAIL],
  submitLabel: 'Continue with SSO',
}

/**
 * Dedicated single-sign-on entry (AGL-1101). Enterprise SSO pages ask only for
 * a work email/domain as step one — no password or social buttons — then hand
 * off to the org's IdP. This page is that step, kept separate from the primary
 * `/signin` form; a "back to sign in" link rescues anyone who lands here by
 * mistake. Desktop uses a popup (posts back via postMessage, so it works even
 * off the same-site auth domain); mobile redirects.
 */
function SsoSignIn() {
  const firebaseAuth = useAuth()
  const { queueLoading, loading } = useLoading()
  // `code` is not optional decoration: `AuthErrorAlertComponent` renders
  // nothing without one, so an error built as `{ message }` alone is dropped
  // on the floor — which is what happened to every message this page wrote
  // for itself before AGL-1416.
  const [error, setError] = useState<{
    code?: string
    message?: string
  } | null>(null)
  useInterruptedSignIn(setError)
  const { data: signInCheckResult } = useSigninCheck()
  const signedIn = signInCheckResult?.signedIn === true
  // The reciprocal of the SSO button's own fix (AGL-2486): someone who lands
  // here by mistake and takes the escape hatch must arrive back at `/signin`
  // still pointed at where they were going.
  const backToSignInHref = useContinueHref('/signin')
  const [initialEmail] = useState(() =>
    typeof window === 'undefined'
      ? ''
      : (new URLSearchParams(window.location.search).get('email') ?? '').trim().slice(0, 320),
  )

  // Complete a returning SAML redirect (mobile path): restore the tenant,
  // consume the result, and JIT-map before the layout routes.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const raw = window.sessionStorage.getItem(SSO_PENDING_KEY)
    if (!raw) return
    let pending: { tenantId?: string; continueUrl?: string } = {}
    try {
      pending = JSON.parse(raw)
    } catch {
      /* corrupt — cleared below */
    }
    restoreContinueFromStash(pending.continueUrl)
    if (!pending.tenantId) {
      window.sessionStorage.removeItem(SSO_PENDING_KEY)
      return
    }
    let cancelled = false
    const dequeueLoading = queueLoading()
    void (async () => {
      try {
        firebaseAuth.tenantId = pending.tenantId ?? null
        const result = await getRedirectResult(firebaseAuth)
        if (!result?.user) {
          window.sessionStorage.removeItem(SSO_PENDING_KEY)
          return
        }
        const jit = await authorizedFetch(result.user, '/api/auth/sso-jit', {
          method: 'POST',
          // The first touch, for the account this sign-in may be creating
          // (AGL-3289); the route records it only for a brand-new account.
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ touch: currentFirstTouch() }),
        })
        if (!jit.ok) {
          if (!cancelled) {
            const payload = await jit.json().catch(() => ({}))
            setError({
              code: AuthAppErrorCodes.SSO_NOT_AUTHORIZED,
              message:
                payload?.error ??
                'Signed in, but your account is not authorized for this organization.',
            })
          }
        } else {
          // The mobile half of the SSO login event (AGL-1562). Fired here and
          // not on `getRedirectResult` alone: an authenticated user the JIT
          // mapping refuses is not a session in anyone's workspace, and
          // counting them would make "logins" and "people who got in"
          // different numbers with the same name. Not gated on `cancelled` —
          // that flag is about whether this component may still write state,
          // and the sign-in happened either way.
          await trackEventBeforeNavigation('login', { method: 'sso' })
        }
        window.sessionStorage.removeItem(SSO_PENDING_KEY)
      } catch (err) {
        if (!cancelled) {
          console.error(err)
          // The mobile half of the same misdirection: the redirect returns
          // carrying Google's verdict, and passing it through raw is what
          // sends people to their administrator (AGL-1416).
          setError(describeSsoError(err))
        }
        window.sessionStorage.removeItem(SSO_PENDING_KEY)
      } finally {
        dequeueLoading()
      }
    })()
    return () => {
      cancelled = true
    }
  }, [firebaseAuth, queueLoading])

  const handleContinue = useCallback(
    async (rawEmail: string) => {
      if (loading) return
      if (error) setError(null)
      const value = (rawEmail ?? '').trim().toLowerCase()
      if (!value || !value.includes('@')) {
        setError({
          code: AuthAppErrorCodes.SSO_INPUT_REQUIRED,
          message: 'Enter your work email to continue.',
        })
        return
      }
      const dequeueLoading = queueLoading()
      let navigatingAway = false
      try {
        const res = await fetch(
          `/api/auth/sso-lookup?email=${encodeURIComponent(value)}`,
        )
        const payload = await res.json().catch(() => ({}))
        if (!payload?.ssoEnabled || !payload.tenantId || !payload.providerId) {
          setError({
            code: AuthAppErrorCodes.SSO_NOT_CONFIGURED,
            message: 'No single sign-on is set up for that email domain.',
          })
          return
        }
        markInteractiveSignIn()
        await setPersistence(firebaseAuth, browserLocalPersistence)
        firebaseAuth.tenantId = payload.tenantId
        // The typed email rides along as `login_hint` (AGL-1416). Without it
        // Google resolves the SAML request against whichever account is
        // `authuser=0`, so sign-in depends on browser account ordering — an
        // input the user cannot see and never chose.
        const provider = createAuthProvider(payload.providerId, value)
        if (isMobileBrowser()) {
          navigatingAway = true
          // The continue rides in the stash as well as on the URL (AGL-2486)
          // — the URL is the primary carrier and the stash is what survives
          // an IdP that does not hand the query back.
          window.sessionStorage.setItem(
            SSO_PENDING_KEY,
            JSON.stringify({
              tenantId: payload.tenantId,
              continueUrl:
                new URL(window.location.href).searchParams.get('continue') ??
                '',
            }),
          )
          await signInWithRedirect(firebaseAuth, provider)
          return
        }
        const result = await signInWithPopup(firebaseAuth, provider)
        const jit = await authorizedFetch(result.user, '/api/auth/sso-jit', {
          method: 'POST',
          // The first touch, for the account this sign-in may be creating
          // (AGL-3289); the route records it only for a brand-new account.
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ touch: currentFirstTouch() }),
        })
        if (!jit.ok) {
          const jitPayload = await jit.json().catch(() => ({}))
          setError({
            code: AuthAppErrorCodes.SSO_NOT_AUTHORIZED,
            message:
              jitPayload?.error ??
              'Signed in, but your account is not authorized for this organization.',
          })
        } else {
          // Enterprise sign-in, counted at last (AGL-1562). `LoginMethod` has
          // carried an `'sso'` member since AGL-1561 with nothing sending it,
          // so every SAML sign-in read as no sign-in at all.
          //
          // `login` only — deliberately no `sign_up` for a JIT-provisioned
          // account. JIT creates accounts without passing any of the four
          // AGL-1497 clickwrap doors, because an enterprise user is covered by
          // their org's negotiated agreement instead; feeding those into the
          // same funnel as self-serve signups would make "signup → paid
          // conversion" meaningless, since an SSO user arrives already sold.
          // Enterprise seat counts are a billing question, not a funnel one.
          await trackEventBeforeNavigation('login', { method: 'sso' })
        }
      } catch (err) {
        console.error(err)
        // Classified rather than passed through raw: Google's own wording
        // blames the administrator for something only the user can fix.
        setError(describeSsoError(err))
        window.sessionStorage.removeItem(SSO_PENDING_KEY)
      } finally {
        if (!navigatingAway) dequeueLoading()
      }
    },
    [error, firebaseAuth, loading, queueLoading],
  )

  const handleFormSubmit = useCallback(
    async (values: Record<string, unknown>) => {
      await handleContinue(String(values[FIELD_SCHEMA_EMAIL.name] ?? ''))
    },
    [handleContinue],
  )

  if (signedIn) {
    return (
      <AuthFormComponent
        headingTop={'Signing in'}
        headingBottom={'One moment'}
        headingBottomProps={{ sx: { pb: 4 }, component: LoadingTextComponent }}
        headingAfter={<CircularProgress color="primary" />}
      />
    )
  }

  return (
    <AuthFormComponent
      headingTop={'Single sign-on'}
      headingBottom={
        "Enter your work email and we'll take you to your organization's sign-in"
      }
      paperAfter={
        <Typography component="div" variant="body2">
          <AppLink href={backToSignInHref}>{'← Back to sign in'}</AppLink>
        </Typography>
      }
    >
      <FormRenderer
        FormTemplate={AuthFormTemplateComponent}
        componentMapper={simpleComponentMapper}
        onSubmit={handleFormSubmit}
        schema={ssoSchema}
        // The work email the native app already looked up (AGL-3816), so it is not typed twice.
        initialValues={initialEmail ? { [FIELD_SCHEMA_EMAIL.name]: initialEmail } : undefined}
        clearOnUnmount
      />
      <AuthErrorAlertComponent error={error as never} sx={{ mt: 2 }} />
    </AuthFormComponent>
  )
}
SsoSignIn.displayName = 'Page:SsoSignIn'

export default SsoSignIn
