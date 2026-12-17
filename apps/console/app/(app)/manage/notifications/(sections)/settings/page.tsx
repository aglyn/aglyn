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

import {
  DIGEST_PREFS_FIELD,
  DIGEST_SCHEDULE_DESCRIPTION,
  DIGEST_SCHEDULE_FIELD,
  DIGEST_SCHEDULE_HOURS,
  DIGEST_SCHEDULE_LABEL,
  digestEnabled,
  digestHourLabel,
  nextDigestSendMs,
  PROFILE_TIME_ZONE_FIELD,
  resolveDigestSchedule,
  INSIGHT_DIGESTS_FIELD,
  insightDigestSubscribed,
  NOTIFICATION_CATEGORY_LABELS,
  NOTIFICATION_CHANNEL_DEFAULTS,
  NOTIFICATION_DIGESTS,
  NOTIFICATION_SETTINGS_FIELD,
  notificationAccountTypePref,
  notificationCategory,
  notificationOverriddenScopes,
  notificationScopePref,
  notificationTypeChannelDefault,
  notificationScopeTypePref,
  PLATFORM_BRAND_NAME,
  STAFF_NOTIFICATION_CATEGORIES,
  type AglynNotificationType,
  type NotificationCategory,
  type NotificationChannel,
  type NotificationSettings,
} from '@aglyn/aglyn'
import { TIME_ZONE_CHOICES } from '@aglyn/aglyn/app-utils/time-zone-choices'
import {
  DEFAULT_NOTIFICATION_SOUND,
  NOTIFICATION_SOUNDS,
  notificationSound,
} from '@aglyn/aglyn/app-utils/notification-sounds'
import { CardDisplay } from '@aglyn/shared-ui-jsx'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import type { NextPageWithLayout } from '@aglyn/shared-ui-next'
import {
  Autocomplete,
  Button,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material'
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded'
import { doc, getDoc, setDoc } from 'firebase/firestore'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useFirestore, useUser } from '@aglyn/tenant-feature-instance'
import { docsHelp } from '../../../../../../constants/docs-links'
import NotificationCategoryTable from '../../../../../../components/notification-category-table.component'
import NotificationScopeTable from '../../../../../../components/notification-scope-table.component'
import useIsStaff from '../../../../../../hooks/use-is-staff'
import useNotificationAlertPrefs from '../../../../../../hooks/use-notification-prefs'
import useNotificationSound from '../../../../../../hooks/use-notification-sound'
import useOrgHosts from '../../../../../../hooks/use-org-hosts'
import { browserTimeZone } from '../../../../../../hooks/use-record-profile-time-zone'
import { useOrgScope } from '../../../../../../hooks/use-org-scope'
import {
  desktopNotificationPermission,
  playNotificationChime,
  requestDesktopNotifications,
  showDesktopNotification,
} from '../../../../../../utils/notification-alerts'

/**
 * How the settings field is written: REPLACED whole, never merged.
 *
 * `{ merge: true }` merges nested maps key by key, so a key this page deleted
 * (Inherit, a type put back on its category) was simply left out of the
 * write and stayed stored: the switch read Inherit and the fan-out went on
 * obeying the old answer. `mergeFields` names the one field and writes it as
 * given, while the rest of the user document stays as it is.
 */
const NOTIFICATION_SETTINGS_WRITE = { mergeFields: [NOTIFICATION_SETTINGS_FIELD] }

const CHANNELS: Array<{ key: NotificationChannel; label: string }> = [
  { key: 'console', label: 'In console' },
  { key: 'email', label: 'Email' },
]

/** One scope the page can edit — the account, a workspace, or a site. */
type Scope =
  { kind: 'account' } | { kind: 'org' | 'host'; id: string; label: string }

const ACCOUNT_SCOPE_VALUE = 'account'
const scopeValue = (scope: Scope) =>
  scope.kind === 'account' ? ACCOUNT_SCOPE_VALUE : `${scope.kind}:${scope.id}`

/**
 * Notification settings (AGL-3226): every preference the product holds about
 * notifications, off the feed that shows them.
 *
 * They were all crammed into the header above that table — six category
 * switches, the digests, the per-device alerts and a test button — which put
 * an edit form above the list it edits and was already the tallest thing on
 * the page before AGL-3223 multiplied it by two channels and by every
 * workspace and site a person belongs to.
 *
 * A SECTION of the Notifications area rather than an area of its own
 * (AGL-3230): the header, the breadcrumb and the rail that selects it belong
 * to the sections layout above, so this renders its four cards and nothing
 * around them.
 */
