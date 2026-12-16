# Working in this repository

## Before you do X, read Y

The auto-memory index (`MEMORY.md`) holds one-line hooks; the rules live in
the topic files beside it, in
`~/.claude/projects/-Users-zgover-Documents-VCS-aglyn/memory/`. These are the
ones sessions keep missing. Open the files BEFORE the first step of that kind
of task, not after it goes wrong.

| before you… | read |
| -- | -- |
| export, upload or show anyone a Figma mockup image (even one sent for a decision) | `feedback_a_figma_export_is_not_the_frame.md`, `feedback_figma_mockup_export_crop_recipe.md` |
| change a file in the media library (DAM) | `project_dam_replace_in_place_directive.md`, `feedback_dam_upload_via_input_injection.md`: replace in place from the org library's Details drawer (`/aglyn-org/hosts/<host>/media?tab=org`), never upload a second copy |
| open a PR, or push to one | `feedback_every_pr_details_every_change_and_commit.md` |
| cut, update or merge a promotion | `feedback_a_promotion_pr_must_be_a_pinned_branch_not_main.md`, `feedback_open_promotion_pr_carries_all_of_main.md`, `feedback_every_promotion_ends_with_tag_and_rules_deploy.md`, `project_zach_decision_2026_09_29_three_promotions_a_day.md`, `feedback_major_version_only_when_asked.md` |
| fix how a site looks | `feedback_site_look_fixes_go_in_the_besigner_not_mui_code.md` |
| write a guide, a site build step or an AI site part | `feedback_no_code_for_users_ever.md` |
| change anything a person sees in the console, or a native screen | the section "The console and the native apps change together" below |
| change a legal document | `feedback_legal_gdocs_are_source_of_truth.md`: the Google Doc first, then the website |
| start any piece of work, for the product, a client or sales | `feedback_always_use_linear.md`, `feedback_linear_status_workflow.md`, `feedback_use_linear_projects.md`: its Linear issue first, in the right team (Product `AGL`, Sales `SAL`, Client Projects `CLP`, Customer Reports `CUS`) and project, the id in every commit, the status moved as it changes. A hand-off file never replaces the issue |

For any other kind of task, `grep -rli '<2–3 task keywords>'` that folder and
read every `feedback_*` hit first (`feedback_grep_memory_before_each_kind_of_task.md`).

## A fix for a sign-up or access blocker ships to production the same hour

If a bug stops anyone from signing up, signing in, verifying, getting a
workspace, loading the console or a site, publishing, or paying, its fix goes
to production IMMEDIATELY. Getting it there is part of the fix (AGL-3690: the
fix for a phone sign-up loop merged to main and then sat there unpromoted).
The session that fixes it owns the whole path, in the same turn:

1. Merge the fix to main as soon as it is green. Never leave it as a draft.
2. If a promotion PR is open, `git merge origin/main` into it. If none is,
   cut `release/v…` with `npm run release:prepare -- --write`, adding
   `--hotfix` and the `hotfix` label when the day's cap is reached, and push
   the same head to `main`.
3. Label the promotion `hotfix`. `auto-merge-green.yml` merges a `hotfix`
   promotion the moment every check is green, which is the one exception to
   "a promotion is merged by a person". If you are still there when it turns
   green, `gh pr merge <n> --merge` is equally fine. GitHub's own auto-merge
   button is turned off on PRs into `production`, so don't use it. A red check
   gets fixed, never overridden.
4. Do the tail in the same hour: aliases serve the merge, the owed rules and
   indexes are deployed (`check-promotion-deploys --list`), `release:tag`,
   then reproduce the broken flow in production and confirm it works.

⛔ "It rides the next promotion" is not an acceptable state for this class.
A fix that is on main and missing from production counts as the bug still
being live.

## A red status check is green again within the hour

