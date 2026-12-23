#!/usr/bin/env node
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
 * The shared contracts for the native apps (docs/mobile/native-architecture.md §5).
 *
 *   node tools/scripts/generate-native-contracts.mjs           # write
 *   node tools/scripts/generate-native-contracts.mjs --check   # drift guard
 *
 * Reads tools/scripts/native-contracts.json. Types come from the TypeScript
 * compiler (./lib/native-contracts.mjs), values from the modules themselves
 * through jiti, and both only from modules on mobile-pure-modules.json. The
 * list-query cases run the console's own `planListQuery` over representative
 * requests, so each platform's port of the planner replays them.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  buildContractModel,
  CONTRACTS_JSON_FILE,
  contractsJsonContent,
  KOTLIN_CONTRACTS_FILE,
  kotlinContractsContent,
  LIST_QUERY_CASES_FILE,
  plainValue,
  SWIFT_CONTRACTS_FILE,
  swiftContractsContent,
} from './lib/native-contracts.mjs'
import { checkCases, pluginSettingsSpec } from './lib/native-plugin-settings.mjs'
import { billingEstimateCases, overageCaptionCases } from './lib/native-billing-estimate.mjs'
import { transferResourcesSpec } from './lib/native-transfer-resources.mjs'
import { specLinks } from './lib/native-spec-links.mjs'
import {
  functionCases,
  functionCasesContent,
  listQueryCases,
  listQueryCasesContent,
  NORMALIZER_SAMPLES,
} from './lib/native-list-query-cases.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const CONFIG = 'tools/scripts/native-contracts.json'
const PURE = 'tools/scripts/mobile-pure-modules.json'
const FUNCTION_CASES_FILE = 'libs/native/contracts/function-cases.generated.json'
const PLANNER = 'libs/shared/util/tools/src/lib/list-query/list-query-plan.ts'
const FILTER = 'libs/shared/util/tools/src/lib/list-query/list-filter.ts'
const NAME_SEARCH = 'libs/aglyn/src/lib/app-utils/name-search.ts'
const PLUGIN_SETTINGS_FILE = 'libs/native/screens/plugin-settings.screens.json'
const PLUGIN_SETTINGS_CHECK_CASES_FILE = 'libs/native/contracts/plugin-settings-check-cases.generated.json'
const TRANSFER_RESOURCES_FILE = 'libs/native/screens/transfer-resources.screens.json'
const PLAN_ENTITLEMENTS = 'libs/aglyn/src/lib/app-utils/plan-entitlements.ts'
const USAGE_METERING = 'libs/aglyn/src/lib/app-utils/usage-metering.ts'
const BILLING_ESTIMATE_CASES_FILE = 'libs/native/contracts/billing-estimate-cases.generated.json'
// Each plugin whose console draws a settings card from a PluginConfigSchema.
const PLUGIN_SETTINGS = [
  { module: 'libs/plugins/ai/src/lib/plugin-config.ts', name: 'AI_CONFIG_SCHEMA', label: 'AI' },
  { module: 'libs/plugins/commerce/src/lib/plugin-config.ts', name: 'COMMERCE_CONFIG_SCHEMA', label: 'Commerce' },
  { module: 'libs/plugins/bookings/src/lib/plugin-config.ts', name: 'BOOKINGS_CONFIG_SCHEMA', label: 'Bookings' },
  { module: 'libs/plugins/waivers/src/lib/constants/settings.ts', name: 'WAIVERS_CONFIG_SCHEMA', label: 'Waivers' },
  // Turning Weglot on is checked before the save as the console's card checks it (validateWeglotConfig): the key, the
  // site's language and the languages to translate into. Both kits replay the console's answers to these inputs.
  {
    module: 'libs/plugins/weglot/src/lib/model/weglot-settings.ts',
    name: 'WEGLOT_CONFIG_SCHEMA',
    label: 'Weglot',
    check: 'weglot',
    checkInputs: weglotCheckInputs(),
  },
]

