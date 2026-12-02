# Tap to Pay on iPhone: the launch email and push

Apple asks every Tap to Pay on iPhone partner to tell its merchants **on the day
Tap to Pay on iPhone is released** in the app, with two things:

- **6.1, a dedicated launch email** to every eligible user, built on Apple's
  "Launch" email, which Apple's guide says goes out on the first day Tap to Pay
  on iPhone is available.
- **6.3, a push notification** to every eligible user, in Apple's "Value
  proposition" words.

Both are built and wait for that day. Nothing sends them on its own: a staff
member runs the command below, once Aglyn POS with Tap to Pay on iPhone is live
in the App Store.

| | |
| -- | -- |
| Email | System email `tap-to-pay-iphone-launch` (Staff → Emails can restyle it; keep Apple's words). Copy: `libs/shared/util/email/src/lib/tap-to-pay-launch-emails.ts` |
| Push | Title "Accept in-person payments with Tap to Pay on iPhone." and Apple's body. Tapping it opens Aglyn POS on **Card readers**, starting Set up Tap to Pay on iPhone |
| Who | `libs/plugins/commerce/src/lib/model/tap-to-pay-launch.ts` |
| Door | `GET`/`POST https://app.aglyn.com/api/commerce/admin/tap-to-pay-launch` (staff; a send needs the `super` role) |

## Who gets them

A store qualifies when it runs Commerce, its selling account can take charges,
it sells in US dollars and it has at least one register (not a banned or
sign-up canary workspace). Of each such workspace:

- **Email:** the owner and admins, and everyone who has opened a shift on one
  of its registers. Having opened a register shift stands in for "has signed in
  to Aglyn POS", which is not stored (and also counts the console's own
  register). Never a staff, disabled, canary or `.test` account, an
  address on the suppression list, or anyone who said No to product email
  (Manage account → Emails). It carries the preferences link and
  `List-Unsubscribe`.
- **Push:** the same people, on their **Aglyn POS installs on an iPhone or
  iPad** registered for push. Never the Aglyn app, Aglyn POS on Android, or the
  Mac. It shows to everyone who has not turned Aglyn POS's notifications off:
  as a banner for someone who allowed them (at Tap to Pay on iPhone set-up),
  and quietly in Notification Center for someone who has not set up Tap to Pay
  on iPhone yet (see below). Someone who turned them off is still counted in
  `push.due` and sent it, but iOS does not show it.

Each person is told once per channel, however many stores they have. The
record is `users/{uid}.launchAnnouncements.tapToPayIPhone`, so running it again
never repeats a send.

## Before launch day

1. **Aglyn POS must be registered for push.** Aglyn POS on iPhone and iPad
   registers its device after sign-in (`AglynAppID.registersForPush`). At the
   same moment it takes Apple's provisional ("quiet") notification permission
   from anyone never asked, with no permission sheet
   (`AglynAppID.asksQuietlyAtSignIn`, `PushPermissionMoment`): the launch push
   then lands in Notification Center without a banner or sound, with Apple's
   Keep and Turn Off buttons. Setting up Tap to Pay on iPhone still shows the
   permission sheet, which also upgrades a quiet permission to banners and
   sounds. Someone who already allowed or declined is never asked again. Only
   installs of a build with these changes, opened and signed in since, are
   reached, so ship it to the App Store well before launch day. The dry run's
   `push.due` and `push.skipped["no-pos-iphone"]` show how many are
   registered (the server does not know each device's permission).
2. **Host Apple's image** (optional; the email is complete without it) and set
   its `https` address as `TAP_TO_PAY_LAUNCH_IMAGE_URL` on the console's
   Vercel project. Only Apple's own visual, unaltered. The dry run's `image`
   says whether it is set.
3. **Staff ID token.** Sign in to the console as `super` staff and copy your ID
   token into `STAFF_ID_TOKEN` (as for `docs/SCOPE_DRIFT.md`).

## The dry run (any day, sends nothing)

```bash
curl -sS https://app.aglyn.com/api/commerce/admin/tap-to-pay-launch \
  -H "authorization: Bearer $STAFF_ID_TOKEN"
```

Read `stores` (eligible and why others are not), `email.due`, `push.due`, each
`skipped` count, and the `sample` (addresses masked). `released` says whether
the switch below is on.

## Launch day

1. Confirm the Aglyn POS version with Tap to Pay on iPhone is **live** in the App
   Store.
2. Set `TAP_TO_PAY_IPHONE_RELEASED=true` on the console's Vercel project
   (Production) and redeploy. Without it every send answers 409 and sends
   nothing.
3. Dry run again and read it.
4. Send both:

```bash
curl -sS -X POST https://app.aglyn.com/api/commerce/admin/tap-to-pay-launch \
  -H "authorization: Bearer $STAFF_ID_TOKEN" -H 'content-type: application/json' \
  -d '{"send":true,"reason":"Tap to Pay on iPhone released in Aglyn POS","channels":["email","push"]}'
```

5. A run sends up to 200 per channel. Repeat the same command until
   `remaining.email` and `remaining.push` are both 0; a repeat never sends to
   anyone twice. `email.deferred` (the send-rate governor) are tried again by
   the next run.
6. Each send is recorded in the staff audit log (`tap-to-pay-launch.send`).

Apple's rule is that both go out at launch. If the push cannot (`push.unconfigured`,
or no Aglyn POS install is registered), send the email anyway and send the push
as soon as it can be: the same command with `"channels":["push"]`.
