import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { BaloCard } from '@/components/balo/card/balo-card';
import { buttonVariants } from '@/components/ui/button';
import { getCurrentUser } from '@/lib/auth/session';
import { canRaiseRequestForCompany } from '@/lib/authz/raise-request-for-company';

/**
 * BAL-693 — Admin › Requests. There is no request list: this page is the front door for staff
 * raising a request for a client who isn't on Balo yet. Server Component:
 *  1. `getCurrentUser()` — null → `/login` (as `admin/layout.tsx` does, not `requireUser()`).
 *  2. `canRaiseRequestForCompany(user, null)` — the one gate for this flow. A staff member
 *     without the capability gets a 404, the same as a route that doesn't exist.
 */

export const metadata: Metadata = {
  title: 'Requests — Balo',
  robots: { index: false, follow: false },
};

export default async function AdminRequestsPage(): Promise<React.JSX.Element> {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }
  if (!(await canRaiseRequestForCompany(user, null))) {
    notFound();
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-foreground text-2xl font-semibold">Requests</h1>
      <BaloCard as="section" className="flex max-w-xl flex-col gap-3 p-6">
        <p className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
          New request
        </p>
        <h2 className="text-foreground text-lg font-semibold">
          For a client who isn&apos;t on Balo yet
        </h2>
        <p className="text-muted-foreground text-sm leading-relaxed">
          Set up their company and write the brief. They hear nothing until you send a proposal.
        </p>
        <Link
          href="/admin/requests/new"
          className={buttonVariants({ className: 'mt-1 self-start' })}
        >
          Set up a client
        </Link>
      </BaloCard>
    </div>
  );
}
