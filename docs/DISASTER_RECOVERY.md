<!--
 Copyright 2026 Aglyn LLC — Apache-2.0
-->

# Firestore disaster recovery (AGL-1490)

Restore procedure for the production Firestore database
(`aglyn-main` / `(default)`, `nam5`, ~6.3 MB as of 2026-08-13).
**Rehearsed end-to-end on 2026-08-13** — every number below marked *measured*
comes from that rehearsal; anything else is labeled a guess.

Related: `docs/FIRESTORE_MANUAL_CONFIG.md` (how the protections were set up),
`docs/UPTIME_AND_SLA.md`.

## What protects production (verified 2026-08-13)

| Protection | Setting | What it gives you |
| --- | --- | --- |
| Point-in-time recovery | ENABLED, 7-day window (`versionRetentionPeriod: 604800s`) | Clone the DB at any minute-granularity timestamp in the last 7 days |
| Scheduled backups | Weekly, Sunday, 98-day (14-week) retention | Restore a Sunday snapshot up to 14 weeks back — **only backups whose `state` is `READY`** |
| Delete protection | ENABLED on `(default)` | Blocks accidental/hostile database deletion |
| Independent GCS export | Daily (05:00 UTC, weekly until AGL-4339), `gs://aglyn-main-firestore-exports`, 90-day lifecycle | A portable snapshot **not** subject to the managed-backup `NOT_AVAILABLE` flip; restorable by import into any database (Procedure D). Added 2026-08-17 (AGL-1843) |
| Off-project copy | **NONE** (re-verified live 2026-08-19, AGL-1882) | Nothing survives loss of the `aglyn-main` project itself — the export bucket lives IN `aglyn-main` (see gaps) |
| Cloud Storage copy | **Nightly, off-project** (built and verified live 2026-08-20, AGL-2422) | Three Storage Transfer jobs copy `gs://aglyn-main.appspot.com` (451 objects, 46.9 MiB — `orgs/`, the legacy `hosts/`, `adminAudit-archive/`, `erasures/`), `gs://aglyn-main-plugin-artifacts` (7 bundles) and the daily Firestore export into the **`aglyn-dr`** project. First run of each matched its source byte for byte. Both destination buckets have object versioning with a 90-day noncurrent lifecycle, applied BEFORE the first object landed. `npm run check:backup-copies` proves completeness on every run; see "Who restores what, from where" |

Run `npm run check:backup-copies` for the current answer to "where does every
copy live" rather than trusting this table — it reads the live bucket
inventory, resolves each copy target's owning `projectNumber`, compares the
object mirror's contents against each source bucket, and exits 2 rather than 0
when it cannot see. `--strict` is the acceptance test for both the off-project
gap and the Cloud Storage gap below.

**`NOT_AVAILABLE` is a WINDOW, not a death — corrected 2026-08-24.**
(AGL-1490, AGL-1843.) The reading below was written on 2026-08-17 and is now
known to be wrong in its conclusion. A third observation of the *same backup
ids* settles it:

| backup id | 2026-08-13 | 2026-08-17/18 | 2026-08-24 |
| --- | --- | --- | --- |
| `3b5238df…` (2026-08-02) | `NOT_AVAILABLE` | `NOT_AVAILABLE` | **`READY`** (age 22 d) |
| `eb4d21e3…` (2026-08-09) | `READY` | `NOT_AVAILABLE` | **`READY`** (age 15 d) |
| `d14ce827…` (2026-08-16) | — | `READY` | **`READY`** (age 8 d) |

The state flips in **both** directions, on backups whose `expireTime` is
months away, independent of age. The predicted permanent day-7 degradation did
not happen — `d14ce827` is `READY` at day 8. The API's own enum documents the
state as "The backup is not available **at this moment**", and that temporal
wording turns out to be literal. So the 2026-08-02 backup AGL-1490 was filed
about was never broken, and **the effective restorable depth is the full
retention window, not the single newest backup**. What the original
observation got right is that a backup can be unusable at the moment you reach
for it, which is reason enough for a second, independent copy — see "The
daily GCS export" below. The historical reading follows, kept because the
export was built on it: as of 2026-08-17 it appeared that **every backup this
project had taken flipped `READY` → `state: NOT_AVAILABLE` at roughly one week
old**, the flip window (~day 7) coinciding with the 7-day PITR
`versionRetentionPeriod`; cause unestablished — the API exposes no reason
field anywhere (list, describe, and raw REST all return only
`name/database/databaseUid/snapshotTime/expireTime/state`). That is
why the GCS export exists (see "The daily GCS export" below): a copy
whose lifetime we control, watched by the same health endpoint. Before you
rely on a backup, check:

```bash
gcloud firestore backups list --project=aglyn-main --location='-' \
  --format="table(name, snapshotTime, state, expireTime)"
```

## The structural fact that shapes every procedure

`gcloud firestore databases restore` (and `... clone`) **cannot write into an
existing database** — each creates a NEW database in the project. You cannot
restore "into" `(default)`, and delete protection (correctly) stops you from
deleting `(default)` to free the name. Recovery is therefore always:

1. restore/clone into a new named database,
2. verify it,
3. either point the platform at it (`FIRESTORE_DATABASE_ID`, below) or copy
   the data back into `(default)` (export/import, below).

Server-side code needs **no code change** for step 3a: every Admin-SDK
Firestore accessor (both facades — `@aglyn/shared-util-fbserver` and
`libs/tenant/data/admin/.../firebase-admin.ts` — and every `tools/` script)
reads `FIRESTORE_DATABASE_ID` at call time. Unset (the norm) targets
`(default)` exactly as before.

