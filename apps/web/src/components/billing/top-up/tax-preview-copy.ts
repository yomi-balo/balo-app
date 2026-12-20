/**
 * BAL-714 — what the top-up surfaces say when the tax for a top-up is not a plain rate. Copy is
 * pending MJ; the strings live in one place so the rail and the booking block cannot drift.
 */
export const TAX_PREVIEW_NOTICES = {
  blocked:
    'Top-ups are paused for your company while we update tax settings. Nothing has been charged.',
  unavailable: "We couldn't load the tax for this top-up. Refresh to try again.",
} as const;

export type TaxPreviewNoticeState = keyof typeof TAX_PREVIEW_NOTICES;
