/**
 * The shared solid primary FILL for primary commit CTAs across the project-request / proposal
 * feature (header "Build proposal", the rail, the thread/page nudges, the proposal slot, and the
 * composer summary-card "Submit"). The same fill as the default `Button`.
 *
 * This is the fill + text colour ONLY, with no hover: callers compose it with their own
 * layout/size/radius and hover classes (most use `hover:opacity-90` with `transition-opacity`),
 * so a small header pill and a full-width summary button share the exact same fill without
 * duplicating the literal.
 */
export const PROPOSAL_CTA_FILL_CLASS = 'bg-primary text-primary-foreground';
