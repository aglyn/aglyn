import { themes as prismThemes } from 'prism-react-renderer'
import type { Config, Plugin } from '@docusaurus/types'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type * as Preset from '@docusaurus/preset-classic'
import { firstTouchScriptUrl } from './src/first-touch-source'
import { writeShareCards } from './src/share-card/render'

// The GitHub repo docs live in — used for the "Edit this page" links.
const editUrl = 'https://github.com/aglyn/aglyn/tree/main/apps/docs/'

/**
 * SELF-HOST CONFIGURATION (AGL-2124).
 *
 * `apps/docs` ships in the open-source distribution and an operator can build
 * and publish it as their own product documentation. Three values in it were
 * bare literals, and none of them was cosmetic: each made a self-hosted docs
 * site REPORT TO AGLYN.
 *
 * The load-bearing rule for every one of them is the same: **unset means OFF,
 * never ours.** A missing analytics id must mean "no analytics"; it must never
 * mean "Aglyn's". Wrong in both directions otherwise — the operator gets
 * nothing of their own, and our September activation funnel is polluted by
 * traffic from installs we do not run (the AGL-2064/2067 corruption, from a
 * source those fixes did not consider).
 *
 * `trim() || undefined` throughout so a half-finished `.env` line reads as
 * absent rather than as an empty tag id.
 */
const env = (name: string): string | undefined =>
  (process.env[name] ?? '').trim() || undefined

/**
 * GA4 measurement id. UNSET → the `gtag` preset option is `undefined`, so
 * Docusaurus loads no tag at all. Aglyn's own docs project sets this in its
 * Vercel project like any other operator would.
 */
const docsGaTrackingId = env('DOCS_GA_TRACKING_ID')

/**
 * Where browser errors are POSTed. UNSET → the beacon installs NO handlers.
 * Delivered to client code through `customFields`, because Docusaurus does not
 * expose arbitrary `process.env` to browser bundles and a bespoke DefinePlugin
 * for one string would be a second mechanism.
 */
const docsErrorBeaconEndpoint = env('DOCS_ERROR_BEACON_ENDPOINT')

/**
 * Comma-separated `name|label|origin|description|path` targets the /status
 * page probes. UNSET → it probes nothing and says so, instead of live-probing
 * Aglyn's infrastructure and reporting OUR uptime as the operator's.
 *
 * ⚠️ UNSET IS ALSO HOW A PUBLIC STATUS PAGE ENDS UP MONITORING NOTHING
 * (AGL-2411). `docs.aglyn.com/status` shipped reading "No services are
 * configured for this documentation build to check" while `/pricing` and
 * `/solutions/enterprise` pointed customers at it — because the `aglyn-docs`
 * Vercel project had NO environment variables at all, so this, the GA4 id and
 * the error beacon were every one of them off on our own deployment. "Unset
 * means off, never ours" is the right rule and it is not a substitute for
 * setting the value; the warning below is here because a build log is the
 * first place anyone would have seen it.
 */
const docsStatusTargets = env('DOCS_STATUS_TARGETS')

/**
 * The first-touch capture (AGL-3289), served by the console this build
 * already names. Every surface of ours includes it, so a reader who finds a
 * guide through a search engine and signs up two pages later is attributed to
 * the search engine rather than to these docs. Which console, and why no
 * variable of its own: see `firstTouchScriptUrl`.
 */
const docsFirstTouchScript = firstTouchScriptUrl({
  statusTargets: docsStatusTargets,
  errorBeaconEndpoint: docsErrorBeaconEndpoint,
})

/**
 * An INDEPENDENT status page to fall back to, off this operator's hosting.
 *
 * The /status explainer admits in writing that it "is also not an independent
 * monitor… an outage broad enough to take out the whole platform could take
 * this page with it". That was an honest gap with nowhere to send the reader;
 * a third-party monitor's own public page closes it, and the one thing such a
 * link has to survive is this page being unreachable — so it is printed as a
 * literal URL, not only as an anchor, for someone reading a cached copy or a
 * screenshot (AGL-2496).
 *
 * UNSET → no link and no sentence, exactly like every other `DOCS_*` value
 * here. This one matters more than most: a self-hosted build that hard-coded
 * Aglyn's monitor would tell an operator's customers that AGLYN is up while
 * THEIR platform is down — a false all-clear during someone else's outage,
 * which is the AGL-2124 defect in its most damaging form.
 */
