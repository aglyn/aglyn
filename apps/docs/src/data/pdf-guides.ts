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

// The printable PDF guides, and where each one is served.
//
// Every guide and its cover live in the aglyn-org workspace media library, in
// the "Guides" folder. To update a guide, open it there and use Details ›
// Replace file: the id and the address below stay the same, so every docs page
// and every aglyn.com page that links it serves the new file with no edit
// here. Never upload a second copy, which would mint a new id and leave the
// old address serving the old file.
//
// Only `pages` and `size` are copied from the file, so change those two
// when a replacement changes its length.
//
// Each guide also has a web version, a docs page beside the other docs on its
// topic (`path`), generated from the same source as the PDF so the two never
// disagree. /guides/setup-guides lists them all.

/** The org library's public address on aglyn.com, so the PDFs rank under aglyn.com. */
const ORG_MEDIA = 'https://aglyn.com/api/media/cdn/org:jWmGooWE3L';

export type PdfGuideTopic = 'domain' | 'selling' | 'workspace';

export interface PdfGuide {
  /** Key a docs page passes to `<PdfGuideCard guide="…" />`. */
  key: string;
  /** The web version's docs URL, beside the other docs on its topic. */
  path: string;
  topic: PdfGuideTopic;
  /** The guide's title, as printed on its cover. */
  title: string;
  /** One sentence on what the reader gets done. */
  summary: string;
  /** The words of the download link: says what the file is, never "click here". */
  linkText: string;
  /** Cover image alt text. */
  coverAlt: string;
  pages: number;
  /** Rounded, as shown to the reader. */
  size: string;
  pdfId: string;
  coverId: string;
  /** File name the library serves the PDF as. */
  fileName: string;
}

export const PDF_GUIDE_TOPICS: Record<PdfGuideTopic, string> = {
  domain: 'Your domain',
  selling: 'Payments, quotes and selling in person',
  workspace: 'Your workspace',
};

