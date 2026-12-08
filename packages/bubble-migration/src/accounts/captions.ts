/** The Bubble `user` payload captions the account loader reads (the email is nested, not a caption). */
export const USER_CAPTIONS = {
  company: 'Company',
  expertProfile: 'Profile: Expert',
  firstName: 'Name: First',
  lastName: 'Name: Last',
  phone: 'Phone',
  timezone: '⚙️ Timezone ID',
  currency: '💱 Currency',
  countryCode: '⚙️ Country Code 2',
  status: 'Status',
  roleActive: 'Role: Active',
  emailConfirmed: '⚙️ Email confirmed',
} as const;

/** The Bubble `👥profile:clientcompany` payload captions the account loader reads. */
export const COMPANY_CAPTIONS = {
  name: 'Name',
  admin: 'Admin',
  staff: 'Staff',
  domain: '🆕 Company Domain',
} as const;

export const USER_TYPE_KEY = 'user';
export const COMPANY_TYPE_KEY = '👥profile:clientcompany';