Zach, 2026-10-16, standing. Any health check that goes red counts as a
production incident: a `/api/health/*` door, an UptimeRobot monitor, a GCP
uptime check, or a `[Must know]` / `[Should know]` "is degraded" in
#ops-alerts. This holds even when real users are fine and the check is
"only" wrong. AGL-3857: Console journeys stayed red for 11 h over a 2 h
App Check burst. Its fix (#1659) merged to main in 35 minutes and then sat
there. The hand-off notes said "the window rolls clear by 10:30Z". It did
not clear, and nobody re-read the door to find that out.

The session that sees it owns it to green, in the same turn:

1. Read the failing check's `code` in the door's body, then find the cause.
2. Fix the cause, or the check if the check is what is wrong. A false red
   is a bug in the check, and it gets fixed the same way.
3. Ship the fix through the sign-up-blocker path above. Merge to main,
   carry it into the open promotion (or cut one and label it `hotfix`), and
   get it into production. Code that runs from main, such as the samplers
   in `tools/e2e` and the scheduled workflows, takes effect on merge.
   Trigger the next run by hand (`gh workflow run …`) rather than waiting
   for the schedule.
4. Re-read the door until it answers 200. If it cannot go green within the
   hour, say why to Zach directly, with the time it will go green.

⛔ "It will roll clear in N hours", "it rides the next promotion" and "a
peer is on it" are not states a red check may be left in.

## The console and the native apps change together

Standing, 2026-11-16: everything that exists in the console exists in the native
apps (iPhone, iPad, Mac, Android), except the Besigner itself. Surfaces drifted
because web PRs landed alone: site pinning (AGL-4005, AGL-4165) reached the
console in October and neither app had it a month later, and a gap sweep found
148 more (`docs/mobile/console-parity.md`, "Gap sweep" section).

So a change to anything a person sees or does in the console ships in ONE of
these two ways, decided before the PR opens:

1. **The same PR changes Apple and Kotlin too**, driven on both, with the Figma
   file updated (the native rules in `docs/mobile/`). This is the default.
2. **The PR adds an unticked row to `docs/mobile/console-parity.md`** naming the
   change and the console file, because the native half is genuinely larger
   than the web half. The row is the debt; a native lane picks it up.

The reverse holds too: a native change to shared behaviour gets its console
twin. Every PR body that touches `apps/console`, `libs/plugins/*/src/lib` or a
native app carries a `Native:` line (or `Console:` for a native PR): "same PR",
"parity row added: <row>", or "n/a: <why no person-facing change>". A body
without it is incomplete.

⛔ "The apps can catch up later" with no row is not an option: that is how a
whole feature goes missing without anyone deciding it should.

## Every PR body details every change and every commit in it

Zach, 2026-10-09, standing: a PR description lists every change it carries and
every commit in it, especially a promotion PR. For a promotion, that is each
merged PR (number, title, one line on what it does) and each direct commit
(short sha, subject) in `origin/production..HEAD`, grouped by area.

⛔ The body is ALWAYS kept current. EVERY time anything new lands on an open
PR (a CI fix, a `git merge origin/main`, another PR riding the promotion, a
single commit), `gh pr edit <n> --body-file …` goes out in the same step as the
push, before you do anything else — and the TITLE is updated too, so it
names what the PR now carries. A body that lags the branch by even one commit,
says "plus a few fixes", or lists only the headline PRs, is incomplete.

⛔ A promotion PR's title is exactly `Release v<version>`, for example
`Release v1.1.0`, and never changes; its themes go in the body, not the title (Zach, 2026-10-09).

## The major version moves only when the owner asks for it

Standing, 2026-11-01. The repo keeps semantic versioning: a fix or chore is a
patch, a `feat` is a minor, and a breaking change is a major. But nothing bumps
a major version (`v2.0` or any later one) of the platform, its packages or the
native apps unless the owner asked for that version in their own words. A
breaking change, a large release, a peer session's message and a session's own
judgment are not requests.

`release:prepare` refuses a batch that would start a new major and lists the
breaking commits (`docs/RELEASING.md`). Take those to the owner at once, on a
hotfix too. `--set` is not run until the owner has answered, and a breaking
change is never shipped under a smaller number to get past the refusal.

## Verify in the cheapest tier that can see the mistake

Four tiers exist. They are not interchangeable, and collapsing them is the
single largest source of first-run CI reds (AGL-2752).

| tier | command | measured | when |
| -- | -- | -- | -- |
| targeted | `npx eslint <staged tools files>`, `npm run typecheck:changed` | seconds | before every push |
| pre-push | `.husky/pre-push` runs `tools/scripts/prepush.mjs` by itself (AGL-2837) | 2.3s for 8 files, 2.6s for 217 | every `git push` |
| guards | `node tools/scripts/run-guards.mjs --concurrency 8` | 125 guards, 88s | before a promotion PR — and it is the same sweep Main Gate's `fast` job runs, at `--concurrency 4` |
| gate | `bash tools/gate.sh` | 25-90 min | never locally — the PR runs it |

⛔ Do not run `tools/gate.sh` locally. The `main`→`production` PR runs the same
work, and running it twice delays the promotion it was meant to protect.

⚑ "Do not run the gate" is not "do not check anything." The targeted tier costs
seconds and catches the majority of what CI actually rejects. Skipping it does
not save time; it moves the same failure to a place where it costs a CI cycle
and blocks every commit stacked behind it.

## `tools/` has no type coverage

`npm run typecheck` walks the Nx project tsconfigs. Nothing under `tools/` is
in one, so a newly written `tools/scripts/*.mjs` has no local signal until
`check:lint-tools` — plain `eslint tools` — rejects it in CI. That guard is the
most frequent red in the workflow's history, and the errors it catches are
shallow: dead assignments, unused bindings.

Touching anything under `tools/` means linting it. The pre-commit hook does
this for staged files; run `npx eslint tools` directly when committing is not
the next step.

## An `AGL-nnnn` above the ceiling fails the build

`check:linear-ids` sweeps tracked source *and* commit messages for issue
citations and refuses any number Linear has not assigned. Cite only ids that
exist — create the issue first and use what the workspace returns. Issue
numbers are not sequential from the last one you saw, because peer sessions
take ids in between.

History is never rewritten here, so a fabricated id in a commit message can
only be resolved by adding the sha to the forgiven list in
`tools/scripts/linear-issue-ceiling.json` — a list that is allowed to shrink
and never to grow.

## One break reds every commit behind it

`main-gate.yml` runs on every push to `main`. A single break is therefore
re-reported against each subsequent commit until it is fixed, which makes a run
of reds look like a run of separate mistakes. Read the failing step before
concluding anything about how many breaks there are.

## The checkout is shared

Several sessions work in this checkout at once. Scope every check to what you
staged rather than to the whole tree, or a peer's in-flight edit reads as your
failure. The same applies to git: never `commit -a`, `amend`, `reset --soft`,
or rebase a branch someone else may be standing on.

### Realigning local `main` is the LAST STEP of a worktree push, not a later chore

Local `main` drifts by a ratchet, one notch per session, and it never heals on
its own. The loop: you commit on `main` here, `origin` has moved by then so the
push is rejected, you push from a throwaway worktree instead — which puts your
work upstream under a DIFFERENT sha — and the original is left on local `main`
forever. Six sessions did exactly that on 2026-09-21 and left it `ahead 6,
behind 175`, every one of the six already upstream (AGL-3213 session).

So whenever you push from a worktree, finish the job here:

```bash
git fetch origin
git cherry -v origin/main main   # every line must start with '-' (already upstream)
git status --porcelain           # must be empty — a peer's edit is not yours to move
git branch main-stale-$(date +%F)-$(git rev-parse --short main) main
git reset --keep origin/main
```

Then retire the backup, in the same breath (AGL-3221):

```bash
git cherry -v origin/main main-stale-<name>   # every line '-', as before the reset
git branch -D main-stale-<name>
```

⛔ `git log origin/main..main-stale-<name>` is NOT the test, though it reads
like it. It asks what is REACHABLE, and the whole reason you are here is that
the worktree push put your commit upstream under a different sha — so the
backup lists it as unique forever and the branch never looks retirable. The
patch-id check is the one that answers it, which is why the recipe opens with
the same line.

It is a backup for the seconds the reset takes, not a record. All `-` means
every commit it was holding is upstream, which is the only thing it was
protecting against; after that it is clutter, and it accumulates fast — four of them were
minted on 2026-09-21 alone, one within half an hour of the last sweep. The sha
suffix is what lets two sessions realign on the same day: `$(date +%F)` on its
own collides, `git branch` refuses the second, and you get `-b` and `-agl3216`
names nobody can later tell apart.

⚑ `--keep`, never `--hard`. It ABORTS when a file it would overwrite has local
changes, instead of destroying a peer's uncommitted work — which is the half of
`reset` that cost two sessions their edits (2026-08-24), and the backup branch
is the other half: a commit that is on a named branch cannot be orphaned, which
is what cost two peers six commits (2026-09-03). With both, the standing "never
`reset` on the shared checkout" has a safe exception, and this is it.

⛔ If `git cherry` prints a `+`, STOP — that commit is not upstream and a reset
would strand it. Find out whose it is first.

### Do not leave a long edit uncommitted here

The tree is public property: a peer's broad `git add` will sweep your
half-finished change into their commit, under their issue. Anything that takes
more than a few minutes belongs in a worktree cut from `origin/main` — which is
also the only way to test against what actually ships, since this tree can be
hundreds of commits stale.

Clean your worktree up when it merges. `git worktree remove` without `--force`
refuses a dirty one, so it can never take a live session's work.

## Package boundaries

Every `libs/**` project is a future npm package; `docs/PACKAGES.md` is the map
(npm name, entry points, what it may import) and `check:lib-boundaries` holds
it. An app never holds logic a consumer would need — it goes in a lib. A plugin
never imports another plugin or core's UI, with one exception: another
plugin's `@aglyn/plugins-<id>/contracts` (its `src/lib/contracts.ts`: types,
event and service tokens, nothing that runs it), and only when it names that
plugin in its `uses` in `plugins.config.json` and carries it as an optional
peer (AGL-3980, `docs/PACKAGES.md` "Plugin contracts"). Restating another
plugin's event payload or service by hand is the drift that exception
replaces. Core never imports a plugin, contracts included; `shared` imports
only `shared`. A new lib gets its `scope:`/`type:` tags and its map row
in the same commit. The allowlist of today's cross-package edges only shrinks.

A lib's `package.json` declares every package its shipped source imports
(AGL-3201), because inside this repo an undeclared import still resolves and
the published package would not install. Adding an import of a package the lib
does not yet name reds `check:lib-boundaries`, which the pre-push hook runs:
`npm run sync:lib-dependencies` writes the declaration. Never import a
transitive dependency of something else (`@popperjs/core` through MUI,
`@firebase/firestore` through `firebase`) — it cannot be declared honestly.

A spec that needs two plugins at once lives in `apps/console/specs` or
`apps/tenant/specs` and reaches each through the generated manifest's
`load()`; one plugin's spec never imports another plugin. Moving or renaming a
file means grepping its old path across specs, `tools/` and `docs/` first:
path-keyed sweep specs import nothing, so only the whole console suite sees
them.