const ManageNotificationSettings: NextPageWithLayout<
  Record<string, never>
> = () => {
  const { data: user } = useUser()
  const firestore = useFirestore()
  const uid = (user as any)?.uid as string | undefined
  const { orgs, loading: orgsLoading } = useOrgScope()
  const isStaff = useIsStaff()
  const { enqueueSnackbar } = useSnackbar()
  // Per-device, and stated as such on the card: the desktop permission is
  // granted per origin per device, and whether you want sound on your work
  // laptop says nothing about your phone.
  const [alertPrefs, setAlertPrefs] = useNotificationAlertPrefs()
  const [sound, pickSound] = useNotificationSound()
  const [permission, setPermission] = useState<
    NotificationPermission | 'unsupported'
  >('default')
  useEffect(() => {
    setPermission(desktopNotificationPermission())
  }, [])

  /*
   * EVERY site this person holds, across workspaces.
   *
   * `null` widens the list past the open workspace, which every other
   * console surface is forbidden from doing — a site list that widens while
   * resolution is still settling shows a member of two workspaces the wrong
   * workspace's sites. It is right here and only here because this page is
   * not scoped to a workspace at all: it edits preferences for everything
   * the person holds, so there is no open workspace to leak out of.
   *
   * Gated on `loading` all the same, which is what the AGL-236 sweep asks
   * for: `undefined` holds the hook off until the scope has settled, so the
   * picker fills once rather than flashing a partial list.
   */
  const { hosts } = useOrgHosts(firestore, uid, orgsLoading ? undefined : null)

  const [settings, setSettings] = useState<NotificationSettings>({})
  const [digestPrefs, setDigestPrefs] = useState<Record<string, boolean>>({})
  const [insightDigests, setInsightDigests] = useState<Record<string, boolean>>(
    {},
  )
  const [legacyPrefs, setLegacyPrefs] = useState<Record<string, boolean>>({})
  // "Send my daily emails and notifications at" (AGL-4308): the stored
  // schedule and profile zone, as the senders resolve them.
  const [scheduleFields, setScheduleFields] = useState<Record<string, unknown>>({})
  useEffect(() => {
    if (!uid) return
    let active = true
    void (async () => {
      try {
        const snapshot = await getDoc(doc(firestore, 'users', uid))
        if (!active) return
        setSettings(
          (snapshot.get(NOTIFICATION_SETTINGS_FIELD) as NotificationSettings) ??
            {},
        )
        setDigestPrefs(
          (snapshot.get(DIGEST_PREFS_FIELD) as Record<string, boolean>) ?? {},
        )
        setInsightDigests(
          (snapshot.get(INSIGHT_DIGESTS_FIELD) as Record<string, boolean>) ??
            {},
        )
        setLegacyPrefs(
          (snapshot.get('notificationPrefs') as Record<string, boolean>) ?? {},
        )
        setScheduleFields({
          [DIGEST_SCHEDULE_FIELD]: snapshot.get(DIGEST_SCHEDULE_FIELD),
          [PROFILE_TIME_ZONE_FIELD]: snapshot.get(PROFILE_TIME_ZONE_FIELD),
        })
      } catch {
        // Defaults when the doc is unreadable — everything in the console,
        // nothing by email.
      }
    })()
    return () => {
      active = false
    }
  }, [firestore, uid])

  const categories = useMemo(
    () =>
      (
        Object.entries(NOTIFICATION_CATEGORY_LABELS) as Array<
          [NotificationCategory, string]
        >
      ).filter(
        // Staff-only rows are hidden from everyone else: a switch for
        // notifications that could never arrive is a promise nothing keeps.
        ([category]) =>
          !STAFF_NOTIFICATION_CATEGORIES.has(category) || isStaff === true,
      ),
    [isStaff],
  )

  /**
   * The scope card's rows — the account's categories MINUS the staff ones
   * (AGL-3267).
   *
   * ⛔ Not a tidy-up. A staff notification is platform-wide and carries no
   * workspace, so `notificationChannelEnabled` refuses to read a scope layer
   * for one at all: every "Platform growth" row this card used to draw was a
   * control that could be set and could never do anything. The resolver is
   * where that is now true; this is only the UI agreeing with it.
   */
  const scopeCategories = useMemo(
    () =>
      categories.filter(
        ([category]) => !STAFF_NOTIFICATION_CATEGORIES.has(category),
      ),
    [categories],
  )

  const scopes = useMemo<Scope[]>(() => {
    const workspaces = (orgs ?? []).map((org) => ({
      kind: 'org' as const,
      id: org.$id,
      label: org.orgName ?? org.slug ?? org.$id,
    }))
    const sites = (hosts ?? []).map((host) => ({
      kind: 'host' as const,
      id: host.$id,
      label: `${(host['name'] as string) ?? host['subdomain'] ?? host.$id} (site)`,
    }))
    return [{ kind: 'account' as const }, ...workspaces, ...sites]
  }, [orgs, hosts])

  const [selected, setSelected] = useState<string>(ACCOUNT_SCOPE_VALUE)
  const scope = useMemo<Scope>(
    () =>
      scopes.find((entry) => scopeValue(entry) === selected) ?? {
        kind: 'account',
      },
    [scopes, selected],
  )

  const overridden = useMemo(
    () => notificationOverriddenScopes(settings),
    [settings],
  )

  /**
   * Writes one cell.
   *
   * `undefined` REMOVES the key rather than storing it, because that is what
   * Inherit means and Firestore refuses `undefined` anyway. The whole
   * document's `notificationSettings` is written back each time: the map is a
   * few dozen booleans, and a field-path merge would leave an emptied
   * override as a husk that the "scopes you have changed" list would keep
   * reporting forever.
   */
  const write = useCallback(
    (
      target: Scope,
      category: NotificationCategory,
      channel: NotificationChannel,
      value: boolean | undefined,
    ) => {
      if (!uid) return
      const next: NotificationSettings = JSON.parse(JSON.stringify(settings))
      const layer =
        target.kind === 'account'
          ? (next.account ??= {})
          : target.kind === 'org'
            ? ((next.orgs ??= {})[target.id] ??= {})
            : ((next.hosts ??= {})[target.id] ??= {})
      const cell = (layer[category] ??= {})
      if (value === undefined) delete cell[channel]
      else cell[channel] = value
      if (!Object.keys(cell).length) delete layer[category]
      setSettings(next)
      void setDoc(
        doc(firestore, 'users', uid),
        { [NOTIFICATION_SETTINGS_FIELD]: next },
        NOTIFICATION_SETTINGS_WRITE,
      ).catch(console.error)
    },
    [firestore, settings, uid],
  )

  /**
   * The same write, one level finer (AGL-3251): the account's answer for a
   * single TYPE, which `undefined` clears so the row follows its category
   * again.
   *
   * Its own map on the settings document rather than a key beside the
   * categories — see {@link NotificationSettings.accountTypes} — and the same
   * whole-field write as above, so an emptied override leaves no husk behind.
   */
  const saveSettings = useCallback(
    (next: NotificationSettings) => {
      if (!uid) return
      setSettings(next)
      void setDoc(
        doc(firestore, 'users', uid),
        { [NOTIFICATION_SETTINGS_FIELD]: next },
        NOTIFICATION_SETTINGS_WRITE,
      ).catch(console.error)
    },
    [firestore, uid],
  )

  const writeType = useCallback(
    (
      type: AglynNotificationType,
      channel: NotificationChannel,
      value: boolean,
    ) => {
      const next: NotificationSettings = JSON.parse(JSON.stringify(settings))
      const types = (next.accountTypes ??= {})
      ;(types[type] ??= {})[channel] = value
      saveSettings(next)
    },
    [saveSettings, settings],
  )

  /**
   * One scope's answer for one TYPE (AGL-3267) — the scope-aware sibling of
   * {@link writeType}, which stays as the account card's writer.
   *
   * Tri-state like the rest of the scope card: `undefined` deletes the key so
   * the row inherits again, and an emptied map is deleted whole rather than
   * left as a husk the "scopes you have changed" list would keep reporting.
   */
  const writeScopeType = useCallback(
    (
      target: Scope,
      type: AglynNotificationType,
      channel: NotificationChannel,
      value: boolean | undefined,
    ) => {
      const next: NotificationSettings = JSON.parse(JSON.stringify(settings))
      const layer =
        target.kind === 'account'
          ? (next.accountTypes ??= {})
          : target.kind === 'org'
            ? ((next.orgTypes ??= {})[target.id] ??= {})
            : ((next.hostTypes ??= {})[target.id] ??= {})
      const cell = (layer[type] ??= {})
      if (value === undefined) delete cell[channel]
      else cell[channel] = value
      if (!Object.keys(cell).length) delete layer[type]
      saveSettings(next)
    },
    [saveSettings, settings],
  )

  /**
   * Put a type back on its category — every channel at once (AGL-3251).
   *
   * ⚠️ One write, NOT a clear per channel. This rebuilds the whole document
   * from the `settings` it closed over, so two clears dispatched in the same
   * tick would both read the value from before either of them and the second
   * would restore what the first removed. Caught by this page's own test,
   * which is the only place the two-call version looked wrong.
   */
  const resetType = useCallback(
    (type: AglynNotificationType) => {
      const next: NotificationSettings = JSON.parse(JSON.stringify(settings))
      delete next.accountTypes?.[type]
      saveSettings(next)
    },
    [saveSettings, settings],
  )

  /*
   * Each digest's switch is written under the key its plugin declares
   * (`NOTIFICATION_DIGESTS`), which is the key the plugin's sender reads, so
   * the page and the sender cannot come to disagree — and the page names no
   * plugin's schedule: it draws whatever digests are declared.
   */
  const toggleDigest = (key: string) => {
    if (!uid) return
    const next = { ...digestPrefs }
    next[key] = !digestEnabled(digestPrefs, key)
    setDigestPrefs(next)
    void setDoc(
      doc(firestore, 'users', uid),
      { [DIGEST_PREFS_FIELD]: next },
      { merge: true },
    ).catch(console.error)
  }

  /*
   * The send time (AGL-4308). Shown as the senders will read it: the chosen
   * zone, else the profile zone, else this browser's, which is the one the
   * bell records as the profile zone on first sight. A change writes both
   * the hour and the zone shown, so what the page says is what is stored.
   */
  const schedule = useMemo(
    () => resolveDigestSchedule(scheduleFields, browserTimeZone() ?? undefined),
    [scheduleFields],
  )
  const nextSend = useMemo(() => {
    try {
      return new Date(nextDigestSendMs(Date.now(), schedule)).toLocaleString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZone: schedule.timeZone,
      })
    } catch {
      return ''
    }
  }, [schedule])
  const timeZoneOptions = useMemo(
    () =>
      TIME_ZONE_CHOICES.includes(schedule.timeZone)
        ? [...TIME_ZONE_CHOICES]
        : [schedule.timeZone, ...TIME_ZONE_CHOICES],
    [schedule.timeZone],
  )
  const saveSchedule = (next: { hour: number; timeZone: string }) => {
    if (!uid) return
    setScheduleFields((before) => ({ ...before, [DIGEST_SCHEDULE_FIELD]: next }))
    void setDoc(
      doc(firestore, 'users', uid),
      { [DIGEST_SCHEDULE_FIELD]: next },
      { merge: true },
    )
      .then(() => enqueueSnackbar('Send time saved', { variant: 'success' }))
      .catch((error) => {
        console.error(error)
        enqueueSnackbar('That change did not save. Try again.', { variant: 'error' })
      })
  }

  const toggleInsightDigest = (orgId: string) => {
    if (!uid) return
    const next = !insightDigestSubscribed(insightDigests, orgId)
    setInsightDigests({ ...insightDigests, [orgId]: next })
    void setDoc(
      doc(firestore, 'users', uid),
      { [INSIGHT_DIGESTS_FIELD]: { [orgId]: next } },
      { merge: true },
    ).catch(console.error)
  }

  /**
   * Send a test alert (AGL-650).
   *
   * Alert settings are otherwise unverifiable: you cannot tell whether the
   * chime is audible, whether the browser actually granted permission, or
   * what a desktop notification looks like on your OS, without waiting for
   * something real to happen.
   *
   * The chime always plays — previewing it is the point, and muting the
   * preview because sound is off would make the button do nothing in the
   * exact case where you want to hear it before switching it on.
   */
  const handleTestAlerts = useCallback(async () => {
    playNotificationChime(sound)
    let current = desktopNotificationPermission()
    if (current === 'default') current = await requestDesktopNotifications()
    setPermission(current)
    if (current === 'granted') {
      // force: the tab is focused by definition when you click Test, and
      // desktop alerts are otherwise hidden-tab-only.
      showDesktopNotification({
        title: `${PLATFORM_BRAND_NAME} notifications are on`,
        body: 'This is what a notification looks like.',
        tag: 'aglyn-test',
        force: true,
      })
      setAlertPrefs({ desktop: true })
    }
    enqueueSnackbar(
      current === 'granted'
        ? 'Played the chime and sent a test notification.'
        : current === 'denied'
          ? 'Chime played. Desktop notifications are blocked for this site — re-allow them in your browser settings.'
          : current === 'unsupported'
            ? "Chime played. This browser doesn't support desktop notifications."
            : 'Chime played. Desktop notifications were not granted.',
      { variant: current === 'granted' ? 'success' : 'info', persist: false },
    )
  }, [setAlertPrefs, enqueueSnackbar, sound])

  const handleDesktopToggle = useCallback(async () => {
    if (alertPrefs.desktop) {
      setAlertPrefs({ desktop: false })
      return
    }
    // The prompt only works from a user gesture, which is why this lives on
    // the toggle rather than firing on page load.
    let current = desktopNotificationPermission()
    if (current === 'default') current = await requestDesktopNotifications()
    setPermission(current)
    setAlertPrefs({ desktop: current === 'granted' })
  }, [alertPrefs.desktop, setAlertPrefs])

  /** The account layer's effective answer, mute map included. */
  const accountValue = (
    category: NotificationCategory,
    channel: NotificationChannel,
  ): boolean => {
    const own = notificationScopePref(
      settings,
      { kind: 'account' },
      category,
      channel,
    )
    if (typeof own === 'boolean') return own
    if (channel === 'console' && legacyPrefs[category] === false) return false
    return NOTIFICATION_CHANNEL_DEFAULTS[category][channel]
  }

  /**
   * What would actually happen for one type: its own answer if it has one,
   * otherwise its category's (AGL-3251).
   *
   * The same order `notificationChannelEnabled` resolves in at this layer —
   * type before category — so the switch a person sees and the decision the
   * fan-out makes cannot disagree.
   */
  const typeValue = (
    type: AglynNotificationType,
    channel: NotificationChannel,
  ): boolean => {
    const own = notificationAccountTypePref(settings, type, channel)
    if (typeof own === 'boolean') return own
    const category = notificationCategory(type)
    const categoryOwn = notificationScopePref(
      settings,
      { kind: 'account' },
      category,
      channel,
    )
    if (typeof categoryOwn === 'boolean') return categoryOwn
    if (channel === 'console' && legacyPrefs[category] === false) return false
    // A site's transactions email by default where their category does not.
    return notificationTypeChannelDefault(type, channel)
  }

  return (
    <Stack spacing={2}>
      <CardDisplay
        header={'What you are told about'}
        help={docsHelp('consoleTour', {
          anchor: '#notification-settings',
          excerpt:
            'Choose which notifications reach the console and which ' +
            'reach your inbox. Form submissions, bookings and orders are ' +
            'emailed until you switch them off; everything else is not.',
        })}
        contentGutterX
        contentGutterY
        contentBordered="all"
      >
        <NotificationCategoryTable
          categories={categories}
          channels={CHANNELS}
          categoryValue={accountValue}
          typeValue={typeValue}
          typePref={(type, channel) =>
            notificationAccountTypePref(settings, type, channel)
          }
          onCategoryChange={(category, channel, value) =>
            write({ kind: 'account' }, category, channel, value)
          }
          onTypeChange={writeType}
          onTypeReset={resetType}
        />
      </CardDisplay>

      <CardDisplay
        header={'One workspace or one site'}
        help={docsHelp('consoleTour', {
          anchor: '#workspace-and-site-overrides',
          excerpt:
            'Answer for one workspace or one site instead of your whole ' +
            'account. Inherit follows the level above it.',
        })}
        contentGutterX
        contentGutterY
        contentBordered="all"
      >
        <Stack spacing={1.5}>
          <Typography variant="caption" color="text.secondary">
            {'Everything below starts at Inherit, which means it follows ' +
              'the answers above. A site follows its workspace, and a ' +
              'workspace follows your account.'}
          </Typography>
          <TextField
            select
            size="small"
            label="Workspace or site"
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
            sx={{ maxWidth: 420 }}
          >
            {scopes.map((entry) => (
              <MenuItem key={scopeValue(entry)} value={scopeValue(entry)}>
                {entry.kind === 'account'
                  ? 'Your account (the answers above)'
                  : entry.label}
              </MenuItem>
            ))}
          </TextField>
          {scope.kind === 'account' ? (
            <Typography variant="caption" color="text.secondary">
              {overridden.orgIds.length || overridden.hostIds.length
                ? `You have changed ${
                    overridden.orgIds.length + overridden.hostIds.length
                  } of these. Pick one to see what it says.`
                : 'You have not changed any of these yet.'}
            </Typography>
          ) : (
            <NotificationScopeTable
              categories={scopeCategories}
              // Narrowed to a workspace or a site by the branch above — the
              // account scope is the card ABOVE this one.
              scopeLabel={scope.label}
              channels={CHANNELS}
              categoryPref={(category, channel) =>
                notificationScopePref(settings, scope, category, channel)
              }
              typePref={(type, channel) =>
                notificationScopeTypePref(settings, scope, type, channel)
              }
              onCategoryChange={(category, channel, value) =>
                write(scope, category, channel, value)
              }
              onTypeChange={(type, channel, value) =>
                writeScopeType(scope, type, channel, value)
              }
            />
          )}
        </Stack>
      </CardDisplay>

      <CardDisplay
        header={'Digests'}
        help={docsHelp('consoleTour', {
          anchor: '#daily-digests',
          excerpt:
            'The digests you can receive: what each one sends, and when.',
        })}
        contentGutterX
        contentGutterY
        contentBordered="all"
      >
        <Stack spacing={1.5}>
          <Stack spacing={1} data-testid="digest-schedule">
            <Typography variant="subtitle2" component="h3">
              {DIGEST_SCHEDULE_LABEL}
            </Typography>
            <Stack
              useFlexGap
              direction="row"
              spacing={1}
              sx={{ flexWrap: 'wrap', rowGap: 1, alignItems: 'center' }}
            >
              <TextField
                select
                size="small"
                label="Time"
                value={schedule.hour}
                onChange={(event) =>
                  saveSchedule({ hour: Number(event.target.value), timeZone: schedule.timeZone })
                }
                slotProps={{ htmlInput: { 'data-testid': 'digest-schedule-hour' } }}
                sx={{ minWidth: 140 }}
              >
                {DIGEST_SCHEDULE_HOURS.map((hour) => (
                  <MenuItem key={hour} value={hour}>
                    {digestHourLabel(hour)}
                  </MenuItem>
                ))}
              </TextField>
              <Autocomplete
                size="small"
                disableClearable
                options={timeZoneOptions}
                value={schedule.timeZone}
                getOptionLabel={(zone) => zone.replace(/_/g, ' ')}
                onChange={(_, zone) => {
                  if (zone) saveSchedule({ hour: schedule.hour, timeZone: zone })
                }}
                renderInput={(params) => (
                  <TextField {...params} label="Time zone" data-testid="digest-schedule-zone" />
                )}
                sx={{ minWidth: 260, flex: '1 1 260px', maxWidth: 360 }}
              />
            </Stack>
            <Typography variant="caption" color="text.secondary">
              {DIGEST_SCHEDULE_DESCRIPTION}
              {nextSend ? ` Next: ${nextSend}.` : ''}
            </Typography>
          </Stack>
          {NOTIFICATION_DIGESTS.map((digest) => (
            <Stack
              useFlexGap
              key={digest.key}
              direction="row"
              spacing={1}
              sx={{ flexWrap: 'wrap', rowGap: 1, alignItems: 'center' }}
            >
              <FormControlLabel
                control={
                  <Switch
                    size="small"
                    checked={digestEnabled(digestPrefs, digest.key)}
                    onChange={() => toggleDigest(digest.key)}
                  />
                }
                label={digest.label}
                slotProps={{ typography: { variant: 'caption' } }}
              />
              <Typography variant="caption" color="text.secondary">
                {digest.description}
              </Typography>
            </Stack>
          ))}
          {Object.keys(insightDigests).length ? (
            <Stack
              useFlexGap
              direction="row"
              spacing={1}
              sx={{ flexWrap: 'wrap', rowGap: 1, alignItems: 'center' }}
            >
              <Typography variant="caption" color="text.secondary">
                {'Weekly insights:'}
              </Typography>
              {Object.keys(insightDigests)
                .sort()
                .map((orgId) => (
                  <FormControlLabel
                    key={orgId}
                    control={
                      <Switch
                        size="small"
                        checked={insightDigestSubscribed(insightDigests, orgId)}
                        onChange={() => toggleInsightDigest(orgId)}
                      />
                    }
                    label={
                      (orgs ?? []).find((org) => org.$id === orgId)?.orgName ??
                      'A workspace you left'
                    }
                    slotProps={{ typography: { variant: 'caption' } }}
                  />
                ))}
              <Typography variant="caption" color="text.secondary">
                {'Each Monday: what your sites’ figures showed that week, ' +
                  'here and by email. Turned on from Ask about your numbers.'}
              </Typography>
            </Stack>
          ) : null}
        </Stack>
      </CardDisplay>

      <CardDisplay
        header={'Notification sound'}
        help={docsHelp('consoleTour', {
          anchor: '#notification-sound',
          excerpt:
            'The sound your notifications make, here and in the apps.',
        })}
        contentGutterX
        contentGutterY
        contentBordered="all"
      >
        <Stack
          useFlexGap
          direction="row"
          spacing={1}
          sx={{ flexWrap: 'wrap', rowGap: 1, alignItems: 'center' }}
        >
          <TextField
            select
            size="small"
            label="Sound"
            value={sound.id}
            onChange={(event) => {
              pickSound(event.target.value)
              // Picking is hearing: the new sound plays as it is chosen.
              playNotificationChime(notificationSound(event.target.value))
            }}
            sx={{ minWidth: 220 }}
          >
            {NOTIFICATION_SOUNDS.map((option) => (
              <MenuItem key={option.id} value={option.id}>
                {option.id === DEFAULT_NOTIFICATION_SOUND
                  ? `${option.label} (default)`
                  : option.label}
              </MenuItem>
            ))}
          </TextField>
          <Button
            size="small"
            variant="outlined"
            startIcon={<PlayArrowRoundedIcon />}
            onClick={() => playNotificationChime(sound)}
          >
            {'Play'}
          </Button>
          <Typography variant="caption" color="text.secondary">
            {`Your notifications make this sound here and in the ${PLATFORM_BRAND_NAME} ` +
              'apps on your phone, tablet and computer.'}
          </Typography>
        </Stack>
      </CardDisplay>

      <CardDisplay
        header={'Alerts on this device'}
        help={docsHelp('consoleTour', {
          anchor: '#alerts-on-this-device',
          excerpt:
            'The tab badge, the chime and desktop notifications are ' +
            'settings for this browser, not for your account.',
        })}
        contentGutterX
        contentGutterY
        contentBordered="all"
      >
        <Stack
          useFlexGap
          direction="row"
          spacing={1}
          sx={{ flexWrap: 'wrap', rowGap: 1, alignItems: 'center' }}
        >
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={alertPrefs.tabBadge}
                onChange={() =>
                  setAlertPrefs({ tabBadge: !alertPrefs.tabBadge })
                }
              />
            }
            label="Unread count in tab title"
            slotProps={{ typography: { variant: 'caption' } }}
          />
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={alertPrefs.sound}
                onChange={() => setAlertPrefs({ sound: !alertPrefs.sound })}
              />
            }
            label="Play sound"
            slotProps={{ typography: { variant: 'caption' } }}
          />
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={alertPrefs.desktop}
                disabled={
                  permission === 'unsupported' || permission === 'denied'
                }
                onChange={() => void handleDesktopToggle()}
              />
            }
            label="Desktop notifications"
            slotProps={{ typography: { variant: 'caption' } }}
          />
          <Button
            size="small"
            variant="outlined"
            onClick={() => void handleTestAlerts()}
          >
            {'Send test alert'}
          </Button>
          <Typography variant="caption" color="text.secondary">
            {permission === 'denied'
              ? 'Blocked for this site — re-allow notifications in your ' +
                'browser settings to switch this on.'
              : permission === 'unsupported'
                ? 'This browser does not support desktop notifications.'
                : 'These three are settings for this browser on this ' +
                  'device, not for your account.'}
          </Typography>
        </Stack>
      </CardDisplay>
    </Stack>
  )
}
ManageNotificationSettings.displayName = 'Page:ManageNotificationSettings'

export default ManageNotificationSettings