## RPO by scenario

| Scenario | Tool | RPO | Caveats |
| --- | --- | --- | --- |
| Bad deploy / bad script / corruption noticed within 7 days | PITR clone | ~0 (any minute in the window) | Pick the pre-damage timestamp |
| Damage older than 7 days | Weekly backup restore | Up to 7 days (Sunday snapshots); 14 weeks back | Only `READY` backups — and `NOT_AVAILABLE` is a transient window, not a death (measured flipping back to `READY`, 2026-08-24, AGL-1843). A backup you reach for may be momentarily unusable; the export below is the answer to that, not a shorter depth |
| Damage older than 7 days, backup flipped | GCS export import (Procedure D) | Up to 7 days (Monday exports); 90-day lifecycle depth | Import is merge-by-id into a NEW database; export files do not expire out from under you the way a backup's `state` can |
| `aglyn-main` project lost (deletion, billing kill, account compromise) | — | **Total loss.** No off-project copy exists | The remaining gap; see below |

## RTO (measured 2026-08-13)

- Backup restore of the 6.3 MB database into a new database: **19 min 9 s**
  (operation `startTime` 19:35:41Z → `endTime` 19:54:51Z, *measured*). The
  operation sat at 30% for most of that — restore time has a floor that is
  NOT proportional to data size; expect it to grow with data.
- Content verification (collection counts + spot reads): ~2 minutes.
- Cutover by env var: a Vercel env change + redeploy of the affected apps —
  not rehearsed against production; **guess: 15–30 minutes** including
  redeploys.
- Total realistic RTO for the rehearsed path: **guess: under 1 hour** at
  today's data size, dominated by the restore operation and redeploys.

## Procedure A — restore the weekly backup (REHEARSED)

```bash
# 1. Find the newest READY backup (NAME is the full resource path):
gcloud firestore backups list --project=aglyn-main --location='-' \
  --format="table(name, snapshotTime, state)"

# 2. Restore it into a NEW database. Name the database for the incident,
#    e.g. restore-<date>. Database ids are permanent — choose deliberately.
gcloud firestore databases restore \
  --source-backup=projects/aglyn-main/locations/nam5/backups/<BACKUP_ID> \
  --destination-database=restore-<date> \
  --project=aglyn-main

# 3. The command returns a long-running operation. Poll until done: true.
gcloud firestore operations list --project=aglyn-main \
  --database=restore-<date>

# 4. Verify contents (READS only; the inventory script honors
#    FIRESTORE_DATABASE_ID as of AGL-1490):
FIRESTORE_DATABASE_ID=restore-<date> \
  FIREBASE_PROJECT_ID=… FIREBASE_CLIENT_EMAIL=… FIREBASE_PRIVATE_KEY=… \
  node tools/scripts/firestore-inventory.mjs
# Compare against the same script run WITHOUT FIRESTORE_DATABASE_ID.
# Expect counts to match the snapshot time, not the present.
```

Notes from the rehearsal:

- The restored database is created immediately (visible in `databases list`)
  but is not usable until the operation completes.
- The restored database inherits `DELETE_PROTECTION_ENABLED` and has PITR
  **disabled** — if it is to become long-lived, re-enable PITR:
  `gcloud firestore databases update --database=restore-<date> --enable-pitr`.
- Progress reporting is coarse (`progressPercentage` in the operation).

## Procedure B — PITR clone (lowest RPO, damage < 7 days old)

Not rehearsed (the rehearsal used Procedure A; the mechanics are the same
shape — new database, then verify/cutover):

```bash
gcloud firestore databases clone \
  --source-database=projects/aglyn-main/databases/'(default)' \
  --snapshot-time=<RFC3339, minute granularity, within the last 7 days> \
  --destination-database=restore-<date> \
  --project=aglyn-main
```

For surgical recovery (a handful of documents), stale reads at a pre-damage
timestamp against `(default)` avoid creating a database at all — Admin SDK
`readTime` queries — but that is manual work, not a procedure.

## Procedure C — pointing the platform at the restored database

`FIRESTORE_DATABASE_ID=restore-<date>` makes every **server-side** accessor
(console/tenant/marketing API routes, all `tools/` scripts) target the named
database:

- Vercel: set `FIRESTORE_DATABASE_ID` on the affected projects and redeploy.
- Local/scripts: export it in the shell or `.env`.

**What the env var does NOT cover (know this before cutting over):**

- **Browser clients.** The web SDK accessors
  (`libs/tenant/feature/instance`) are
  hard-wired to `(default)`. Client-visible data (live listeners, co-editing)
  keeps reading `(default)` until data is copied back.
- **Security rules / indexes.** Rules and composite indexes deploy
  per-database; a freshly restored database has the backup's indexes but
  deploys of rules target `(default)` unless `firebase.json` is changed.
  Irrelevant for Admin-SDK access (bypasses rules), load-bearing if clients
  ever point at it.
- `pluginJobsBeat` (the only Cloud Function) does not touch Firestore
  directly — it calls a tenant API route, which is covered.

So the env override is the **inspection and stop-the-bleeding lever**; full
user-facing recovery means copying the restored data back into `(default)`:

