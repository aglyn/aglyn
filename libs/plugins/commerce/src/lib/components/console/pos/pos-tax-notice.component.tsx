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

import { PrerequisiteNotice } from '@aglyn/shared-ui-jsx/components/prerequisite-notice.component'
import { useStoreSettingsHref } from '@aglyn/tenant-feature-instance'
import { DECIDE_SALES_TAX_LABEL, registerTaxNotice } from '../../../model/commerce-tax-step'

export interface PosTaxNoticeProps {
  hostId: string
  /** The register context's answer; absent from an older server, which draws nothing. */
  taxDecided: boolean | undefined
  canDecideTax: boolean | undefined
  /** Decided, but the register refuses every sale anyway (AGL-2145), in the refusal's words. */
  taxRefusal?: string | null
}

/**
 * The register's notice while the store has not decided sales tax (AGL-4061),
 * or has decided on something the register refuses in person (AGL-2145),
 * drawn above "Add a register" and above the register before any sale is
 * rung up. It is the payments notice's shape: who may decide gets "Decide
 * sales tax", the link to Products → Taxes; everyone else is asked to fetch
 * the store owner. Charge is unchanged: the server still refuses the sale.
 */
export function PosTaxNotice(props: PosTaxNoticeProps) {
  const notice = registerTaxNotice({
    taxDecided: props.taxDecided,
    canDecide: props.canDecideTax === true,
    refusal: props.taxRefusal ?? null,
  })
  if (!notice) return null
  return notice.decides ? (
    <DecideNotice hostId={props.hostId} text={notice.text} />
  ) : (
    <PrerequisiteNotice severity="warning">{notice.text}</PrerequisiteNotice>
  )
}
PosTaxNotice.displayName = 'PosTaxNotice'

/** Mounted only for someone who may decide, so the Taxes page's address is looked up only then. */
function DecideNotice(props: { hostId: string; text: string }) {
  const taxesHref = useStoreSettingsHref(props.hostId, 'taxes')
  return (
    <PrerequisiteNotice
      severity="warning"
      {...(taxesHref ? { href: taxesHref } : {})}
      actionLabel={DECIDE_SALES_TAX_LABEL}
    >
      {props.text}
    </PrerequisiteNotice>
  )
}

export default PosTaxNotice