const docsStatusFallbackUrl = env('DOCS_STATUS_FALLBACK_URL')

/**
 * The advertising vendors this build may load, and the container it may run.
 *
 * Delivered to `src/advertising-tags.ts` through `customFields`, the one
 * channel Docusaurus offers from build config to a client module. Every one
 * follows the AGL-2124 rule the values above are built on — **unset means OFF,
 * never ours** — and here it matters more than for analytics: a hardcoded
 * pixel id would put an operator's readers into AGLYN'S retargeting audiences,
 * which is a disclosure they never made and a list we have no basis to hold.
 * A self-host operator's own advertising tags are their business, and setting
 * these to their own ids is how they run them.
 *
 * ⛔ These are the ids ONLY. Whether a tag actually loads for a given reader is
 * decided at runtime by the consent record — see `src/advertising-tags.ts`;
 * nothing here grants anything.
 */
const docsAdvertisingTagIds: Record<string, string> = {
  meta: env('DOCS_META_PIXEL_ID') ?? '',
  // Named for the vendor id in `ADVERTISING_VENDORS`, not for the product, so
  // the client module can look a vendor's id up directly.
  'google-ads': env('DOCS_ADS_CONVERSION_ID') ?? '',
  linkedin: env('DOCS_LINKEDIN_PARTNER_ID') ?? '',
}

/**
 * A Google Tag Manager container id.
 *
 * ⚠️ A container is a LOADER, and what it loads is decided in Google's UI by
 * whoever owns it — invisible to this repository and to every spec in it.
 * Leaving this unset is how a build runs no container; setting it is an
 * assertion that somebody has read what is inside the one being pointed at.
 */
const docsGtmContainerId = env('DOCS_GTM_CONTAINER_ID')

if (!docsStatusTargets) {
  console.warn(
    '\n[status] DOCS_STATUS_TARGETS is unset: /status will publish a page that' +
      '\n[status] checks NO services and says so. Set it to a comma-separated' +
      '\n[status] list of name|label|origin|description|path entries, or accept' +
      '\n[status] that this build publishes a status page monitoring nothing.\n',
  )
}

/**
 * Everything that must reach `dataLayer` BEFORE the gtag preset's `config`.
 *
 * ## Why this is not a `headTags` entry any more (AGL-1597)
 *
 * It used to be, and that was silently broken from the moment the tag was
 * switched on. Docusaurus builds the `<head>` by running every plugin's
 * `injectHtmlTags` first and the site config's `headTags` last
 * (`@docusaurus/core/lib/server/plugins/configs.js` — `preset.plugins` are
 * spread ahead of `standalonePlugins`, and site `headTags` land after both).
 * The gtag preset is a preset plugin, so the emitted HTML was:
 *
 *   1. `<script async src=".../gtag/js?id=…">`
 *   2. `gtag("js",new Date),gtag("config","G-…")`   ← the preset
 *   3. `gtag("consent","default",…)`                 ← us, TOO LATE
 *
 * A consent `default` processed after `config` is not a default. Verified on
 * the wire against a throwaway property: the first `page_view` left the page
 * with **no `gcs` parameter at all** and `_ga` was set — i.e. Consent Mode was
 * not in effect for the pageview, in every region including the EEA/UK/CH.
 * Nothing threw, the snippet was present in the HTML, and it read exactly like
 * a working declaration. That is why it survived review.
 *
 * It was invisible until now for a mundane reason: `DOCS_GA_TRACKING_ID` was
 * unset, so the preset emitted nothing and our snippet was the only thing in
 * the head — first by default. Setting the id is what exposed it.
 *
 * `ssrTemplate` is the ONLY supported lever that lands ahead of a preset
 * plugin's tags; a local plugin cannot, whatever order `plugins:` is written
 * in. See the `ssrTemplate` note below for the cost that buys.
 *
 * Ordering inside this string is itself load-bearing: the shim first (gtag.js
 * processes `arguments` objects, NOT plain arrays — `dataLayer.push(['set',…])`
 * is the classic silent no-op), then consent, then the `set` calls.
 */