```bash
# The export bucket exists since 2026-08-17 (AGL-1843) and the IAM is in
# place — see "The daily GCS export" below.
gcloud firestore export gs://aglyn-main-firestore-exports/recovery-<date> \
  --database=restore-<date> --project=aglyn-main
gcloud firestore import gs://aglyn-main-firestore-exports/recovery-<date> \
  --database='(default)' --project=aglyn-main
```

**Import semantics are merge-by-id, not replace:** documents with the same id
are overwritten to snapshot state; documents created in `(default)` AFTER the
snapshot are left in place and must be cleaned up manually if unwanted. This
leg is NOT rehearsed (no bucket exists).

⚠️ **Merge-by-id resurrects erased data, and the DPA says it must not.** Live
DPA §11 promises *"a deletion instruction survives any restoration — data
deleted at Customer's instruction and later restored from a backup will be
deleted again."* This is where that promise is kept or broken, so the copy-back
above has a **fourth step and the restore is not finished without it**:

```bash
# 4. Re-apply every erasure the import brought back (AGL-1975). --since is the
#    instant the RESTORED SNAPSHOT was taken, not the instant of the restore.
#    Plans by default; --confirm executes. Exits non-zero if anything is
#    blocked or the window predates the 90-day hot audit span.
node tools/scripts/replay-erasures.mjs --since <snapshot ISO8601>
node tools/scripts/replay-erasures.mjs --since <snapshot ISO8601> --confirm \
  --actor <your uid>
```

It reads the `org.erased` / `user.erased` rows in `adminAudit` at or after the
snapshot instant, checks whether each target is standing again, and re-runs
`eraseOrg`/`eraseUser` for the ones that are — the same functions the cron
calls, never a second copy of the cascade. It reinstates `erasureRequestedAt`
from the audit row first, because an org whose customer asked AFTER the
snapshot comes back with no request on it and `eraseOrg` correctly refuses one
of those. A person who owns a workspace the restore also brought back is
reported `BLOCKED`, not force-erased: erase the workspace first (it usually has
its own row in the same list) and run it again.

**An empty list is not automatically a clean bill.** Audit rows are 90 days hot
before `/api/admin/audit-archive` moves them to Storage, which covers the 7-day
PITR window and the ≤7-day usable managed backup but *not* a 90-day-old GCS
export. A `--since` older than that prints `THIS ANSWER IS INCOMPLETE` and
exits 1; read `adminAudit-archive/` before telling anyone the deletion
instruction survived.

## The daily GCS export (AGL-1843) — what runs, how to run it by hand

Set up 2026-08-17 because of the `NOT_AVAILABLE` flip: managed backups were
the only restore points and they were dying at ~day 7. The export is a copy
whose lifetime we control.

**What exists (all verified 2026-08-17):**

- Bucket `gs://aglyn-main-firestore-exports` — `US` multi-region (matches
  `nam5`), uniform bucket-level access, public-access prevention enforced,
  lifecycle: delete objects at age 90 days (~90 daily exports of depth).
- IAM: `firebase-adminsdk-fcgi3@aglyn-main.iam.gserviceaccount.com` holds
  project-level `roles/datastore.importExportAdmin` (granted 2026-08-17; its
  pre-existing project-level `roles/storage.admin` covers the bucket). The
  Firestore service agent
  `service-543499566626@gcp-sa-firestore.iam.gserviceaccount.com` holds
  `roles/storage.admin` on the bucket — that agent, not the caller, writes
  the objects.
- Trigger: the `consoleFirestoreExport` Cloud Function POSTs
  `/api/admin/firestore-export` (cron-secret auth) daily at 05:00 UTC, ahead
  of the nightly off-project transfer at about 09:30 (AGL-4339). The route only STARTS the
  long-running export; `/api/health/backups` (`checks.exports`) watches that
  the newest completed export stays under 2 days old, so a run that starts
  and never finishes still alerts.
- First export ran 2026-08-17 end to end as the service account (REST
  `exportDocuments`): 2,166 documents / 4.3 MiB in **1m42s** (*measured*),
  completion marker
  `<prefix>/<prefix>.overall_export_metadata` present.

**Manual run** (either path):

```bash
# As yourself, via gcloud (needs Owner or datastore.importExportAdmin):
gcloud firestore export \
  "gs://aglyn-main-firestore-exports/$(date -u +%Y-%m-%dT%H-%M-%SZ)" \
  --database='(default)' --project=aglyn-main

# Or exactly what the scheduler does (also the workflow_dispatch option on
# the "Scheduled console crons" GitHub workflow):
curl -X POST https://app.aglyn.com/api/admin/firestore-export \
  -H "x-cron-secret: $CRON_SECRET"
```

Cost, estimated 2026-12-22 at 105k documents and 270 MB per export: about $2 a
month in reads and $1.30 in storage across both buckets at 90 days' depth. Both
grow with the document count.

## Procedure D — restore from a GCS export (import leg NOT rehearsed)

Exports restore by **import**, and unlike `databases restore`, import CAN
target an existing database — but its semantics are **merge-by-id, not
replace** (same caveat as Procedure C): documents with matching ids are
overwritten to snapshot state, documents created after the snapshot remain.
For a clean image, import into a NEW empty database; overwrite-import into
`(default)` only when merge semantics are what you want.