/** Inputs that walk every rule of the console's validateWeglotConfig, in its order. */
function weglotCheckInputs() {
  const key = 'wg_0123456789abcdef'
  const on = { enabled: true, apiKey: key, sourceLanguage: 'en' }
  const many = Array.from({ length: 31 }, (_, i) => `b${String.fromCharCode(97 + (i % 26))}${i >= 26 ? '-x' + i : ''}`)
  return [
    { enabled: false, apiKey: '', sourceLanguage: 'en', targetLanguages: '' },
    { enabled: 'true', apiKey: '', targetLanguages: '' },
    { enabled: true, apiKey: '', sourceLanguage: 'en', targetLanguages: 'fr' },
    { enabled: true, apiKey: '   ', sourceLanguage: 'en', targetLanguages: 'fr' },
    { enabled: true, apiKey: 42, sourceLanguage: 'en', targetLanguages: 'fr' },
    { enabled: true, apiKey: 'abc', sourceLanguage: 'en', targetLanguages: 'fr' },
    { enabled: true, apiKey: 'wg_short', sourceLanguage: 'en', targetLanguages: 'fr' },
    { enabled: true, apiKey: `wg_${'a'.repeat(65)}`, sourceLanguage: 'en', targetLanguages: 'fr' },
    { enabled: true, apiKey: 'wg_0123456789abcde!', sourceLanguage: 'en', targetLanguages: 'fr' },
    { ...on, apiKey: ` ${key} `, targetLanguages: 'fr' },
    { ...on, sourceLanguage: '', targetLanguages: 'fr' },
    { ...on, sourceLanguage: 'English', targetLanguages: 'fr' },
    { ...on, sourceLanguage: null, targetLanguages: 'fr' },
    { ...on, sourceLanguage: ' EN ', targetLanguages: '' },
    { ...on, targetLanguages: ',, ;  ' },
    { ...on, targetLanguages: 'fr, xx_1, english' },
    { ...on, targetLanguages: 'fr es,de;pt-br' },
    { ...on, targetLanguages: 'fr, FR, fr' },
    { ...on, targetLanguages: 'en, fr' },
    { ...on, sourceLanguage: 'pt-BR', targetLanguages: 'fr pt-br' },
    { ...on, sourceLanguage: 'zh-hant', targetLanguages: 'zh-tw' },
    { ...on, targetLanguages: many.slice(0, 30).join(', ') },
    { ...on, targetLanguages: many.join(', ') },
    { ...on, targetLanguages: 7 },
  ]
}

// The planner bounds a day in local time; the cases are recorded in UTC and
// say so, and each port replays them in that zone.
process.env.TZ = 'UTC'

const require = createRequire(join(ROOT, 'package.json'))
const readJson = (path) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'))

function typeModel(config, pure) {
  const ts = require('typescript')
  const base = readJson('tsconfig.base.json').compilerOptions
  const { options, errors } = ts.convertCompilerOptionsFromJson(
    { ...base, strictNullChecks: true, noEmit: true, skipLibCheck: true, types: [] },
    ROOT,
  )
  if (errors.length) throw new Error(errors.map((e) => ts.flattenDiagnosticMessageText(e.messageText, '\n')).join('\n'))
  const program = ts.createProgram({
    rootNames: Object.keys(config.modules).map((module) => join(ROOT, module)),
    options: { ...options, baseUrl: ROOT },
  })
  return buildContractModel({ ts, program, root: ROOT, config, pure })
}

/**
 * The tsconfig path aliases as jiti prefixes. jiti matches a prefix, so a
 * package's `/*` entry maps its directory and stands for the package; a bare
 * entry with a `/*` twin is dropped, since the pure modules import a file,
 * never a barrel.
 */
function workspaceAliases(paths) {
  const alias = {}
  for (const [key, [target]] of Object.entries(paths)) {
    if (key.endsWith('/*')) alias[key.slice(0, -2)] = join(ROOT, target.replace(/\/\*$/, ''))
    else if (!(`${key}/*` in paths)) alias[key] = join(ROOT, target)
  }
  return alias
}