export const PDF_GUIDES: PdfGuide[] = [
  {
    key: 'connect-domain',
    path: '/building-sites/custom-domains/connect-a-domain',
    topic: 'domain',
    title: 'Connect your domain',
    summary:
      'Point a domain from any registrar at your Aglyn site: two DNS records, then Verify & connect. Your email is not touched.',
    linkText: 'Download the guide to connect your domain to Aglyn (PDF)',
    coverAlt:
      'Cover of the Aglyn guide Connect your domain, with its four steps at a glance and what changes and what stays the same.',
    pages: 4,
    size: '576 KB',
    pdfId: '0IcRoP0Hw6',
    coverId: 'r9zPkX4bth',
    fileName: 'aglyn-guide-connect-your-domain-any-registrar.pdf',
  },
  {
    key: 'connect-domain-godaddy',
    path: '/building-sites/custom-domains/connect-your-domain-from-godaddy',
    topic: 'domain',
    title: 'Connect your domain from GoDaddy',
    summary:
      'Step by step in GoDaddy’s DNS screen: point the main address and www at Aglyn, then connect it in Aglyn.',
    linkText: 'Download the GoDaddy domain setup guide (PDF)',
    coverAlt:
      'Cover of the Aglyn guide Connect your domain from GoDaddy, with its six steps at a glance.',
    pages: 5,
    size: '632 KB',
    pdfId: 'iM0tOBKpYl',
    coverId: '6S_tNkoUbz',
    fileName: 'aglyn-guide-connect-your-domain-from-godaddy.pdf',
  },
  {
    key: 'connect-domain-squarespace',
    path: '/building-sites/custom-domains/connect-your-domain-from-squarespace',
    topic: 'domain',
    title: 'Connect your domain from Squarespace',
    summary:
      'Remove Squarespace’s default records, add the two Aglyn records, and connect the domain, keeping it registered with Squarespace.',
    linkText: 'Download the Squarespace domain setup guide (PDF)',
    coverAlt:
      'Cover of the Aglyn guide Connect your domain from Squarespace, with its six steps at a glance.',
    pages: 5,
    size: '644 KB',
    pdfId: 'UyE-4UOf1j',
    coverId: 'lxfgLb0WNB',
    fileName: 'aglyn-guide-connect-your-domain-from-squarespace.pdf',
  },
  {
    key: 'connect-domain-shopify',
    path: '/building-sites/custom-domains/connect-a-domain-bought-through-shopify',
    topic: 'domain',
    title: 'Connect a domain bought through Shopify',
    summary:
      'Moving off Shopify with a Shopify domain: point it at your Aglyn site while your store is still open, and keep it renewing.',
    linkText: 'Download the guide to connect a Shopify domain to Aglyn (PDF)',
    coverAlt:
      'Cover of the Aglyn guide Connect a domain bought through Shopify, with its six steps at a glance.',
    pages: 5,
    size: '644 KB',
    pdfId: '6IAj_21uT3',
    coverId: '_0Uq0F-urT',
    fileName: 'aglyn-guide-connect-a-domain-bought-through-shopify.pdf',
  },
  {
    key: 'move-domain-from-shopify',
    path: '/building-sites/custom-domains/move-a-domain-from-shopify-to-aglyn',
    topic: 'domain',
    title: 'Move a domain from Shopify to Aglyn',
    summary:
      'Transfer a Shopify-bought domain and its yearly bill into your Aglyn workspace, bring its email records across, then close Shopify.',
    linkText: 'Download the guide to transfer a domain from Shopify to Aglyn (PDF)',
    coverAlt:
      'Cover of the Aglyn guide Move a domain from Shopify to Aglyn, with its four steps at a glance.',
    pages: 2,
    size: '403 KB',
    pdfId: 'lM3jyjpawQ',
    coverId: 'l0uxyJKHRm',
    fileName: 'aglyn-guide-move-a-domain-from-shopify-to-aglyn.pdf',
  },
  {
    key: 'move-domain-from-godaddy',
    path: '/building-sites/custom-domains/move-a-domain-from-godaddy-to-aglyn',
    topic: 'domain',
    title: 'Move a domain from GoDaddy to Aglyn',
    summary:
      'Transfer a GoDaddy domain and its yearly bill into your Aglyn workspace: unlock it, get the code, approve it, then bring its email records across.',
    linkText: 'Download the guide to transfer a domain from GoDaddy to Aglyn (PDF)',
    coverAlt:
      'Cover of the Aglyn guide Move a domain from GoDaddy to Aglyn, with its five steps at a glance.',
    pages: 3,
    size: '420 KB',
    pdfId: 'tOrparHNHM',
    coverId: 'oA6z5PbYMY',
    fileName: 'aglyn-guide-move-a-domain-from-godaddy-to-aglyn.pdf',
  },
  {
    key: 'payments-and-sales-tax',
    path: '/commerce-and-bookings/commerce/turn-on-payments-and-sales-tax',
    topic: 'selling',
    title: 'Set up payments with Stripe',
    summary:
      'Take card payments with a new Stripe login or the one you already have: set up payments, check Charges enabled, choose your sales tax and test an order.',
    linkText: 'Download the guide to set up payments with Stripe (PDF)',
    coverAlt:
      'Cover of the Aglyn guide Set up payments with Stripe, with its five steps at a glance.',
    pages: 3,
    size: '459 KB',
    pdfId: 'VE8ghtIMrX',
    coverId: 'GF5fkHF87C',
    fileName: 'aglyn-guide-turn-on-payments-and-sales-tax.pdf',
  },
  {
    key: 'quotes-and-proofs',
    path: '/commerce-and-bookings/commerce/send-quotes-and-proofs',
    topic: 'selling',
    title: 'Quotes and proofs, from request to paid',
    summary:
      'Price a job, attach the proof, send one private link, and let the customer approve and pay on the same page.',
    linkText: 'Download the quotes and proof approval guide (PDF)',
    coverAlt:
      'Cover of the Aglyn guide Quotes and proofs, from request to paid, with its six steps at a glance.',
    pages: 3,
    size: '419 KB',
    pdfId: 'WRtyZqv1IW',
    coverId: 'RfDDMHnOjf',
    fileName: 'aglyn-guide-quotes-and-proofs.pdf',
  },
  {
    key: 'point-of-sale',
    path: '/commerce-and-bookings/commerce/point-of-sale-and-card-readers',
    topic: 'selling',
    title: 'Point of sale and card readers',
    summary:
      'Know your register, order card readers, pair them when they arrive, and ring up your first in-person sale.',
    linkText: 'Download the point of sale and card reader setup guide (PDF)',
    coverAlt:
      'Cover of the Aglyn guide Point of sale and card readers, with its four steps at a glance.',
    pages: 3,
    size: '386 KB',
    pdfId: 'zdIN8jCfx1',
    coverId: 'f9mGR0bs0I',
    fileName: 'aglyn-guide-point-of-sale-and-card-readers.pdf',
  },
  {
    key: 'quickbooks',
    path: '/commerce-and-bookings/commerce/send-your-sales-to-quickbooks',
    topic: 'selling',
    title: 'Send your sales to QuickBooks',
    summary:
      'Connect QuickBooks Online so every sale, refund, fee and payout posts to the accounts you choose, with nothing to type in.',
    linkText: 'Download the QuickBooks Online setup guide (PDF)',
    coverAlt:
      'Cover of the Aglyn guide Send your sales to QuickBooks, with what it does and what it doesn’t.',
    pages: 3,
    size: '396 KB',
    pdfId: '27vbfIYxHB',
    coverId: '5-m6dB-fNM',
    fileName: 'aglyn-guide-send-your-sales-to-quickbooks.pdf',
  },
  {
    key: 'accept-invite',
    path: '/workspace-and-billing/teams-and-roles/accept-your-invite-and-add-your-card',
    topic: 'workspace',
    title: 'Accept your invite and add your card',
    summary:
      'For a workspace built for you: open the invitation, sign in, land in your workspace, and start your plan on Billing.',
    linkText: 'Download the guide to accept your Aglyn workspace invite (PDF)',
    coverAlt:
      'Cover of the Aglyn guide Accept your invite and add your card, with its four steps at a glance.',
    pages: 2,
    size: '321 KB',
    pdfId: 'eMTu7KHy-k',
    coverId: 'fmua15xcP_',
    fileName: 'aglyn-guide-accept-your-invite-and-add-your-card.pdf',
  },
];

export const pdfGuidePagePath = (guide: PdfGuide): string => guide.path;
export const pdfGuideUrl = (guide: PdfGuide): string => `${ORG_MEDIA}/${guide.pdfId}`;
export const pdfGuideCoverUrl = (guide: PdfGuide): string => `${ORG_MEDIA}/${guide.coverId}`;

export function getPdfGuide(key: string): PdfGuide {
  const guide = PDF_GUIDES.find((g) => g.key === key);
  if (!guide) {
    throw new Error(`Unknown PDF guide "${key}". Keys: ${PDF_GUIDES.map((g) => g.key).join(', ')}`);
  }
  return guide;
}
