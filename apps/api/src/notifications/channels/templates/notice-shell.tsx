import type { ReactElement, ReactNode } from 'react';
import { EmailShell, Greeting, Lead, PrimaryButton, Title } from './email-kit.js';

export interface NoticeShellProps {
  readonly previewText: string;
  readonly heading: string;
  readonly subtext?: string;
  readonly firstName: string;
  readonly baseUrl: string;
  readonly children: ReactNode;
}

/** Shared shell for the notice emails: title (+ optional lead), greeting, then the body. */
export function NoticeShell({
  previewText,
  heading,
  subtext,
  firstName,
  baseUrl,
  children,
}: Readonly<NoticeShellProps>): ReactElement {
  return (
    <EmailShell previewText={previewText} baseUrl={baseUrl}>
      <Title>{heading}</Title>
      {subtext ? <Lead>{subtext}</Lead> : null}
      <Greeting firstName={firstName} />
      {children}
    </EmailShell>
  );
}

/** A "View the project" CTA linking to the delivery workspace. */
export function ViewProjectCta({
  engagementUrl,
  label = 'View the project',
}: Readonly<{
  engagementUrl: string;
  label?: string;
}>): ReactElement {
  return <PrimaryButton href={engagementUrl}>{label}</PrimaryButton>;
}
