import { describe, expect, it, vi } from 'vitest';
import type { LandedRecord } from '../contract';
import { readSnapshot } from '../meta';
import { TYPES } from '../experts/plan';
import { CASE_TYPES, planCases, type CaseSource } from './plan';
import { runCasePlan } from './command';

function record(bubbleId: string, payload: Record<string, unknown>): LandedRecord {
  return { bubbleId, payload, createdDate: new Date('2024-01-01T00:00Z'), modifiedDate: null };
}
function sample(): CaseSource {
  const login = (name: string) => ({ authentication: { email: { email: name + '@example.org' } } });
  return {
    users: [
      record('buyer', { ...login('buyer'), Company: 'org' }),
      record('seller', { ...login('seller'), 'Profile: Expert': 'profile' }),
    ],
    companies: [record('org', { Name: 'Fixture', Admin: 'buyer', Staff: ['buyer'] })],
    agencies: [],
    experts: [
      record('profile', {
        User: 'seller',
        'Application: Status': 'approved',
        'Expert type': 'freelancer',
      }),
    ],
    cases: [
      record('case-id', {
        'Case ID': 'not-a-key',
        'Client company': 'org',
        'Client user': 'buyer',
        'Expert Profiles': ['profile'],
        Consultations: ['consult-id'],
        Title: 'Synthetic title',
        Description: '[b]Synthetic description[/b]',
        Status: 'unknown',
      }),
    ],
    consultations: [
      record('consult-id', {
        Case: 'case-id',
        'Client company': 'org',
        'Client user': 'buyer',
        'Profile: Expert': 'profile',
        '🆕 Meeting': 'meeting-id',
        Status: 'unknown',
        Amount: 77,
      }),
    ],
    meetings: [
      record('meeting-id', {
        '🆕 Consultation': 'consult-id',
        'Profile Expert': 'profile',
        'Client Company': 'org',
        'Date: Start (Booked)': '2024-04-01T10:00:00+11:00',
        'Date: End (Booked)': '2024-04-01T10:30:00+11:00',
        'Daily.co Meeting URL': 'omit-this',
        Type: 'unknown',
        Status: 'unknown',
      }),
    ],
  };
}
function change(s: CaseSource, kind: keyof CaseSource, fields: Record<string, unknown>): void {
  const [row] = s[kind];
  if (!row) throw new Error('missing fixture');
  Object.assign(row.payload, fields);
}
const run = '--run=00000000-0000-4000-8000-000000000002';

