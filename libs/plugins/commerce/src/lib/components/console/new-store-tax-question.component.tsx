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
  const { answer, disabled } = props
  const labelId = useId()
  const [choice, setChoice] = useState<NewStoreTaxChoice | null>(null)
  const [pct, setPct] = useState('')
  const [country, setCountry] = useState('')
  const [state, setState] = useState('')
  const [touched, setTouched] = useState(false)
  const typed: NewStoreTaxAnswer | null = choice ? { choice, pct, country, state } : null
  const problem = newStoreTaxProblem(typed)

  // Only an answer that can be saved is handed over; a fixed rate still being
  // typed is no answer yet, and the store decides later if it is left so.
  useEffect(() => {
    answer(BUNDLE_ID, typed && !problem ? typed : null)
    // `typed` is rebuilt every render; its parts are what change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answer, choice, pct, country, state, problem])
  useEffect(() => () => answer(BUNDLE_ID, null), [answer])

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

export default NewStoreTaxQuestion
