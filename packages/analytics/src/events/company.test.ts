import { describe, it, expect } from 'vitest';
import { COMPANY_SERVER_EVENTS } from './company';

describe('COMPANY_SERVER_EVENTS', () => {
  it('has exactly the expected keys', () => {
    expect(Object.keys(COMPANY_SERVER_EVENTS)).toEqual(['COUNTRY_SET']);
  });

  it('pins the event name', () => {
    expect(COMPANY_SERVER_EVENTS.COUNTRY_SET).toBe('company_country_set');
  });

  it('values follow the snake_case naming convention', () => {
    for (const value of Object.values(COMPANY_SERVER_EVENTS)) {
      expect(value).toMatch(/^[a-z]+(_[a-z]+)*$/);
    }
  });
});
