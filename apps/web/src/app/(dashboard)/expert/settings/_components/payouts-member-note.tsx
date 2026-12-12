import { motion } from 'motion/react';
import { CreditCard } from 'lucide-react';
import { possessive } from '@balo/shared/parties';
import { Card } from '@/components/ui/card';
import { SettingsPageHeader } from './settings-page-header';
import type { PayoutsViewer } from '../_types/payouts-viewer';

type MemberViewer = Extract<PayoutsViewer, { kind: 'member' }>;

interface PayoutsMemberNoteProps {
  readonly viewer: MemberViewer;
}

const PAYOUTS_ACCENT = '#4F6EF7';

const containerVariants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.08 },
  },
} as const;

const itemVariants = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { duration: 0.3, ease: 'easeOut' as const } },
};

/** Who manages the details, named for the member: the owner when known, else the role group. */
function managerSentence(viewer: MemberViewer): string {
  const { ownerName, agencyName, soleManager } = viewer;
  if (ownerName === null) {
    return `${possessive(agencyName)} owner and admins manage the payout details.`;
  }
  if (soleManager) return `${ownerName} manages the payout details.`;
  return `${ownerName} and the other admins manage the payout details.`;
}

/** What waiting on payout details means for them: a consultant cannot be found, a non-consultant's experts cannot. */
function searchClause(consults: boolean): string {
  return consults ? "you can't appear in search" : "its experts can't appear in search";
}

/** Who the member should ask to add the details, named when the owner is known. */
function askSentence(ownerName: string | null): string {
  if (ownerName === null) return "Ask your agency's owner or an admin to add them.";
  return `Ask ${ownerName} to add them.`;
}

/** Whose work Balo pays the agency for: the member's own, or its experts' when they do not consult. */
function workPhrase(consults: boolean): string {
  return consults ? 'your work' : "its experts' work";
}

/** The note under the manager sentence while the agency has no details: nothing to ask for yet, or who to ask. */
function WaitingNote({ viewer }: Readonly<PayoutsMemberNoteProps>): React.JSX.Element {
  const { agencyName, ownerName, consults, hasApprovedExpert } = viewer;
  if (!hasApprovedExpert) {
    return (
      <p className="text-muted-foreground text-sm leading-relaxed">
        Payout details open once one of {possessive(agencyName)} experts is approved.
      </p>
    );
  }
  return (
    <p className="text-muted-foreground text-sm leading-relaxed">
      {agencyName} hasn&apos;t added payout details yet, so {searchClause(consults)}.{' '}
      {askSentence(ownerName)}
    </p>
  );
}

/**
 * What an agency member who does not manage billing sees on the Payouts tab: who Balo pays and
 * who manages the details. No inputs and no bank data (ADR-1034). When the agency has not added
 * details yet, says what that means for them, or that they open once an expert is approved.
 */
export function PayoutsMemberNote({ viewer }: Readonly<PayoutsMemberNoteProps>): React.JSX.Element {
  const { agencyName, agencyHasDetails, consults } = viewer;

  return (
    <motion.div variants={containerVariants} initial="hidden" animate="show">
      <motion.div variants={itemVariants} className="mb-8">
        <SettingsPageHeader
          icon={CreditCard}
          color={PAYOUTS_ACCENT}
          title="Payout Details"
          description={`Who Balo pays for ${workPhrase(consults)}, and who manages the details.`}
        />
      </motion.div>

      <motion.div variants={itemVariants}>
        <Card className="gap-3 px-7 pt-6 pb-7">
          <p className="text-foreground text-sm leading-relaxed">
            Balo pays {agencyName} for {workPhrase(consults)}. {managerSentence(viewer)}
          </p>
          {!agencyHasDetails && <WaitingNote viewer={viewer} />}
        </Card>
      </motion.div>
    </motion.div>
  );
}
