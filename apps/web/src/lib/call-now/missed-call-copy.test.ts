import { describe, expect, it } from 'vitest';
import { MISSED_CALL_COPY } from './missed-call-copy';

describe('MISSED_CALL_COPY', () => {
  it('words the end-card message box', () => {
    expect(MISSED_CALL_COPY.leaveLabel('Sandy')).toBe('Leave Sandy a message');
    expect(MISSED_CALL_COPY.leavePlaceholder).toBe('What did you want to talk about?');
    expect(MISSED_CALL_COPY.emptyError).toBe('Write a message to send it.');
    expect(MISSED_CALL_COPY.sent('Sandy')).toBe('Message sent to Sandy.');
    expect(MISSED_CALL_COPY.sentToast).toBe('Message sent');
    expect(MISSED_CALL_COPY.send).toBe('Send');
  });

  it('words the expert nudge, naming the person on the title and the party in the body', () => {
    expect(MISSED_CALL_COPY.nudgeTitle('Jordan Lee @ Northwind Industrial')).toBe(
      'You missed a call from Jordan Lee @ Northwind Industrial'
    );
    expect(MISSED_CALL_COPY.nudgeBodyBookable('Northwind Industrial')).toBe(
      'Reply here, or ask Northwind Industrial to book a time.'
    );
    expect(MISSED_CALL_COPY.nudgeBodyNotBookable('Northwind Industrial')).toBe(
      'Reply here, or set up bookings so Northwind Industrial can pick a time you’re free.'
    );
    expect(MISSED_CALL_COPY.reply).toBe('Reply');
    expect(MISSED_CALL_COPY.setUpBookings).toBe('Set up bookings');
    expect(MISSED_CALL_COPY.askToBookAction).toBe('Ask to book');
    expect(MISSED_CALL_COPY.askToBook).toBe(
      'Sorry I missed your call. Book a time that suits you and I’ll be there.'
    );
  });

  it('⚠ never points the expert at another call', () => {
    const text = Object.values(MISSED_CALL_COPY)
      .map((value) => (typeof value === 'function' ? value('x') : value))
      .join(' ');
    expect(text.toLowerCase()).not.toContain('call back');
  });
});
