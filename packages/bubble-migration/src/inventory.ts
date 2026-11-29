export interface InventoryType {
  readonly display: string;
  readonly key: string;
  readonly redactedFields: readonly { readonly id: string; readonly display: string }[];
}

/** The 39 types the migration extracts; `key` is the Bubble meta key, verbatim. */
export const EXTRACT_TYPES = [
  {
    display: 'User',
    key: 'user',
    redactedFields: [
      { id: 'cronofy_access_token_text', display: 'Cronofy Access token' },
      { id: 'cronofy_refresh_token_text', display: 'Cronofy Refresh token' },
      { id: 'cronofy_temp_link_token_text', display: 'Cronofy Temp Link Token' },
    ],
  },
  {
    display: 'Profile: Client Company',
    key: '👥profile:clientcompany',
    redactedFields: [],
  },
  {
    display: 'Profile: Agency',
    key: '👥profile:agency',
    redactedFields: [],
  },
  {
    display: 'Profile: Expert',
    key: '👤profile:expert',
    redactedFields: [],
  },
  {
    display: 'Product Expertise',
    key: '💼productexpertise',
    redactedFields: [],
  },
  {
    display: 'Work Experience',
    key: '💼workexperience',
    redactedFields: [],
  },
  {
    display: "User's Language",
    key: "🔤user'slanguage",
    redactedFields: [],
  },
  {
    display: 'Application',
    key: '📥application',
    redactedFields: [],
  },
  {
    display: 'Image',
    key: '🏞️image',
    redactedFields: [],
  },
  {
    display: 'Case',
    key: '📂case',
    redactedFields: [],
  },
  {
    display: 'Consultation',
    key: '📞consultation',
    redactedFields: [],
  },
  {
    display: 'Meeting',
    key: '📞meeting',
    redactedFields: [],
  },
  {
    display: 'Project Meeting',
    key: '🆕📞projectmeeting',
    redactedFields: [],
  },
  {
    display: 'Meeting Participants',
    key: '📞meetingparticipants',
    redactedFields: [{ id: 'daily_token_text', display: 'Daily Token' }],
  },
  {
    display: 'Consultation Event',
    key: '🗑️🕐📹consultationevent',
    redactedFields: [],
  },
  {
    display: 'Calls Resource',
    key: '🗃️callsresource',
    redactedFields: [],
  },
  {
    display: 'Review',
    key: '⭐review',
    redactedFields: [],
  },
  {
    display: 'Project: Request',
    key: '📄project:request',
    redactedFields: [],
  },
  {
    display: 'Project: EoI',
    key: '📄project:eoi',
    redactedFields: [],
  },
  {
    display: 'Project',
    key: '📄project',
    redactedFields: [],
  },
  {
    display: 'Deliverable',
    key: '📦deliverable',
    redactedFields: [],
  },
  {
    display: 'Project: Assumptions',
    key: '📄project:assumptions',
    redactedFields: [],
  },
  {
    display: 'Project: Exclusions',
    key: '📄project:exclusions',
    redactedFields: [],
  },
  {
    display: 'Project: Terms',
    key: '📄project:terms',
    redactedFields: [],
  },
  {
    display: 'File',
    key: '🗃️file',
    redactedFields: [],
  },
  {
    display: 'Conversation',
    key: '💬conversation',
    redactedFields: [],
  },
  {
    display: 'Message',
    key: '💬message',
    redactedFields: [],
  },
  {
    display: 'Admin Coupon',
    key: '🔒admincoupon',
    redactedFields: [],
  },
  {
    display: 'CF Availability Rule',
    key: '🕐cfavailabilityrule',
    redactedFields: [],
  },
  {
    display: 'CF Availability Rule Slot',
    key: '🕐cfavailabilityruleslot',
    redactedFields: [],
  },
  {
    display: 'CF Override/Availability Period',
    key: '🕐cfoverride/availabilityperiod',
    redactedFields: [],
  },
  {
    display: 'Quickstart',
    key: '📄quickstart',
    redactedFields: [],
  },
  {
    display: 'Template',
    key: '📋template',
    redactedFields: [],
  },
  {
    display: 'Favorite Experts',
    key: '❤️favoriteexperts',
    redactedFields: [],
  },
  {
    display: 'Address',
    key: '📍address',
    redactedFields: [],
  },
  {
    display: 'Invoice',
    key: '💵invoice',
    redactedFields: [],
  },
  {
    display: 'Project: Payments Request',
    key: '📄project:paymentsrequest',
    redactedFields: [],
  },
  {
    display: 'Project: T&Cs',
    key: '📄project:t&cs',
    redactedFields: [],
  },
  {
    display: 'Consultation Log',
    key: '📞consultationlog',
    redactedFields: [],
  },
] as const satisfies readonly InventoryType[];

/** Types that must never be extracted. */
export const NEVER_EXTRACT_TYPES = [
  {
    display: 'System',
    key: '⚙️system',
    redactedFields: [],
  },
  {
    display: 'CF Authorization Log',
    key: '🕐cfauthorizationlog',
    redactedFields: [],
  },
  {
    display: 'Daily Token',
    key: '🗑️📹dailytoken',
    redactedFields: [],
  },
] as const satisfies readonly InventoryType[];
