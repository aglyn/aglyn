/**
 * @license
 * Copyright 2026 Aglyn LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Phone for the native apps' seeded stack (AGL-4305): the release flag and the
 * add-on's feature on, one business number, an approved texting registration,
 * the settings with two saved replies, three conversations (one archived, one
 * opted out) and a call log with a voicemail, in the shapes the phone service
 * writes (libs/plugins/phone/src/lib/model/phone.types.ts).
 *
 * Every number is in the 555-01xx range, which is set aside for fiction, and
 * every Twilio id is made up: nothing here reaches a carrier, and the local
 * console has no Twilio credentials, so Setup says Phone is not set up on
 * this server and a search, a purchase, a text or a call is refused there.
 */

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const OURS = '+15125550100'
const NUMBER_ID = 'seed-phone-number'
const SUBACCOUNT = 'ACseed000000000000000000000000000'

export async function seedPhone({ put, uid, orgId, hostId, now: date }) {
  const now = date.getTime()
  await put(
    `orgs/${orgId}`,
    {
      releaseFlags: { release_phone: true },
      entitlements: { features: { phone: true } },
    },
    {
      merge: true,
      fields: ['releaseFlags.release_phone', 'entitlements.features.phone'],
    },
  )
  await put(`orgs/${orgId}/phoneAccount/current`, {
    subaccountSid: SUBACCOUNT,
    friendlyName: 'Juniper Street Co.',
    createdAtMs: now - 40 * DAY,
    createdByUid: uid,
  })
  await put(`orgs/${orgId}/phoneNumbers/${NUMBER_ID}`, {
    id: NUMBER_ID,
    e164: OURS,
    kind: 'local',
    twilioSid: 'PNseed00000000000000000000000000',
    status: 'active',
    hostId,
    label: 'Front desk',
    locality: 'Austin',
    region: 'TX',
    createdAtMs: now - 40 * DAY,
    createdByUid: uid,
    releasedAtMs: null,
  })
  await put(`phoneNumberIndex/${OURS}`, {
    orgId,
    numberId: NUMBER_ID,
    subaccountSid: SUBACCOUNT,
  })
  await put(`phoneSubaccountIndex/${SUBACCOUNT}`, { orgId })
  await put(`orgs/${orgId}/phoneCompliance/current`, {
    form: {
      kind: 'a2p10dlc',
      legalBusinessName: 'Juniper Street Co. LLC',
      ein: '12-3456789',
      businessType: 'llc',
      website: 'https://juniperstreet.example',
      street: '100 Main St',
      city: 'Austin',
      region: 'TX',
      postalCode: '78701',
      country: 'US',
      contactFirstName: 'Hannah',
      contactLastName: 'Reyes',
      contactEmail: 'hannah@juniperstreet.example',
      contactPhone: '+15125550123',
      useCaseDescription:
        'Order updates and answers to customers who text the shop first.',
      sampleMessages: [
        'Hi Maya, your order is ready for pickup at Juniper Street. Reply STOP to opt out.',
        'Thanks for texting Juniper Street! We are open 9 to 6 today.',
      ],
      optInDescription:
        'Customers text our number first, or tick the texts box at checkout.',
      monthlyVolume: 300,
    },
    status: 'approved',
    brandSid: 'BNseed00000000000000000000000000',
    campaignSid: 'CMseed00000000000000000000000000',
    rejectionReason: null,
    submittedAtMs: now - 35 * DAY,
    updatedAtMs: now - 30 * DAY,
  })
  const weekday = (day) => ({ day, openMinute: 9 * 60, closeMinute: 18 * 60 })
  await put(`orgs/${orgId}/phoneSettings/current`, {
    timeZone: 'America/Chicago',
    hours: [1, 2, 3, 4, 5]
      .map(weekday)
      .concat([{ day: 6, openMinute: 10 * 60, closeMinute: 14 * 60 }]),
    ringDuringHours: 'cells',
    forwardTo: ['+15125550142'],
    ringSeconds: 25,
    voicemailGreeting:
      'You have reached Juniper Street Co. Leave a message and we will call you back today.',
    closedGreeting:
      'Juniper Street Co. is closed right now. Leave a message and we will call you back when we open.',
    voicemailTranscription: true,
    missedCallText:
      'Sorry we missed your call! Text us here and we will get right back to you.',
    templates: [
      {
        id: 'seed-reply-ready',
        label: 'Order ready',
        body: 'Hi! Your order from {businessName} is ready for pickup.',
      },
      {
        id: 'seed-reply-hours',
        label: 'Hours',
        body: 'We are open 9 to 6 on weekdays. See you soon! {siteLink}',
      },
    ],
    memberCells: { [uid]: '+15125550142' },
    updatedAtMs: now - 3 * DAY,
  })

  const threads = [
    {
      id: 'seed-thread-maya',
      theirs: '+15125550111',
      contact: { kind: 'contact', id: 'seed-contact-maya', name: 'Maya Lopez' },
      unread: 2,
      messages: [
        {
          direction: 'inbound',
          body: 'Hi! Is the blue ceramic planter still in stock?',
          ago: 26 * HOUR,
          status: 'received',
        },
        {
          direction: 'outbound',
          body: 'It is! We have two left. Want us to hold one for you?',
          ago: 25 * HOUR,
          status: 'delivered',
          byName: 'Hannah Reyes',
        },
        {
          direction: 'inbound',
          body: 'Yes please, I can come by Saturday morning.',
          ago: 40 * MINUTE,
          status: 'received',
        },
        {
          direction: 'inbound',
          body: 'Do you open at 10 on Saturdays?',
          ago: 38 * MINUTE,
          status: 'received',
        },
      ],
    },
    {
      id: 'seed-thread-dev',
      theirs: '+15125550133',
      contact: null,
      unread: 0,
      messages: [
        {
          direction: 'inbound',
          body: 'Do you deliver to Round Rock?',
          ago: 3 * DAY,
          status: 'received',
        },
        {
          direction: 'outbound',
          body: 'We do, on Tuesdays and Fridays. Delivery is free over $75.',
          ago: 3 * DAY - 20 * MINUTE,
          status: 'undelivered',
          byName: 'Hannah Reyes',
        },
        {
          direction: 'inbound',
          body: 'STOP',
          ago: 2 * DAY,
          status: 'received',
        },
      ],
      optedOut: true,
    },
    {
      id: 'seed-thread-sam',
      theirs: '+15125550155',
      contact: { kind: 'lead', id: 'seed-lead-sam', name: 'Sam Patel' },
      unread: 0,
      archived: true,
      messages: [
        {
          direction: 'inbound',
          body: 'Thanks for the quick help today!',
          ago: 9 * DAY,
          status: 'received',
        },
        {
          direction: 'outbound',
          body: 'Anytime, Sam. Enjoy the new shelves!',
          ago: 9 * DAY - 5 * MINUTE,
          status: 'delivered',
          byName: 'Hannah Reyes',
        },
      ],
    },
  ]
  for (const thread of threads) {
    const last = thread.messages[thread.messages.length - 1]
    await put(`orgs/${orgId}/phoneThreads/${thread.id}`, {
      id: thread.id,
      numberId: NUMBER_ID,
      ours: OURS,
      theirs: thread.theirs,
      contact: thread.contact,
      lastMessageAtMs: now - last.ago,
      lastMessagePreview: last.body,
      lastDirection: last.direction,
      unread: thread.unread,
      optedOut: thread.optedOut === true,
      archived: thread.archived === true,
    })
    for (const [index, message] of thread.messages.entries()) {
      const id = `${thread.id}-m${index + 1}`
      await put(`orgs/${orgId}/phoneThreads/${thread.id}/messages/${id}`, {
        id,
        threadId: thread.id,
        direction: message.direction,
        body: message.body,
        status: message.status,
        segments: 1,
        twilioSid: `SMseed${thread.id.slice(-4)}${index}`,
        atMs: now - message.ago,
        byUid: message.direction === 'outbound' ? uid : null,
        byName: message.byName ?? null,
        error:
          message.status === 'undelivered'
            ? 'The carrier did not deliver the text.'
            : null,
      })
    }
  }

  const calls = [
    {
      id: 'seed-call-voicemail',
      direction: 'inbound',
      theirs: '+15125550111',
      status: 'voicemail',
      ago: 2 * HOUR,
      durationSec: 34,
      contact: threads[0].contact,
      voicemail: {
        recordingSid: 'REseed00000000000000000000000000',
        durationSec: 21,
        transcript:
          'Hi, this is Maya. Calling to check the planter is on hold for Saturday. Thanks!',
        transcriptStatus: 'completed',
      },
    },
    {
      id: 'seed-call-answered',
      direction: 'inbound',
      theirs: '+15125550133',
      status: 'completed',
      ago: 5 * HOUR,
      durationSec: 182,
      answeredBy: '+15125550142',
    },
    {
      id: 'seed-call-missed',
      direction: 'inbound',
      theirs: '+15125550177',
      status: 'missed',
      ago: 27 * HOUR,
      durationSec: 0,
    },
    {
      id: 'seed-call-out',
      direction: 'outbound',
      theirs: '+15125550155',
      status: 'completed',
      ago: 4 * DAY,
      durationSec: 96,
      byUid: uid,
      contact: threads[2].contact,
    },
  ]
  for (const call of calls) {
    await put(`orgs/${orgId}/phoneCalls/${call.id}`, {
      id: call.id,
      numberId: NUMBER_ID,
      direction: call.direction,
      ours: OURS,
      theirs: call.theirs,
      twilioSid: `CAseed${call.id.slice(-6)}`,
      status: call.status,
      startedAtMs: now - call.ago,
      endedAtMs: now - call.ago + (call.durationSec ?? 0) * 1000,
      durationSec: call.durationSec ?? null,
      answeredBy: call.answeredBy ?? null,
      contact: call.contact ?? null,
      voicemail: call.voicemail ?? null,
      byUid: call.byUid ?? null,
    })
  }
}