```bash
# 1. Pick the export (each prefix is one complete export; the
#    *.overall_export_metadata marker inside proves it FINISHED):
gcloud storage ls gs://aglyn-main-firestore-exports/

# 2a. Clean image: create a fresh database, then import into it.
gcloud firestore databases create --database=restore-<date> \
  --location=nam5 --project=aglyn-main
gcloud firestore import gs://aglyn-main-firestore-exports/<PREFIX> \
  --database=restore-<date> --project=aglyn-main

# 2b. Merge into (default) — overwrites matching ids, keeps post-snapshot
#     documents. Understand that before running it.
gcloud firestore import gs://aglyn-main-firestore-exports/<PREFIX> \
  --database='(default)' --project=aglyn-main

# 3. Import is a long-running operation; poll and then verify exactly as in
#    Procedure A steps 3–4.

# 4. REQUIRED after a 2b merge into (default) — re-apply every erasure the
#    import resurrected (AGL-1975, DPA §11). The export prefix IS the snapshot
#    time; the script accepts it in either `T05-00-00Z` or `T05:00:00Z` form.
node tools/scripts/replay-erasures.mjs --since <PREFIX>
node tools/scripts/replay-erasures.mjs --since <PREFIX> --confirm --actor <uid>
```

Step 4 is not optional after 2b and is explained under Procedure C. It is
**skippable after 2a only because a fresh database serves nobody** — the
moment that database is copied back into `(default)`, the copy-back is a
Procedure C import and carries the same step. A 90-day-old export is exactly
the case where the erasure rows may already have aged out of `adminAudit`; the
script says so and exits non-zero rather than reporting an empty list.

Two honest caveats, both measured elsewhere but not here: the import leg has
**never been rehearsed** (gap 3), and an imported database rebuilds indexes
after the data lands — budget time beyond the copy itself.

## Cleaning up a rehearsal/scratch database (REHEARSED)

Restored databases inherit delete protection, so deletion is two steps —
double-check `--database` on both commands; there is no undo:

```bash
gcloud firestore databases update --database=restore-<date> \
  --project=aglyn-main --no-delete-protection
gcloud firestore databases delete --database=restore-<date> \
  --project=aglyn-main
```

A deleted database id stays reserved for a few minutes; rehearsal names are
dated so this never matters.

## Rehearsal log — 2026-08-13

- Source: backup `eb4d21e3-…d09c9d8e` (snapshot 2026-08-09T12:10:03Z, READY).
- Destination: `restore-rehearsal-2026-08-13`.
- Restore wall clock: **19 min 9 s** (op 19:35:41Z → 19:54:51Z; command
  issued 19:35:37Z).
