import 'server-only';

/**
 * The Balo Privacy Policy, version 2 (BAL-681): new wording written for Balo 2.0, not a copy of
 * the January 2025 policy. It is shown at balo.expert/privacy.
 *
 * ⚠ Wording is the document's own, inconsistencies included: clause 1.1 lists its sources as
 * three bullets and a fourth bullet that carries the sentence's tail, and 1.4 ends with an
 * unnumbered paragraph. Curly quotes are part of the text. Do not tidy them.
 *
 * Changing any word means a new `PRIVACY_POLICY_VERSION`; see
 * `docs/ops/changing-a-legal-document.md`. `legal-guard.test.ts` fails otherwise.
 *
 * `**bold**` and `*italic*` markers are the document's own formatting, read by `splitEmphasis`.
 */
import type { LegalDocumentContent } from './legal-catalog';

/** ISO date of the published version. It names the PDF: `balo-privacy-policy-{version}.pdf`. */
export const PRIVACY_POLICY_VERSION = '2026-12-06';

export const PRIVACY_POLICY_DOCUMENT: LegalDocumentContent = {
  title: 'Privacy Policy',
  version: PRIVACY_POLICY_VERSION,
  lastUpdatedLine: '*Last Updated: 6 December 2026*',
  sourceModule: 'privacy-policy.ts',
  sections: [
    {
      id: 'what-is-a-privacy-policy',
      title: 'What is a Privacy Policy?',
      clauses: [
        {
          text: 'This Privacy Policy (**Policy**) sets out, in accordance with the:',
          children: [
            {
              text: '*Privacy Act 1988* (Cth) (**Privacy Act**), the Australian Privacy Principles (**APPs**) (if applicable);',
            },
            {
              text: 'For UK, EU & EMEA Residents: The *European General Data Protection Regulation* (**GDPR**); and',
            },
            {
              text: 'For California Residents: *California Consumer Privacy Act* of 2018 (**CCPA**)',
            },
            {
              text: 'the way in which Balo Technologies Pty Ltd (collectively, **our**, **us**, **or we**) may collect, store, use, disclose, manage and protect your personal information.',
            },
          ],
        },
        {
          text: '**Website**: when we refer to our Website it includes www.balo.expert and all associated websites and sub-domains. The site is an online platform that helps to connect consumers (**Users**) to service providers to facilitate the teaching, demonstrating and offering skills in the use of online platforms (including but not limited to Salesforce).',
        },
        {
          text: 'A **Service Provider** means a person who offers the provision of services and is an expert in that field (such as demonstrations, tutorials, instructions or guidance in a particular skill or area of expertise such as the use and optimization of Salesforce) to Users via the audio and/or video platform offered by the Website (**SP Services**), and who communicates with, or advertises to, Users via the Website.',
        },
        {
          text: 'By:',
          children: [
            { text: 'using and engaging our services generally;' },
            {
              text: 'accessing, subscribing to, downloading or using content or functions of this Website and its services;',
            },
            {
              text: 'requesting information on, enquiring about, using, receiving or providing feedback in relation to our services (online, in writing, by telephone or in person); or',
            },
            {
              text: 'otherwise providing, or consenting to the collection of, personal information by us or our agents or employees,',
            },
          ],
          after:
            'after this Policy has been brought to your attention, you acknowledge and consent to the use, collection, storage or disclosure of your personal information by us in accordance with this Policy and the Privacy Act.',
        },
        {
          text: 'If you **do not** agree to us handling your personal information in the manner set out in this Policy we will not be able to provide our services to you and you should not provide us with any personal information.',
        },
      ],
    },
    {
      id: 'what-is-personal-information',
      title: 'What is personal information?',
      clauses: [
        {
          text: 'We follow the definition of personal information given in the Privacy Act: *“Personal Information means information or an opinion about an identified individual, or an individual who is reasonably identifiable: (a) whether the information or opinion is true or not; and (b) whether the information or opinion is recorded in a material form or not.”*',
        },
        {
          text: 'And the GDPR definition of Personal Data: *“any information relating to an identified or identifiable natural person (‘data subject’); an identifiable natural person is one who can be identified, directly or indirectly, in particular by reference to an identifier such as a name, an identification number, location data, an online identifier or to one or more factors specific to the physical, physiological, genetic, mental, economic, cultural or social identity of that natural person”*',
        },
        {
          text: 'In some circumstances we may be required to collect and hold Sensitive Information. According to the Privacy Act, Sensitive Information includes but is not limited to: *“personal information, health, racial or ethnic origin, political opinions, membership of a political association, professional or trade association or trade union, religious beliefs or affiliations, philosophical beliefs, sexual orientation or practices, criminal record, biometric information that is to be used for certain purposes.”*',
        },
      ],
    },
    {
      id: 'what-kinds-of-personal-information-might-we-collect-and-hold',
      title: 'What kinds of personal information might we collect and hold?',
      clauses: [
        {
          text: 'The personal information we may collect, hold and process about you depends upon your relationship with us, the service you have requested from us and how you interact with us, for example, as a User, Service Provider, job applicants, volunteer or visitor to our Website. This information may vary depending on our specific needs.',
        },
        {
          text: '**Users and Service Providers.** When you enquire about our services or when you become a User or Service Provider (as applicable), a record is made which includes your personal information. We may collect the following kinds of personal information:',
          children: [
            {
              text: 'personal and contact details which includes your name, address, email address, telephone number and other identification information;',
            },
            {
              text: 'socio-demographic information such as age, date of birth, occupation, nationality and marital status;',
            },
            { text: 'identity documents such as drivers licence, birth certificate or passport;' },
            {
              text: 'information about how you interact with us and Service Providers such as details of when you call us or a Service Provider, use our services or access the SP Services, make an enquiry, provide feedback or make a complaint;',
            },
            {
              text: 'digital information including information such as location information (if enabled on your devices), IP address, details of the device and software used to access our Website and digital services;',
            },
            {
              text: 'call records when you contact us (we will let you know at the start of each phone call if the call is being recorded), when you communicate with us via the Site, or when you and another user of the Site (either a User or Service Provider) are connected using the Site;',
            },
            {
              text: 'audio and video recordings of sessions between Users and Service Providers held through the Website, and the transcripts, notes and summaries made from those recordings;',
            },
            {
              text: 'information we receive when you sign in with, or connect a calendar from, an account you hold with Google or Microsoft, as described in clause 5;',
            },
            {
              text: 'payment and billing information, such as your billing contact details, limited details of your payment method and, for Service Providers, the account details needed to pay you. Card details are collected and processed by our payment providers and we do not store full card numbers;',
            },
            {
              text: 'information required to provide a service or information you have requested, or respond to a request for a service; and',
            },
            {
              text: 'any other information relating to you that you provide to us directly or to a Service Provider or User (as applicable) directly via the Site.',
            },
          ],
        },
        {
          text: 'We limit the collection of Sensitive Information to when the information is reasonably necessary for, and directly related to, provision of our services and / or the SP Services and with your consent. Sensitive Information that we collect may include: racial information, and criminal records, or biometric information. We will treat your Sensitive Information appropriately and with utmost confidentiality and respect.',
        },
        {
          text: 'We will only keep your Sensitive Information whilst you consent to us doing so, or if we are required to by law or to protect a legal right. If you want us to destroy or de-identify your Sensitive Information you may request we do so in writing and unless legally required to retain it or it is needed to protect our legal rights, we will do so promptly. This may, however, limit our ability to serve and assist you.',
        },
        {
          text: '**Prospective employees, volunteers or applicants.** We collect personal information when recruiting staff or volunteers, such as your name, contact details, qualifications and employment history. Generally, we will collect this information directly from you.',
        },
        {
          text: 'We may also collect personal information from third parties in ways which you would reasonably expect (for example, from referees you have nominated or recruitment agencies). Before offering you a position, we may collect additional details such as your tax identifying number (for example, in Australia this would be your Tax File Number) and retirement fund account information (for example, in Australia this would be your superannuation account) and other information necessary to conduct background checks to determine your suitability for certain positions (for example, positions which involve working with children).',
        },
        {
          text: 'We will manage your TFN (if recorded) in accordance with the *Privacy (Tax File Number) Rule 2015 and the Taxation Administration Act 1953*. A breach of the Privacy (Tax File Number) Rule 2015 Employee Records is considered an interference with privacy under the Privacy Act.',
        },
        {
          text: '**Other individuals.** We may collect personal information about other individuals who are not Users or Service Providers such as contractors, and other individuals who interact with us on a commercial basis. The kinds of personal information we collect will depend on the capacity in which you are dealing with us. Generally, it would include your name, contact details, bank details, postal address and information regarding our interactions and transactions with you.',
        },
        {
          text: '**Visitors to our Website.** You may visit our Website without identifying yourself. If you identify yourself (for example, by providing your contact details in an enquiry), your personal information will be managed in accordance with this Policy.',
        },
      ],
    },
    {
      id: 'how-do-we-collect-personal-information',
      title: 'How do we collect personal information?',
      clauses: [
        {
          text: 'We collect personal information:',
          children: [
            {
              text: 'directly from you, for example, when you provide that information to us, we contact you or when you contact us;',
            },
            { text: 'when providing our services;' },
            {
              text: 'when you obtain or provide SP Services (as applicable), including through recordings and transcripts of sessions and through notes and summaries of those sessions prepared with artificial intelligence software;',
            },
            { text: 'when you participate in our services;' },
            {
              text: 'from Google or Microsoft, when you choose to sign in with, or connect a calendar from, an account you hold with them (see clause 5); and',
            },
            { text: 'from third parties who you have authorised to provide us with information.' },
          ],
        },
      ],
    },
    {
      id: 'what-information-do-we-receive-from-google-and-microsoft',
      title: 'What information do we receive from Google and Microsoft?',
      clauses: [
        {
          text: 'You can choose to sign in to the Website with a Google or Microsoft account. If you do, we receive from that provider your name, your email address, whether that email address has been verified, and your profile picture. We use this information to:',
          children: [
            {
              text: 'create your Balo account and sign you in;',
            },
            {
              text: 'show your name and picture on the Website;',
            },
            {
              text: 'send you emails about your account, starting with a welcome email;',
            },
            {
              text: 'if your email address is verified, check whether your organisation already uses Balo, by the domain of your email address, so that we can offer to add you to its workspace;',
            },
            {
              text: 'if your email address is verified, link your new account to sessions you were invited to as a guest using the same email address; and',
            },
            {
              text: 'link our record of how you use the Website to your account, as described in clause 10.3.',
            },
          ],
        },
        {
          text: 'A Service Provider can choose to connect a Google or Microsoft calendar to the Website. If you do, we:',
          children: [
            {
              text: 'read the list of your calendars and the times at which you are busy, so that we can show Users when you are available and avoid double bookings. We do not store the titles, descriptions or attendees of events that were not created through the Website;',
            },
            {
              text: 'create, update and remove calendar events for sessions booked through the Website; and',
            },
            {
              text: 'store the email address of the connected account and the names of your calendars, so that you can choose which calendars we check and where bookings are added.',
            },
          ],
        },
        {
          text: 'Calendar connections are operated for us by a specialist calendar service provider, which holds the access you grant on our behalf.',
        },
        {
          text: 'Our use of information received from Google APIs, and any transfer of that information to another app, follows the Google API Services User Data Policy, including its Limited Use requirements. In particular, we:',
          children: [
            {
              text: 'use that information only to provide and improve the features described in this clause 5;',
            },
            {
              text: 'do not sell it, do not use or transfer it for advertising, and do not transfer it to anyone else except to provide those features, to comply with the law or for security purposes, or as part of a merger, acquisition or sale of assets with your consent;',
            },
            {
              text: 'do not use it to develop, improve or train artificial intelligence or machine learning models; and',
            },
            {
              text: 'do not allow people to read it unless we have your agreement, it is necessary for security purposes or to comply with the law, or it has been aggregated and anonymised for our internal operations.',
            },
          ],
        },
        {
          text: 'You can disconnect a calendar at any time in your settings on the Website, and you can remove our access in your Google or Microsoft account settings. When you do, we stop accessing that calendar. You can ask us to delete information we received from Google or Microsoft by contacting us (see clauses 12.6 and 19).',
        },
      ],
    },
    {
      id: 'how-do-we-hold-and-secure-your-personal-information',
      title: 'How do we hold and secure your personal information?',
      clauses: [
        {
          text: 'We store your personal information digitally (unless legally required to retain it in hard copy format).',
        },
        {
          text: 'All digital material is secured using password protected computers and databases. Any digital transfer of personal information is via secure channels such as HTTPS where possible. If you sign in with a password, it is stored in hashed form by our sign-in provider. We do not store your password.',
        },
        {
          text: 'Our main database is hosted in Australia. We also use service providers that store or process personal information on our behalf, some of them outside Australia (see clause 11). We have agreements with those providers to keep all personal information they store secure, using reasonable and appropriate security methods.',
        },
        {
          text: 'Sessions between a User and a Service Provider held through the Website are recorded and may be transcribed. We tell you this before you join a session and while it is in progress. We use artificial intelligence software supplied by third party providers to tidy transcripts and to prepare notes, summaries and action items from them. Those providers process recordings and transcripts on our behalf.',
        },
        {
          text: 'We destroy or de-identify personal information in a secure manner when we no longer need it. For example, we generally destroy a record about a complaint after 7 years from when the complaint was resolved.',
        },
        {
          text: 'We conduct regular audits of our compliance with this Policy and the Privacy Act to ensure that our privacy framework is in line with industry best-practice.',
        },
      ],
    },
    {
      id: 'why-do-we-collect-hold-use-and-disclose-personal-information',
      title: 'Why do we collect, hold, use and disclose personal information?',
      clauses: [
        {
          text: 'We collect Personal Information for a number of reasons, including:',
          children: [
            {
              text: 'providing you or a third party with our services or information about our services;',
            },
            {
              text: 'sending communications you request or contacting you and responding to your enquiries;',
            },
            {
              text: 'providing third parties with information about you and your activities for the purpose of providing to you our products and/or services (for instance sending a calendar invitation for a session to its participants, or adding a booked session to a connected Google or Microsoft calendar);',
            },
            {
              text: 'to develop an artificial intelligence service which is able to provide answers to general, frequently asked questions of Users;',
            },
            {
              text: 'ensuring consistency of service across our business and other internal business purposes;',
            },
            { text: 'developing or refining our services as well as tailoring our services;' },
            {
              text: 'notifying you about changes to our Website, services, or activities we offer or provide via our website;',
            },
            { text: 'internal business purposes;' },
            {
              text: 'providing you with marketing material or contacting you in relation to our business, networking or promotional activities;',
            },
            { text: 'publishing testimonials you provide us; and' },
            {
              text: 'internal corporate purposes, corporate governance, auditing and record keeping.',
            },
          ],
        },
        {
          text: 'Our use of personal information may extend beyond the uses described above in clause 7.1, but will be restricted to purposes that we consider to be related to our functions and activities. This does not apply to information we receive from Google, which we use only as set out in clause 5.',
        },
        {
          text: 'We do not collect your personal information for the purpose of selling or providing it to third parties to directly market their services to you.',
        },
        {
          text: 'We may however disclose your personal information as part of a corporate restructure or sale of business.',
        },
      ],
    },
    {
      id: 'what-do-we-do-with-your-personal-information',
      title: 'What do we do with your personal information?',
      clauses: [
        {
          text: 'If we collect personal information, we may:',
          children: [
            {
              text: 'use that information for the purposes stated in this Policy and related purposes;',
            },
            { text: 'store that information in accordance with this Policy;' },
            {
              text: 'pass that information amongst entities we work with, our members, associated organisations, business partners or affiliates;',
            },
            {
              text: 'pass that information to third parties who provide products or services to us (including our accountants, auditors, lawyers, IT contractors, and other service providers, such as the providers of our hosting, sign-in, video, recording, transcription, artificial intelligence, calendar, payment, email, text message, analytics and error-monitoring services); and',
            },
            { text: 'provide that information to third parties as required or allowed by law.' },
          ],
        },
        { text: 'Information we receive from Google is passed on only as set out in clause 5.4.' },
      ],
    },
    {
      id: 'do-you-use-my-information-for-direct-marketing',
      title: 'Do you use my information for Direct Marketing?',
      clauses: [
        {
          text: 'We may use your personal information to communicate directly with you to promote our services.',
        },
        {
          text: 'We use direct marketing to provide you with information about our services that we believe you may be interested in.',
        },
        {
          text: 'If you receive direct marketing material from us, and do not wish to continue receiving it, please contact us by any of the methods stated in this Policy, asking to be removed from all future direct marketing programs. Once we have received your opt-out request, we will remove you from our direct marketing programs as soon as reasonably practicable.',
        },
      ],
    },
    {
      id: 'what-about-cookies-pixels-and-analytics',
      title: 'What about Cookies, pixels and analytics?',
      clauses: [
        {
          text: 'When you access our Website, or when you use our services, we may receive information about you via automated methods, including (but not limited to) use of a ‘cookie’, a ‘pixel’ or from other analytics software.',
        },
        {
          text: 'These are tools that our web server may direct your traffic to, send to your computer, or embed on a website, when you visit our Website. These tools help us provide services to you, and to recognise when you re-visit the Website, serve you customised content and to optimize your experience.',
        },
        {
          text: 'When you are signed in, these tools record how you use the Website and link that record to your account, including your email address. They can also record a replay of your screen activity on the Website, which helps us find and fix faults. We may also receive your IP address and information about what your computer technology is.',
        },
        {
          text: 'You may be able to change the settings of your browser so that cookies are not accepted generally or that you are provided with options to accept or reject them as they are sent to your browser.',
        },
      ],
    },
    {
      id: 'do-we-ever-send-your-information-overseas',
      title: 'Do we ever send your information overseas?',
      clauses: [
        {
          text: 'We are an Australian based organisation and our main database is hosted in Australia. Some of the service providers described in clause 8.1.4 store or process personal information overseas, including in the United States of America and the European Union.',
        },
        {
          text: 'We may upload images and / or footage to our Website from time to time. The Website may be hosted on an overseas server. Where applicable, in the event that your information is sent overseas, we will use our best endeavours to ensure that any overseas supplier will keep all personal information secure.',
        },
      ],
    },
    {
      id: 'can-you-access-your-personal-information-or-request-it-be-corrected',
      title: 'Can you access your personal information or request it be corrected?',
      clauses: [
        {
          text: 'You may request access to the personal information that we hold about you by contacting us. Upon receiving an access request we may request further details from you to verify your identity.',
        },
        {
          text: 'We reserve the right not to provide you with access to personal information if we cannot verify your identity to our reasonable satisfaction. An administrative fee may be charged to cover our costs in providing you with access to your personal information. This fee will be explained to you before it has been incurred.',
        },
        {
          text: 'We will respond to your access request within a reasonable period of time by:',
          children: [
            { text: 'providing you with access to your personal information;' },
            { text: 'rejecting your access request and providing you reasons for this rejection.' },
          ],
        },
        {
          text: 'Access requests may be denied where:',
          children: [
            { text: 'we believe your request is frivolous or vexatious;' },
            { text: 'we are entitled to reject a request by law;' },
            { text: 'we are unable to verify your identity; or' },
            { text: 'you have not paid the administrative fee (if any).' },
          ],
        },
        {
          text: 'If you believe that the personal information that we hold is inaccurate or otherwise requires correction, you may send us a correction request by contacting us. We will review your personal information and respond to the request within a reasonable period of time.',
        },
        {
          text: 'You may also ask us to delete your account and the personal information we hold about you, including information we received from Google or Microsoft, by contacting us. We will do so unless we are required or permitted by law to keep it.',
        },
      ],
    },
    {
      id: 'sensitive-information',
      title: 'Sensitive Information',
      clauses: [
        {
          text: 'We will only keep your Sensitive Information whilst you consent to us doing so, or if we are required to by law or to protect a legal right. If you want us to delete your Sensitive Information you may request we do so in writing. This may, however, limit our ability to serve and assist you.',
        },
      ],
    },
    {
      id: 'what-happens-if-you-want-to-deal-with-us-anonymously-or-using-a-pseudonym',
      title: 'What happens if you want to deal with us anonymously or using a pseudonym?',
      clauses: [
        {
          text: 'When contacting us, you can do so either anonymously or by using a pseudonym. If you do so, we may not be able to provide you with accurate or useful information, and you may not be able to access a full range of our services. Further, we may not be able to investigate incidents or complaints you have made.',
        },
      ],
    },
    {
      id: 'sale-or-transfer-of-business',
      title: 'Sale or transfer of business',
      clauses: [
        {
          text: 'Where we sell or negotiate the sale of our business to a buyer or prospective buyer we may share your personal information with them. We will ensure the confidentiality of your personal information is maintained in accordance with this Policy.',
        },
        {
          text: 'In the circumstances where your personal information is transferred to the buyer under a sale or becomes subject to a different privacy policy we will give notice to you by:',
          children: [
            { text: 'notice posted on our Website;' },
            { text: 'notice posted to our social media;' },
            { text: 'by electronic means, either email, text message or other similar method; or' },
            { text: 'by ordinary pre-paid post.' },
          ],
        },
        { text: 'You expressly consent to us issuing that notice via such methods.' },
      ],
    },
    {
      id: 'ccpa-notice',
      title: 'CCPA - Notice',
      clauses: [
        {
          text: 'This notice is to California residents and is supplementary to our Privacy Policy to explain your additional or specific rights as a Californian resident (if we’re deemed a CCPA Business). This provision will not apply to a significant portion of the persons who use our site or services.',
        },
        {
          text: 'You have the following rights:',
          children: [
            {
              text: 'right to request access to personal information we collect, use, disclose and if relevant sell up to two times per year;',
            },
            {
              text: 'right to request we delete personal information we collect from you, subject to applicable legal exceptions;',
            },
            { text: '(if relevant) right to opt-out of sale of personal information.' },
          ],
        },
        { text: 'To make an access or deletion request please contact us.' },
      ],
    },
    {
      id: 'gdpr-notice',
      title: 'GDPR - Notice',
      clauses: [
        {
          text: 'This notice is to European residents and is supplementary to this Policy to explain your additional or specific rights as a European resident.',
        },
        {
          text: 'The GDPR is the European Union (EU) data protection law. Australian-based organisations that offer goods or services to persons in the EU or who may access their Website are subject to such law.',
        },
        {
          text: 'From time to time, we may capture or collect personal information that passes through the EU. This might occur, for example, if a person in the EU accesses the Website and we collect analytical data about them, enquiries about our services from the EU, or if one of our customers gives us information about a person in the EU. If this occurs, we will treat the personal information received in accordance with this policy.',
        },
        {
          text: 'Where data is processed or monitored in the EU, you may have additional rights, such as:',
          children: [
            {
              text: 'the right to request that we delete your personal information (unless we require that information to comply with a legal obligation, or need it to bring or defend a legal claim);',
            },
            {
              text: 'the right to restrict our processing of your Personal Information (where it is inaccurate, would be unlawful to process, or where it has not been deleted due to us needing it to meet a legal obligation); and',
            },
            {
              text: 'right to data portability (the right to receive your personal information in a readable format); and',
            },
            { text: 'the right to object to the processing of personal information.' },
          ],
        },
        {
          text: 'A complete list of your rights may be viewed here: General Data Protection Regulation (GDPR) – Official Legal Text (gdpr-info.eu).',
        },
        {
          text: 'We also have certain obligations in relation to the management of a data breach, including:',
          children: [
            {
              text: 'we must advise the relevant statutory authority of a data breach within 72 hours of becoming aware of the breach; and',
            },
            {
              text: 'we must advise affected individuals without undue delay where there is a high risk to their rights and freedoms.',
            },
          ],
        },
      ],
    },
    {
      id: 'does-this-policy-ever-change',
      title: 'Does this Policy ever change?',
      clauses: [
        {
          text: 'From time to time we may make changes to this Policy. When we do, we will change the “Last Updated” date at the top of this Policy, and versions we replace will remain available from this page. Please make sure you review this Policy each time you visit our website to keep up to date on any changes.',
        },
      ],
    },
    {
      id: 'what-happens-if-you-have-a-question-or-complaint-about-how-we-have-handled-your-personal-information',
      title:
        'What happens if you have a question or complaint about how we have handled your Personal Information?',
      clauses: [
        {
          text: 'If you have a question or complaint, you can raise it with us by contacting us at info@balo.expert',
        },
        {
          text: 'We take all complaints seriously and will respond to you within a reasonable period of time, usually 30 days, unless we consider your complaint to be frivolous or vexatious or if we are unable to verify your identity.',
        },
        {
          text: 'If you are not satisfied with the way we have handled your complaint, you can make a complaint to the Office of the Australian Information Commissioner at http://oaic.gov.au.',
        },
      ],
    },
  ],
};
