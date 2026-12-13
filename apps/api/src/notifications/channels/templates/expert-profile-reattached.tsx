import type { ReactElement } from 'react';
import { EmailShell, Greeting, Paragraph, PrimaryButton, Title } from './email-kit.js';

/**
 * BAL-692 — Balo staff carried a dormant expert profile to the person's own account. The email
 * goes to the expert on the new account: the approval, expertise, ratings, reviews and public
 * page are now here, and the setup checklist in expert settings comes before the profile
 * appears in search again.
 */

export const EXPERT_PROFILE_REATTACHED_TITLE = 'Your expert profile is now on this account';

export interface ExpertProfileReattachedEmailProps {
  readonly firstName: string;
  /** Absolute URL of the expert settings page. */
  readonly settingsUrl: string;
  readonly baseUrl: string;
}

export function ExpertProfileReattachedEmail({
  firstName = 'there',
  settingsUrl,
  baseUrl,
}: Readonly<ExpertProfileReattachedEmailProps>): ReactElement {
  return (
    <EmailShell
      previewText={EXPERT_PROFILE_REATTACHED_TITLE}
      baseUrl={baseUrl}
      supportPrefix="Questions about your profile?"
    >
      <Title>{EXPERT_PROFILE_REATTACHED_TITLE}</Title>
      <Greeting firstName={firstName} />
      <Paragraph>
        Good news: Balo moved your expert profile to this account. Your approval, expertise,
        ratings, reviews and public page came with it.
      </Paragraph>
      <Paragraph>
        Before you appear in search again, finish the setup checklist in expert settings: your
        calendar, availability, payout details and the rest.
      </Paragraph>
      <PrimaryButton href={settingsUrl}>Open expert settings</PrimaryButton>
    </EmailShell>
  );
}
