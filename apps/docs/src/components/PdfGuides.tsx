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

import Head from '@docusaurus/Head';
import Link from '@docusaurus/Link';
import { useLocation } from '@docusaurus/router';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import React from 'react';

import {
  PDF_GUIDES,
  type PdfGuide,
  type PdfGuideTopic,
  getPdfGuide,
  pdfGuideCoverUrl,
  pdfGuidePagePath,
  pdfGuideUrl,
} from '../data/pdf-guides';

const PUBLISHER = { '@type': 'Organization', name: 'Aglyn', url: 'https://aglyn.com' } as const;

function PdfIcon() {
  return (
    <svg className="pdf-guide__icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm7 1.5V9h5.5L13 3.5ZM12 11a1 1 0 0 0-1 1v4.59l-1.3-1.3a1 1 0 1 0-1.4 1.42l3 3a1 1 0 0 0 1.4 0l3-3a1 1 0 0 0-1.4-1.42L13 16.6V12a1 1 0 0 0-1-1Z"
      />
    </svg>
  );
}

function DownloadLink({ guide, button = false }: { guide: PdfGuide; button?: boolean }) {
  return (
    <a
      className={button ? 'button button--primary pdf-guide__button' : 'pdf-guide__download'}
      href={pdfGuideUrl(guide)}
      type="application/pdf"
      target="_blank"
      rel="noopener"
      data-guide={guide.key}
    >
      {button && <PdfIcon />}
      {guide.linkText}
    </a>
  );
}

/** The cover image, which downloads the PDF too. */
function Cover({ guide, width, eager = false }: { guide: PdfGuide; width: number; eager?: boolean }) {
  return (
    <a
      className="pdf-guide__cover"
      href={pdfGuideUrl(guide)}
      type="application/pdf"
      target="_blank"
      rel="noopener"
      title={`${guide.title} (PDF, ${guide.pages} pages)`}
    >
      <img
        src={pdfGuideCoverUrl(guide)}
        alt={guide.coverAlt}
        width={width}
        height={Math.round((width * 1036) / 800)}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
      />
    </a>
  );
}

const meta = (guide: PdfGuide) =>
  `PDF · ${guide.pages} ${guide.pages === 1 ? 'page' : 'pages'} · ${guide.size} · free`;

/** A single guide, inline on the docs page that covers the same task. */
export function PdfGuideCard({ guide: key }: { guide: string }) {
  const guide = getPdfGuide(key);
  // On the guide's own web page the card only offers the download.
  const here = useLocation().pathname.replace(/\/$/, '') === pdfGuidePagePath(guide);
  return (
    <aside className="pdf-guide pdf-guide--inline" aria-label={`Printable guide: ${guide.title}`}>
      <Cover guide={guide} width={96} />
      <div className="pdf-guide__body">
        <p className="pdf-guide__eyebrow">Printable guide</p>
        <p className="pdf-guide__title">
          {here ? guide.title : <Link to={pdfGuidePagePath(guide)}>{guide.title}</Link>}
        </p>
        <p className="pdf-guide__summary">{guide.summary}</p>
        <DownloadLink guide={guide} />
        <span className="pdf-guide__meta">
          {meta(guide)}
          {!here && (
            <>
              {' · '}
              <Link to={pdfGuidePagePath(guide)}>Read it online</Link>
            </>
          )}
        </span>
      </div>
    </aside>
  );
}

/** The download block on a guide's own web page: cover, button and what's in the file. */
export function PdfGuideDownload({ guide: key }: { guide: string }) {
  const guide = getPdfGuide(key);
  return (
    <aside className="pdf-guide pdf-guide--hero" aria-label={`Download ${guide.title} as a PDF`}>
      <Cover guide={guide} width={140} eager />
      <div className="pdf-guide__body">
        <p className="pdf-guide__eyebrow">Free printable guide</p>
        <p className="pdf-guide__title">{guide.title}</p>
        <p className="pdf-guide__summary">
          The same steps as this page, as a PDF to print or send to whoever does the job.
        </p>
        <DownloadLink guide={guide} button />
        <span className="pdf-guide__meta">{meta(guide)}</span>
      </div>
    </aside>
  );
}

/** The guides on one topic, as a grid of covers, for the setup guides page. */
export function PdfGuideGrid({ topic }: { topic: PdfGuideTopic }) {
  return (
    <div className="pdf-guide-library__grid">
      {PDF_GUIDES.filter((g) => g.topic === topic).map((guide) => (
        <article key={guide.key} className="pdf-guide pdf-guide--card">
          <Cover guide={guide} width={240} />
          <div className="pdf-guide__body">
            <h3 className="pdf-guide__title">
              <Link to={pdfGuidePagePath(guide)}>{guide.title}</Link>
            </h3>
            <p className="pdf-guide__summary">{guide.summary}</p>
            <Link className="pdf-guide__read" to={pdfGuidePagePath(guide)}>
              Read the steps online
            </Link>
            <DownloadLink guide={guide} />
            <span className="pdf-guide__meta">{meta(guide)}</span>
          </div>
        </article>
      ))}
    </div>
  );
}

function JsonLd({ data }: { data: object }) {
  return (
    <Head>
      <script type="application/ld+json">{JSON.stringify(data)}</script>
    </Head>
  );
}

function useSiteUrl() {
  return useDocusaurusContext().siteConfig.url.replace(/\/$/, '');
}

function documentLd(guide: PdfGuide) {
  return {
    '@type': 'DigitalDocument',
    name: `${guide.title} (PDF)`,
    description: guide.summary,
    url: pdfGuideUrl(guide),
    encodingFormat: 'application/pdf',
    image: pdfGuideCoverUrl(guide),
    numberOfPages: guide.pages,
    inLanguage: 'en',
    isAccessibleForFree: true,
    publisher: PUBLISHER,
  };
}

/** schema.org ItemList of every guide's web page, each carrying its PDF. */
export function PdfGuideSchema() {
  const site = useSiteUrl();
  return (
    <JsonLd
      data={{
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: 'Printable Aglyn setup guides',
        itemListElement: PDF_GUIDES.map((guide, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          url: `${site}${pdfGuidePagePath(guide)}`,
          name: guide.title,
        })),
      }}
    />
  );
}

/** schema.org HowTo for a guide's web page, with the PDF as its downloadable copy. */
export function PdfGuidePageSchema({
  guide: key,
  steps,
}: {
  guide: string;
  steps: { name: string; anchor: string }[];
}) {
  const guide = getPdfGuide(key);
  const site = useSiteUrl();
  const page = `${site}${pdfGuidePagePath(guide)}`;
  return (
    <JsonLd
      data={{
        '@context': 'https://schema.org',
        '@type': 'HowTo',
        name: guide.title,
        description: guide.summary,
        url: page,
        image: pdfGuideCoverUrl(guide),
        inLanguage: 'en',
        isAccessibleForFree: true,
        publisher: PUBLISHER,
        step: steps.map((s, i) => ({
          '@type': 'HowToStep',
          position: i + 1,
          name: s.name,
          url: `${page}#${s.anchor}`,
        })),
        associatedMedia: documentLd(guide),
      }}
    />
  );
}
