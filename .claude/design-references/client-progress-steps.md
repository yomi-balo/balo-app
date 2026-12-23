# Client progress steps (BAL-723)

Source mockups: https://claude.ai/artifact/UjLTJw56YYTusKGkbsMK5w (ClientSteps, Sent). BAL-723's ticket wins where they disagree.

Layout: `<ol aria-label="Project progress">`, grid `repeat(N, minmax(0, 1fr))`, N = 5 (client) or 4 (direct request).
Each `<li>` is a centred column, 8px gap, 4px side padding. A 2px connector runs from the previous marker (`top: 13px; left: calc(-50% + 20px); width: calc(100% - 40px)`).

Markers (28px circle):

- done: `bg-success-strong`, white check icon (3px stroke, 16px), accessible name "Done"; connector `success-strong`
- current: 2px `border-primary`, `bg-background`, inner 12px `bg-primary` dot; `aria-current="step"`; label weight 600
- upcoming: 2px `border-border`, `bg-background`; label `text-muted-foreground`; connector `border`
  Label: 14px/20px, may wrap to two lines.

Status to step index (`at`), one past the end = all done:

- five steps (Brief sent, Under review, Meet your experts, Proposals, Project starts): requested/exploratory_meeting_requested/experts_invited 1; eoi_submitted 2; proposal_requested/proposal_submitted 3; accepted 4; kickoff_approved 5
- direct (Brief sent, {First name} is reviewing, Proposal, Project starts): requested..eoi_submitted 1; proposal_requested/proposal_submitted 2; accepted 3; kickoff_approved 4
