'use client';

import Link from 'next/link';
import { motion, useReducedMotion } from 'motion/react';
import { Briefcase, FileText, MessageSquare } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { AgencyWorkKind, AwaitingWorkItemView } from '@/lib/team-members/types';

const KIND: Readonly<Record<AgencyWorkKind, { label: string; Icon: LucideIcon }>> = {
  case: { label: 'Case', Icon: MessageSquare },
  project: { label: 'Project', Icon: Briefcase },
  proposal: { label: 'Proposal', Icon: FileText },
};

function WorkRow({ item }: Readonly<{ item: AwaitingWorkItemView }>): React.JSX.Element {
  const { label, Icon } = KIND[item.kind];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
      <span
        className="bg-warning/10 text-warning-strong flex h-9 w-9 flex-none items-center justify-center rounded-lg"
        aria-hidden="true"
      >
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1 basis-48">
        <div className="text-foreground truncate text-sm font-semibold">{item.title}</div>
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
          <span>{`${label} for ${item.clientName}`}</span>
          <span aria-hidden="true">·</span>
          <span>{`Was ${item.fromName}’s`}</span>
        </div>
      </div>
      <Button asChild variant="ghost" size="sm" className="min-h-11 sm:min-h-8">
        <Link href={item.href} aria-label={`Open ${item.title}`}>
          Open
        </Link>
      </Button>
    </div>
  );
}

/**
 * The "Needs an expert" band at the top of the agency Members card: live work whose expert has
 * left, for the admins who can host and manage it in the meantime. Renders nothing when there is
 * none, because there is nothing to act on. Flat: a tinted border and fill, no shadow. It fades in
 * on mount; reduced motion is honoured through the transition only, so the element tree and its
 * `initial` style are identical for every viewer and hydration matches.
 */
export function NeedsAnExpertBand({
  items,
}: Readonly<{ items: readonly AwaitingWorkItemView[] }>): React.JSX.Element | null {
  const shouldReduceMotion = useReducedMotion();
  if (items.length === 0) return null;
  return (
    <motion.section
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.2 }}
      aria-label="Needs an expert"
      className="border-warning/30 bg-warning/5 mb-2 rounded-2xl border px-3.5 pt-3 pb-1"
    >
      <p className="text-warning-strong text-[12.5px] font-semibold">Needs an expert</p>
      <p className="text-muted-foreground mt-1 max-w-prose text-[13px] leading-relaxed">
        You and the other admins can host and manage this work in the meantime. Time can only be
        logged once an expert takes over.
      </p>
      <ul>
        {items.map((item, index) => (
          <li key={item.id} className={index === 0 ? undefined : 'border-warning/30 border-t'}>
            <WorkRow item={item} />
          </li>
        ))}
      </ul>
    </motion.section>
  );
}