async function main() {
  const config = readJson(CONFIG)
  const pure = new Set(readJson(PURE).modules.map((entry) => entry.path))
  const model = typeModel(config, pure)

  const { createJiti } = require('jiti')
  const jiti = createJiti(join(ROOT, 'package.json'), {
    interopDefault: true,
    fsCache: false,
    alias: workspaceAliases(readJson('tsconfig.base.json').compilerOptions.paths),
  })
  const load = (module) => jiti.import(join(ROOT, module))

  const values = {}
  for (const { module, name } of model.values) {
    const loaded = await load(module)
    values[name] = plainValue(loaded[name], name)
  }

  // A value assembled from its module's half and the parts other modules
  // declare (the nav manifest: the core's lists, each plugin's rows), so the
  // core never names a plugin (docs/PACKAGES.md rule 3).
  for (const [name, { with: assemble, collect = [], parts = [], specLinks: withSpecLinks }] of Object.entries(
    config.assembled ?? {},
  )) {
    const owner = model.values.find((value) => value.name === name)?.module
    if (!owner) throw new Error(`assembled names ${name}, which no module's values list`)
    const fn = (await load(owner))[assemble]
    if (typeof fn !== 'function') throw new Error(`assembled.${name}: ${owner} exports no function ${assemble}`)
    const gathered = collect.map(() => [])
    for (const part of parts) {
      if (!pure.has(part)) throw new Error(`assembled.${name} names ${part}, which is not on ${PURE}`)
      const loaded = await load(part)
      collect.forEach((exportName, index) => gathered[index].push(...(loaded[exportName] ?? [])))
    }
    // The native link table also takes every spec screen's own links, read from the screen specs (AGL-4305).
    if (withSpecLinks) gathered.push(specLinks(ROOT))
    values[name] = plainValue(fn(values[name], ...gathered), name)
  }

  for (const module of [PLANNER, FILTER, NAME_SEARCH]) {
    if (!pure.has(module)) throw new Error(`${module} is not on ${PURE}`)
  }
  const planner = await load(PLANNER)
  const filter = await load(FILTER)
  const nameSearch = await load(NAME_SEARCH)
  const declarations = {}
  for (const [name, { base }] of Object.entries(config.listQueryCases)) {
    const module = model.values.find((v) => v.name === name)?.module
    if (!module) throw new Error(`listQueryCases names ${name}, which no module's values list`)
    if (base && !(base in values)) throw new Error(`listQueryCases.${name}.base names ${base}, which no module's values list`)
    declarations[name] = { declaration: values[name], base: base ? values[base] : undefined }
  }
  const cases = listQueryCases({
    declarations,
    plan: (declaration, request) => planner.planListQuery(declaration, request, nameSearch.nameSearchNormalizers),
    operators: filter.listFilterOperators,
  })
  const normalizers = NORMALIZER_SAMPLES.map((input) => ({
    input,
    key: nameSearch.nameSearchKey(input),
    token: nameSearch.nameSearchToken(input),
    reversed: nameSearch.nameSearchReversed(input),
    tokens: nameSearch.nameSearchTokens(input),
  }))

  // The console answers its audience functions with every plugin's capture door registered (a saved view filtering on
  // `waiver` is offered), so the replayed cases are taken the same way (AGL-4305).
  const capture = await load('libs/aglyn/src/lib/plugin-manager/plugin-contact-capture.ts')
  for (const [source, label] of Object.entries(values.NATIVE_CONTACT_SOURCE_LABELS ?? {})) {
    if (!(source in values.CONTACT_SOURCE_LABELS)) capture.registerPluginContactSource({ source, label }, { pluginId: 'contracts' })
  }

  const modules = {}
  for (const { module } of Object.values(config.functionCases ?? {})) {
    if (!pure.has(module)) throw new Error(`functionCases names ${module}, which is not on ${PURE}`)
    modules[module] = await load(module)
  }
  const functions = functionCases(config.functionCases ?? {}, (module) => modules[module], plainValue, values)

  const settings = []
  for (const { module, name, label, check, checkInputs } of PLUGIN_SETTINGS) {
    settings.push({ schema: (await load(module))[name], label, check, checkInputs })
  }

  // The plugins' transferResources, listed in the hub and on a site (AGL-3671).
  const entitlements = await load(PLAN_ENTITLEMENTS)
  const plugins = readJson('plugins.config.json').plugins
  const transferResources = transferResourcesSpec({
    plugins,
    planLabelFor: (feature) => entitlements.planLabelGrantingFeature(feature),
    featureKeys: Object.keys(entitlements.resolveOrgEntitlements({ plan: 'free' }).features),
    importWizard: true,
  })

  // The month's metered estimate and the overage captions, as the console words them (AGL-3671).
  const usageMetering = await load(USAGE_METERING)
  const estimatePlans = ['free', 'starter', 'pro', 'enterprise']
  const billingEstimate = {
    $comment: 'Generated by tools/scripts/generate-native-contracts.mjs from usage-metering.ts and plan-entitlements.ts. Do not edit.',
    estimates: billingEstimateCases({ plans: estimatePlans, usage: usageMetering, entitlements }),
    captions: overageCaptionCases({ plans: estimatePlans, entitlements }),
  }

  const outputs = [
    { file: BILLING_ESTIMATE_CASES_FILE, content: `${JSON.stringify(billingEstimate, null, 2)}\n` },
    { file: PLUGIN_SETTINGS_FILE, content: pluginSettingsSpec(settings) },
    {
      file: PLUGIN_SETTINGS_CHECK_CASES_FILE,
      content: `${JSON.stringify(
        {
          $comment:
            "Generated by tools/scripts/generate-native-contracts.mjs from each plugin schema's validate: the console's answers, which both kits' PluginSettingsChecks replay. Do not edit.",
          checks: checkCases(settings),
        },
        null,
        2,
      )}\n`,
    },
    { file: TRANSFER_RESOURCES_FILE, content: `${JSON.stringify(transferResources, null, 2)}\n` },
    { file: CONTRACTS_JSON_FILE, content: contractsJsonContent(values) },
    { file: SWIFT_CONTRACTS_FILE, content: swiftContractsContent(model) },
    { file: KOTLIN_CONTRACTS_FILE, content: kotlinContractsContent(model) },
    { file: LIST_QUERY_CASES_FILE, content: listQueryCasesContent({ cases, normalizers }) },
    { file: FUNCTION_CASES_FILE, content: functionCasesContent(functions) },
  ]

  if (process.argv.includes('--check')) {
    const drifted = outputs.filter(({ file, content }) => {
      try {
        return readFileSync(join(ROOT, file), 'utf8') !== content
      } catch {
        return true // Absent is drift.
      }
    })
    if (drifted.length) {
      console.error(
        `${drifted.map(({ file }) => file).join('\n')}\nno longer match ${CONFIG} and the modules it names.\n` +
          'They are generated. Run: node tools/scripts/generate-native-contracts.mjs',
      )
      process.exit(1)
    }
    for (const { file } of outputs) console.log(`ok ${file}`)
    return
  }
  for (const { file, content } of outputs) {
    mkdirSync(dirname(join(ROOT, file)), { recursive: true })
    writeFileSync(join(ROOT, file), content)
    console.log(`wrote ${file}`)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