- Verification (Admin SDK via `FIRESTORE_DATABASE_ID`, reads only):
  **18 of 20** root-collection counts identical to production; both
  differences are post-snapshot drift, i.e. the restore is a faithful
  2026-08-09 image:
  - `adminAudit` 67 restored vs 69 prod — two audit entries written after
    the snapshot;
  - `webauthnChallenges` absent in the restore — ephemeral challenge docs,
    collection was empty at snapshot time (empty collections don't exist);
  - doc-level spot checks (2 docs × 6 collections) identical except
    `hosts/-MtN17_…`, where the restored doc still carries a stray `$id`
    field that a post-snapshot write removed from prod.
- Scratch DB deleted the same day (delete-protection disable + delete).
  Gotcha: for several minutes after the restore operation reports
  `SUCCESSFUL`, deletion fails `FAILED_PRECONDITION: … in the middle of
  restore` — retry until it clears.

## Remaining gaps (open, honest)

1. **No off-project copy — AGL-1882, premise re-verified against live GCP on
   2026-08-19.** The weekly export (AGL-1843) creates an independent copy, but
   its bucket lives inside `aglyn-main`, and so does everything else. The full
   audit, because "no off-project copy" was worth confirming rather than
   inheriting:

   | Copy of production data | Project | Location | State on 2026-08-19 |
   | --- | --- | --- | --- |
   | Firestore managed backups (weekly, SUNDAY, 98-day retention) | `aglyn-main` | `nam5` | On 2026-08-19: 3 backups, `2026-08-16` **READY**, `2026-08-09` and `2026-08-02` **NOT_AVAILABLE**. **Re-read 2026-08-24: 4 backups, ALL `READY`** — both previously-`NOT_AVAILABLE` ones recovered, so the "~day-7 flip" was a window, not a death (AGL-1843) |
   | `gs://aglyn-main-firestore-exports` | `aglyn-main` (543499566626) | US multi-region | 1 completed export (`2026-08-17T23-43-04Z`, 4.3 MiB), 90-day lifecycle |
   | `gs://aglyn-main.appspot.com` | `aglyn-main` | US multi-region | ~47 MiB of **primary** data, mirrored nightly to `gs://aglyn-dr-backup/media/` (gap 6, closed 2026-08-20) |
   | `gs://aglyn-main-plugin-artifacts` | `aglyn-main` | US multi-region | ~28 KiB of **primary** data, mirrored nightly to `gs://aglyn-dr-backup/plugin-artifacts/` (gap 6, closed 2026-08-20) |

   The sibling projects were checked too, in case a copy had quietly landed in
   one: `aglyn-app` and `aglyn-org` hold only their own default
   `*.appspot.com` buckets in `US-WEST2` and contain nothing from
   `aglyn-main`. **Every copy is inside one project**, and
   `GET /api/health/backups` returned `status: ok` that same morning — it
   watches backup *state* and export *freshness* from inside the project that
   would be lost, so it is structurally incapable of reporting this. That is
   what `npm run check:backup-copies` exists for.

   ### What closing it takes (account owner — these create/modify cloud resources)

   Order matters: the bucket and its IAM must exist **before** anything is
   pointed at it, or the first scheduled export fails and the health probe
   goes red for the wrong reason.

   ```bash
   # 1. A SEPARATE project. Free to create; it is the resources that cost.
   #    Same billing account keeps this to one invoice — read the trade-off
   #    below before deciding that is what you want.
   gcloud projects create aglyn-dr --name="Aglyn - DR"
   gcloud beta billing projects link aglyn-dr --billing-account=<BILLING_ACCOUNT_ID>

   # 2. The bucket. US multi-region matches nam5 (no cross-region egress);
   #    uniform access + public-access prevention match the existing export
   #    bucket, and both matter more here — this copy is the last one.
   gcloud storage buckets create gs://aglyn-dr-firestore-exports \
     --project=aglyn-dr --location=US \
     --uniform-bucket-level-access --public-access-prevention

   # 3. Lifecycle: same 90-day depth as the in-project export. Set it BEFORE
   #    the first write, so no object is ever retained under no policy.
   gcloud storage buckets update gs://aglyn-dr-firestore-exports \
     --lifecycle-file=<(echo '{"rule":[{"action":{"type":"Delete"},"condition":{"age":90}}]}')

   # 4. IAM — TWO principals, and the one people forget is the second:
   #    a) the caller, which starts the export;
   #    b) the FIRESTORE SERVICE AGENT, which is what actually writes the
   #       objects (AGL-1843 established this the hard way).
   gcloud storage buckets add-iam-policy-binding gs://aglyn-dr-firestore-exports \
     --member=serviceAccount:firebase-adminsdk-fcgi3@aglyn-main.iam.gserviceaccount.com \
     --role=roles/storage.objectAdmin
   gcloud storage buckets add-iam-policy-binding gs://aglyn-dr-firestore-exports \
     --member=serviceAccount:service-543499566626@gcp-sa-firestore.iam.gserviceaccount.com \
     --role=roles/storage.admin
   #    c) and read, so the guard can see it. objectAdmin above covers objects;
   #       the guard also does a buckets.get:
   gcloud storage buckets add-iam-policy-binding gs://aglyn-dr-firestore-exports \
     --member=serviceAccount:firebase-adminsdk-fcgi3@aglyn-main.iam.gserviceaccount.com \
     --role=roles/storage.legacyBucketReader

   # 5. Point the export at it. ONE variable, already read by
   #    /api/admin/firestore-export, /api/health/backups and the guard:
   #      Vercel (console, production): FIRESTORE_EXPORT_BUCKET=aglyn-dr-firestore-exports
   #      GitHub repo variable (so backup-copies.yml follows): same name, same value
   #    Redeploy console afterwards — an env change alone does not reach a
   #    running deployment (AGL-1874's lesson, verify with GET /v13/deployments/{id}).

   # 6. Prove it, do not assume it. Run the export by hand once, then:
   npm run check:backup-copies -- --strict     # must exit 0
   curl -s https://app.aglyn.com/api/health/backups | jq .checks.exports
   ```

   Then delete the `no-off-project-copy` entry from `ACKNOWLEDGED` in
   `tools/scripts/lib/backup-copies.mjs` — that is what turns the guard from
   "known gap" into "regression if it ever comes back".

   ### The three shapes, and what each actually buys

   | Option | Cost/month at today's ~51 MiB | Survives | Does NOT survive |
   | --- | --- | --- | --- |
   | Second GCP project, **same** billing account | ~$0.01 (standard US multi-region is $0.026/GB-mo; GCS→GCS in-region transfer is free) | Project deletion, a compromised `aglyn-main` service account, a bad script or lifecycle rule | **Billing suspension**, a compromised billing/org admin, a Google account-level action |
   | Second GCP project, **separate** billing account + separate owner login | Same ~$0.01, plus a second card | All of the above **and** a billing kill | A Google-account-level ban that reaches both |
   | Different cloud (Cloudflare R2 / Backblaze B2) | $0 at this size (R2 free tier 10 GB, no egress fees) | Everything above, including all-of-Google | Needs a second credential, a second vendor relationship, and a copy step that is not `gcloud firestore export` — the export writes to GCS only, so this is export-then-`rclone` |
   | Offline/cold copy (periodic download to encrypted local/NAS) | $0 | Everything, including every online credential | Manual, therefore forgotten; and it puts a full copy of customer PII on a laptop — a **DPA and breach-notification** consideration before a technical one |

   **Recommendation, given $20/month and pre-revenue:** the second GCP project
   is right for now — it is ~1 cent a month, it closes the failure modes that
   actually happen to small projects (a bad script, a stray delete, a
   compromised key), and it requires no new vendor. Be honest in writing that
   it does **not** cover a billing suspension, because the same billing
   account is the single point that remains. A separate billing account is the
   cheap upgrade if that risk ever feels real; a different cloud is the
   expensive one, and its real cost is the second credential to manage, not the
   storage.
2. **Alert on backup state — CLOSED 2026-08-13 (AGL-1502).**
   `GET https://app.aglyn.com/api/health/backups` returns 503 when any
   backup is in a failed state, no READY backup exists, or the newest READY
   backup is older than 8 days (weekly cadence + one day of slack). A GCP
   Monitoring uptime check probes it every 15 minutes and emails the
   operator on failure — see `docs/UPTIME_AND_SLA.md` §"Production
   monitoring". The 2026-08-02 `NOT_AVAILABLE` backup keeps this alert red
   until it is deleted or expires (2026-11-08); that is deliberate — half
   the restore points being gone is the condition that must page someone.
3. **Import leg unrehearsed.** The export leg is real as of 2026-08-17
   (run end to end, completion marker verified, 1m42s), but no import from
   an export has ever been performed — Procedure D's copy-back numbers are
   guesses until one is rehearsed into a scratch database.
4. **Client-side database override not built** — browser SDK is pinned to
   `(default)`; acceptable while the copy-back path is the documented end
   state.
5. **Erasure replay depends on the 90-day hot audit window — AGL-1975,
   partially closed 2026-08-18.** `tools/scripts/replay-erasures.mjs` now
   re-applies the erasures an import resurrects (Procedures C step 4 and D
   step 4), pinned by
   `libs/tenant/data/admin/src/lib/server/replay-erasures.emulator.spec.ts`.
   What is **not** closed: it reads `adminAudit` from Firestore, and rows older
   than 90 days have been moved to `adminAudit-archive/` in Storage. A restore
   from the oldest 90-day GCS export can therefore land in a window with no
   erasure list left to read. The script refuses to call that clean — it prints
   `THIS ANSWER IS INCOMPLETE` and exits 1 — but the honest fix is one of two
   things, neither done: grow the hot window past the longest restore point, or
   teach the script to read the Storage archive.
6. **Cloud Storage is copied by NOTHING — AGL-2422, found 2026-08-19 while
   auditing gap 1, premise re-measured against live GCP on 2026-08-20.** Every
   procedure above restores *Firestore*. The daily export calls
   `exportDocuments`, which touches no bucket contents, so these have no copy
   at all — not off-project, not in-project.

   ### What is actually there (measured 2026-08-20, read-only)

   | Bucket | Objects | Size | Versioning | Soft delete | Lifecycle |
   | --- | --- | --- | --- | --- | --- |
   | `gs://aglyn-main.appspot.com` | 451 | 49,135,212 B (46.9 MiB) | **off** | 7 days (bucket default) | 2 prefix-scoped Delete rules |
   | `gs://aglyn-main-plugin-artifacts` | 7 | 28,778 B | **off** | 7 days (bucket default) | AbortIncompleteMultipartUpload only |
   | `gs://aglyn-main-firestore-exports` | — | 4,554,991 B | **off** | 7 days (bucket default) | Delete at 90 days |

   No `versioning` key is present on any of the three (`GET
   /storage/v1/b/<bucket>?fields=versioning` returns nothing), and the Storage
   Transfer API is **not enabled on the project at all** — so "no scheduled
   copy exists" is not an inference from an empty job list, it is that no job
   list can exist. `gcloud storage du` by prefix on the media bucket:

   | Prefix | Bytes | What it is |
   | --- | --- | --- |
   | `orgs/` | 37,432,368 (35.7 MiB) | Live customer media |
   | `hosts/` | 11,702,844 (11.2 MiB) | The **legacy pre-AGL-237 media path**, still served |
   | `adminAudit-archive/` | 0 | Empty — nothing has aged out of the 90-day Firestore window yet |
   | `erasures/` | 0 | Empty, as AGL-1443 intends |

   Two corrections to what was previously written down. `hosts/` is a
   **quarter of the bucket** and was absent from the store description in
   `PRODUCTION_DATA_STORES`, which said `orgs/{orgId}/media/` only — a mirror
   scoped from that sentence would have silently omitted 11 MiB of live
   customer media. And `adminAudit-archive/` is empty today, so the DPA §11
   exposure in gap 5 is real but **not yet realised**: it becomes real the
   first time the 03:00 archiver moves a row into Storage, which is the first
   day any `adminAudit` row turns 90 days old.

   ### What is unrecoverable, and what is not

   | Store | If it is lost today | Reconstructible? |
   | --- | --- | --- |
   | `orgs/` + `hosts/` media | Every image and dataset asset in every workspace | **No.** Uploaded by customers; we hold the only copy |
   | `adminAudit-archive/` | Nothing today (empty); after the first archive run, the audit trail past 90 days | **No**, and it is the record a compliance question is answered from |
   | Plugin bundles | The marketplace serves 404s for every published version | **No.** A publisher-signed artifact cannot be rebuilt from our source; only the publisher can re-upload |
   | `gcf-v2-*`, `staging.*` | A redeploy | Yes — reproducible from git |

   ### Why the 7-day soft delete is not an answer

   It recovers *deleted objects* for 7 days, it is the default on every bucket,
   and nobody decided it. It does not survive a mis-scoped lifecycle rule (a
   dropped `matchesPrefix` deletes on schedule, and a 30-day-old broken media
   reference is noticed long after day 7), a delete loop under the
   project-level `roles/storage.admin` the console service account holds, or
   the loss of the project — where the soft-delete copy goes with everything
   else.

   ### ⚠️ Why "just turn on object versioning" is the WRONG one-command fix

   Versioning on the source bucket looks like the cheap mitigation and is a
   **DPA violation**. `libs/tenant/data/admin/src/lib/server/erase.ts` deletes
   customer media with three `bucket.deleteFiles({ prefix })` calls —
   `hosts/{hostId}/`, `orgs/{orgId}/`, `users/{uid}/` — and none passes
   `versions: true`. The Node Storage client lists live versions only, so with
   versioning ON every one of those calls leaves the erased object behind as a
   noncurrent version, retained **forever** because no noncurrent-expiry rule
   exists. The erasure would report success, the object would be invisible in
   every listing, and DPA §11 would be false. Versioning on the source is
   therefore not a config flip; it is a code change to `erase.ts` plus a
   noncurrent lifecycle rule, and it still buys nothing against loss of the
   project. **Do not do it as a shortcut.** The mirror below puts versioning
   where it is safe — on the copy, where a bounded window is the correct
   answer for a backup and the source stays a faithful record of what exists.

   ### The design, and what it costs

   One bucket in the DR project, `gs://aglyn-dr-storage-mirror`, holding both
   sources under a prefix each (`media/`, `plugin-artifacts/`) — one bucket
   rather than two so the versioning, lifecycle and IAM that make it safe are
   written once instead of drifting apart. Filled by a **Storage Transfer
   Service** job, nightly, with delete-propagation on and object versioning on
   the destination.

   Delete-propagation and versioning are one decision made in two places.
   Without propagation an erased customer's media lives in the mirror forever
   — the same DPA problem as above, moved. With propagation and no versioning,
   the run that copies a mistaken deletion is the run that destroys the last
   copy. With both, a delete makes the mirror copy noncurrent and
   `cloud/storage-mirror-lifecycle.json` expires it 30 days later: an undo
   window four times the source's, and a bounded retention an erasure reaches.
   **Versioning must be on before the first sync ever runs**, which is why the
   runbook below is ordered.

   | Option | At today's 46.9 MiB | At 100 GB | Survives | Does NOT survive |
   | --- | --- | --- | --- | --- |
   | **STS → bucket in `aglyn-dr`, same billing account** (recommended) | **~$0.001/mo** — STS is free for GCS→GCS, in-region transfer is free, Standard US multi-region is $0.026/GB-mo; the Class A ops for 458 objects nightly are ~$0.07/mo and dominate | ~$2.60/mo | Project deletion, a compromised `aglyn-main` service account, a bad script, a mis-scoped lifecycle rule | Billing suspension; a compromised billing/org admin |
   | Same, but destination **Nearline** | ~$0.0005/mo | ~$1.00/mo | Same | Same — plus a 30-day minimum-storage charge that makes the 30-day noncurrent window cost the same as keeping it |
   | Same, but **separate billing account** | Same + a second card | Same | All of the above **and** a billing kill | A Google-account-level action reaching both |
   | **In-project object versioning only** | ~$0.001/mo | ~$2.60/mo | Overwrites and stray deletes | Loss of the project — and it needs the `erase.ts` fix above first, so it is not the cheap option it looks like |
   | Different cloud (R2 / B2) | $0 (free tiers) | ~$1.50/mo | Everything, including all-of-Google | Needs a second vendor, a second credential, and `rclone` rather than STS |

   **Recommendation: the first row.** It is a rounding error against the
   $20/month budget, it closes the failure modes that actually happen to small
   projects, and it shares the DR project gap 1 already needs — so AGL-1882 and
   AGL-2422 are one sitting, not two.

   ### What closing it takes (account owner — creates cloud resources)

   Assumes the `aglyn-dr` project from gap 1 exists. **Order matters**: steps 3
   and 4 must both be done before step 6, or the first sync runs against a
   bucket with no undo.

   ```bash
   # 1. Enable the API. It is NOT enabled on aglyn-main today — verified
   #    2026-08-20, `gcloud transfer jobs list` returns SERVICE_DISABLED.
   gcloud services enable storagetransfer.googleapis.com --project=aglyn-main

   # 2. The mirror bucket. US multi-region matches both sources, so the
   #    transfer is free; uniform access + public-access prevention because
   #    this bucket holds every customer's media in one place.
   gcloud storage buckets create gs://aglyn-dr-storage-mirror \
     --project=aglyn-dr --location=US \
     --uniform-bucket-level-access --public-access-prevention

   # 3. Versioning ON — BEFORE any sync. Step 6 propagates deletes; this is
   #    the undo, and enabling it afterwards does not retroactively protect
   #    anything the first run already removed.
   gcloud storage buckets update gs://aglyn-dr-storage-mirror --versioning

   # 4. The noncurrent-version expiry. Also before the first sync, so no
   #    version is ever retained under no policy. Every rule in this file acts
   #    on isLive:false only — asserted by backup-copies.test.mjs, because a
   #    rule here that can match a LIVE object is this bucket's own data-loss
   #    event on a schedule.
   gcloud storage buckets update gs://aglyn-dr-storage-mirror \
     --lifecycle-file=cloud/storage-mirror-lifecycle.json --project=aglyn-dr

   # 5. Read 2, 3 and 4 BACK. Do not trust the writes.
   gcloud storage buckets describe gs://aglyn-dr-storage-mirror \
     --project=aglyn-dr --format='json(versioning,lifecycle_config,uniform_bucket_level_access,public_access_prevention,location)'
   #    Expect versioning.enabled=true and exactly one rule, isLive:false,
   #    daysSinceNoncurrentTime:30. If versioning is absent, STOP — do not
   #    create the transfer jobs.

   # 6. IAM for the STS service agent (created by step 1; run `gcloud transfer
   #    authorize` if it does not exist yet). READ on the sources, WRITE on
   #    the mirror — never write on the sources.
   STS=project-543499566626@storage-transfer-service.iam.gserviceaccount.com
   for SRC in aglyn-main.appspot.com aglyn-main-plugin-artifacts; do
     gcloud storage buckets add-iam-policy-binding gs://$SRC \
       --member=serviceAccount:$STS --role=roles/storage.objectViewer
     gcloud storage buckets add-iam-policy-binding gs://$SRC \
       --member=serviceAccount:$STS --role=roles/storage.legacyBucketReader
   done
   gcloud storage buckets add-iam-policy-binding gs://aglyn-dr-storage-mirror \
     --member=serviceAccount:$STS --role=roles/storage.objectAdmin \
     --project=aglyn-dr
   gcloud storage buckets add-iam-policy-binding gs://aglyn-dr-storage-mirror \
     --member=serviceAccount:$STS --role=roles/storage.legacyBucketWriter \
     --project=aglyn-dr

   # 7. The two jobs. --delete-from finds objects in the destination that are
   #    no longer in the source and deletes them THERE — never in the source.
   #    Read that flag twice before running it; it is the one command in this
   #    runbook that can destroy data, and step 3 is what makes it survivable.
   gcloud transfer jobs create gs://aglyn-main.appspot.com \
     gs://aglyn-dr-storage-mirror/media \
     --name=media-mirror --project=aglyn-main \
     --schedule-repeats-every=24h --schedule-starts='2026-09-01T09:30:00Z' \
     --delete-from=destination-if-unique
   gcloud transfer jobs create gs://aglyn-main-plugin-artifacts \
     gs://aglyn-dr-storage-mirror/plugin-artifacts \
     --name=plugin-artifact-mirror --project=aglyn-main \
     --schedule-repeats-every=24h --schedule-starts='2026-09-01T09:45:00Z' \
     --delete-from=destination-if-unique

   # 8. Run both once by hand and wait for them to finish.
   gcloud transfer jobs run media-mirror --project=aglyn-main
   gcloud transfer jobs run plugin-artifact-mirror --project=aglyn-main

   # 9. Prove it. The guard compares OBJECT COUNTS, source against mirror
   #    prefix, and fails on any deficit — so this is the acceptance test, not
   #    a formality. Expect 451/451 and 7/7.
   gh variable set STORAGE_MIRROR_BUCKET --body aglyn-dr-storage-mirror
   STORAGE_MIRROR_BUCKET=aglyn-dr-storage-mirror \
     BACKUP_COPIES_ACCESS_TOKEN=$(gcloud auth print-access-token) \
     npm run check:backup-copies -- --strict     # must exit 0
   ```

   Then flip `copiedBy` from `'none'` to `'storage-mirror'` for both stores in
   `PRODUCTION_DATA_STORES` and delete the `no-storage-mirror` entry from
   `ACKNOWLEDGED` — that is what turns the guard from "known gap" into
   "regression if it ever comes back". Also grant the console service account
   `roles/storage.objectViewer` + `roles/storage.legacyBucketReader` on the
   mirror, or `backup-copies.yml` exits 2 (cannot-check) rather than 0.

   ### What IS closed in the repo (AGL-2422, no cloud resources)

   - `npm run check:backup-copies` now measures the object mirror, not just
     the Firestore export: it reports the mirror's project (by `projectNumber`,
     never by name), whether versioning is on, and — per store — how many of
     the source's objects the mirror actually holds. Absent mirror, mirror in
     the production project, unversioned mirror, missing objects, a sync that
     stopped, a store nobody measured, and a truncated listing are all distinct
     findings; a truncated listing can never render green.
   - `cloud/storage-mirror-lifecycle.json` is the mirror's retention policy,
     committed and **not applied** (step 4 applies it). Eleven mutations of the
     comparator and of that document were run against the test suite on
     2026-08-20 and all eleven go red.
   - `PRODUCTION_DATA_STORES` now names `hosts/` and `users/` in the media
     store, marks both primary stores with the `mirrorPrefix` they belong at,
     and carries a `no-storage-mirror` acknowledgement expiring **2026-09-01**.

## Who restores what, from where

One table, because during an incident the expensive minutes go to working out
which of five artifacts is the right one.

| What was lost | Restore from | Procedure | Who |
| --- | --- | --- | --- |
| Firestore documents, damage < 7 days old | PITR clone of `(default)` | B, then C | The account owner (needs `datastore.owner`; no agent has it) |
| Firestore documents, damage older than 7 days | Newest **READY** managed backup — check state first, they flip | A, then C | The account owner |
| Firestore documents, backup flipped `NOT_AVAILABLE` | `gs://aglyn-main-firestore-exports/<prefix>` (daily) | D | The account owner |
| Firestore, whole `aglyn-main` project lost | **Nothing today.** Total loss | — | — (gap 1) |
| Customer media, audit archive, plugin bundles | `gs://aglyn-dr-backup` in the **`aglyn-dr`** project — nightly Storage Transfer, versioned, 90-day noncurrent lifecycle | `gcloud storage rsync -r gs://aglyn-dr-backup/media/ gs://aglyn-main.appspot.com/` (and `plugin-artifacts/` likewise). A deletion is recoverable for 90 days from the surviving noncurrent generation, not 7 | Not yet rehearsed end to end — the copy is verified complete, the RESTORE direction is not |
| Erasures resurrected by any import | `adminAudit` rows at/after the snapshot | `replay-erasures.mjs`, C step 4 / D step 4 | Any staff actor with a uid; **required**, not optional |

Every row above assigned to the account owner is so assigned because the restore commands need
project-level Firestore admin, which is deliberately not delegated. The
verification half is not gated that way: `firestore-inventory.mjs` and
`check-backup-copies.mjs` read with the console service account, so an agent
can confirm a restore's contents and confirm where the copies live without
holding a credential that can destroy anything.
