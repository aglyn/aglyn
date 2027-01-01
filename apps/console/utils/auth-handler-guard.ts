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

/**
 * The script the console puts in front of Firebase's sign-in handler
 * (AGL-4355).
 *
 * `/__/auth/handler` is Firebase's page on our own auth origin. Every redirect
 * and popup sign-in leaves from it and comes back to it, and its `handler.js`
 * has two faults a phone runs into:
 *
 * 1. **It drops the account hint on single sign-on.** For a `saml.` provider it
 *    deletes `customParameter` from the request that builds the sign-in URL, so
 *    the typed email never reaches the identity provider. Google then answers
 *    for whichever account the device lists first, and a personal account gets
 *    `403 app_not_configured_for_user`. The API itself takes the hint and
 *    returns a URL carrying it, so the guard puts it back on the request.
 *
 * 2. **It keeps the trip's state in `sessionStorage`, which belongs to one
 *    tab.** When the answer lands without it the page reads "missing initial
 *    state" and offers no way on. The guard keeps a short-lived copy in
 *    `localStorage`, which the whole browser shares, and puts it back when the
 *    tab has none. With no copy either, it goes back to the sign-in page.
 *
 * The copy weakens nothing: it is readable by this origin alone, lasts ten
 * minutes, is removed when a trip finishes, and Firebase still checks the
 * answer against the `sessionId` in it.
 *
 * Plain ES5 in a string because it runs as an inline script ahead of
 * `handler.js`, in whatever in-app browser opened the page.
 */

/** Where the copy of a redirect's state is kept. */
export const AUTH_HANDLER_BACKUP_KEY = 'aglyn.auth.handler-state'

/** How long the copy is good for: a sign-in, two-step prompt included. */
export const AUTH_HANDLER_BACKUP_TTL_MS = 10 * 60 * 1000

/** The query parameter that tells the sign-in page a trip did not finish. */
export const SIGN_IN_INTERRUPTED_PARAM = 'interrupted'

export const AUTH_HANDLER_GUARD_SCRIPT = `(function () {
  var BACKUP = '${AUTH_HANDLER_BACKUP_KEY}';
  var TTL = ${AUTH_HANDLER_BACKUP_TTL_MS};
  var STATE = 'firebase:oauthHelperState';
  var params = new URLSearchParams(location.search);

  function carried(key) {
    return key.indexOf('firebase:') === 0 || key.indexOf('aglyn') === 0;
  }
  function save() {
    try {
      var entries = {};
      for (var i = 0; i < sessionStorage.length; i++) {
        var key = sessionStorage.key(i);
        if (key && carried(key)) entries[key] = sessionStorage.getItem(key);
      }
      localStorage.setItem(BACKUP, JSON.stringify({ at: Date.now(), entries: entries }));
    } catch (e) {}
  }
  function take() {
    try {
      var raw = localStorage.getItem(BACKUP);
      localStorage.removeItem(BACKUP);
      var backup = raw ? JSON.parse(raw) : null;
      var age = backup ? Date.now() - backup.at : -1;
      return age >= 0 && age < TTL ? backup.entries : null;
    } catch (e) {
      return null;
    }
  }

  // Leaving for the provider.
  if (params.get('apiKey')) {
    var hint = '';
    try {
      hint = JSON.parse(params.get('customParameters') || '{}').login_hint || '';
    } catch (e) {}
    if (hint && (params.get('providerId') || '').indexOf('saml.') === 0) {
      var open = XMLHttpRequest.prototype.open;
      var send = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function (method, url) {
        this.__aglynAuthUri = /createAuthUri/.test(String(url));
        return open.apply(this, arguments);
      };
      XMLHttpRequest.prototype.send = function (body) {
        if (this.__aglynAuthUri && typeof body === 'string') {
          try {
            var request = JSON.parse(body);
            request.customParameter = { login_hint: String(hint) };
            body = JSON.stringify(request);
          } catch (e) {}
        }
        return send.call(this, body);
      };
    }
    if (/Redirect$/.test(params.get('authType') || '')) {
      try {
        var setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key) {
          var result = setItem.apply(this, arguments);
          if (this === sessionStorage && String(key).indexOf('firebase:') === 0) save();
          return result;
        };
      } catch (e) {}
    }
    return;
  }

  // Any other page the handler draws: an error, an app link, a closing popup.
  var modes = ['firebaseError', 'blank', 'link', 'deep_link_id', 'authType'];
  for (var i = 0; i < modes.length; i++) if (params.has(modes[i])) return;

  // Back from the provider.
  try {
    if (sessionStorage.getItem(STATE)) {
      localStorage.removeItem(BACKUP);
      return;
    }
    var entries = take();
    if (entries && entries[STATE]) {
      for (var key in entries) {
        if (carried(key) && sessionStorage.getItem(key) === null) {
          sessionStorage.setItem(key, entries[key]);
        }
      }
      return;
    }
  } catch (e) {}
  if (window.opener) return;
  document.documentElement.style.display = 'none';
  location.replace((window.__aglynSaml ? '/sso' : '/signin') + '?${SIGN_IN_INTERRUPTED_PARAM}=1');
})();`

/**
 * Firebase's handler page with the guard ahead of its own scripts.
 *
 * @param html - Firebase's page as it was served.
 * @param saml - whether the request is an identity provider's SAML answer, which
 *   decides the page a trip with no state goes back to.
 * @returns the page unchanged when it has no `<head>` to add to: Firebase's own
 *   page still signs most people in, and a guessed one would not.
 */
export function withAuthHandlerGuard(html: string, saml: boolean): string {
  return html.replace(
    /<head>/i,
    (head) =>
      `${head}\n<script>window.__aglynSaml = ${saml};${AUTH_HANDLER_GUARD_SCRIPT}</script>`,
  )
}
