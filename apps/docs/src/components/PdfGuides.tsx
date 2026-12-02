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
import React from 'react';

import {
  PDF_GUIDES,
  type PdfGuide,
  type PdfGuideTopic,
  getPdfGuide,
  pdfGuideCoverUrl,
  pdfGuideUrl,
} from '../data/pdf-guides';

function DownloadLink({ guide }: { guide: PdfGuide }) {
  return (
    <a
      className="pdf-guide__download"
      href={pdfGuideUrl(guide)}
      type="application/pdf"
      target="_blank"
      rel="noopener"
      data-guide={guide.key}
    >
      {guide.linkText}
    </a>
  );
}

function Cover({ guide, width }: { guide: PdfGuide; width: number }) {
  return (
    <a
      className="pdf-guide__cover"
      href={pdfGuideUrl(guide)}
      type="application/pdf"
      target="_blank"
      rel="noopener"
      tabIndex={-1}
      aria-hidden="true"
    >
      <img
        src={pdfGuideCoverUrl(guide)}
        alt={guide.coverAlt}
        width={width}
        height={Math.round((width * 1036) / 800)}
        loading="lazy"
        decoding="async"
      />
    </a>
  );
}

const meta = (guide: PdfGuide) =>
  `PDF · ${guide.pages} ${guide.pages === 1 ? 'page' : 'pages'} · ${guide.size}`;

/** A single guide, inline on the docs page that covers the same task. */
export function PdfGuideCard({ guide: key }: { guide: string }) {
  const guide = getPdfGuide(key);
  return (
    <aside className="pdf-guide pdf-guide--inline" aria-label={`Printable guide: ${guide.title}`}>
      <Cover guide={guide} width={96} />
      <div className="pdf-guide__body">
        <p className="pdf-guide__eyebrow">Printable guide</p>
        <p className="pdf-guide__title">{guide.title}</p>
        <p className="pdf-guide__summary">{guide.summary}</p>
        <DownloadLink guide={guide} />
        <span className="pdf-guide__meta">{meta(guide)}</span>
      </div>
    </aside>
  );
}

/** The guides on one topic, as a grid of covers, for the printable guides page. */
export function PdfGuideGrid({ topic }: { topic: PdfGuideTopic }) {
  return (
    <div className="pdf-guide-library__grid">
      {PDF_GUIDES.filter((g) => g.topic === topic).map((guide) => (
        <article key={guide.key} className="pdf-guide pdf-guide--card">
          <Cover guide={guide} width={240} />
          <div className="pdf-guide__body">
            <h3 className="pdf-guide__title">{guide.title}</h3>
            <p className="pdf-guide__summary">{guide.summary}</p>
            <DownloadLink guide={guide} />
            <span className="pdf-guide__meta">{meta(guide)}</span>
          </div>
        </article>
      ))}
    </div>
  );
}

/** schema.org ItemList of every guide, so search engines read them as documents. */
export function PdfGuideSchema() {
  const itemList = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'Printable Aglyn setup guides',
    itemListElement: PDF_GUIDES.map((guide, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      item: {
        '@type': 'DigitalDocument',
        name: guide.title,
        description: guide.summary,
        url: pdfGuideUrl(guide),
        encodingFormat: 'application/pdf',
        image: pdfGuideCoverUrl(guide),
        inLanguage: 'en',
        isAccessibleForFree: true,
        publisher: { '@type': 'Organization', name: 'Aglyn', url: 'https://aglyn.com' },
      },
    })),
  };
  return (
    <Head>
      <script type="application/ld+json">{JSON.stringify(itemList)}</script>
    </Head>
  );
}
