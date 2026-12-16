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

import * as Aglyn from '@aglyn/aglyn'
import {
  buildRoute,
  type FormFieldDecl,
  formFieldsCanYieldAnEmail,
  formFieldsCaptureConsent,
  PageHeaderActions,
  PageHeaderRecord,
  listConsoleWidgets,
  pluginDocsHelp,
  Route,
} from '@aglyn/aglyn'
import { useConsoleWidgetSlot } from '@aglyn/aglyn/app-utils/console-widget-slot-context'
// The CRM's route builder by its leaf path, not the plugin barrel: the barrel
// is the entry point the tenant's loader imports to activate the plugin's
// site half, and a console page named there would ship to every published
// page. The same import the Inbox makes for the same reason.
import { pluginRecordFilteredHref } from '@aglyn/aglyn/plugin-manager/plugin-record-routes'
import { ICON_VARIANT_BESIGNER } from '@aglyn/shared-data-enums'
import {
  AppLink,
  CardDisplay,
  GridItems,
  MdiIcon,
  useConfirmationContext,
  useLoading,
} from '@aglyn/shared-ui-jsx'
import { ScrollTable } from '@aglyn/shared-ui-jsx/components/scroll-table.component'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import { Timestamp } from '@aglyn/shared-util-timestamp'
import {
  Alert,
  AlertTitle,
  Button,
  Chip,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material'
import {
  useConsoleHostRoute,
  useFirestore,
  useFirestoreCollection,
  useFirestoreDoc,
  useSiteContainerOptions,
  useHostVersionApi,
} from '@aglyn/tenant-feature-instance'
import ContainerPicker from '@aglyn/tenant-feature-instance/components/container-picker'
import { collection, deleteField, doc, limit, query, updateDoc } from 'firebase/firestore'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FORM_CONTACT_FIELDS_ZONE } from './form-zones'
import { FORMS_DOCUMENT_SEGMENT } from '../constants/bundle-common'
import FormDesignPreview from './form-design-preview.component'
import FormMetricsCard from './form-metrics-card.component'
import FormSubmissionsCard from './form-submissions-card.component'
import useFormPromoteApi from './use-form-promote-api'
import useFormStatsRecountApi from './use-form-stats-recount-api'

export interface FormDetailCardProps {
  hostId: string
  formId: string
  /**
   * The Forms surface's own absolute console path.
   *
   * Only the not-found branch links it. The trail carries the way back on a
   * form that exists, so a link beside the heading would be the breadcrumb
   * written twice; a form that does NOT exist has no heading of its own for
   * the trail to end on, and the reader needs somewhere to go.
   */
  basePath?: string
  /** Whether this viewer's role on the site may make a version live. */
  canPublish?: boolean
  /** False while the role is still being read; see the disabled reasons. */
  hostRoleLoaded?: boolean
}

/**
 * One form — the component detail surface, for a document that is also a
 * contract.
 *
 * The split this enforces is the reason it exists rather than sending a row
 * straight into the besigner. A form has two halves:
 *
 *  - the DESIGN, which is what an author draws, and which lives in the
 *    besigner reached from here;
 *  - the DECLARATION — where a submission is routed and which field carries
 *    marketing consent — which is edited here.
 *
 * They are edited apart because the declaration is what the design is then
 * checked AGAINST. `checkFormContract` compares the two at publish, so a
 * surface that let an author change both in one motion would let them satisfy
 * the check by moving whichever side happened to be easier — which is how a
 * form ends up with lead routing pointed at a field nobody fills in.
 *
 * ## Promotion lives here, not only in the besigner
 *
 * A component's version history offers Publish on any version: promotion is
 * how you go back, not only how you go forward, and an author restoring last
 * week's design should not have to open a canvas to do it.
 *
 * It rides `/api/forms/promote` rather than an `updateDoc` here, because
 * a form's promotion has to run `checkFormContract` on the tree it is about to
 * write and REFUSE. A check in this component would be advice a determined
 * client could skip; the route reads the stored version itself, so nothing
 * about the design crosses the wire inbound and there is no version of this
 * surface that can publish a design the check has not seen.
 */
