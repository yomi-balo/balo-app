import {
  EmailShell,
  Greeting,
  Lead,
  Notice,
  Paragraph,
  PrimaryButton,
  Title,
} from './email-kit.js';

/** Which side of the billing reminder this email addresses (BAL-324). */
export type BillingReminderRole = 'owner' | 'creator';

/**
 * Shared props for the billing-reminder emails (BAL-324). Names are deliberately
 * NOT carried in the payload: the notification resolver does not hydrate the
 * owner/creator user for this event, so counterpart names are unavailable — the
 * copy is anchored on `companyName` + `projectTitle` instead (the recipient's own
 * first name arrives via the email adapter's `recipientName`, greeted below).
 */
export interface ProjectBillingReminderEmailProps {
  readonly firstName: string;
  readonly companyName: string;
  readonly projectTitle: string;
  readonly projectRequestId: string;
  readonly baseUrl: string;
}

/**
 * Billing-reminder email (BAL-324) — an admin nudged the client to complete their
 * company billing details while the kickoff `client_billing` gate is outstanding.
 * One layout, parameterised by `role`, so the owner and creator variants share the
 * shell and stay in lockstep; only the copy — and the OWNER's action button —
 * vary. Bespoke on `EmailShell` (NOT `ProjectStatusEmail`, whose CTA href is
 * hardwired and always renders): the creator variant is a no-CTA FYI.
 */
export function ProjectBillingReminderEmail({
  role,
  firstName = 'there',
  companyName = 'your company',
  projectTitle = 'a project',
  projectRequestId,
  baseUrl,
}: Readonly<ProjectBillingReminderEmailProps & { readonly role: BillingReminderRole }>) {
  const copy =
    role === 'owner'
      ? {
          previewText: `${firstName}, complete your billing details to kick off ${projectTitle}`,
          heroHeading: 'Complete your billing details',
          heroSubtext: 'A proposal has been approved — one step left before kickoff.',
          bodyText: `A project proposal for ${companyName} has been approved and is ready to kick off. To move forward, we need your company's billing details on file.`,
          calloutHeading: 'What happens next',
          calloutText:
            "Add your billing details and we'll settle the upfront invoice — then your expert can begin. It only takes a minute.",
          supportPrefix: 'Questions about billing?',
        }
      : {
          previewText: `${firstName}, ${companyName}'s billing details are still needed to start ${projectTitle}`,
          heroHeading: 'Billing details are still outstanding',
          heroSubtext: 'Your project is approved — it just needs billing details to proceed.',
          bodyText: `The proposal for ${companyName} has been approved, but the company's billing details are still outstanding, so kickoff is on hold. We've emailed your account owner to complete them.`,
          calloutHeading: 'What you can do',
          calloutText:
            "Give your company's account owner a nudge to add the billing details — that's the last step before your expert can begin.",
          supportPrefix: 'Questions about this project?',
        };

  return (
    <EmailShell previewText={copy.previewText} baseUrl={baseUrl} supportPrefix={copy.supportPrefix}>
      <Title>{copy.heroHeading}</Title>
      <Lead>{copy.heroSubtext}</Lead>
      <Greeting firstName={firstName} />
      <Paragraph>{copy.bodyText}</Paragraph>

      <Notice tone="neutral" heading={copy.calloutHeading}>
        {copy.calloutText}
      </Notice>

      {/* Only the OWNER can act — they get the CTA (the request-detail page hosts
          the billing-capture dialog); the creator email is a no-button FYI. */}
      {role === 'owner' && (
        <PrimaryButton href={`${baseUrl}/projects/${projectRequestId}`}>
          Complete billing details
        </PrimaryButton>
      )}
    </EmailShell>
  );
}

/** Owner-side billing reminder — the party who must add billing details (has CTA). */
export function ProjectBillingReminderOwnerEmail(
  props: Readonly<ProjectBillingReminderEmailProps>
): ReturnType<typeof ProjectBillingReminderEmail> {
  return <ProjectBillingReminderEmail role="owner" {...props} />;
}
