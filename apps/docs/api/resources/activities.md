---
sidebar_position: 12
title: Activities
description: Log and read what happened with a contact, company or deal — calls, emails, meetings and notes — over the REST API.
---

# Activities

One thing that happened, logged by a person or by an integration: a call made, a
meeting held, a note taken. An activity hangs off a [contact](contacts.md), a
[company](companies.md) or a [deal](deals.md) — at least one — because an activity
attached to nothing is a sentence nobody can find from anywhere. It can name all
three, and it reads on each of their timelines.

An activity about a deal or a contact **rolls up to their company**: send no
`companyId` and the activity takes the deal's company, else the contact's, and the
response says which. That is what puts a call with a person on their company's
timeline, and it is what `GET /v1/activities?companyId=` lists.

An activity is a **log entry, and a log is written once.** What was logged cannot be
changed: an entry that turns out to be wrong is deleted and logged again, which keeps
every row's `at` and `byUid` the record of what was logged rather than what somebody
later wished had been. The one exception is what arrives after a call: its
**recording and transcript**, which a [`PATCH`](#attach-a-recording) attaches to a
call or a meeting.

Scopes and the site rule are shared with every CRM resource — see
[companies](companies.md#scopes-and-sites).

## The activity object

```json
{
  "id": "a_8f21",
  "object": "activity",
  "kind": "call",
  "body": "Walked through the proposal. They want the Q4 volume tier.",
  "at": "2026-09-05T16:30:00.000Z",
  "byUid": "u_9f1c",
  "contactId": "k7d2b9f104",
  "companyId": "c_71be",
  "dealId": "d_3c9a",
  "outcome": "Interested",
  "durationMinutes": 25,
  "direction": "outbound",
  "mediaIds": ["m_4e1a"],
  "transcript": "Thanks for making the time…",
  "participantIds": ["k9a3e1c207"],
  "siteId": "site_a1b2c3",
  "created": "2026-09-05T18:23:23.941Z",
  "updated": "2026-09-05T18:23:23.941Z"
}
```

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | Opaque activity id. |
| `object` | string | Always `"activity"`. |
| `kind` | string | `call`, `email`, `text`, `whatsapp`, `messenger`, `instagram`, `linkedin`, `meeting`, `note` or `other`. `note` when not sent. |
| `body` | string | Required. What happened, 5,000 characters. |
| `at` | string | When it happened — which is not when it was logged. ISO 8601 instant; defaults to the moment of the request, for the integration logging a call as it ends. |
| `byUid` | string | Who did it. Must be a member of your organization; `"api"` when not sent. |
| `contactId`, `dealId` | string \| null | Who it was with and what it is about. **At least one of these or `companyId` is required**, and each must exist. |
| `companyId` | string \| null | The company it is about, or the one it rolls up to. A company you send stands; when you send none it is the deal's company, else the contact's. The contact's company is read through `consentSiteId`'s site, or through the person's primary site for an activity from no site. `null` when none of them names one. |
| `outcome` | string \| null | A short label, 120 characters. |
| `durationMinutes` | integer \| null | A whole number, `0` or more. |
| `direction` | string \| null | Which way it went: a `call` takes `outbound`, `inbound` or `internal` (Salesforce's Call Type); an `email` and every message kind (`text`, `whatsapp`, `messenger`, `instagram`, `linkedin`) take `outbound` or `inbound`. Any other kind takes none. Optional. |
| `mediaIds` | string[] | A `call`'s or a `meeting`'s recordings: [media library](media.md) files by id, at most 5. `[]` when none. Any other kind takes none. |
| `transcript` | string \| null | What was said, as text, for a `call` or a `meeting`; at most 200,000 characters. Searched with the body in the console. |
| `participantIds` | string[] | Everyone else on a `call` or a `meeting`: contact ids besides `contactId`, at most 10, each of which must exist. The activity shows on each of their timelines in the console, and once on the company's and the deal's. `[]` when nobody else. Any other kind takes none. |
| `siteId` | string | The site the activity was logged from. **Read-only.** |
| `created` / `updated` | string \| null | ISO 8601. |

## Endpoints

### List activities

`GET /v1/activities` — scope `crm:read`. [Paginated](../conventions.md#pagination),
ordered by activity id unless `updatedAfter` is given.

| Param | Notes |
| --- | --- |
| `dealId`, `contactId`, `companyId` | Activities about that record. `companyId` includes every activity that rolled up to the company. `contactId` matches the activity's own `contactId`, not its `participantIds`. |
| `kind` | One of the five kinds. Anything else is a `400`. |
| `updatedAfter` | Activities updated after this instant — the [sync filter](../conventions.md#updated-after). An activity is written once, so this is when it was logged. |
| `limit`, `cursor` | [Standard pagination](../conventions.md#pagination). |

```bash
# the history of one deal
curl "https://app.aglyn.com/api/v1/activities?dealId=d_3c9a" \
  -H "Authorization: Bearer aglyn_sk_…"
```

One filter narrows the query — `dealId`, then `contactId`, `companyId`, `kind` — and
the rest are checked on the page, which can come back
[short](../conventions.md#short-pages).

### Retrieve an activity

`GET /v1/activities/{activityId}` — scope `crm:read`. Returns an activity, or
`404 not_found` (`"No such activity"`).

### Log an activity

`POST /v1/activities` — scope `crm:write`. Accepts an
[`Idempotency-Key`](../conventions.md#idempotency), scoped to the organization —
send one from a dialer or a mail integration, where a retry after a lost response
would otherwise log the call twice. `body` and at least one of
`contactId`, `companyId`, `dealId` are required. `consentSiteId` names the site the record came from; leave it out for a record from no site, which belongs to the whole organization. It is required only when your organization [keeps each site's records apart](/content-and-data/crm/sharing).

```bash
curl -X POST "https://app.aglyn.com/api/v1/activities" \
  -H "Authorization: Bearer aglyn_sk_…" \
  -H "Idempotency-Key: 9a41f0c2-…" \
  -H "Content-Type: application/json" \
  -d '{"kind":"call","body":"Walked through the proposal.","at":"2026-09-05T16:30:00Z","byUid":"u_9f1c","dealId":"d_3c9a","durationMinutes":25,"consentSiteId":"site_a1b2c3"}'
```

Returns **`201`**, or **`200`** with the original when an `Idempotency-Key` replays.

### Attach a recording {#attach-a-recording}

`PATCH /v1/activities/{activityId}` — scope `crm:write`. Attaches a call's or a
meeting's recording and transcript after it was logged, and who else was on it.
It takes `mediaIds`, `transcript` and `participantIds` and nothing else; every other field of the activity stays as it was
logged. `null` or `[]` removes a field. Accepts an
[`Idempotency-Key`](../conventions.md#idempotency).

Upload the audio first with [`POST /v1/media`](media.md), with `private: true` and
`purpose: "callRecording"`. A request body carries at most about 3 MB of file,
so a longer recording is uploaded in the console, from the activity itself.

```bash
curl -X PATCH "https://app.aglyn.com/api/v1/activities/a_8f21" \
  -H "Authorization: Bearer aglyn_sk_…" \
  -H "Content-Type: application/json" \
  -d '{"mediaIds":["m_4e1a"],"transcript":"Thanks for making the time…"}'
```

Returns the activity.

### Delete an activity

`DELETE /v1/activities/{activityId}` — scope `crm:write`. Accepts an
[`Idempotency-Key`](../conventions.md#deletes), scoped to the organization.

```json
{ "id": "a_8f21", "object": "activity", "deleted": true }
```

## Errors

| Status | `type` | When |
| --- | --- | --- |
| `400` | `bad_request` | `code: "validation_failed"` — a missing `body`, a missing `consentSiteId` where the organization keeps its sites apart, no `contactId`, `companyId` or `dealId` at all (`fields.contactId` explains), a `kind` outside its list, an `at` that is not an ISO 8601 instant, a `byUid` who is not a member, a reference that does not exist, a `durationMinutes` that is not a whole number `0` or more, a `direction` the kind does not take, or `mediaIds`, `transcript` or `participantIds` on a kind other than `call` or `meeting`, more than 10 `participantIds`, or one that is not a contact. On a `PATCH`, any field other than `mediaIds`, `transcript` and `participantIds`. On the list, a `?kind=` outside the list or a malformed `?updatedAfter=`. |
| `403` | `insufficient_scope` | Key lacks `crm:read` / `crm:write`. |
| `404` | `not_found` | `"No such activity"`. |
| `405` | `method_not_allowed` | `Allow`: `GET, POST` on `/v1/activities`, `GET, PATCH, DELETE` on one activity. |
| `409` | `conflict` | `code: "idempotency_in_progress"`. `code: "activity_log_full"` — the record named already carries 5,000 activities, the most one record can hold; the key is given back. |

See [Conventions → Errors](../conventions.md#errors) for the shared envelope.

## Related

- [Tasks](tasks.md) — what is owed, as opposed to what happened.
- [Contacts](contacts.md) — the platform's own record of what a person did (a form,
  an order, a booking) lives on the contact's timeline in the console, not here.