export function FormDetailCard(props: FormDetailCardProps) {
  const { hostId, formId, basePath, canPublish, hostRoleLoaded } = props
  const firestore = useFirestore()
  const ContactFieldsZone = useConsoleWidgetSlot()
  // Read at render, after the shell has loaded its plugins.
  const hasContactFieldsWidget =
    listConsoleWidgets(FORM_CONTACT_FIELDS_ZONE.id).length > 0
  /**
   * The write a widget in the contact-fields zone asks for. The declaration
   * is one array on the form document, and the document is this plugin's, so
   * the page writes what the widget decided.
   */
  const saveFields = useCallback(
    async (fields: FormFieldDecl[]) => {
      await updateDoc(doc(firestore, 'hosts', hostId, 'forms', formId), {
        fields,
        updatedAt: Timestamp.now(),
      })
    },
    [firestore, hostId, formId],
  )
  const { orgSlug, subdomain: host } = useConsoleHostRoute(hostId)
  const createHostVersion = useHostVersionApi()
  const promoteForm = useFormPromoteApi()
  const recountFormStats = useFormStatsRecountApi()
  const router = useRouter()
  const { enqueueSnackbar } = useSnackbar()
  const { queueLoading } = useLoading()
  const { confirm } = useConfirmationContext()

  const { data: form, status } = useFirestoreDoc<any>(
    () => doc(firestore, 'hosts', hostId, 'forms', formId),
    [firestore, hostId, formId],
    { idField: '$id' },
  )
  // Three states, not two (AGL-706): loading and absent both arrive as
  // `undefined`, and an editable form over a mistyped id reads as data loss.
  const notFound = status !== 'loading' && !form

  /**
   * The published design, in BOTH stored forms (AGL-1151).
   *
   * The read above is converter-less, so `nodes` arrives exactly as stored —
   * msgpack for a design promoted since forms were compressed, a plain map
   * for everything older. Decoded once here because two surfaces below need
   * it and both fail silently on the raw value: `checkFormContract` reports
   * bogus violations against a tree it cannot walk, and the AGL-753 empty
   * guard passes on a `Bytes` because `Object.keys` counts the wrapper.
   */
  const formNodes = useMemo(
    () => Aglyn.decodeStoredNodes<Record<string, any>>(form?.nodes),
    [form?.nodes],
  )

  // No orderBy: the oldest version docs predate `createdAt`, and Firestore
  // drops documents missing the ordered field.
  const { data: versionDocs } = useFirestoreCollection<any>(
    () =>
      query(
        collection(firestore, 'hosts', hostId, 'forms', formId, 'versions'),
        limit(100),
      ),
    [firestore, hostId, formId],
    { idField: '$id' },
  )
  const versions = [...(versionDocs ?? [])].sort(
    (a: any, b: any) =>
      (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0),
  )
  const publishedVersionId = form?.versionId as string | undefined

  const [name, setName] = useState<string | null>(null)
  const [lead, setLead] = useState<boolean | null>(null)
  const [consentField, setConsentField] = useState<string | null>(null)
  const [optInOnSubmit, setOptInOnSubmit] = useState<boolean | null>(null)
  /** "This form asks for a quote" and "Email the person a confirmation" as edited (AGL-4098); null while the stored value stands. */
  const [asksForQuote, setAsksForQuote] = useState<boolean | null>(null)
  const [confirms, setConfirms] = useState<boolean | null>(null)
  /**
   * The campaigns picked on screen, or null while the stored value stands.
   *
   * Null and `[]` are different: null means "not touched", `[]` means "take
   * this form out of every campaign". Collapsing them would make clearing the
   * last campaign a no-op, which is the half of set-and-clear that is easy to
   * ship broken.
   */
  const [campaignIds, setCampaignIds] = useState<string[] | null>(null)
  const [opening, setOpening] = useState(false)
  const [promoting, setPromoting] = useState<string | null>(null)
  /**
   * What a REFUSED promotion said, kept on the surface rather than in a toast.
   *
   * A contract violation is a list of things to go and fix in the besigner,
   * and a snackbar is gone by the time the author has read the second one.
   * The besigner's own refusal persists for the same reason.
   */
  const [promoteRefusal, setPromoteRefusal] = useState<{
    message: string
    violations: Aglyn.FormContractViolation[]
  } | null>(null)

  /** The fields the PUBLISHED design draws, which is what a submission can carry. */
  const declaredFields: Aglyn.FormFieldDecl[] = useMemo(
    () => (Array.isArray(form?.fields) ? form.fields : []),
    [form],
  )

  const effectiveLead = lead ?? form?.routing?.lead === true
  const effectiveConsent = consentField ?? String(form?.consentFieldName ?? '')
  const effectiveOptInOnSubmit = optInOnSubmit ?? form?.optInOnSubmit === true
  const storedAsksForQuote = Aglyn.readFormRequest(form)?.kind === 'quote'
  const effectiveAsksForQuote = asksForQuote ?? storedAsksForQuote
  // A confirmation follows the request's default until it is set by hand.
  const storedConfirms = Aglyn.formSendsConfirmation(form)
  const effectiveConfirms =
    confirms ??
    (typeof form?.confirmationEmail === 'boolean'
      ? form.confirmationEmail
      : Aglyn.formSendsConfirmation({ request: effectiveAsksForQuote ? { kind: 'quote' } : null }))
  const hasFileField = declaredFields.some((field) => field.fieldType === 'file')
  /*
   * Whether lead routing COULD work on this design — the two preconditions
   * `checkFormContract` applies at publish, asked here so the switch says so
   * before it is flipped rather than after (AGL-2612). Consent is read as
   * it is being edited: picking a field below is what satisfies it.
   */
  const hasEmailField = formFieldsCanYieldAnEmail(declaredFields)
  const capturesConsent = formFieldsCaptureConsent(declaredFields, effectiveConsent)
  /*
   * Where this form's people are: the contacts list narrowed to this form,
   * asked of the plugin that keeps people (`null`, and no link, without one). Built from the resolved org slug and
   * subdomain the besigner link already waits on, so the link appears when
   * they land and never points at a half-built address.
   */
  const contactsHref =
    orgSlug && host
      ? pluginRecordFilteredHref('contact', { orgSlug, host }, 'form', formId)
      : null
  /*
   * WHICH CAMPAIGNS THIS FORM IS PART OF.
   *
   * The site's campaigns are read while this page is open because the field
   * is DISPLAYED here as well as edited here: the document stores ids, and a
   * page that drew them until a button was pressed would be showing a
   * merchant raw storage. Bounded at the ceiling the campaigns table itself
   * draws, so it can offer nothing that list does not.
   */
  const siteCampaigns = useSiteContainerOptions('campaign', hostId, { enabled: Boolean(form) })
  const storedCampaigns = useMemo(
    () => Aglyn.readContainerIds(form as Record<string, unknown>, 'campaign'),
    [form],
  )
  const effectiveCampaigns = campaignIds ?? storedCampaigns

  /**
   * What the published design would break, judged against the declaration as
   * it is being edited here.
   *
   * Shown here as well as at publish because the two halves are edited in
   * different places: turning lead routing on for a form whose design has no
   * email field is a break the author causes HERE, on a design they are not
   * looking at, and the besigner would not tell them until they next opened
   * it.
   */
  const violations = useMemo(
    () =>
      form
        ? Aglyn.checkFormContract({
            form: {
              routing: { ...(form.routing ?? {}), lead: effectiveLead },
              ...(effectiveConsent
                ? { consentFieldName: effectiveConsent }
                : {}),
            },
            formId,
            nodes: formNodes as never,
            formNodeId: findFormNodeId(formNodes as never),
          })
        : [],
    [form, formId, effectiveLead, effectiveConsent],
  )

  /**
   * WHICH CARD IS WRITING, or null.
   *
   * Each card saves what it shows and nothing else (AGL-3508). One handler
   * used to write the name, the campaigns, the lead switch and the consent
   * field together from a button in Details, so a routing change made in its
   * own card sat unsaved until somebody pressed Save somewhere else — and was
   * dropped without a word when they left instead.
   */
  const [saving, setSaving] = useState<FormDetailSection | null>(null)

  /**
   * Details: the name and the campaigns. Never `routing` or the consent
   * field, so saving a rename cannot also commit a half-made routing change.
   */
  const handleSaveDetails = useCallback(async () => {
    const dequeue = queueLoading()
    setSaving('details')
    try {
      await updateDoc(doc(firestore, 'hosts', hostId, 'forms', formId), {
        // A rename carries the keys the Forms list searches by (AGL-3330), or
        // the form would be findable only by the name it used to have.
        ...(name != null
          ? {
              displayName: name.trim(),
              ...Aglyn.formListFields({
                id: formId,
                displayName: name.trim(),
                slug: form?.slug,
              }),
            }
          : {}),
        // An empty selection is stored as an empty array rather than removing
        // the field: one shape for "in no campaign", which is what keeps this
        // writer and the campaign's own detach agreeing. `inCampaign` rides
        // with it, the boolean the list's "In a campaign" filter asks
        // (AGL-3330).
        ...(campaignIds != null ? Aglyn.formCampaignFields(campaignIds) : {}),
        updatedAt: Timestamp.now(),
      })
      setName(null)
      setCampaignIds(null)
      enqueueSnackbar('Details saved', { variant: 'success', persist: false })
    } catch (error) {
      console.error(error)
      enqueueSnackbar('An error has occurred', {
        variant: 'error',
        allowDuplicate: true,
      })
    } finally {
      setSaving(null)
      dequeue()
    }
  }, [
    firestore,
    hostId,
    formId,
    form,
    name,
    campaignIds,
    queueLoading,
    enqueueSnackbar,
  ])

  /**
   * CRM routing: the lead switch and the consent field, together, because
   * the contract judges them together — a lead surface with no opt-in field
   * is one of the breaks the warning in this card names.
   */
  const handleSaveRouting = useCallback(async () => {
    const dequeue = queueLoading()
    setSaving('routing')
    try {
      await updateDoc(doc(firestore, 'hosts', hostId, 'forms', formId), {
        ...(lead != null ? { routing: { ...(form?.routing ?? {}), lead } } : {}),
        ...(consentField != null
          ? { consentFieldName: consentField.trim() }
          : {}),
        ...(optInOnSubmit != null ? { optInOnSubmit } : {}),
        updatedAt: Timestamp.now(),
      })
      setLead(null)
      setConsentField(null)
      setOptInOnSubmit(null)
      enqueueSnackbar('CRM routing saved', { variant: 'success', persist: false })
      /*
       * A form that routes leads holds `0` of them until its first, and one
       * that does not holds none (AGL-3330). The counters are the server's
       * to write, so the switch asks for them to be recounted.
       */
      if (lead != null && lead !== (form?.routing?.lead === true)) {
        void recountFormStats({ hostId, formIds: [formId] })
      }
    } catch (error) {
      console.error(error)
      enqueueSnackbar('An error has occurred', {
        variant: 'error',
        allowDuplicate: true,
      })
    } finally {
      setSaving(null)
      dequeue()
    }
  }, [
    firestore,
    hostId,
    formId,
    form,
    lead,
    consentField,
    optInOnSubmit,
    queueLoading,
    enqueueSnackbar,
    recountFormStats,
  ])

  /**
   * What happens after someone sends the form (AGL-4098): whether it asks
   * for a quote, and whether the person is emailed a confirmation. Saved
   * together, as one card's two answers.
   */
  const handleSaveResponses = useCallback(async () => {
    const dequeue = queueLoading()
    setSaving('responses')
    try {
      await updateDoc(doc(firestore, 'hosts', hostId, 'forms', formId), {
        ...(asksForQuote != null ? { request: asksForQuote ? { kind: 'quote' } : null } : {}),
        ...(confirms != null ? { confirmationEmail: confirms } : {}),
        updatedAt: Timestamp.now(),
      })
      setAsksForQuote(null)
      setConfirms(null)
      enqueueSnackbar('Saved', { variant: 'success', persist: false })
    } catch (error) {
      console.error(error)
      enqueueSnackbar('An error has occurred', { variant: 'error', allowDuplicate: true })
    } finally {
      setSaving(null)
      dequeue()
    }
  }, [firestore, hostId, formId, asksForQuote, confirms, queueLoading, enqueueSnackbar])

  /*
   * Whether each card holds a change, measured against what is stored rather
   * than against "was touched": flipping the switch and flipping it back is
   * no change, and a Save that writes nothing should not be offered.
   */
  const detailsDirty =
    (name != null && name.trim() !== String(form?.displayName ?? '')) ||
    (campaignIds != null &&
      !Aglyn.containerMembershipUnchanged(storedCampaigns, campaignIds))
  const routingDirty =
    (lead != null && lead !== (form?.routing?.lead === true)) ||
    (consentField != null &&
      consentField.trim() !== String(form?.consentFieldName ?? '')) ||
    (optInOnSubmit != null && optInOnSubmit !== (form?.optInOnSubmit === true))
  const responsesDirty =
    (asksForQuote != null && asksForQuote !== storedAsksForQuote) ||
    (confirms != null && confirms !== storedConfirms)
  const dirty = detailsDirty || routingDirty || responsesDirty
  /**
   * Read from inside handlers that must not re-subscribe on every keystroke:
   * `beforeunload` and the besigner buttons need the CURRENT answer.
   */
  const dirtyRef = useRef(false)
  dirtyRef.current = dirty

  /**
   * The exits a router cannot mediate: reload, tab close, or a link out of
   * the console. Registered only while a card holds a change, so a clean page
   * never nags — the same guard a content entry's editor keeps. The App
   * Router has no navigation-blocking hook, so an in-console link is guarded
   * only where this surface makes the move itself (the besigner buttons,
   * below); everywhere else the enabled Save and Discard in each card's
   * header are what say a change is waiting.
   */
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  /**
   * Asked before this surface navigates away on its own — opening the
   * besigner — while a card holds a change. `confirm` resolves with no value
   * and REJECTS on cancel.
   */
  const confirmLeave = useCallback(async () => {
    if (!dirtyRef.current) return true
    return confirm({
      title: 'Discard unsaved changes?',
      description:
        'This form has changes that have not been saved yet. Opening the ' +
        'besigner now discards them.',
      confirmationText: 'Discard and open',
    })
      .then(() => true)
      .catch(() => false)
  }, [confirm])

  /**
   * Makes one version the version the live sites serve.
   *
   * The route decides, not this handler: it re-reads the stored version, runs
   * `checkFormContract` on the tree it is about to write, and answers 422 with
   * the violations when a publish would stop the submissions arriving. So the
   * only thing here is what to do with each answer — and a refusal is put on
   * the page rather than in a toast, because it is a list of things to fix.
   */
  const handlePromote = useCallback(
    (targetVersionId: string) => async () => {
      if (promoting) return
      setPromoting(targetVersionId)
      setPromoteRefusal(null)
      try {
        const result = await promoteForm({ hostId, formId, versionId: targetVersionId })
        if (!result.ok) {
          const message = result.message ?? 'Publish failed'
          setPromoteRefusal({
            message,
            violations: result.violations ?? [],
          })
          // `persist` because this is a refusal an author has to act on: an
          // auto-dismissed warning is how someone walks away believing the
          // form shipped.
          enqueueSnackbar(message, {
            variant: 'warning',
            allowDuplicate: true,
            persist: true,
          })
          return
        }
        enqueueSnackbar(
          'Published. The live sites now serve this version, and the form’s ' +
            'declared fields match it.',
          { variant: 'success', persist: false },
        )
      } catch (error) {
        console.error(error)
        enqueueSnackbar('Could not publish that version', {
          variant: 'error',
          allowDuplicate: true,
          persist: true,
        })
      } finally {
        setPromoting(null)
      }
    },
    [promoting, promoteForm, hostId, formId, enqueueSnackbar],
  )

  /**
   * Opens a version in the besigner, minting the first one when the form has
   * none.
   *
   * Forms adopted from a page carry a declared field list and a `nodes` map
   * seeded from the page they were adopted from — so the first version opens
   * on the form the site was ALREADY submitting rather than a blank canvas.
   */
  const handleOpen = useCallback(
    (targetVersionId?: string) => async () => {
      if (opening) return
      if (!(await confirmLeave())) return
      setOpening(true)
      try {
        let versionId = targetVersionId ?? publishedVersionId ?? versions[0]?.$id
        if (!versionId) {
          versionId = Aglyn.createResourceUid()
          // Rides /api/hosts/versions: rules deny the client create, and the
          // route allows a resource's FIRST version on every plan — which
          // this always is, since the form reached here with no `versionId`.
          await createHostVersion({
            hostId,
            kind: 'form',
            parentId: formId,
            id: versionId,
            data: {
              formId,
              hostId,
              displayName: 'Initial version',
              // Emptiness, not just absence: a form that holds no `nodes` and
              // `??` would pass an empty map straight through to a version
              // that opens uneditable (AGL-753). Measured on the DECODED
              // tree — `Object.keys` over a stored `Bytes` is non-empty, so
              // the raw value passes this guard and mints exactly the
              // uneditable version it exists to stop (AGL-1151).
              nodes: Object.keys(formNodes ?? {}).length
                ? formNodes
                : {
                    [Aglyn.CANVAS_ROOT_ELEMENT_ID]: {
                      $id: Aglyn.CANVAS_ROOT_ELEMENT_ID,
                      componentId: 'div',
                      nodes: [],
                    },
                  },
              ...(form?.rootId ? { rootId: form.rootId } : {}),
            },
          })
          await updateDoc(doc(firestore, 'hosts', hostId, 'forms', formId), {
            versionId,
            updatedAt: Timestamp.now(),
            // A new site's sample form (AGL-4285) opened to design is the
            // owner's from here: placed on a page, it takes submissions.
            ...(form?.['sample'] === true ? { sample: deleteField() } : {}),
          })
        }
        // The editor's URL needs the resolved org slug and subdomain, which
        // `useConsoleHostRoute` reads. Until they land the button below is
        // disabled, so this branch cannot be reached without them.
        if (orgSlug && host) {
          router.push(
            buildRoute(Route.PLUGIN_DOCUMENT_BESIGNER, {
              orgSlug,
              host,
              documentSegment: FORMS_DOCUMENT_SEGMENT,
              docId: formId,
              versionId,
            }),
          )
        }
      } catch (error) {
        console.error(error)
        enqueueSnackbar('Could not open the besigner', {
          variant: 'error',
          allowDuplicate: true,
        })
        setOpening(false)
      }
    },
    [
      opening,
      confirmLeave,
      createHostVersion,
      publishedVersionId,
      versions,
      firestore,
      hostId,
      formId,
      form,
      router,
      orgSlug,
      host,
      enqueueSnackbar,
    ],
  )

  // Named before it is used on every row, so a role denial reads as a reason
  // rather than as a control that does nothing.
  const publishBlock = hostRoleLoaded
    ? 'Your role on this site can edit content but not publish it'
    : 'Checking what your role can do…'

  if (notFound) {
    return (
      <CardDisplay
        header="Form not found"
        help={pluginDocsHelp('forms', { anchor: '#one-forms-own-page' })}
        contentGutterX
        contentGutterY
      >
        <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
          <Alert severity="info">
            {`No form on this site has the id ${formId}. It may have been deleted, or the link may be from another site.`}
          </Alert>
          {basePath ? <AppLink href={basePath}>{'Back to forms'}</AppLink> : null}
        </Stack>
      </CardDisplay>
    )
  }

  /* The cards, named so the page chrome above them is a plain list of
     what this surface publishes upward. */
  const cards = (
    <GridItems
      spacing={3}
      items={[
        {
          size: { xs: 12, lg: 5 },
          children: (
            <CardDisplay
              header="Details"
              help={pluginDocsHelp('forms', { anchor: '#form-details' })}
              HeaderProps={{
                action: (
                  <FormDetailCardActions
                    section="details"
                    dirty={detailsDirty}
                    saving={saving}
                    onDiscard={() => {
                      setName(null)
                      setCampaignIds(null)
                    }}
                    onSave={handleSaveDetails}
                  />
                ),
              }}
              contentGutterX
              contentGutterY
            >
              <Stack spacing={2}>
                <TextField
                  label="Display name"
                  size="small"
                  value={name ?? form?.displayName ?? ''}
                  onChange={(event) => setName(event.target.value)}
                  fullWidth
                />
                <Typography variant="caption" color="text.secondary">
                  {`ID ${formId} — every submission is filed under this, so it never changes`}
                </Typography>
                {/*
                  A FORM IS PART OF A CAMPAIGN, and may be part of several.
                  The same signup form is placed by one push and re-placed by
                  the next, so this is a multi-select — a single value would
                  make filing it under this quarter's campaign silently
                  un-file it from last quarter's.

                  It is an assignment and nothing else: it does not decide who
                  a campaign mails, and it does not credit a submission to
                  one. Attribution is recorded from the link a visitor
                  followed, on its own evidence, and it goes on saying what it
                  says whatever is picked here.
                */}
                <ContainerPicker
                  kind="campaign"
                  options={siteCampaigns.options}
                  value={effectiveCampaigns}
                  onChange={setCampaignIds}
                  helperText="The campaigns this form is part of. It does not change who a campaign mails."
                  empty={siteCampaigns.ready && !siteCampaigns.options.length}
                />
              </Stack>
            </CardDisplay>
          ),
        },
        {
          size: { xs: 12, lg: 7 },
          children: (
            <CardDisplay
              header="CRM routing"
              help={pluginDocsHelp('forms', { anchor: '#form-crm-routing' })}
              HeaderProps={{
                action: (
                  <FormDetailCardActions
                    section="routing"
                    dirty={routingDirty}
                    saving={saving}
                    onDiscard={() => {
                      setLead(null)
                      setConsentField(null)
                      setOptInOnSubmit(null)
                    }}
                    onSave={handleSaveRouting}
                  />
                ),
              }}
              contentGutterX
              contentGutterY
            >
              <Stack spacing={2}>
                {/*
                  THE PART THAT IS NOT A SWITCH (AGL-2612). Every capture
                  lands in Contacts whatever is set below; the switch decides
                  only whether a LEAD is filed beside the contact. Said
                  first, because the switch on its own read as the only way
                  a submission reached the CRM.
                */}
                <Typography variant="body2">
                  {'Every submission with an email address updates the person ' +
                    `in Contacts at stage ${effectiveOptInOnSubmit ? 'Subscriber' : 'Lead'} — a new contact when the ` +
                    'address is new, an interaction on their timeline when it ' +
                    'is not. A customer stays a customer.'}
                </Typography>
                <Stack spacing={0.5}>
                  <FormControlLabel
                    control={
                      <Switch
                        checked={effectiveLead}
                        onChange={(event) => setLead(event.target.checked)}
                      />
                    }
                    label="Also create a lead from the address someone gives this form"
                  />
                  <Typography variant="caption" color="text.secondary">
                    {!hasEmailField
                      ? 'Needs an email field in the published design — a ' +
                        'submission without an address cannot key a lead, and ' +
                        'publishing with this on would be refused until one exists.'
                      : !capturesConsent
                        ? 'Needs a marketing consent field — a lead nobody opted ' +
                          'in with is one the team cannot email, and publishing ' +
                          'with this on would be refused until the field below ' +
                          'names one.'
                        : 'Files a lead in CRM → Leads for the sales team to work, ' +
                          'carrying the opt-in the consent field records.'}
                  </Typography>
                </Stack>
                <TextField
                  select
                  label="Marketing consent field"
                  size="small"
                  value={effectiveConsent}
                  onChange={(event) => setConsentField(event.target.value)}
                  fullWidth
                  helperText={
                    effectiveOptInOnSubmit
                      ? 'Not needed on a sign-up form: submitting it is the opt-in.'
                      : 'The one field that IS the opt-in. Submitting a form is never itself consent, unless it is a sign-up form.'
                  }
                >
                  <MenuItem value="">
                    {'None — this form collects no opt-in'}
                  </MenuItem>
                  {declaredFields.map((field) => (
                    <MenuItem key={field.fieldName} value={field.fieldName}>
                      {field.label
                        ? `${field.label} (${field.fieldName})`
                        : field.fieldName}
                    </MenuItem>
                  ))}
                </TextField>
                <Stack spacing={0.5}>
                  <FormControlLabel
                    control={
                      <Switch
                        checked={effectiveOptInOnSubmit}
                        onChange={(event) =>
                          setOptInOnSubmit(event.target.checked)
                        }
                      />
                    }
                    label="This is a sign-up form: submitting it subscribes the person"
                  />
                  <Typography variant="caption" color="text.secondary">
                    {'For a form whose only purpose is subscribing, like a ' +
                      'newsletter sign-up. Every submission records marketing ' +
                      'consent and makes the person at least a subscriber, so ' +
                      'the form should say plainly what they are signing up for.'}
                  </Typography>
                </Stack>
                {violations.length ? (
                  <Alert severity="warning">
                    <AlertTitle>{'This form would stop collecting'}</AlertTitle>
                    <Stack component="ul" sx={{ pl: 2, m: 0 }}>
                      {violations.map((violation) => (
                        <Typography
                          component="li"
                          variant="body2"
                          key={`${violation.code}:${violation.nodeId ?? violation.fieldName ?? ''}`}
                        >
                          {violation.message}
                        </Typography>
                      ))}
                    </Stack>
                  </Alert>
                ) : null}
                {/*
                  The people this form captured, on the list that holds them.
                  Withheld until the site's address resolves, for the reason
                  the besigner button is.
                */}
                {contactsHref ? (
                  <Typography variant="body2">
                    <AppLink href={contactsHref}>
                      {'See the contacts this form captured in the CRM'}
                    </AppLink>
                  </Typography>
                ) : null}
              </Stack>
            </CardDisplay>
          ),
        },
        {
          size: { xs: 12, lg: 7 },
          children: (
            <CardDisplay
              header="After someone sends it"
              help={pluginDocsHelp('forms', { anchor: '#after-someone-sends-it' })}
              HeaderProps={{
                action: (
                  <FormDetailCardActions
                    section="responses"
                    dirty={responsesDirty}
                    saving={saving}
                    onDiscard={() => {
                      setAsksForQuote(null)
                      setConfirms(null)
                    }}
                    onSave={handleSaveResponses}
                  />
                ),
              }}
              contentGutterX
              contentGutterY
            >
              <Stack spacing={2}>
                <Stack spacing={0.5}>
                  <FormControlLabel
                    control={
                      <Switch
                        checked={effectiveAsksForQuote}
                        onChange={(event) => setAsksForQuote(event.target.checked)}
                      />
                    }
                    label="This form asks for a quote"
                  />
                  <Typography variant="caption" color="text.secondary">
                    {'Each submission arrives in the Inbox marked as a quote request, with any files ' +
                      'attached, and you can start a quote from it in one step. The person is added to ' +
                      'Contacts as with any form.' +
                      (hasFileField ? '' : ' Add a File upload field in the design to take logos or artwork.')}
                  </Typography>
                </Stack>
                <Stack spacing={0.5}>
                  <FormControlLabel
                    control={
                      <Switch checked={effectiveConfirms} onChange={(event) => setConfirms(event.target.checked)} />
                    }
                    label="Email the person a confirmation"
                  />
                  <Typography variant="caption" color="text.secondary">
                    {hasEmailField
                      ? 'Sends the address they give a copy of what they sent, the names of their files and ' +
                        'what happens next, in your site’s email style (Emails → Form confirmation). Replies ' +
                        'come to your site’s contact email, and a quote you send them later arrives in the ' +
                        'same conversation.'
                      : 'Needs an email field in the published design: without an address there is no one to send it to.'}
                  </Typography>
                </Stack>
              </Stack>
            </CardDisplay>
          ),
        },
        // Where each field saves on the person: another plugin's card, in a
        // zone this page hosts. No item at all where nothing fills it, so the
        // grid keeps no empty cell.
        ...(ContactFieldsZone && hasContactFieldsWidget
          ? [
              {
                size: { xs: 12 },
                children: (
                  <ContactFieldsZone
                    slot={FORM_CONTACT_FIELDS_ZONE.id}
                    hostId={hostId}
                    formId={formId}
                    fields={declaredFields}
                    loading={status === 'loading'}
                    saveFields={saveFields}
                  />
                ),
              },
            ]
          : []),
        {
          size: { xs: 12, lg: 5 },
          children: (
            <FormMetricsCard
              stats={form?.stats}
              fields={declaredFields}
              leadRouting={effectiveLead}
              loading={status === 'loading'}
            />
          ),
        },
        {
          size: { xs: 12, lg: 7 },
          children: (
            <CardDisplay
              header="Versions"
              help={pluginDocsHelp('forms', { anchor: '#form-versions' })}
              contentGutterX
              contentGutterY
            >
              <Stack spacing={2}>
                {promoteRefusal ? (
                  <Alert
                    severity="warning"
                    onClose={() => setPromoteRefusal(null)}
                  >
                    <AlertTitle>{promoteRefusal.message}</AlertTitle>
                    {promoteRefusal.violations.length ? (
                      <Stack component="ul" sx={{ pl: 2, m: 0 }}>
                        {promoteRefusal.violations.map((violation) => (
                          <Typography
                            component="li"
                            variant="body2"
                            key={`${violation.code}:${violation.nodeId ?? violation.fieldName ?? ''}`}
                          >
                            {violation.message}
                          </Typography>
                        ))}
                      </Stack>
                    ) : null}
                  </Alert>
                ) : null}
                {versions.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    {'No versions yet — opening the besigner creates the first one.'}
                  </Typography>
                ) : (
                  <ScrollTable size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>{'Version'}</TableCell>
                        <TableCell>{'Created'}</TableCell>
                        <TableCell>{'Updated'}</TableCell>
                        <TableCell align="right">{'Actions'}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {versions.map((version: any) => (
                        <TableRow key={version.$id} hover>
                          <TableCell>
                            <Stack
                              direction="row"
                              spacing={1}
                              sx={{ alignItems: 'center' }}
                            >
                              <Typography variant="body2">
                                {version.displayName ?? version.$id}
                              </Typography>
                              {version.$id === publishedVersionId ? (
                                <Chip
                                  label="Current"
                                  color="success"
                                  size="small"
                                />
                              ) : null}
                            </Stack>
                          </TableCell>
                          <TableCell>
                            {version.createdAt?.toDate?.().toLocaleString() ??
                              '--'}
                          </TableCell>
                          <TableCell>
                            {version.updatedAt?.toDate?.().toLocaleString() ??
                              '--'}
                          </TableCell>
                          <TableCell align="right">
                            <Stack
                              direction="row"
                              spacing={1}
                              sx={{ justifyContent: 'flex-end' }}
                            >
                              <Button
                                size="small"
                                disabled={opening || !orgSlug || !host}
                                onClick={handleOpen(version.$id)}
                              >
                                {'Open'}
                              </Button>
                              {/*
                                The version the sites already serve has nothing
                                to promote to, so the control is disabled
                                rather than absent — an absent control and an
                                inapplicable one look identical, and only one
                                of them is honest.
                              */}
                              <Button
                                size="small"
                                variant="outlined"
                                title={canPublish ? undefined : publishBlock}
                                disabled={
                                  !canPublish ||
                                  promoting !== null ||
                                  version.$id === publishedVersionId
                                }
                                onClick={handlePromote(version.$id)}
                              >
                                {promoting === version.$id
                                  ? 'Publishing…'
                                  : version.$id === publishedVersionId
                                    ? 'Published'
                                    : 'Publish'}
                              </Button>
                            </Stack>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </ScrollTable>
                )}
              </Stack>
            </CardDisplay>
          ),
        },
        {
          /*
            THE MESSAGES THEMSELVES, under the numbers that describe them.
            Full width because it is a table of people and what they wrote,
            and it sits below the metrics because those are read at a glance
            and this is read a row at a time.
           */
          size: { xs: 12 },
          children: (
            <FormSubmissionsCard
              hostId={hostId}
              formId={formId}
              formName={form?.displayName}
            />
          ),
        },
        {
          // Full width: the frame is a document, and a document in a
          // five-column card is a column of one-word lines.
          size: { xs: 12 },
          children: (
            <CardDisplay
              header="What a submission will carry"
              help={pluginDocsHelp('forms', {
                anchor: '#field-types',
                excerpt:
                  'Each field arrives under its own name. Two fields ' +
                  'sharing one name arrive as a single answer.',
              })}
              contentGutterX
              contentGutterY
            >
              <FormDesignPreview
                formId={formId}
                nodes={form?.nodes}
                consentFieldName={
                  effectiveConsent ? effectiveConsent : undefined
                }
                loading={status === 'loading'}
              />
            </CardDisplay>
          ),
        },
      ]}
    />
  )

  return (
    <>
      {/*
        The page chrome this surface cannot set for itself. The console shell
        owns the layout and builds its heading from the Forms nav item, so
        without these the page about one form is headed `Forms` and its trail
        stops on the list — the same on every row of it.
      */}
      <PageHeaderRecord
        title={form ? form.displayName || formId : undefined}
      />
      {/*
        The besigner is what this surface exists to reach, so it leads — in
        the PAGE header, which is where an action belongs on a surface with
        no section rail beneath it. Withheld when there is no form: it would
        mint a version document under an id that has none (AGL-706).
      */}
      <PageHeaderActions>
        <Button
          size="small"
          variant="contained"
          disabled={opening || !orgSlug || !host}
          title={
            orgSlug && host ? undefined : 'Resolving this site’s address…'
          }
          onClick={handleOpen()}
          startIcon={
            <MdiIcon color="inherit" path={ICON_VARIANT_BESIGNER.path} />
          }
        >
          {opening ? 'Opening…' : 'Edit in besigner'}
        </Button>
      </PageHeaderActions>
      {cards}
    </>
  )
}
FormDetailCard.displayName = 'FormDetailCard'

/** The cards on this page that hold an edit of their own. */
type FormDetailSection = 'details' | 'routing' | 'responses'

/**
 * One card's Discard and Save, in that card's header (AGL-3508).
 *
 * Each is disabled until its card holds a change, and both while either card
 * is writing: the two saves touch one document, and a second write landing
 * mid-flight would be judged against a form the first is still changing.
 */
function FormDetailCardActions(props: {
  section: FormDetailSection
  dirty: boolean
  saving: FormDetailSection | null
  onDiscard(): void
  onSave(): void
}) {
  const { section, dirty, saving, onDiscard, onSave } = props
  return (
    <Stack direction="row" spacing={1}>
      <Button
        size="small"
        variant="text"
        disabled={!dirty || saving !== null}
        onClick={onDiscard}
      >
        {'Discard changes'}
      </Button>
      <Button
        size="small"
        variant="contained"
        color="primary"
        disabled={!dirty || saving !== null}
        onClick={() => void onSave()}
      >
        {saving === section ? 'Saving…' : 'Save'}
      </Button>
    </Stack>
  )
}

/**
 * The `form` node inside a published design.
 *
 * A form document's tree holds exactly one, because the document IS that
 * form — but the tree is a flat map with a synthetic root, so the node has to
 * be found rather than assumed to be the root itself.
 */
function findFormNodeId(
  nodes: Record<string, { componentId?: string }> | undefined,
): string | undefined {
  return Object.keys(nodes ?? {}).find(
    (id) => nodes?.[id]?.componentId === 'form',
  )
}

export default FormDetailCard