const GTAG_HEAD_BOOTSTRAP: string =
  'window.dataLayer=window.dataLayer||[];' +
  'function gtag(){dataLayer.push(arguments);}' +
  // The region-conditional consent default (AGL-1597).
  //
  // Analytics GRANTED by default (decided: implied consent where it
  // is lawful), DENIED for the prior-consent regions — EEA/UK/CH — through the
  // second declaration's `region` array. Ads denied in both. This site
  // previously declared nothing that took effect, so its tag ran unrestricted
  // everywhere, ad storage included.
  //
  // ⚠️ VERBATIM COPY of `PLATFORM_CONSENT_DEFAULT_SNIPPET` in
  // `libs/aglyn/src/lib/app-utils/platform-consent-default.ts`, because this
  // app cannot import from `libs/` (AGL-1595) — the same constraint that puts
  // the measurement id in source below.
  // `apps/console/specs/docs-platform-consent-snippet.spec.ts` fails if the two
  // ever drift. A template literal because the snippet contains both quote
  // styles.
  `gtag('consent','default',{"analytics_storage":"granted","ad_storage":"granted","ad_user_data":"granted","ad_personalization":"granted"});gtag('consent','default',{"analytics_storage":"denied","ad_storage":"denied","ad_user_data":"denied","ad_personalization":"denied","region":["AT","AX","BE","BG","CH","CY","CZ","DE","DK","EE","ES","FI","FR","GB","GF","GI","GP","GR","HR","HU","IE","IS","IT","LI","LT","LU","LV","MQ","MT","NL","NO","PL","PT","RE","RO","SE","SI","SK","YT"]});` +
  // `content_group: 'docs'` (AGL-1857): the GA4 axis that separates docs
  // traffic from `marketing` and `console` in standard reports. The gtag preset
  // accepts no config params, so the group is queued as a `gtag('set')` into
  // the same dataLayer the preset's snippet uses. Now that this runs ahead of
  // `config`, the FIRST pageview of a session carries it too — the "best
  // effort" caveat this used to carry is gone with the ordering fix.
  "gtag('set',{'content_group':'docs'});" +
  // `traffic_type: 'internal'` (AGL-2064), same queue, and likewise now
  // covering the first pageview. Dev builds were already safe — the gtag plugin
  // returns null unless `NODE_ENV === 'production'` and this project has
  // non-production git deployments disabled — but PRODUCTION `docs.aglyn.com`
  // was not: we read our own docs constantly while building, logged out, and
  // every one of those visits counted as a real reader in the property the
  // September activation funnel is read from.
  //
  // Opt a browser in with `?aglyn_internal=1` on any docs URL. `localStorage`
  // is origin-scoped, so this is a separate opt-in from `aglyn.com` and
  // `app.aglyn.com` — see docs/ANALYTICS.md §8.
  //
  // ⚠️ VERBATIM COPY of `INTERNAL_TRAFFIC_GTAG_SNIPPET` in
  // `libs/aglyn/src/lib/app-utils/internal-traffic.ts`, for the same AGL-1595
  // reason; `apps/console/specs/docs-internal-traffic-snippet.spec.ts` fails if
  // the two ever drift, so the copy is checked rather than trusted: a stale
  // copy here would read as a working stamp and stamp nothing.
  "try{var aq=new URLSearchParams(location.search).get('aglyn_internal');if(aq!==null){if(['0','false','off','no'].indexOf(aq.toLowerCase())>=0)localStorage.removeItem('aglyn_traffic_type');else localStorage.setItem('aglyn_traffic_type','internal');}if(localStorage.getItem('aglyn_traffic_type')==='internal')gtag('set',{'traffic_type':'internal'});}catch(e){}"

/**
 * `robots.txt`, written at build time from `url`.
 *
 * The site served none: `/robots.txt` was the Page Not Found document, so
 * crawlers had no pointer to the sitemap. Built from `siteConfig.url` rather
 * than a file in `static/` so a build published at another origin
 * (`DOCS_URL`, AGL-2124) names its own sitemap, not ours.
 */
function robotsTxtPlugin(): Plugin {
  return {
    name: 'aglyn-robots-txt',
    async postBuild({ siteConfig, outDir }) {
      const origin = siteConfig.url.replace(/\/+$/, '')
      await writeFile(
        join(outDir, 'robots.txt'),
        `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`,
      )
    },
  }
}

/**
 * A share card for every page (`src/share-card/`).
 *
 * Every page used to share one site-wide picture, so a link to any guide
 * previewed as the home page. Each page now gets its own 1200×630 JPEG with
 * its section, title and description, and its `og:image` names that card's
 * size and alt text. A page whose front matter sets `image:` keeps its own.
 */
