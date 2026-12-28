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
  standingUpgradeProposal,
  upgradeProposalDestination,
  upgradeProposalHeadline,
  upgradeProposalSummary,
} from '@aglyn/aglyn/app-utils/upgrade-proposal'
import { PLAN_LABELS } from '@aglyn/aglyn/app-utils/plan-entitlements'
import { buildFeeIsDue, describeBuildFee } from '@aglyn/aglyn/app-utils/build-fee'
import { AppLink, CardDisplay } from '@aglyn/shared-ui-jsx'
import { Button, Typography } from '@mui/material'
import { docsHelp } from '../constants/docs-links'
import useBranding from '../hooks/use-branding'
import useCurrentOrg from '../hooks/use-current-org'
import useOrgPermissions from '../hooks/use-org-permissions'
import { useOrgScope, useOrgSlug } from '../hooks/use-org-scope'

/**
 * The plan the platform team proposed for this workspace (AGL-3466), on the
 * org home and on Billing.
 *
 * Shown only to the people who can act on it — holders of `billing.manage`,
 * the owner and admins by default — and only while the proposal stands: no
 * subscription is live, or, for a change proposed to a workspace that already
 * subscribes (AGL-4160), the subscription is not yet on it. Everyone else sees nothing, which is also what
 * this renders while the permissions or the org document are still loading:
 * a card that flashed and vanished would be worse than one that arrives.
 *
 * Its one button goes to Billing with the plan preselected. It never starts
 * a checkout: buying is a decision the owner makes on that page.
 *
 * `shownBelow` is Billing saying it already prices this proposal under the
 * card (AGL-4343). The button would link to the page the reader is on and do
 * nothing, so it is left out and the text points down instead.
 */
export function OrgUpgradeProposalCard({ shownBelow = false }: { shownBelow?: boolean }) {
  const { org, ready } = useCurrentOrg()
  const { can, loaded } = useOrgPermissions()
  const { currentOrg } = useOrgScope()
  const orgSlug = useOrgSlug()
  const { branding } = useBranding()
  const proposal = ready ? standingUpgradeProposal(org) : null
  if (!proposal || !loaded || !can('billing.manage') || !orgSlug) return null
  const destination = upgradeProposalDestination(orgSlug, proposal)
  // The bundle proposed with the plan (AGL-3956), named so the owner knows
  // what Billing will have chosen before they open it.
  const summary = upgradeProposalSummary(proposal, { brand: branding.productName })
  const bundled = summary !== PLAN_LABELS[proposal.plan]
  return (
    <CardDisplay
      header={upgradeProposalHeadline(proposal, {
        orgName: org?.name ?? currentOrg?.orgName ?? null,
        productName: branding.productName,
      })}
      help={docsHelp('billing', { anchor: '#upgrade-proposal' })}
      HeaderProps={
        shownBelow
          ? undefined
          : {
              action: (
                <Button
                  size="small"
                  variant="contained"
                  component={AppLink}
                  href={destination}
                >
                  {'Review the plan'}
                </Button>
              ),
            }
      }
      contentGutterX
      contentGutterY
      sx={{ mb: 2 }}
    >
      {bundled ? (
        <Typography variant="body2" sx={{ mb: 1, fontWeight: 500 }}>
          {summary}
        </Typography>
      ) : null}
      <Typography variant="body2" color="text.secondary">
        {(proposal.forSubscriber
          ? 'When you are ready, switch to it '
          : 'When you are ready, start the subscription ') +
          (shownBelow ? 'below, where the ' : 'from Billing, where the ') +
          (bundled ? 'whole bundle is' : 'plan is') +
          ' already selected. Nothing changes until you do.'}
      </Typography>
      {/* The build fee as its own line (AGL-4244), charged with the first
          payment; Billing shows it with tax in the total due today. */}
      {buildFeeIsDue(proposal.buildFee) ? (
        <Typography variant="body2" sx={{ mt: 1 }}>
          {`${describeBuildFee(proposal.buildFee)}, charged with your first payment. ` +
            'Billing shows it with sales tax in the total due today.'}
        </Typography>
      ) : null}
      {proposal.note ? (
        <Typography variant="body2" sx={{ mt: 1 }}>
          {proposal.note}
        </Typography>
      ) : null}
    </CardDisplay>
  )
}
OrgUpgradeProposalCard.displayName = 'OrgUpgradeProposalCard'

export default OrgUpgradeProposalCard
