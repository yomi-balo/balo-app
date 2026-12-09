import { Building2, ShieldCheck } from 'lucide-react';

/**
 * Page header for the company Team surface (BAL-347, BAL-684): party context, plus — for a
 * viewer who can manage members — the "Admin · Manage members" capability chip and its note.
 * Presentational: `canManage` comes from a live capability read in the page, so the chip is an
 * affordance, not the gate.
 */
export function PartyHeader({
  companyName,
  canManage,
}: Readonly<{ companyName: string; canManage: boolean }>): React.JSX.Element {
  return (
    <div className="mb-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="from-primary flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br to-purple-600 text-white"
          >
            <Building2 className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-foreground text-2xl font-semibold tracking-tight">
              Members &amp; access
            </h1>
            <p className="text-muted-foreground mt-0.5 text-sm">
              {companyName} · Company workspace
            </p>
          </div>
        </div>
        {canManage && (
          <span className="bg-primary/10 text-primary border-primary/20 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            Admin · Manage members
          </span>
        )}
      </div>
      {canManage && (
        <p className="text-muted-foreground mt-2.5 text-xs">
          Owners and admins with the Manage members permission can change this page. Everyone at{' '}
          {companyName} can see who is on the team.
        </p>
      )}
    </div>
  );
}
