import { describe, it, expect } from 'vitest';
import { render } from '@react-email/render';
import { ExpertProfileReattachedEmail } from './expert-profile-reattached.js';
import { getEmailTemplate } from './index.js';
import { getInAppTemplate } from './in-app-templates.js';

const BASE = 'https://app.balo.expert';

describe('ExpertProfileReattachedEmail', () => {
  it('says what moved, what is left to do and links to expert settings', async () => {
    const html = await render(
      ExpertProfileReattachedEmail({
        firstName: 'Sam',
        settingsUrl: `${BASE}/expert/settings`,
        baseUrl: BASE,
      })
    );
    expect(html).toContain('Your expert profile is now on this account');
    expect(html).toContain('Your approval, expertise,');
    expect(html).toContain('finish the setup checklist in expert settings');
    expect(html).toContain('calendar, availability, payout details and the rest');
    expect(html).toContain('Open expert settings');
    expect(html).toContain('/expert/settings');
  });
});

describe('getEmailTemplate — expert profile reattached', () => {
  it('builds the subject and links to expert settings', async () => {
    const { component, subject } = getEmailTemplate('expert-profile-reattached', {
      recipientName: 'Sam',
    });
    expect(subject).toBe('Your expert profile is now on this account');
    const html = await render(component);
    expect(html).toContain('Sam<!-- -->,');
    expect(html).toContain('/expert/settings');
  });

  it('falls back to a neutral greeting with no payload data', async () => {
    const { component } = getEmailTemplate('expert-profile-reattached', {});
    expect(await render(component)).toContain('there<!-- -->,');
  });
});

describe('getInAppTemplate — expert profile reattached', () => {
  it('points the expert at their settings', () => {
    expect(getInAppTemplate('expert-profile-reattached', {})).toEqual({
      title: 'Your expert profile is now on this account',
      body: 'Your approval, expertise and reviews came with it. Finish the setup checklist in expert settings (calendar, availability, payout details and the rest) to appear in search again.',
      actionUrl: '/expert/settings',
    });
  });
});
