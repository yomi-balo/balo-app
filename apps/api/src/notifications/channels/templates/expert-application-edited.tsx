import type { ExpertApplicationEditSection } from '@balo/shared/experts';
import { EmailShell, Greeting, Lead, Paragraph, PrimaryButton, Title } from './email-kit.js';

/**
 * BAL-593 — EVERY SENTENCE OF THE BODY IS AN EXPORTED CONSTANT, following the
 * `EXPERT_APPLICATION_DECLINED_COPY` precedent (BAL-549 W1): a whole-string assertion in
 * `expert-application-edited.test.ts` catches a copy edit landing silently, where a
 * `stringContaining` fragment would not.
 *
 * Every line is pending-MJ copy review, gender-neutral, warm, and names no staff member —
 * retrospective attribution for a Balo-staff action goes to the PARTY ("Balo"/"our team"), never
 * the individual reviewer (CLAUDE.md). No numbers: the email states WHICH parts of the profile
 * changed, never a count or a before/after value — those live on the profile itself.
 */
export const EXPERT_APPLICATION_EDITED_COPY = {
  heroSubtext: 'A quick update on your expert profile.',
  intro: 'After reviewing your application, our team updated these parts of your expert profile:',
  liveNote: 'These updates are already live — search and your public profile reflect them now.',
  supportPrefix: "Think something's not right?",
} as const;

/**
 * The four edit-section labels, in `EXPERT_APPLICATION_EDIT_SECTIONS` display order — the ONE
 * definition shared with the admin edit form and the `admin_applications_edited` analytics
 * property's display, though this template only ever reads it keyed by section.
 */
export const EXPERT_APPLICATION_EDIT_SECTION_LABEL: Record<ExpertApplicationEditSection, string> = {
  ratings: 'Skill ratings',
  products: 'Products',
  certifications: 'Certifications',
  experience: 'Experience',
};

// ── Template ─────────────────────────────────────────────────────

interface ExpertApplicationEditedEmailProps {
  readonly firstName: string;
  /**
   * Already filtered to known values, in `EXPERT_APPLICATION_EDIT_SECTIONS` order
   * (`readExpertApplicationEditSections`). The publish schema requires at least one; an empty
   * array degrades to no bullet rows rather than throwing.
   */
  readonly sections: ExpertApplicationEditSection[];
  readonly baseUrl: string;
}

/**
 * BAL-593 — Balo staff edited an `approved` expert application and changed something (a
 * `no_changes` planner result never publishes, so this template never renders for an edit that
 * changed nothing). Lists WHICH sections changed, never the old/new values — those are staff-only
 * audit detail, not applicant-facing copy. Warm and non-adversarial (CLAUDE.md): this is routine
 * upkeep, not a verdict.
 */
export function ExpertApplicationEditedEmail({
  firstName = 'there',
  sections,
  baseUrl,
}: Readonly<ExpertApplicationEditedEmailProps>) {
  const previewText = `Balo updated your expertise, ${firstName}.`;

  return (
    <EmailShell
      previewText={previewText}
      baseUrl={baseUrl}
      supportPrefix={EXPERT_APPLICATION_EDITED_COPY.supportPrefix}
    >
      <Title>Balo updated your expertise, {firstName}.</Title>
      <Lead>{EXPERT_APPLICATION_EDITED_COPY.heroSubtext}</Lead>
      <Greeting firstName={firstName} />
      <Paragraph>{EXPERT_APPLICATION_EDITED_COPY.intro}</Paragraph>

      {sections.map((section) => (
        <Paragraph key={section}>{`• ${EXPERT_APPLICATION_EDIT_SECTION_LABEL[section]}`}</Paragraph>
      ))}

      <Paragraph>{EXPERT_APPLICATION_EDITED_COPY.liveNote}</Paragraph>

      <PrimaryButton href={`${baseUrl}/expert/settings`}>Review your profile</PrimaryButton>
    </EmailShell>
  );
}
