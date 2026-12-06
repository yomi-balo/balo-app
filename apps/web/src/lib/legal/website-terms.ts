import 'server-only';

/**
 * The Balo Website Terms & Conditions, ported word for word from the published Google Doc
 * "(Published) Website T&Cs" (reference copy: `docs/legal/balo-website-terms.md`).
 *
 * ⚠ Wording is the document's own, inconsistencies included: clause 3.1 ends without a full stop,
 * clause 5.2.5 has no space in "otherwise‘scrape’", and clause 1.2 carries its own bold. Curly
 * quotes are part of the text. Do not tidy them.
 *
 * Changing any word means a new `WEBSITE_TERMS_VERSION`; see
 * `docs/ops/changing-a-legal-document.md`. `legal-guard.test.ts` fails otherwise.
 *
 * `**bold**` and `*italic*` markers are the document's own formatting, read by `splitEmphasis`.
 */
import type { LegalDocumentContent } from './legal-catalog';
import type { TermsSection } from './terms';

export const WEBSITE_TERMS_TITLE = 'Website Terms & Conditions';

export const WEBSITE_TERMS_VERSION = '2025-01-24';

export const WEBSITE_TERMS_LAST_UPDATED_LINE = '*Last Updated: 24th January 2025*';

export const WEBSITE_TERMS_PREAMBLE: readonly string[] = [
  'The website located at www.balo.expert and all relevant domains and sub-domains (**Website**) is owned and operated by Balo Technologies Pty Ltd (**Balo Technologies, our, us**).',
  'Use of our Website and access to our Services are subject to terms and our conditions governing our relationship with you when you access our Website, interact with us via social media and when you access products or services from or through us or this Website. By continuing to interact with us in any way, including by acquiring services from or through us, you agree that you have read and understood, and agree to be bound by these terms and conditions.',
  'For the purposes of these terms and conditions, **Services** means the services provided by Balo Technologies and/or third party service providers as available for purchase and use on our Website from time to time.',
];

