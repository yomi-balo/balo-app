import 'server-only';

/**
 * The Balo User (aka Clients) Terms & Conditions, ported word for word from the published Google
 * Doc "(Published) User T&Cs".
 *
 * ⚠ Wording is the document's own, inconsistencies included: "Faciliator" (1.5.1), "Service
 * Provide" (10.3) and "Balo Technologies’ in its capacity" (opening paragraph 4) are misspelt,
 * clause 3.2 points to "clause 18" for dispute resolution (which is section 19), clauses 3.7,
 * 11.4, 12.1 and 12.1.1 end without punctuation, 4.7 never closes its bracket, under 19.3.4(a)
 * item iii is the tail of item ii numbered as its own item, and "Subscription" in 7.6 is not
 * defined. Curly quotes are part of the text. Do not tidy them.
 *
 * Changing any word means a new `USER_TERMS_VERSION`; see
 * `docs/ops/changing-a-legal-document.md`. `legal-guard.test.ts` fails otherwise.
 *
 * `**bold**` and `*italic*` markers are the document's own formatting, read by `splitEmphasis`.
 */
import type { LegalDocumentContent } from './legal-catalog';
import type { TermsSection } from './terms';

export const USER_TERMS_TITLE = 'User (aka Clients) - Terms & Conditions';

/** ISO date of the published version. It names the PDF: `balo-user-terms-{version}.pdf`. */
export const USER_TERMS_VERSION = '2025-07-23';

/** The document's own "Last Updated" line, italic. */
export const USER_TERMS_LAST_UPDATED_LINE = '*Last Updated: 23rd July 2025*';

/** Unnumbered paragraphs between the Last Updated line and clause 1. */
export const USER_TERMS_PREAMBLE: readonly string[] = [
  'These Terms and Conditions of Use, which include our Privacy Policy (a copy of which can be accessed at www.balo.expert/privacy) (together **Terms**) apply to the website located at www.balo.expert, and all associated web sites, sub-domains, platforms, forums or marketplaces and mobile applications (**Site**). The Site is owned and operated by Balo Technologies Pty Ltd (**Balo Technologies**, **our**, **us**, or **we**).',
  'The site is an online platform that helps to connect consumers (**Users**) to Service Providers to facilitate teaching, consulting, demonstrating and offering skills to achieve development of skill sets in the use of online platforms (including but not limited to Salesforce). The provision of online tools, apps, forums, market places and information to Users and Service Providers by us (each a **Service**) are governed not only by these Terms, but also by any service agreement in place between you and us in relation to those Services. If there is any conflict or inconsistency between the Terms and a service agreement, the service agreement will prevail.',
  'A **Service Provider** means a person or entity who offers the provision of demonstrations, advice or other services to Users, and who communicates with, or advertises to, Users via the Site.',
  'A **Facilitator** refers to Balo Technologies’ in its capacity as a provider of software tools, communications infrastructure and payment facilitation, and not as a party to any agreement between Service Providers and Users.',
  '**User** **Agreement** means the legally binding contract entered into directly between a User and a Service Provider in relation to SP Services, which may be based on a standardized form supplied by Balo Technologies or otherwise negotiated between the parties.',
  'Unless there is a statement, expression or agreement expressly to the contrary, these Terms shall also apply to the provision of Services by us.',
  'If you have any questions about these Terms, please contact us by emailing info@balo.expert',
];