describe('case graph', () => {
  it('checks the committed type inventory, fixture captions and exact link directions', async () => {
    const d = await readSnapshot();
    const data = sample();
    for (const type of Object.values({ ...TYPES, ...CASE_TYPES })) expect(d.get).toContain(type);
    for (const key of Object.keys(CASE_TYPES) as (keyof CaseSource)[]) {
      const captions = d.types[CASE_TYPES[key]]?.fields.map((f) => f.display);
      for (const row of data[key]) {
        for (const caption of Object.keys(row.payload).filter((c) => c !== 'authentication'))
          expect(captions).toContain(caption);
      }
    }
    const field = (key: keyof CaseSource, name: string) =>
      d.types[CASE_TYPES[key]]?.fields.find((f) => f.display === name)?.type;
    expect(field('cases', 'Consultations')).toBe('list.custom.📞consultation');
    expect(field('consultations', '🆕 Meeting')).toBe('custom.📞meeting');
    expect(field('meetings', '🆕 Consultation')).toBe('custom.📞consultation');
    expect(field('meetings', 'Status')).toBe(field('consultations', 'Status'));
    expect(field('meetings', 'Status')).toBe('option.___status__case0');
    expect(field('meetings', 'Type')).toBe('option.___call_type');
    expect(field('cases', 'Status')).toBe('option.___status__case');
    expect(field('cases', 'Date: Most recent consultation')).toBe('date');
    expect(field('meetings', 'Date: End (Actual)')).toBe('date');
    expect(field('consultations', 'Date: End (Actual)')).toBe('date');
  });
  it('plans exactly one meeting and no peer consultation, with stable keys, excluding provider and money fields', () => {
    const plan = planCases(sample(), new Set());
    expect(plan).toEqual(planCases(sample(), new Set()));
    expect(plan).not.toHaveProperty('consultations');
    expect(plan.cases[0]?.key).toEqual({ entity: 'case', bubbleId: 'case-id' });
    expect(plan.meetings).toEqual([
      {
        key: { entity: 'meeting', bubbleId: 'meeting-id' },
        caseBubbleId: 'case-id',
        consultationEvidenceId: 'consult-id',
        scheduledStart: new Date('2024-03-31T23:00Z'),
        scheduledEnd: new Date('2024-03-31T23:30Z'),
      },
    ]);
    expect(plan.summary).toMatchObject({
      unmatchedConsultations: 0,
      unmatchedMeetings: 0,
      issues: { case_status_unmapped: 1, meeting_status_outcome_unmapped: 1 },
    });
    expect(JSON.stringify(plan)).not.toMatch(/omit-this|Amount|not-a-key/);
  });
  const errors: [keyof CaseSource, Record<string, unknown>, string][] = [
    ['cases', { 'Expert Profiles': ['profile', 'other'] }, 'case_requires_one_expert'],
    ['cases', { Agencies: ['different'] }, 'case_agency_pin_unresolved'],
    ['cases', { Consultations: [] }, 'case_consultations_disagree'],
    ['cases', { 'Client user': 'seller' }, 'case_client_membership_unresolved'],
    ['cases', { Description: ' ' }, 'case_text_missing'],
    ['consultations', { '🆕 Meeting': null }, 'legacy_consultation_without_meeting'],
    ['consultations', { '🆕 Meeting': 'absent' }, 'meeting_missing'],
    ['meetings', { '🆕 Consultation': 'other' }, 'meeting_link_ambiguous'],
    ['meetings', { '🆕 Project Meeting': 'mixed' }, 'mixed_project_context'],
    ['meetings', { 'Profile Expert': 'other' }, 'meeting_party_mismatch'],
    ['meetings', { 'Date: End (Booked)': '2024-03-31T23:00:00Z' }, 'invalid_booked_window'],
    ['meetings', { 'Date: Start (Booked)': '2024-02-30T10:00:00Z' }, 'invalid_booked_window'],
    ['meetings', { 'Date: Start (Booked)': '2024-02-01T10:00:00' }, 'invalid_booked_window'],
    [
      'consultations',
      { '🗑️ Date: Start (Booked)': '2024-02-01T10:00:00Z' },
      'legacy_window_conflict',
    ],
  ];
  it.each(errors)('reports %s link or window error %j', (kind, fields, reason) => {
    const s = sample();
    change(s, kind, fields);
    const p = planCases(s, new Set());
    expect(p.meetings).toHaveLength(0);
    expect(p.summary.issues[reason]).toBe(1);
    expect(p.summary).toMatchObject({ unmatchedConsultations: 1, unmatchedMeetings: 1 });
  });
  it('rejects two meetings claiming one consultation and distinguishes unrelated projects', () => {
    const s = sample();
    s.meetings.push(
      record('second', { '🆕 Consultation': 'consult-id' }),
      record('project', { '🆕 Project Meeting': 'project-only' })
    );
    const p = planCases(s, new Set());
    expect(p.summary).toMatchObject({
      unmatchedMeetings: 3,
      issues: { meeting_link_ambiguous: 1, project_meeting_out_of_scope: 1 },
    });
  });
  it('never emits identifiers, case text or raw statuses, and rejects writer flags before reading', async () => {
    const deps = {
      read: vi.fn(async () => sample()),
      excluded: async () => new Set<string>(),
      out: vi.fn(),
    };
    expect(await runCasePlan([run, '--target-ref=other'], deps)).toBe(2);
    expect(deps.read).not.toHaveBeenCalled();
    expect(await runCasePlan([run], deps)).toBe(1);
    expect(JSON.stringify(deps.out.mock.calls)).not.toMatch(
      /example.org|omit-this|case-id|consult-id|meeting-id|unknown|Synthetic/
    );
  });
});