function shareCardsPlugin(): Plugin {
  return {
    name: 'aglyn-share-cards',
    async postBuild({ siteConfig, outDir }) {
      const { written, kept } = await writeShareCards({
        outDir,
        siteUrl: siteConfig.url,
        siteTitle: siteConfig.title,
      })
      console.log(`[share-cards] ${written} cards drawn, ${kept} pages keep their own image`)
    },
  }
}

const config: Config = {
  title: 'Aglyn Docs',
  tagline: 'Build and run your site with Aglyn — the no-code website platform',
  favicon: 'img/favicon.ico',
  // The icon a phone shows beside a shared link when it draws the small
  // preview (iMessage's compose box, a home-screen bookmark). The favicon's
  // ground is clear, so iMessage painted one from the mark's own pink and the
  // mark vanished into it. This one is the brand's app icon: the mark on
  // solid white, the same file the console names.
  headTags: [
    {
      tagName: 'link',
      attributes: { rel: 'apple-touch-icon', sizes: '180x180', href: '/apple-touch-icon.png' },
    },
  ],

  // The canonical origin this build publishes itself at (AGL-2124). An
  // operator's docs advertising `docs.aglyn.com` as their canonical would send
  // their readers, and every crawler, to us.
  url: env('DOCS_URL') ?? 'https://docs.aglyn.com',
  baseUrl: '/',
  // Matches `"trailingSlash": false` in `vercel.json`. Unset, Docusaurus
  // gave each section's index page a slashed address — `/api/`, `/learn/`,
  // `/help/` — in its canonical, `og:url` and the sitemap, while the host
  // 308s every slashed URL to the bare one. Google read that as a loop:
  // `/api` "Alternate page with proper canonical tag", `/api/` "Page with
  // redirect", `/learn/` "Redirect error". One spelling, everywhere.
  trailingSlash: false,

  organizationName: env('DOCS_ORGANIZATION_NAME') ?? 'aglyn',
  projectName: 'core',

  // Fail the build on broken internal links so bad cross-references never ship.
  onBrokenLinks: 'throw',
  onBrokenAnchors: 'warn',

  markdown: {
    mermaid: true,
    hooks: {
      onBrokenMarkdownLinks: 'warn',
    },
  },
  themes: ['@docusaurus/theme-mermaid'],

  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  // First-party error beacon (AGL-1646): uncaught JS errors on the docs —
  // the surface that IS the activation path — post to the console's
  // existing collector. Standalone copy of the lib beacon's wire format
  // (this app cannot import libs/ — AGL-1595); armed in production builds
  // only, PII-free by construction. See src/error-beacon.ts.
  // Consent-gated advertising tags (Meta, Google Ads, LinkedIn, and a GTM
  // container). Standalone copy of the shared vendor descriptors and teardown
  // for the same AGL-1595 reason as the beacon above; the gate is the console's
  // own consent record, read through the `aglyn_consent` mirror at the
  // registrable domain. See src/advertising-tags.ts, and
  // `apps/console/specs/docs-advertising-tags.spec.ts` for the drift guard.
  clientModules: ['./src/error-beacon.ts', './src/advertising-tags.ts'],

  // One script tag, served by the console with this install's host registry
  // and the visitor's storage default already decided (AGL-3289). Absolute,
  // and rendered into the head by Docusaurus itself, so the owned template
  // below never prefixes it with the base URL.
  scripts: docsFirstTouchScript ? [{ src: docsFirstTouchScript, async: true }] : [],

  // The one channel Docusaurus offers from build config to browser code
  // (AGL-2124). Read via `useDocusaurusContext().siteConfig.customFields`.
  customFields: {
    errorBeaconEndpoint: docsErrorBeaconEndpoint ?? null,
    statusTargets: docsStatusTargets ?? null,
    statusFallbackUrl: docsStatusFallbackUrl ?? null,
    advertisingTagIds: docsAdvertisingTagIds,
    gtmContainerId: docsGtmContainerId ?? null,
  },

  // ⚠️ AN OWNED COPY of Docusaurus's default SSG template
  // (`@docusaurus/core/lib/ssg/ssgTemplate.html.js`), with ONE line added:
  // the `<script>` carrying {@link GTAG_HEAD_BOOTSTRAP}, placed immediately
  // before `<%~ it.headTags %>`.
  //
  // That placement is the entire point, and it is not cosmetic — see the
  // constant's note. Plugin-injected tags (the gtag preset's `js` + `config`)
  // are rendered into `it.headTags`; nothing a plugin or a site-config
  // `headTags` entry can do lands ahead of them, so the consent default has to
  // come from the template itself or it arrives after `config` and does
  // nothing at all.
  //
  // THE COST, stated plainly: this pins a copy of a Docusaurus internal. If a
  // future Docusaurus adds something to its skeleton, this copy silently will
  // not have it — the failure mode is a missing feature, not a crash, so
  // re-diff this against the file above on every Docusaurus major upgrade.
  // `apps/console/specs/docs-platform-consent-snippet.spec.ts` asserts the
  // ordering and the placeholders, which catches an edit to this string but
  // cannot catch upstream drift.
  ssrTemplate: `
<!DOCTYPE html>
<html <%~ it.htmlAttributes %>>
  <head>
    <meta charset="UTF-8">
    <meta name="generator" content="Docusaurus v<%= it.version %>">
    <% it.metaAttributes.forEach((metaAttribute) => { %>
      <%~ metaAttribute %>
    <% }); %>
    <script>${GTAG_HEAD_BOOTSTRAP}</script>
    <%~ it.headTags %>
    <% it.stylesheets.forEach((stylesheet) => { %>
      <link rel="stylesheet" href="<%= it.baseUrl %><%= stylesheet %>" />
    <% }); %>
    <% it.scripts.forEach((script) => { %>
      <script src="<%= it.baseUrl %><%= script %>" defer></script>
    <% }); %>
  </head>
  <body <%~ it.bodyAttributes %>>
    <%~ it.preBodyTags %>
    <div id="__docusaurus"><%~ it.appHtml %></div>
    <%~ it.postBodyTags %>
  </body>
</html>
`,

  presets: [
    [
      'classic',
      {
        docs: {
          // Docs-only mode: docs are served from the site root.
          routeBasePath: '/',
          sidebarPath: './sidebars.ts',
          editUrl,
          // Last-updated stamps shell out to `git log` per doc. Two
          // gotchas keep them honest (AGL-454):
          // - Nx caches docs:build on file CONTENTS, so the build target
          //   also hashes the HEAD commit (see project.json inputs) —
          //   otherwise a post-commit rebuild replays pre-commit dates.
          // - Vercel's default shallow clone has no usable history (the
          //   project root is apps/docs); set VERCEL_DEEP_CLONE=true in
          //   the Vercel project env to enable the stamps in prod.
          showLastUpdateTime:
            !process.env.VERCEL || process.env.VERCEL_DEEP_CLONE === 'true',
        },
        blog: false,
        // Google Analytics (AGL-1579). Third first-party surface on the ONE
        // consolidated property (AGL-1559): `G-YW5PG16YTM`, property 302497406,
        // web stream 3230351080 — the same measurement id `aglyn.com` and
        // `app.aglyn.com` already report to. A fourth property was the tempting
        // shape and the wrong one: the `_gl` linker is honoured per-tag, so a
        // second id would hand a visitor a fresh `client_id` on the domain hop
        // and turn "read the docs, then signed up" into two unrelated users.
        // Separate the three surfaces in reports with the built-in Hostname
        // dimension.
        //
        // Why the id is written here rather than read from an env var: this app
        // is its own Vercel project (`aglyn-docs`, root directory `apps/docs`)
        // and it has NO environment variables configured at all — it does not
        // share the console's `NEXT_PUBLIC_*` surface, and `NEXT_PUBLIC_` is a
        // Next.js convention that means nothing to Docusaurus anyway. An env
        // var nobody has set is analytics that silently reports zero, which is
        // the exact failure this issue exists to end: zero is indistinguishable
        // from nobody reading the docs. The id is a public identifier, already
        // served in the HTML of both other domains.
        //
        // Dev and preview builds cannot pollute the property. The plugin
        // returns `null` unless `NODE_ENV === 'production'`, so `docusaurus
        // start` loads no tag; and this project has non-production git
        // deployments disabled outright (see vercel.json), so there are no
        // preview URLs to leak hits either.
        //
        // The plugin's client module also re-sends `page_view` on SPA route
        // changes. That is not a nicety here — Docusaurus hands over to
        // client-side routing after the first paint, so a bare gtag snippet
        // would count one pageview per SESSION and report the whole
        // getting-started path as a single page. Drop-off between guides is the
        // metric, and it only exists because of that hook.
        //
        // CONSENT: unconditional, matching `app.aglyn.com` (AGL-118) rather
        // than `aglyn.com`. That is adopting one of the two existing postures,
        // not inventing a third. `aglyn.com` is gated because it is served by
        // the TENANT runtime, where the gate is host-configured machinery — a
        // Firestore `consent.mode`, `/api/consent/region`, and a stored record
        // keyed per hostId in localStorage. None of it exists on a static site,
        // and localStorage is origin-scoped, so a choice a visitor made on
        // `aglyn.com` is unreachable from `docs.aglyn.com` regardless. Porting
        // that stack here would be a THIRD implementation of consent, which is
        // the outcome AGL-1579 explicitly rules out. Docs is a first-party
        // Aglyn surface under our own privacy policy, exactly as the console
        // is.
        //
        // `anonymizeIP` emits `'anonymize_ip': true` on the config call. GA4
        // IGNORES it — IP anonymization is unconditional there and cannot be
        // switched off. Kept because it is free and honest about intent, but it
        // is NOT the privacy control, and neither is the property: it runs
        // Google Signals and ads personalization ON in every region and is
        // linked to Google Ads, so its data builds advertising audiences.
        // What limits collection on this surface is the consent default
        // emitted from `ssrTemplate` above. Property settings are documented
        // in docs/ANALYTICS.md, which is the only current record of them.
        //
        // AGL-2124: `undefined` when `DOCS_GA_TRACKING_ID` is unset, so an
        // operator's build loads NO tag. It used to be a bare literal — our
        // measurement id — so every operator who ran `docusaurus build`
        // shipped OUR tag and reported their readers into our property.
        gtag: docsGaTrackingId
          ? { trackingID: docsGaTrackingId, anonymizeIP: true }
          : undefined,
        theme: {
          customCss: ['./src/css/theme-tokens.generated.css', './src/css/custom.css'],
        },
      } satisfies Preset.Options,
    ],
  ],

  plugins: [
    robotsTxtPlugin,
    shareCardsPlugin,
    [
      // Separate "API" docs instance (AGL-611): the REST API reference lives
      // at /api with its own sidebar, distinct from the product docs.
      '@docusaurus/plugin-content-docs',
      {
        id: 'api',
        path: 'api',
        routeBasePath: 'api',
        sidebarPath: './sidebarsApi.ts',
        editUrl,
      },
    ],
    [
      // "Learn" instance (AGL-612): guided learning paths at /learn.
      '@docusaurus/plugin-content-docs',
      {
        id: 'learn',
        path: 'learn',
        routeBasePath: 'learn',
        sidebarPath: './sidebarsLearn.ts',
        editUrl,
      },
    ],
    [
      // "Help" instance (AGL-613): support, FAQ, troubleshooting at /help.
      '@docusaurus/plugin-content-docs',
      {
        id: 'help',
        path: 'help',
        routeBasePath: 'help',
        sidebarPath: './sidebarsHelp.ts',
        editUrl,
      },
    ],
    [
      // Offline/local full-text search (no external Algolia dependency).
      '@easyops-cn/docusaurus-search-local',
      {
        hashed: true,
        indexBlog: false,
        // Index every docs instance.
        docsRouteBasePath: ['/', '/api', '/learn', '/help'],
        highlightSearchTermsOnTargetPage: true,
      },
    ],
    // Click-to-enlarge (lightbox) for every content image (AGL-609).
    // NOTE: this plugin reads its options from themeConfig.zoom (below),
    // not from plugin-array options.
    'docusaurus-plugin-image-zoom',
  ],

  themeConfig: {
    image: 'img/aglyn-social-card.png',
    // Click-to-enlarge for content images (docusaurus-plugin-image-zoom,
    // AGL-609). Skip inline/emphasis images; dim to the console slate.
    zoom: {
      selector: '.markdown :not(em) > img',
      background: {
        light: 'rgba(22, 28, 33, 0.65)',
        dark: 'rgba(0, 0, 0, 0.8)',
      },
    },
    colorMode: {
      defaultMode: 'light',
      respectPrefersColorScheme: true,
    },
    // Mermaid diagrams themed to the console palette (console.theme.ts):
    // primary = #404C5C nodes, secondary = #00b0ff accents/lines.
    mermaid: {
      theme: { light: 'base', dark: 'base' },
      options: {
        themeVariables: {
          primaryColor: '#404C5C',
          primaryTextColor: '#FFFFFF',
          primaryBorderColor: '#2C3540',
          secondaryColor: '#00b0ff',
          secondaryTextColor: '#FFFFFF',
          tertiaryColor: '#F8F9FA',
          lineColor: '#00b0ff',
          fontFamily: 'Roboto, system-ui, sans-serif',
        },
      },
    },
    navbar: {
      // The wordmark carries the name (AGL-449), so no navbar title text.
      // The navbar now matches the console app bar — light in light mode, dark
      // in dark mode (AGL-633) — so each mode needs its own wordmark: the
      // dark-word variant on the light bar (`src`), the light-word variant on
      // the dark bar (`srcDark`). Docusaurus swaps them by color mode.
      logo: {
        alt: 'Aglyn Documentation',
        src: 'img/aglyn-docs-logo.svg',
        srcDark: 'img/aglyn-docs-logo-dark.svg',
        height: 24,
        width: 220,
      },
      items: [
        {
          type: 'docSidebar',
          sidebarId: 'docsSidebar',
          position: 'left',
          label: 'Docs',
        },
        {
          type: 'docSidebar',
          sidebarId: 'apiSidebar',
          docsPluginId: 'api',
          position: 'left',
          label: 'API',
        },
        {
          type: 'docSidebar',
          sidebarId: 'learnSidebar',
          docsPluginId: 'learn',
          position: 'left',
          label: 'Learn',
        },
        {
          type: 'docSidebar',
          sidebarId: 'helpSidebar',
          docsPluginId: 'help',
          position: 'left',
          label: 'Help',
        },
        {
          to: '/developers/plugins/overview',
          label: 'Developers',
          position: 'left',
        },
        {
          to: '/whats-new',
          label: "What's New",
          position: 'left',
        },
        {
          href: 'https://github.com/aglyn/aglyn',
          label: 'GitHub',
          position: 'right',
        },
      ],
    },
    footer: {
      style: 'dark',
      links: [
        {
          title: 'Learn',
          items: [
            { label: 'Getting Started', to: '/getting-started/create-a-site' },
            { label: "What's New", to: '/whats-new' },
          ],
        },
        {
          title: 'Build',
          items: [
            { label: 'The Besigner', to: '/building-sites/besigner/overview' },
            { label: 'Datasets', to: '/content-and-data/datasets/overview' },
            { label: 'Plugins', to: '/developers/plugins/overview' },
          ],
        },
        // Trust and Status shipped with the enterprise readiness work but were
        // reachable only by typing the URL — nothing in the navbar, footer or
        // sidebar pointed at either. They are the two pages a procurement
        // review looks for first, so they get their own column rather than
        // being appended to "More".
        {
          title: 'Trust',
          items: [
            { label: 'Trust & security', to: '/trust' },
            { label: 'Status', to: '/status' },
            { label: 'Enterprise', to: '/enterprise' },
          ],
        },
        {
          title: 'More',
          items: [
            { label: 'GitHub', href: 'https://github.com/aglyn/aglyn' },
            { label: 'Contributing to docs', href: 'https://github.com/aglyn/aglyn/blob/main/apps/docs/CONTRIBUTING.md' },
          ],
        },
      ],
      // The attribution names two MARKS and their OWNER, not the product, so
      // it stays literal (AGL-2486): the branch that emits it is the one where
      // nothing has been renamed, and a build that set DOCS_ORGANIZATION_NAME
      // emits no attribution at all rather than claiming its own name as a
      // mark of ours. `apps/docs` also cannot import `libs/` (AGL-1595), so
      // the shared `TRADEMARK_NOTICE` is out of reach here by construction.
      copyright: `Copyright © ${new Date().getFullYear()} ${
        env('DOCS_ORGANIZATION_NAME') ?? 'Aglyn LLC'
      }.${
        env('DOCS_ORGANIZATION_NAME')
          ? ''
          : ' Aglyn™ and Besigner™ are trademarks of Aglyn LLC.'
      } Built with Docusaurus.`,
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
      additionalLanguages: ['bash', 'json', 'tsx'],
    },
  } satisfies Preset.ThemeConfig,
}

export default config