export const WEBSITE_TERMS: readonly TermsSection[] = [
  {
    id: 'access-to-website',
    title: 'Access to Website',
    clauses: [
      {
        text: 'If you disagree with any of these terms and conditions, you must stop using the Website and navigate away from it, and not access any Services from us.',
      },
      {
        text: 'Any changes to the terms and conditions will be highlighted in **bold** for a period of 14 days following the changes being made. You must stop using the Website if you do not agree to any change in our terms and conditions. You are deemed to accept the changes if you continue to use the Website after the changes have been made available on the Website.',
      },
      {
        text: 'It is your responsibility to check the terms and conditions for changes when you use the Website. Balo Technologies does not have any responsibility to inform you of changes beyond the requirements above.',
      },
    ],
  },
  {
    id: 'disclaimers',
    title: 'Disclaimers',
    clauses: [
      {
        text: 'Balo Technologies does not make any guarantee regarding your ability to access the Website, which may from time to time not be accessible or functional (whether wholly or partly).',
      },
      {
        text: 'To the greatest extent permissible by law, Balo Technologies gives no warranty and makes no representation, express or implied, as to:',
        children: [
          {
            text: 'the adequacy or appropriateness of any Services to you for your particular needs or purposes;',
          },
          {
            text: 'the truth, correctness, completeness or freedom from error of any content on the Website published by someone other than us;',
          },
          {
            text: 'any implied warranty or condition as to merchantability or fitness of any products or other goods or services for a purpose other than that for which they are commonly used; or',
          },
          {
            text: 'the appropriateness of the Services for your business or personal needs, or other applications of that product.',
          },
        ],
      },
      {
        text: 'Balo Technologies is not liable in any circumstances for special, indirect or consequential loss or any damages whatsoever resulting from loss or damage to property, injury, damage to reputation, loss of use, loss of data or loss of revenues or profits, whether in contract, tort, negligence or otherwise, arising out of or in connection with your use of the Website or the Services.',
      },
      {
        text: 'In any event, if any term, condition or obligation on our part is implied into these terms and conditions by law then our liability is limited (at our election), to the maximum extent permitted by law, to the value of the Services you have purchased, or the resupply of those Services.',
      },
    ],
  },
  {
    id: 'access-to-services',
    title: 'Access to Services',
    clauses: [
      {
        text: 'Access to Services from our Website is governed by Terms of Use that apply to Service Providers and Users. By accessing any Service you agree that you have read and agreed to the relevant Terms of Use which can be accessed www.balo.expert/terms-client',
      },
    ],
  },
  {
    id: 'content-and-intellectual-property-rights',
    title: 'Content and Intellectual Property Rights',
    clauses: [
      {
        text: 'The content and design of the Website, and the typeface, imagery and logos used to depict the goods on our Website form part of our intellectual property. Services may also be the subject of our intellectual property. Balo Technologies will defend the intellectual property rights in connection with our goods and the Website.',
      },
      {
        text: 'You acknowledge that the Services may contain intellectual property of third party service providers. You acknowledge and agree that you will not infringe the intellectual property of those third party service providers.',
      },
      {
        text: 'Title and ownership of our intellectual property shall not be transferred by virtue of your use of the Website.',
      },
      {
        text: 'Unless specifically authorised by us, or otherwise allowed by applicable laws, you may not copy, modify, publish, transmit, transfer or sell, reproduce, create derivative works from, distribute, perform, display, or in any way exploit any of the content on our Website, in whole or in part.',
      },
      {
        text: 'You agree to not offer Services purchased from us for resale. Additionally, you agree that you will not recreate, attempt to recreate, or assist others to recreate or attempt to recreate, a Service that competes with the Services by reference to our Services, or by using, reverse engineering, documenting or otherwise recording any aspect of Balo Technologies’ software or Services.',
      },
      {
        text: 'You acknowledge that Balo Technologies may from time to time make available to you information that by its nature is confidential, or which we mark as being confidential, but which does not include information that is in, or enters, the public domain other than by breach of an obligation of confidence owed to us, or where you can prove the information was already in your possession before we provided it to you. You agree that you will keep that information confidential and only use it for the purpose of enjoying the Services you have purchased, and for purposes required by law unless we consent to broader disclosure in writing.',
      },
    ],
  },
  {
    id: 'website-security',
    title: 'Website Security',
    clauses: [
      {
        text: 'Balo Technologies will do its best to maintain the Website so that you have constant use, but there will be times when your use may be interrupted.',
      },
      {
        text: 'You agree that you will not, and will not allow any other person to:',
        children: [
          {
            text: 'access the Services for any purpose other than for your own use of that product;',
          },
          {
            text: 'use the Website or products for any illegal, unlawful, improper or infringing purpose;',
          },
          {
            text: 'use spiders, data scrapers, viruses or other software which may threaten the integrity and security of the Website;',
          },
          {
            text: 'query the Website at a frequency likely to impact its accessibility for other users;',
          },
          {
            text: 'copy, reproduce, extract or otherwise‘scrape’ data from the site for any use other than to lawfully access and enjoy the Services or lawfully provide the Services (as applicable), or for any other lawful use permitted by Balo; or',
          },
          {
            text: 'upload, transmit, post or share any virus or similar computer code or software that may cause damage to, or violate the privacy of Balo Technologies’ data or the data of our customers.',
          },
        ],
      },
      { text: 'You agree to use the Website in accordance with any and all applicable laws.' },
    ],
  },
  {
    id: 'indemnity',
    title: 'Indemnity',
    clauses: [
      {
        text: 'To the greatest extent permissible by law, you agree to indemnify us against any claim or demand, including reasonable legal fees on a solicitor/client basis, made by any third party due to or arising in any way out of your use of the Website or Services, of infringement of any intellectual property or other right of any person.',
      },
      {
        text: 'You agree to hold Balo Technologies, its officers, agents and employees harmless from any loss or damage suffered by you in obtaining or enjoying a Service.',
      },
    ],
  },
  {
    id: 'miscellaneous-provisions',
    title: 'Miscellaneous provisions',
    clauses: [
      {
        text: 'If any of these terms and conditions are at any time held by any jurisdiction to be void, invalid or unenforceable, then it shall be treated as changed or reduced, only to the extent minimally necessary to bring it within the laws of that jurisdiction and to prevent it from being void and it shall be binding in that changed or reduced form. Subject to that, each provision or part thereof shall be interpreted as severable and shall not in any way affect any other of these terms.',
      },
      {
        text: 'No waiver by us, in exercising any right, power or provision in this document shall operate as a waiver of any other right or of that same right at a future time, nor shall any delay in exercise of any power or right be interpreted as a waiver.',
      },
      {
        text: 'If a dispute arises out of or in connection with these terms or any contract between you and us, then you agree to attempt to settle the dispute by engaging in good faith with us in a process of mediation before commencing arbitration or litigation.',
      },
      {
        text: 'Balo Technologies is not liable for any breach of our obligations resulting from causes beyond our reasonable control including internet outages, strikes or civil unrest, and restrictions imposed by law or regulation in any country in which our software is used.',
      },
      {
        text: 'Whilst we appreciate you may be accessing this website and our services outside of Australia, by doing so you agree that this document and any transactions governed by it will be governed by and construed in accordance with the law of Victoria, Australia. You submit to the exclusive jurisdiction of courts in Victoria, Australia. To the extent of any inconsistency between Australian laws and the laws where you access the website and our Services from, Australian law will prevail.',
      },
      {
        text: 'This document records the entire agreement between the parties as to its subject matter. It supersedes any prior understandings or agreements between the parties in connection with it.',
      },
      {
        text: 'You may not assign, delegate or novate these terms and conditions to any other person or body corporate without our written authority.',
      },
      {
        text: 'Balo Technologies retains the right to assign, delegate or novate these terms and conditions without notice.',
      },
    ],
  },
];

export const WEBSITE_TERMS_DOCUMENT: LegalDocumentContent = {
  title: WEBSITE_TERMS_TITLE,
  version: WEBSITE_TERMS_VERSION,
  lastUpdatedLine: WEBSITE_TERMS_LAST_UPDATED_LINE,
  preamble: WEBSITE_TERMS_PREAMBLE,
  sections: WEBSITE_TERMS,
  sourceModule: 'website-terms.ts',
};