export const USER_TERMS: readonly TermsSection[] = [
  {
    id: 'acceptance-of-these-terms',
    title: 'Acceptance of these Terms',
    clauses: [
      {
        text: 'Your use of the Site and/or our Services and its content (including text, apps, images, media, sound, video, social media posts or downloadable documentation and newsletters) is governed by these Terms.',
      },
      {
        text: 'By using the Site, you agree to these Terms; if you do not or cannot agree, you must stop using the Site immediately.',
      },
      {
        text: 'These Terms apply to all uses of the Site including your use of sections of the Site that are subject to additional specific terms and conditions which will apply even if you fail to review those specific terms and conditions.',
      },
      {
        text: "Any agreement for services formed between you and a Service Provider through the Site constitutes a separate legal contract between you and that Service Provider. Balo Technologies is not a party to that contract and bears no responsibility for the performance of either party's obligations under that contract.",
      },
      {
        text: 'You acknowledge and agree that:',
        children: [
          {
            text: 'Balo Technologies acts solely as the Faciliator, being a platform provider that facilitates connections between Users and Service Providers but does not provide SP Services itself;',
          },
          {
            text: 'Balo Technologies is not a party to any contract or User Agreement entered into between a User and a Service Provider. Balo Technologies bears no responsibility or liability for the content, performance, quality, accuracy or legality of any SP Services;',
          },
          {
            text: 'you are solely responsible for assessing the suitability of any Service Provider for your specific needs;',
          },
          {
            text: 'you are entering into a direct contractual relationship with Service Providers when you engage their services;',
          },
          {
            text: 'Balo Technologies does not endorse, guarantee, or warrant the quality, safety, or legality of any SP Services or the truth or accuracy of information provided by Service Providers;',
          },
          {
            text: 'you will provide accurate and complete information to Service Providers as necessary for the provision of SP Services; and',
          },
          {
            text: 'you will comply with all reasonable requests from Service Providers necessary for the provision of SP Services and shall not make any request or engage in conduct that undermines or circumvents the proper functioning of the Site or any User Agreement.',
          },
        ],
      },
    ],
  },
  {
    id: 'eligibility-to-use-the-site',
    title: 'Eligibility to use the Site',
    clauses: [
      {
        text: 'Unless otherwise expressly approved by us, we do not authorise or permit any person under the age of 18 or any person who lacks mental capacity to access or use the Site (**unauthorised persons**). An adult with appropriate representative capacity may access the Site on behalf of an unauthorised person subject to their acceptance of these Terms.',
      },
    ],
  },
  {
    id: 'balo-technologies',
    title: 'Balo Technologies',
    clauses: [
      {
        text: 'The purpose of the Site is to:',
        children: [
          {
            text: 'assist you to find an experienced person (each a **Service Provider**) who can consult with and train you to learn how to best use, optimise or deploy online services, address specific issues, or fix certain technical difficulties in programs such as (but not limited to) Salesforce, or to complete a particular project;',
          },
          {
            text: 'allow you to book a 1:1 video session (or multiple sessions) with your chosen Service Provider;',
          },
          { text: 'facilitate the video session; and' },
          { text: 'bill you for any charges associated with that session.' },
        ],
      },
      {
        text: 'Balo also allows Service Providers to provide quotes for completing projects for Users via the Site. If a User approves a quote, payment will be taken from the User, but only paid to the Service Provider once the work has been completed and approved, or determined pursuant to the Dispute Resolution provisions in clause 18, below.',
      },
      {
        text: 'To help you find the right person for the job, we allow Service Providers to post profiles and advertisements on the Site (each a **Listing**). A Listing will show you what a Service Provider can offer, their claimed experience and qualifications, and any verifications that they have undertaken with us.',
      },
      {
        text: 'Once you have selected a Service Provider, the Site will allow you to view their provided availability, and to request a booking (**Booking**). A User may be permitted to call a Service Provider immediately if they are available, and if the Site supports doing so at that point in time.',
      },
      {
        text: 'To make a Booking or call a Service Provider, you must first purchase credits. You can purchase credits either as an individual or on behalf of a company that you are associated with. If you purchase credits as an individual, the credits must be used by yourself personally. If you purchase credits on behalf of a company, any person approved by that company may use the credits. Credits cannot be withdrawn as cash, transferred to other users, or redeemed for any form of currency or services outside of the Site. You may be eligible to receive bonus credits depending on the service package that you have chosen. If you choose to downgrade your service package, and as a result are no longer eligible for bonus credits, you will lose any unused bonus credits previously accumulated.',
      },
      {
        text: 'Whilst Balo Technologies vets Service Providers to ensure that they are highly skilled, have sufficient experience and suitable references, and monitors client feedback and reviews, we do not moderate Listings after a Service Provider has been accepted onto our platform. Balo Technologies does not warrant the accuracy of any Listing, and you agree that you will not hold Balo Technologies responsible for any consequences resulting from false or misleading information provided by a Service Provider, poor quality services, or any other aspect of your interactions with Service Providers. If you agree to hire a Service Provider, you will be entering into a contract directly with the Service Provider (and not with Balo Technologies). At no time will Balo Technologies be a party to any agreement formed between Users and Service Providers.',
      },
      {
        text: 'You acknowledge that you are solely responsible for assessing the suitability and appropriateness of any Service Provider or SP Services for your specific requirements',
      },
      {
        text: 'A Booking will be confirmed when we have verified that you have sufficient credits to make the Booking, and the Service Provider accepts the Booking. In the event that a Service Provider cannot complete your Booking as scheduled, we will contact you to reschedule the Booking until a mutually convenient time.',
      },
      {
        text: 'If you cancel your Booking at least 15 minutes before the time your Booking is scheduled to commence, credits will not be deducted from your account. If you fail to cancel or reschedule your Booking at least 15 minutes before the scheduled commencement time, or you do not show up to your Booking, Balo may (in its absolute discretion) debit the full number of credits anticipated to be charged for the relevant Service.',
      },
      {
        text: 'Where we process payments on behalf of a Service Provider, we do so only as a billing agent, and you agree that any dispute about charges will be between you and the Service Provider (and will not involve Balo Technologies).',
      },
      {
        text: 'You agree and acknowledge that the contract formed between you and any Service Provider constitutes a User Agreement and you assume all associated risk. Balo Technologies does not mediate, monitor or enforce User Agreements unless specifically stated elsewhere in these Terms.',
      },
      {
        text: 'We may, from time to time, state whether we have sighted a relevant qualification from a Service Provider on the Listing. Where this occurs, we warrant only that we have sighted a document that appears to be a legitimate and genuine document, and you agree that you will not place any reliance on such a statement. Whilst we will always act in good faith when assessing and providing verifications, we will not conduct further research ourselves, and you should always conduct an independent search of public licensing registers before relying upon the advice of a Service Provider to ensure they are appropriately qualified to give the advice they propose to provide.',
      },
      {
        text: 'You acknowledge and agree that:',
        children: [
          {
            text: 'any advice, guidance, information, or services provided by Service Providers via the Site is provided at your own risk;',
          },
          {
            text: 'implementing or acting upon any such advice, guidance, information, or services may carry inherent risks and uncertainties;',
          },
          { text: 'outcomes cannot be guaranteed; and' },
          {
            text: 'you should exercise your own judgment and, where appropriate, seek independent professional advice before implementing any significant changes based on advice received via the Site.',
          },
        ],
      },
      {
        text: 'Information provided by a Service Provider to a User when providing Services has not been reviewed or verified by us. Balo Technologies does not endorse, support or confirm the quality or appropriateness of the Service Providers for any particular skill or scenario unless we have expressly stated otherwise. Please conduct your own research and seek appropriate and relevant independent advice prior to engaging a Service Provider.',
      },
      {
        text: 'If you believe there to be an improper statement on the Site, or have a query regarding a statement or verification, please contact us at info@balo.expert',
      },
    ],
  },
  {
    id: 'fees',
    title: 'Fees',
    clauses: [
      {
        text: 'Any credits as described in clause 3.5 purchased to access the Services which remain unused will expire after 24 months. You may request a refund of credits (other than bonus credits) before their expiry. Refunds will be subject to deductions equal to the costs incurred by Balo Technologies in processing both the initial purchase of credits and their refund (such as transaction fees, currency conversion fees). The amount refunded may also vary dependent upon fluctuations in currency values.',
      },
      {
        text: 'When you purchase a session with a Service Provider, you will be charged a fee. Fees are set by the Service Provider and charged through Balo Technologies (who act only as a billing agent). We may separately also charge fees when you make a Booking in relation to our provision of the Site and its features to you, as well as third party costs such as currency conversion or transaction fees. You acknowledge that any fee Balo Technologies charge in relation to a Booking is separate and distinct from the fee you pay to a Service Provider, as Balo Technologies is not a party to your engagement of the Service Provider.',
      },
      {
        text: 'Any dispute as to the amount of the fees charged by a Service Provider must be raised directly with the Service Provider, not Balo Technologies.',
      },
      {
        text: 'If you believe you are entitled to a refund, you must seek approval from the Service Provider for the refund to be paid. We reserve the right to decline to process a refund in the event the Service Provider has not authorised it.',
      },
      {
        text: 'You agree to pay the fees using either a valid credit card or via bank transfer (or via any other form of payment as we may allow from time to time) without set off, abatement or deduction.',
      },
      {
        text: 'Where you are charged an incorrect fee, or where a fee is listed incorrectly in error, we may in our absolute discretion decline to provide you with the Service you have requested (and provide you with a refund), or else seek to recover from you the correct fee if it should have been clear to you what the correct fee was at the time of you purchasing access to the Service.',
      },
      {
        text: 'You agree to provide us with current and complete information as required for payment (which may include full legal name, email address, credit card details and billing information.',
      },
      {
        text: 'If your payment is declined (for example, because of incorrect payment details or insufficient funds) we may cancel or suspend your access to the Services until payment has been received. You remain responsible for any outstanding payments owing to us and you authorise us to charge any outstanding payments to your updated payment method.',
      },
      {
        text: 'Where payment for SP Services is processed by Balo Technologies, it is received by Balo Technologies strictly in its capacity as a billing agent and not as a principal. Balo Technologies does not hold funds on trust for Users or Service Providers.',
      },
      {
        text: 'You acknowledge that all amounts payable under or in connection with our Services are expressed on a tax-inclusive basis unless explicitly stated otherwise. If any tax is applicable under these Terms, the User must pay an additional amount equal to the amount of tax that is payable. For example, if you are located in Australia and GST is required to be charged in respect of the Service then you acknowledge that all amounts payable under or in connection with our Services are expressed on a GST-exclusive basis unless explicitly stated otherwise. Words or expressions used in this clause 4 which are defined in the GST Law have the same meaning in this clause. If any supply made in accordance with these Terms is a taxable supply, the recipient must pay to the supplier, in respect of that taxable supply, an additional amount equal to the GST payable by the supplier in respect of that taxable supply. In this clause 4: **GST** **Law** means *A New Tax System (Goods and Services Tax) Act* 1999 as amended or replaced from time to time and also includes any associated legislation and delegated legislation.',
      },
      {
        text: 'Where any indemnity, reimbursement or similar payment under these Terms is based in any cost, expense or other liability, it shall be reduced by any input tax credit entitlement in relation to the relevant cost, expense or other liability.',
      },
    ],
  },
  {
    id: 'balo-account',
    title: 'Balo Account',
    clauses: [
      {
        text: 'Access to certain parts of the Site and some Services require you to create an account (**Balo Account**). In doing so, we will collect certain information from you that is necessary to create your Balo Account. We will use and disclose this information for the purposes of operating Balo Technologies, in accordance with our Privacy Policy. You must ensure that all information provided to us is accurate and remains up to date at all times.',
      },
      {
        text: 'We do not guarantee that the Site:',
        children: [
          { text: 'will be accessible or functional (whether wholly or partly) at all times; or' },
          {
            text: 'is free from viruses or anything else which may damage any computer which accesses our Site or any data on such a computer.',
          },
        ],
      },
      {
        text: 'You are responsible for configuring the technology you use to access our Site. You should use your own virus protection software.',
      },
      {
        text: 'We may suspend or withdraw or restrict the availability of all or any part of our Site for business, operational or any other reason at any time. We will try to give you reasonable notice of any suspension or withdrawal (but are not required to do so).',
      },
      {
        text: 'You are also responsible for ensuring that all persons who access our Site through your internet connection are aware of these Terms and other applicable terms and conditions, and that they comply with them.',
      },
      {
        text: 'By holding a Balo Account and providing personal information to us, you consent, and (where relevant) represent that where you provide personal information that relates to another person, that person has consented, to the collection, use, storage, disclosure and other handling of that information as described in these Terms and our Privacy Policy.',
      },
      {
        text: 'We may also ask you to consent to additional activities in relation to your personal information from time to time. You can choose to grant or withhold this additional consent without affecting your normal use of the Site.',
      },
    ],
  },
  {
    id: 'passwords-and-security',
    title: 'Passwords and Security',
    clauses: [
      {
        text: 'When you register and activate your Balo Account, you can choose your username and password. You are responsible for maintaining the confidentiality of the information used to access your Balo Account, including your password, and for any and all activity that occurs under your Balo Account as a result of your failing to keep this information secure and confidential.',
      },
      {
        text: 'You agree to notify us immediately of any unauthorised use of your Balo Account or password, or any other breach of security. You may be held liable for losses incurred by us or any other user of or visitor to the Site due to someone else using your Balo Account profile, password or Balo Account as a result of your failing to keep your account information secure and confidential.',
      },
      {
        text: 'You may not use anyone else’s Balo Account profile, password or Balo Account at any time without the express permission and consent of the holder of that account profile, password or account. We cannot and will not be liable for any loss or damage arising from your failure to comply with these obligations.',
      },
    ],
  },
  {
    id: 'cancellation-and-suspension',
    title: 'Cancellation and Suspension',
    clauses: [
      {
        text: 'You may close or suspend your Balo Account at any time through your account settings. When you close or suspend your Balo Account, you will no longer be entitled to access or utilise the Services until you re-activate your Balo Account.',
      },
      {
        text: 'You may terminate your Balo Account if we are in breach of a material term of these Terms, and we fail to remedy that breach within 28 days’ of receiving written notice to remedy such breach.',
      },
      {
        text: 'We may immediately suspend or cancel your Balo Account or access to the Site if:',
        children: [
          {
            text: 'you are, or we reasonably suspect that you are in breach of these Terms (including any obligation to pay fees) or other contract with us;',
          },
          {
            text: 'we reasonably believe that Balo Technologies or our affiliates are, or are likely to be, in breach of law or brought into disrepute, as a result of the provision of, or your use of, the Services;',
          },
          {
            text: 'we are required to do so in order to comply with an order, instruction or request of a regulatory authority; or',
          },
          { text: 'we have a reasonable belief that you are in breach of any applicable law.' },
        ],
      },
      {
        text: 'We will not be responsible for any loss, cost, damage or liability that may arise as a result of our cancellation or suspension of your access to the Site.',
      },
      {
        text: 'If your Balo Account is cancelled, we may, in our discretion, delete any data, content or materials that have been provided to us in connection with your use of the Site.',
      },
      {
        text: "We may cancel your Subscription or access to the Site for any or no reason with a minimum of 7 days' notice to you.",
      },
      {
        text: 'Immediately upon closure of your Balo Account, any unused credits that remain on your account will expire. It is your responsibility to request a refund of any unused credits that are eligible for a refund **prior to** closing your Balo Account.',
      },
    ],
  },
  {
    id: 'privacy',
    title: 'Privacy',
    clauses: [
      {
        text: 'We value your privacy and we take the security of your personal information seriously. Our Privacy Policy sets out how we will collect, hold, use and/or disclose your personal information.',
      },
      {
        text: 'These Terms incorporate our Privacy Policy and you are taken to have read and accepted the policy.',
      },
    ],
  },
  {
    id: 'communications',
    title: 'Communications',
    clauses: [
      {
        text: 'You agree to:',
        children: [
          {
            text: "conduct all communications with Service Providers through the Site's communication tools;",
          },
          {
            text: "not share personal contact details with Service Providers for the purpose of circumventing the Site's payment systems or other features;",
          },
          {
            text: 'report any requests from Service Providers to communicate or transact outside the Site; and',
          },
          {
            text: "not use the Site's communication tools to harass, abuse, or send unsolicited messages to other Users or Service Providers.",
          },
        ],
      },
      {
        text: 'When you give us your email address, you are consenting to receiving all required notices and correspondence from us via email to your email address. You must contact us immediately if there are any changes to your email address.',
      },
      {
        text: 'Where you enquire about a Service Provider or a particular service offered by third parties (including by making a Booking request) we may provide your contact details and personal information to enable third parties to assist you with that enquiry or request.',
      },
      {
        text: 'We may also use your email to respond to a query that has been submitted via the Site.',
      },
      {
        text: 'By using the Site, or communicating with us by e-mail, you acknowledge and agree that Internet transmissions, including e-mails, are never completely private or secure. This means that even if a particular transmission is encrypted, you understand that any message or information you send to the Site may be read or intercepted by others.',
      },
    ],
  },
  {
    id: 'inappropriate-use-and-content',
    title: 'Inappropriate use and content',
    clauses: [
      {
        text: 'Except as otherwise specified in these Terms, the provision of Services is for your personal, non-commercial use only.',
      },
      {
        text: 'You may not modify, copy, distribute, transmit, display, perform, reproduce, publish, license, commercially exploit, create derivative works from, transfer, or sell any content, software, products or services contained within the Site (including any Service).',
      },
      {
        text: 'You agree that it is a term of use for the Site that you will only communicate with Service Providers via the Site, and you agree not to seek to communicate with, or engage a Service Provider, solicit, or agree with, or seek to induce, a Service Provide to communicate or enter into an agreement outside of the Site.',
      },
      {
        text: 'You must not circumvent, attempt to circumvent, or encourage others to circumvent the Site’s payment systems, verification mechanisms or communication controls. This includes soliciting or offering off-platform transactions that undermine the purpose of the Site or the revenue model of Balo Technologies.',
      },
      {
        text: 'You acknowledge that we, and any moderator we engage, may undertake certain actions, at our sole discretion, where we consider there has been unacceptable activity we may take the following action:',
        children: [
          { text: 'contact you directly and/or issuing a warning;' },
          {
            text: 'immediately remove, hide or edit information or documents posted to the Site, or move a post to a more appropriate section of the Site without notification;',
          },
          {
            text: 'terminate or temporarily suspend access to your Balo Account, or your ability to publicly post on the Site upon reasonable notice to you where practicable; or',
          },
          { text: 'report the activity to law enforcement, regulators or other authorities.' },
        ],
      },
      {
        text: 'You must not use the Site to send unsolicited communications to recipients who have not given you permission. You must not email, post or submit any defamatory, offensive, illegal or inappropriate material or any material which infringes a third party’s intellectual property rights or which contains a virus, worm, Trojan horse or other code that manifests contaminating or destructive properties. You must not attempt to modify or damage the Site and you must not use or target the Site in connection with a denial of service attack. You must not impersonate any person or entity or enter a fictitious name or purport to be authorised to represent any person or entity if not authorised to do so. You must not cause or permit any other person to engage in any of these activities (e.g. by providing them with access to your computer or by providing password information to them).',
      },
      {
        text: 'To the extent permitted by law, we are not liable for defamatory, offensive, illegal or inappropriate content available at the Site or accessed from the Site and the risk of injury from such content rests entirely with you.',
      },
    ],
  },
  {
    id: 'warranty',
    title: 'Warranty',
    clauses: [
      {
        text: 'You warrant that you will keep your credentials required to login to the Site confidential and will make all reasonable efforts necessary to ensure your credentials are not shared with any other person.',
      },
      {
        text: 'We do not attempt to exclude any conditions, warranties, rights or remedies which you may have pursuant to legislation to the extent that those conditions, warranties, rights and remedies cannot be excluded by agreement (**non-excludable rights**).',
      },
      {
        text: 'Subject to any non-excludable rights: (a) the Site and its content are provided on an "as is" basis; and (b) all express or implied conditions or warranties of any kind (including but not limited to any warranties of merchantability, fitness for a particular purpose, freedom from contamination by computer viruses, non-infringement of proprietary rights and the accuracy, adequacy, currency, suitability, completeness, legality, reliability or usefulness of any content or other part of the Site) are excluded.',
      },
      {
        text: 'To the extent permitted by law, we make no representations or warranties as to the suitability, reliability, timeliness or accuracy of any SP Services. You rely on any such services and any information provided by Service Providers entirely at your own risk',
      },
    ],
  },
  {
    id: 'indemnity',
    title: 'Indemnity',
    clauses: [
      {
        text: 'You agree to indemnify us and keep us indemnified against all claims, liabilities, expenses (including legal fees on a solicitor-client basis) or losses that may be made against or sustained by us arising from',
        children: [
          { text: 'your breach of these Terms' },
          {
            text: 'any dispute, controversy, or claim between you and a Service Provider, including any claim brought by a Service Provider against Balo Technologies due to your conduct;',
          },
          { text: 'your use of, misuse of, or inability to use, the Site;' },
          { text: 'any content you submit, post, or transmit through the Site;' },
          { text: 'any representation, inaccuracy or misleading information supplied by you;' },
          {
            text: 'any infringement or violation of any rights of a third party, including intellectual property rights or privacy rights;',
          },
          {
            text: 'any other actions or omissions related to your use of the Site or interactions with Service Providers; and',
          },
          { text: 'otherwise howsoever from or in connection with your use of the Site.' },
        ],
      },
    ],
  },
  {
    id: 'liability-arising-from-use-of-the-site',
    title: 'Liability arising from use of the Site',
    clauses: [
      {
        text: 'Balo Technologies provides the Site and associated functionalities as a Facilitator. It does not warrant the suitability, conduct or competence of Users or Service Providers.',
      },
      {
        text: 'Subject to any non-excludable rights: (a) your use of the Site and any engagement with Service Providers is entirely at your own risk; (b) you hereby release us from any claims you would otherwise have against us now or in future arising directly or indirectly from the Site, your use of the Site, or your interactions with Service Providers; and (c) in no event will we be liable for any damages whatsoever (including, without limitation, direct, indirect, punitive, special, consequential damages, lost profits, lost data or business interruption) arising out of the use, inability to use, or the results of use of the Site, any SP Services provided by Service Providers, any reliance on advice or information provided via the Site or by Service Providers, or arising from your inability to participate in any promotion offered on the Site whether based on contract, tort, statute, common law, equity or any other legal theory and whether or not advised of the possibility of such damages. Without limitation, this exclusion of liability applies to any loss or damage caused by any deficiency in the Site’s performance and any error, omission, interruption, deletion, defect, delay in operation or transmission, computer virus, communication line failure, theft or destruction or unauthorised access to, alteration of, or use of any material associated with the Site or your attempted use of the Site.',
      },
      {
        text: 'You are responsible for ensuring that a Service Provider has insurance coverage which is acceptable for you. You are responsible for performing your own due diligence regarding such insurance before accepting SP Services. By accepting SP Services, you are agreeing to and acknowledging the risks associated with any insurance non-coverage in respect of such SP Services. Balo Technologies is not responsible and disclaims all liability in respect of such insurance representation and coverage by a Service Provider.',
      },
      {
        text: 'If you are entitled to make any claim against us as a result of non-excludable rights or on any other basis notwithstanding the provisions of these Terms, our liability to you for the aggregate of such claims (regardless of the basis on which you are entitled to claim from us) is limited to the provision of the information, products or Services again or payment of the cost of providing the information, products or Services again (at our election).',
      },
    ],
  },
  {
    id: 'third-party-material',
    title: 'Third party material',
    clauses: [
      {
        text: 'The Site includes content or references supplied by users or other third parties (**third party material**). We do not monitor and accept no liability for third party material. Any opinions, advice, statements, services, offers or other information contained in third party material, is the responsibility of the respective author(s), distributor(s) or providers of that third party material. We make no representation and give no endorsement of the accuracy, adequacy, currency, suitability, completeness, legality, reliability or usefulness of any third party material or the identity, knowledge or qualifications of any provider of third party material. Your access to and reliance on third party material is entirely at your own risk.',
      },
      {
        text: 'References in third party material to any specific products, process, or service by trade name, trademark, manufacturer, or otherwise, do not constitute or imply their sponsorship, endorsement or recommendation by us, and such references shall not be used for advertising or product endorsement purposes.',
      },
    ],
  },
  {
    id: 'links-to-third-party-web-sites',
    title: 'Links to third party web sites',
    clauses: [
      {
        text: 'Any links to third party web sites from the Site are provided solely as a convenience to you. We make no representation as to the intellectual property rights of any material available on the linked third party web sites or your rights to access, reproduce and use that material. We do not review or monitor any linked third party web sites and we are not responsible for the accuracy, adequacy, currency, suitability, completeness, legality, reliability or usefulness of any third party material on the Site or material on any third party web site and accept no responsibility for any broken or redirected links. The presence of such links should not be taken to imply any type of association, sponsorship, endorsement, monitoring, approval of, or responsibility for, the linked third party web site or its content. It is your responsibility to evaluate the content and usefulness of information obtained from other web sites. Your access to and reliance on any third party web site is entirely at your own risk.',
      },
      {
        text: 'You acknowledge and agree that we may receive payments or other benefits in connection with links to third party web sites or the inclusion of third party material in the web sites.',
      },
    ],
  },
  {
    id: 'links-from-other-web-sites-to-the-site',
    title: 'Links from other web sites to the Site',
    clauses: [
      {
        text: 'Other web sites may only link to the Site with our prior written permission. Any web site that links to the Site must link to the relevant home page and must not: (a) replicate the Sites’ content; (b) create a browser or border environment around the Sites’ content; (c) imply any endorsement by us; (d) misrepresent its relationship with us; (e) present false information about our Services; or (f) use our name or logos without our prior written permission.',
      },
    ],
  },
  {
    id: 'content-and-intellectual-property-rights',
    title: 'Content and Intellectual Property Rights',
    clauses: [
      {
        text: 'We are the owner or the licensee of all Intellectual Property in the Site and its content and our Services (unless expressed to the contrary).',
      },
      {
        text: 'Title and ownership of our Intellectual Property shall not be transferred by virtue of your use of the Site or our Services.',
      },
      {
        text: 'We grant you a limited licence to access and use the Intellectual Property embodied in the Site for the sole purpose of accessing its features, and if you create a Balo Account, the paid services provided on the Site. The licence does not extend to copying, modifying, publishing, transmitting, transferring or selling, reproducing, creating derivative works from, distributing, performing, displaying, or in any way exploiting any of the Intellectual Property or our Site, in whole or in part unless specifically authorised by us or permitted by law.',
      },
      {
        text: 'Where you upload information and data to our Site, you:',
        children: [
          { text: 'warrant that you have a right to provide us with that information and data;' },
          {
            text: 'warrant that our storage and processing of that information and data will not infringe any third party’s legal rights; and',
          },
          {
            text: 'grant us and our affiliated companies a perpetual, royalty-free, world-wide, assignable and sub-licenceable licence to use that information and data for the purpose of providing you, our clients and users with our Services and content, and for our own internal purposes.',
          },
        ],
      },
      {
        text: 'You agree that you will not seek to reverse engineer, decompile or otherwise reproduce the Site or any of our Services or content.',
      },
      {
        text: 'You must not use our name, all related names, logos or trade marks, or the trade marks of our affiliates or licensors without our prior written consent.',
      },
      { text: 'You agree to not offer our Services or content for resale to any third party.' },
      {
        text: 'If we provide social media features such as the ability to share our content, you may take such actions as are enabled by such features but only using such tools or methods as we provide.',
      },
      {
        text: 'You may, from time to time, provide us with ideas, know-how, methodologies, comments or suggestions relating to our Services (**Feedback**). If you do:',
        children: [
          {
            text: 'all intellectual Property in the Feedback, and anything created as a result of that Feedback (including new material, enhancements, modifications or derivative works) vest in, and are owned solely by, us; and',
          },
          { text: 'we may use or disclose the Feedback for any purpose.' },
        ],
      },
      {
        text: 'In these Terms, **Intellectual Property** means all statutory and other proprietary rights in respect of copyright and neighbouring rights, all rights in relation to inventions (including registered and unregistered patent rights), registered and unregistered trademarks, designs, source code, the right to have Confidential Information (including trade secrets and know-how) kept confidential, and all other rights resulting from intellectual activity in industrial scientific, literary or artistic (including musical) fields.',
      },
    ],
  },
  {
    id: 'confidential-information',
    title: 'Confidential Information',
    clauses: [
      {
        text: 'You may need to share confidential, sensitive, and/or personal information with Service Providers to enable them to provide the SP Services. While we require Service Providers to maintain the confidentiality of such information, Balo Technologies cannot guarantee that Service Providers will comply with these obligations.',
      },
      {
        text: 'You should exercise caution when sharing confidential information and only share such information as is necessary for the provision of the SP Services.',
      },
      {
        text: 'While Balo Technologies requires Service Providers to maintain confidentiality obligations, it disclaims all responsibility for any breach of confidentiality or misuse of personal data by a Service Provider. You agree to share information strictly on a need-to-know basis and at your own risk.',
      },
      {
        text: 'If you believe a Service Provider has breached confidentiality obligations, you should contact us immediately via the details provided in these Terms.',
      },
    ],
  },
  {
    id: 'disputes',
    title: 'Disputes',
    clauses: [
      {
        text: 'If a dispute arises out of or in connection with these Terms or any contract between you and us, then you agree to attempt to settle the dispute by engaging in good faith with us in a process of mediation before commencing arbitration or litigation.',
      },
      {
        text: 'For the avoidance of doubt, Balo Technologies is not a party to any dispute between you and a Service Provider and is under no obligation to resolve such disputes beyond facilitating the Dispute Resolution Procedure below, which is discretionary.',
      },
      {
        text: 'If a dispute arises between you and a Service Provider in relation to the quality of a Service you have been provided by them and you have notified Balo Technologies (and which Balo Technologies deems is not a frivolous or vexatious complaint) then you agree to comply with and cooperate with us and the Service Provider to follow the below process:',
        children: [
          {
            text: 'Balo Technologies will select a person who has appropriate expertise in the field to which the Service relates (**Expert**), and who warrants that they have no relationship (personal or professional) with the Service Provider;',
          },
          {
            text: 'If either the Service Provider or the User object to the chosen Expert, they may veto the selection of the Expert on one occasion each, after which the selected Expert will be appointed to resolve the dispute.',
          },
          { text: 'The chosen Expert will then review the Service; and' },
          {
            text: 'If the Expert determines that the Service provided which is in dispute, was:',
            children: [
              {
                text: 'insufficient, unreasonably departed from the agreed brief, or materially lacking in quality, then the Service Provider shall either:',
                children: [
                  {
                    text: 're-supply to you the Service which you provided that is in dispute; or',
                  },
                  {
                    text: 'refund to you the amount paid for the relevant Service, or the value of the credits used to receive the relevant Service',
                  },
                  { text: 'at your election); and' },
                  { text: 'pay the costs of the Expert; or' },
                ],
              },
              {
                text: 'sufficient and of good quality, then you will not be refunded any amount paid for the Service which is in dispute, and will in addition be required to pay the costs of the Expert’s determination within **5 business days** of the Expert making their determination.',
              },
              {
                text: 'Notwithstanding the dispute resolution process above, Balo Technologies shall not be liable for any loss, damage, cost, or expense arising from:',
                children: [
                  { text: 'the provision of SP Services by a Service Provider;' },
                  { text: 'any advice, guidance, or information provided by a Service Provider;' },
                  {
                    text: 'any decisions made or actions taken by you based on SP Services or advice received; or',
                  },
                  { text: 'any dispute between you and a Service Provider.' },
                ],
              },
            ],
          },
        ],
      },
      {
        text: 'The dispute resolution process described in this clause is in addition to, and does not replace or modify, any agreement between you and a Service Provider. Any terms regarding liability, warranties, refunds, or dispute resolution contained in your agreement with a Service Provider shall continue to apply between you and the Service Provider.',
      },
    ],
  },
  {
    id: 'miscellaneous-provisions',
    title: 'Miscellaneous Provisions',
    clauses: [
      {
        text: 'We may from time to time change, modify, add or remove portions of these Terms. Amendments will be effective immediately upon notification on the Site. It is your responsibility to check these Terms periodically for changes. Your continued use of the Site following the posting of changes will mean that you accept and agree to the changes.',
      },
      {
        text: 'If any of these Terms are at any time held by any jurisdiction to be void, invalid or unenforceable, then it shall be treated as changed or reduced, only to the extent minimally necessary to bring it within the laws of that jurisdiction and to prevent it from being void and it shall be binding in that changed or reduced form. Subject to that, each provision or part thereof shall be interpreted as severable and shall not in any way affect any other of these terms.',
      },
      {
        text: 'No waiver by us, in exercising any right, power or provision in this document shall operate as a waiver of any other right or of that same right at a future time, nor shall any delay in exercise of any power or right be interpreted as a waiver.',
      },
      {
        text: 'Balo Technologies is not liable for any breach of our obligations resulting from causes beyond our reasonable control including internet outages, pandemic, epidemic, pestilence, strikes or civil unrest, and restrictions imposed by law or regulation anywhere in Australia.',
      },
      {
        text: 'These Terms record the entire agreement between the parties as to its subject matter. It supersedes any prior understandings or agreements between the parties in connection with it.',
      },
      {
        text: 'These Terms and any transactions governed by it will be governed by and construed in accordance with the law of Victoria, Australia. You submit to the exclusive jurisdiction of courts in Victoria, Australia.',
      },
    ],
  },
];

export const USER_TERMS_DOCUMENT: LegalDocumentContent = {
  title: USER_TERMS_TITLE,
  version: USER_TERMS_VERSION,
  lastUpdatedLine: USER_TERMS_LAST_UPDATED_LINE,
  preamble: USER_TERMS_PREAMBLE,
  sections: USER_TERMS,
  sourceModule: 'user-terms.ts',
};
