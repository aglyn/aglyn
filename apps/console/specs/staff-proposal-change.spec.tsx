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

/**
 * Staff change a standing proposal in place (AGL-4278).
 *
 * Withdrawing and proposing again emails the owner a second time, and the
 * Ask to upgrade dialog opens on the event default, not on what was sent.
 * "Change proposal" opens on the stored proposal and posts `revise`, the
 * action that mails nobody.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const mockFetch = jest.fn()
const mockSnackbar = jest.fn()
jest.mock('@aglyn/shared-util-http/authorized-token', () => ({
  __esModule: true,
  authorizedFetch: (...args: unknown[]) => mockFetch(...args),
}))
jest.mock('@aglyn/shared-ui-snackstack', () => ({
  __esModule: true,
  useSnackbar: () => ({ enqueueSnackbar: mockSnackbar }),
}))
jest.mock('@aglyn/tenant-feature-instance', () => ({ useUser: () => ({ data: null }) }))
jest.mock('../components/site-care/site-care-api', () => ({
  __esModule: true,
  useSiteCareCall: () => async () => ({ projects: [] }),
}))

import { bundleDraftFromProposal } from '../components/staff-bundle-fields.component'
import StaffOrgUpgradeProposal from '../components/staff-org-upgrade-proposal.component'

const STANDING = {
  plan: 'pro',
  interval: 'year',
  note: 'No need to pay yet.',
  buildFee: { amountCents: 50000, label: 'Online store build' },
  proposedBy: 'staff-1',
  proposedAt: 1_700_000_000_000,
}

beforeEach(() => {
  jest.clearAllMocks()
  mockFetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, emailed: false }) })
})

describe('AGL-4278 · changing a standing proposal', () => {
  it('opens on the proposal as stored, not on the event default', () => {
    expect(bundleDraftFromProposal(STANDING as never)).toEqual({
      plan: 'pro',
      addons: {},
      interval: 'year',
      coupon: '',
      buildFee: { amount: '500', label: 'Online store build' },
    })
    expect(
      bundleDraftFromProposal({ plan: 'starter', addons: { siteCare: 1 }, coupon: 'BOOTH25' }),
    ).toEqual({ plan: 'starter', addons: { siteCare: 1 }, interval: 'year', coupon: 'BOOTH25' })
  })

  it('adds Site Care and saves with the action that sends no email', async () => {
    const onChanged = jest.fn()
    render(
      <StaffOrgUpgradeProposal orgId="org-1" org={{ upgradeProposal: STANDING } as never} onChanged={onChanged} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Change proposal' }))
    expect(screen.getByText(/No email is sent unless you turn it on below/)).toBeTruthy()
    expect((screen.getByLabelText('Note to the owner (optional)') as HTMLTextAreaElement).value).toBe(
      'No need to pay yet.',
    )
    const siteCare = screen.getByLabelText(/Site Care/) as HTMLInputElement
    expect(siteCare.checked).toBe(false)
    fireEvent.click(siteCare)
    fireEvent.click(screen.getByRole('button', { name: 'Save, no email' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [, url, init] = mockFetch.mock.calls[0] as [unknown, string, { body: string }]
    expect(url).toBe('/api/admin/org-upgrade-proposal')
    expect(JSON.parse(init.body)).toEqual({
      orgId: 'org-1',
      action: 'revise',
      plan: 'pro',
      addons: { siteCare: 1 },
      interval: 'year',
      buildFee: { amountCents: 50000, label: 'Online store build' },
      note: 'No need to pay yet.',
    })
    expect(mockSnackbar.mock.calls[0][0]).toBe(
      'Proposal changed to Pro with Site Care, billed yearly, plus Online store build, $500 one time. ' +
        'No email was sent',
    )
  })

  it('emails the current owner only when staff turn that on', async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, emailed: true }) })
    render(<StaffOrgUpgradeProposal orgId="org-1" org={{ upgradeProposal: STANDING } as never} />)
    fireEvent.click(screen.getByRole('button', { name: 'Change proposal' }))
    fireEvent.click(screen.getByLabelText(/Email the current owner about the change/))
    fireEvent.click(screen.getByRole('button', { name: 'Save and email' }))
    await waitFor(() => expect(mockSnackbar).toHaveBeenCalled())
    const [, , init] = mockFetch.mock.calls[0] as [unknown, string, { body: string }]
    expect(JSON.parse(init.body)).toMatchObject({ action: 'revise', notify: true })
    expect(mockSnackbar.mock.calls[0][0]).toContain('The current owner was emailed')
  })

  it('offers no change once the workspace pays: the plan is changed from Billing', () => {
    render(
      <StaffOrgUpgradeProposal
        orgId="org-1"
        org={{ billingStatus: 'active', upgradeProposal: { ...STANDING, forSubscriber: true } } as never}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Change proposal' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Withdraw proposal' })).toBeTruthy()
  })

  it('emails the current owner only when staff turn that on', async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, emailed: true }) })
    render(<StaffOrgUpgradeProposal orgId="org-1" org={{ upgradeProposal: STANDING } as never} />)
    fireEvent.click(screen.getByRole('button', { name: 'Change proposal' }))
    fireEvent.click(screen.getByLabelText(/Email the current owner about the change/))
    fireEvent.click(screen.getByRole('button', { name: 'Save and email' }))
    await waitFor(() => expect(mockSnackbar).toHaveBeenCalled())
    const [, , init] = mockFetch.mock.calls[0] as [unknown, string, { body: string }]
    expect(JSON.parse(init.body)).toMatchObject({ action: 'revise', notify: true })
    expect(mockSnackbar.mock.calls[0][0]).toContain('The current owner was emailed')
  })

  it('offers no change once the workspace pays: the plan is changed from Billing', () => {
    render(
      <StaffOrgUpgradeProposal
        orgId="org-1"
        org={{ billingStatus: 'active', upgradeProposal: { ...STANDING, forSubscriber: true } } as never}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Change proposal' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Withdraw proposal' })).toBeTruthy()
  })
})
