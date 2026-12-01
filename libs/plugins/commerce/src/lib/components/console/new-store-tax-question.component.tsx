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

import type { ConsoleHostCreateQuestionsZoneProps } from '@aglyn/aglyn'
import {
  FormControl,
  FormControlLabel,
  FormHelperText,
  FormLabel,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useEffect, useId, useState } from 'react'
import { BUNDLE_ID } from '../../constants/bundle-common'
import {
  NEW_STORE_TAX_COPY as COPY,
  newStoreTaxProblem,
  type NewStoreTaxAnswer,
  type NewStoreTaxChoice,
} from '../../model/commerce-tax-step'

/**
 * "Do you charge sales tax?" in Create site (AGL-4061): the `hostCreateQuestions`
 * zone, drawn where Commerce runs for the workspace, so on the store the site
 * will have. Nothing is chosen for anyone: left unanswered, the store decides
 * later in Products → Taxes, and its register and Card readers ask before the
 * first sale. Answered, it is handed to the shell and saved once the site
 * exists, as the Taxes editor saves it (`newStoreTaxSettings`).
 *
 * The three answers are the editor's three modes; Stripe Tax is offered on the
 * same terms as there.
 */
export function NewStoreTaxQuestion(props: ConsoleHostCreateQuestionsZoneProps) {
  const { answer, answered, disabled } = props
  const labelId = useId()
  // Drawn again (the guided start comes back to its Start step), it starts
  // from what it handed over before.
  const [before] = useState(() => savedAnswer(answered?.(BUNDLE_ID)))
  const [choice, setChoice] = useState<NewStoreTaxChoice | null>(before?.choice ?? null)
  const [pct, setPct] = useState(String(before?.pct ?? ''))
  const [country, setCountry] = useState(before?.country ?? '')
  const [state, setState] = useState(before?.state ?? '')
  const [touched, setTouched] = useState(Boolean(before && newStoreTaxProblem(before)))
  const typed: NewStoreTaxAnswer | null =
    choice === 'manual' ? { choice, pct, country, state } : choice ? { choice } : null
  const problem = newStoreTaxProblem(typed)

  // Handed over as it stands, with what is wrong with it: a fixed rate still
  // being typed holds the create back with that sentence instead of being
  // dropped. Unanswered hands over nothing, and the store decides later. The
  // answer stays with the shell when this goes away: the guided start leaves
  // this step before it creates the site.
  useEffect(() => {
    answer(BUNDLE_ID, typed, typed ? problem : null)
    // `typed` is rebuilt every render; its parts are what change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answer, choice, pct, country, state, problem])

  const option = (value: NewStoreTaxChoice, label: string, help: string) => (
    <FormControlLabel
      value={value}
      control={<Radio size="small" />}
      disabled={disabled}
      label={
        <Stack sx={{ py: 0.5 }}>
          <Typography variant="body2">{label}</Typography>
          <Typography variant="caption" color="text.secondary">
            {help}
          </Typography>
        </Stack>
      }
    />
  )

  return (
    <FormControl component="fieldset" data-testid="new-store-tax-question">
      <FormLabel id={labelId} component="legend">
        {COPY.question}
      </FormLabel>
      <FormHelperText sx={{ mx: 0 }}>{COPY.lede}</FormHelperText>
      <RadioGroup
        aria-labelledby={labelId}
        value={choice ?? ''}
        onChange={(event) => setChoice(event.target.value as NewStoreTaxChoice)}
      >
        {option('none', COPY.none, COPY.noneHelp)}
        {option('manual', COPY.manual, COPY.manualHelp)}
        {choice === 'manual' ? (
          <Stack direction="row" spacing={1} sx={{ pl: 4, py: 1, flexWrap: 'wrap', rowGap: 1 }}>
            <TextField
              label={COPY.rate}
              value={pct}
              onChange={(event) => setPct(event.target.value)}
              onBlur={() => setTouched(true)}
              size="small"
              disabled={disabled}
              placeholder="8.25"
              sx={{ width: 110 }}
              slotProps={{ htmlInput: { inputMode: 'decimal' } }}
            />
            <TextField
              label={COPY.country}
              value={country}
              onChange={(event) => setCountry(event.target.value.toUpperCase().slice(0, 2))}
              onBlur={() => setTouched(true)}
              size="small"
              disabled={disabled}
              placeholder="US"
              sx={{ width: 100 }}
            />
            <TextField
              label={COPY.state}
              value={state}
              onChange={(event) => setState(event.target.value.toUpperCase().slice(0, 3))}
              onBlur={() => setTouched(true)}
              size="small"
              disabled={disabled}
              placeholder="TX"
              sx={{ width: 100 }}
            />
          </Stack>
        ) : null}
        {option('stripe', COPY.stripe, COPY.stripeHelp)}
      </RadioGroup>
      <FormHelperText sx={{ mx: 0 }} error={Boolean(touched && problem)}>
        {touched && problem ? problem : choice ? null : COPY.later}
      </FormHelperText>
    </FormControl>
  )
}
NewStoreTaxQuestion.displayName = 'NewStoreTaxQuestion'

/** An answer this question handed over before, or null for anything else. */
function savedAnswer(value: unknown): NewStoreTaxAnswer | null {
  if (!value || typeof value !== 'object') return null
  const saved = value as Record<string, unknown>
  const choice = saved['choice']
  if (choice !== 'none' && choice !== 'manual' && choice !== 'stripe') return null
  const text = (field: unknown) => (typeof field === 'string' || typeof field === 'number' ? String(field) : '')
  return { choice, pct: text(saved['pct']), country: text(saved['country']), state: text(saved['state']) }
}

export default NewStoreTaxQuestion