describe('conditional sweep exposure on structural candidates', () => {
  function screen(s: CaseSource, at: string) {
    return planCases(s, new Set(), new Date(at)).summary.sweepExposure;
  }

  it('leaves the screen unset without a clock and rejects invalid instants', () => {
    expect(planCases(sample(), new Set()).summary.sweepExposure).toBeNull();
    expect(() => planCases(sample(), new Set(), new Date(NaN))).toThrow('invalid_as_of');
  });

  it('counts from original creation at exactly 30 days even with no meetings, without inferring inactivity', () => {
    const s = sample();
    s.meetings = [];
    s.consultations = [];
    change(s, 'cases', {
      Consultations: [],
      'Date: Most recent consultation': '2024-01-30T22:00:00Z',
    });
    s.cases[0]!.modifiedDate = new Date('2024-01-30T22:00Z');
    expect(screen(s, '2024-01-30T23:59:59.999Z')?.ageEligibleIfOpen).toBe(0);
    expect(screen(s, '2024-01-31T11:00:00+11:00')).toEqual({
      ageEligibleIfOpen: 1,
      ageUnassessed: 0,
      ageEligibleWithoutMeetingCandidate: 1,
      ageEligibleWithPossibleLiveGuard: 0,
      strandedIfNonterminal: 0,
      inWindowIfNonterminal: 0,
    });
  });

  it('keeps future and invalid creation times out of the age count', () => {
    const s = sample();
    expect(screen(s, '2023-12-31T23:59Z')?.ageUnassessed).toBe(1);
    s.cases[0]!.createdDate = new Date(NaN);
    expect(screen(s, '2025-01-01T00:00Z')).toMatchObject({
      ageUnassessed: 1,
      ageEligibleIfOpen: 0,
    });
  });

  it.each([
    ['2024-03-31T22:59:59.999Z', 0, 1],
    ['2024-04-01T23:00:00Z', 0, 1],
    ['2024-04-01T23:00:00.001Z', 1, 1],
    ['2024-04-01T23:30:00Z', 1, 0],
    ['2025-01-01T00:00:00Z', 1, 0],
  ] as const)(
    'separates the start lookback from the strict end grace period at %s',
    (at, stranded, possibleGuard) => {
      const s = sample();
      change(s, 'meetings', { Status: 'cancelled' });
      change(s, 'consultations', { Status: 'cancelled' });
      const plan = planCases(s, new Set(), new Date(at));
      expect(plan.summary.sweepExposure).toMatchObject({
        ageEligibleIfOpen: 1,
        ageEligibleWithoutMeetingCandidate: 0,
        ageEligibleWithPossibleLiveGuard: possibleGuard,
        strandedIfNonterminal: stranded,
        inWindowIfNonterminal: 1 - stranded,
      });
      expect(plan.summary.issues.meeting_status_outcome_unmapped).toBe(1);
    }
  );

  it.each([
    ['2024-04-01T10:30:00+11:00', undefined],
    ['2024-04-01T10:31:00+11:00', 'actual_end_conflict'],
    ['2024-04-01T10:30:00', 'invalid_actual_end'],
  ] as const)(
    'checks actual end evidence %s without changing booked windows or assuming delivery',
    (value, issue) => {
      const s = sample();
      change(s, 'consultations', { 'Date: End (Actual)': value });
      change(s, 'meetings', { 'Date: End (Actual)': '2024-03-31T23:30:00Z' });
      const at = new Date('2024-04-01T23:30:00Z');
      const plan = planCases(s, new Set(), at);
      const baseline = planCases(sample(), new Set(), at);
      expect(plan.meetings).toEqual(baseline.meetings);
      expect(plan.summary.sweepExposure).toEqual(baseline.summary.sweepExposure);
      expect(plan.summary.issues).toEqual({
        ...baseline.summary.issues,
        ...(issue ? { [issue]: 1 } : {}),
      });
    }
  );

  it('counts each case once and excludes rejected links from possible live guards', () => {
    const s = sample();
    change(s, 'cases', { Consultations: ['consult-id', 'second'] });
    s.consultations.push(
      record('second', { ...s.consultations[0]!.payload, '🆕 Meeting': 'other' })
    );
    s.meetings.push(record('other', { ...s.meetings[0]!.payload, '🆕 Consultation': 'second' }));
    const at = '2024-04-01T00:00Z';
    expect(screen(s, at)).toMatchObject({
      ageEligibleWithPossibleLiveGuard: 1,
      inWindowIfNonterminal: 2,
    });
    for (const m of s.meetings) m.payload['🆕 Project Meeting'] = 'mixed';
    expect(screen(s, at)).toMatchObject({
      ageEligibleWithPossibleLiveGuard: 0,
      ageEligibleWithoutMeetingCandidate: 1,
      inWindowIfNonterminal: 0,
    });
    change(s, 'cases', { 'Expert Profiles': [] });
    expect(screen(s, at)?.ageEligibleIfOpen).toBe(0);
  });

  it('rejects malformed, repeated or extra flags before loading, and emits only repeatable aggregates', async () => {
    const output: string[] = [];
    const deps = {
      read: vi.fn(async () => sample()),
      excluded: vi.fn(async () => new Set<string>()),
      out: (line: string) => output.push(line),
    };
    const clock = '--as-of=2024-04-02T10:00:00.001+11:00';
    for (const args of [
      [clock],
      [run, '--as-of=2024-02-30T00:00:00Z'],
      [run, '--as-of=2024-01-01T00:00:00'],
      [run, clock, clock],
      [run, run],
      [run, clock, '--target-ref=other'],
    ]) {
      expect(await runCasePlan(args, deps)).toBe(2);
    }
    expect(deps.read).not.toHaveBeenCalled();
    expect(deps.excluded).not.toHaveBeenCalled();
    output.length = 0;
    expect(await runCasePlan([run, clock], deps)).toBe(1);
    expect(await runCasePlan([clock, run], deps)).toBe(1);
    expect(output[0]).toBe(output[1]);
    expect(output[0]).not.toMatch(
      /2024|example.org|omit-this|case-id|consult-id|meeting-id|unknown|Synthetic/
    );
    expect(JSON.parse(output[0]!)).toMatchObject({
      historicalWriter: false,
      mode: 'dry_run',
      sweepExposure: { ageEligibleIfOpen: 1, strandedIfNonterminal: 1 },
    });
  });
});
