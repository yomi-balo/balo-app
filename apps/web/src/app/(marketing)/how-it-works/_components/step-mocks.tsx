import { Check, FileText, Paperclip, Search } from 'lucide-react';
import type { StepMockKey } from './copy';

/** A neutral tint circle with initials. No `<img>`: the mocks are decorative and carry no photos. */
export function MockAvatar({ initials }: Readonly<{ initials: string }>): React.JSX.Element {
  return <span className="mk4-hiw-avatar">{initials}</span>;
}

const MATCHED = [
  { initials: 'LG', name: 'Leora G.', role: 'Agentforce specialist' },
  { initials: 'GC', name: 'Gustavo C.', role: 'Service Cloud architect' },
  { initials: 'MS', name: 'Maybell S.', role: 'Data Cloud consultant' },
] as const;

const PROPOSAL_CARDS = [
  {
    initials: 'LG',
    name: 'Leora G.',
    kind: 'Fixed price',
    lines: ['Discovery & design', 'Build & test', 'Go-live & handover'],
    meta: '3 milestones · 6 weeks',
    terms: '30% upfront, rest per milestone',
    selected: true,
  },
  {
    initials: 'GC',
    name: 'Gustavo C.',
    kind: 'Time & materials',
    lines: ['Org review', 'Agent build', 'Rollout support'],
    meta: 'Weekly cap · 5 weeks',
    terms: 'Nothing upfront',
    selected: false,
  },
] as const;

const MILESTONES = [
  { name: 'Discovery & design', done: true },
  { name: 'Build & test', done: true },
] as const;

const DAYS = [
  { day: 'Mon', date: '12', on: false },
  { day: 'Tue', date: '13', on: true },
  { day: 'Wed', date: '14', on: false },
  { day: 'Thu', date: '15', on: false },
] as const;

const SLOTS = [
  { time: '9:30', on: false },
  { time: '11:00', on: true },
  { time: '2:30', on: false },
  { time: '4:00', on: false },
] as const;

const WORKSPACE_TABS = ['Overview', 'Messages', 'Files', 'Calls'] as const;

function BriefMock(): React.JSX.Element {
  return (
    <div className="mk4-hiw-mock">
      <div className="mk4-hiw-row mk4-hiw-row--between">
        <span className="mk4-hiw-mock-title">Start a project</span>
        <span className="mk4-hiw-muted">×</span>
      </div>
      <div className="mk4-hiw-group">
        <span className="mk4-hiw-label">Project title</span>
        <div className="mk4-hiw-field">Get Agentforce live for our service team</div>
      </div>
      <div className="mk4-hiw-drop">
        <span className="mk4-icon-tile mk4-icon-tile--sm">
          <FileText size={18} />
        </span>
        <div className="mk4-hiw-drop-body">
          <span className="mk4-hiw-file">Service_Agentforce_SOW.pdf</span>
          <span className="mk4-hiw-bar">
            <span className="mk4-hiw-bar-fill" />
          </span>
          <span className="mk4-hiw-muted">Drafting your brief…</span>
        </div>
      </div>
      <div className="mk4-hiw-group">
        <span className="mk4-hiw-label">Send to</span>
        <div className="mk4-hiw-row">
          <span className="mk4-hiw-option mk4-hiw-option--on">Let Balo match me</span>
          <span className="mk4-hiw-option">A specific expert</span>
        </div>
      </div>
      <span className="mk4-hiw-cta">Submit request</span>
    </div>
  );
}

function MatchMock(): React.JSX.Element {
  return (
    <div className="mk4-hiw-mock mk4-hiw-mock--flush">
      <div className="mk4-hiw-row mk4-hiw-row--between mk4-hiw-mock-head">
        <span className="mk4-hiw-mock-title">Matched for your brief</span>
        <span className="mk4-pill">3 experts</span>
      </div>
      {MATCHED.map((expert) => (
        <div key={expert.name} className="mk4-hiw-row mk4-hiw-list-row">
          <MockAvatar initials={expert.initials} />
          <div className="mk4-hiw-grow">
            <div className="mk4-hiw-name">{expert.name}</div>
            <div className="mk4-hiw-muted">{expert.role}</div>
          </div>
          <span className="mk4-hiw-tag">Book intro call</span>
        </div>
      ))}
    </div>
  );
}

function ProposalsMock(): React.JSX.Element {
  return (
    <div className="mk4-hiw-cards">
      {PROPOSAL_CARDS.map((card) => (
        <div
          key={card.name}
          className={card.selected ? 'mk4-hiw-proposal mk4-hiw-proposal--on' : 'mk4-hiw-proposal'}
        >
          <div className="mk4-hiw-row">
            <MockAvatar initials={card.initials} />
            <span className="mk4-hiw-name">{card.name}</span>
          </div>
          <span className="mk4-pill mk4-hiw-self-start">{card.kind}</span>
          <ol className="mk4-hiw-lines">
            {card.lines.map((line, index) => (
              <li key={line}>
                <span className="mk4-hiw-mono">{String(index + 1).padStart(2, '0')}</span>
                {line}
              </li>
            ))}
          </ol>
          <div className="mk4-hiw-proposal-foot">
            <span className="mk4-hiw-muted">{card.meta}</span>
            <span className="mk4-hiw-terms">{card.terms}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

function AcceptedMock(): React.JSX.Element {
  return (
    <div className="mk4-hiw-mock">
      <div className="mk4-hiw-row">
        <span className="mk4-hiw-check">
          <Check size={18} strokeWidth={3} />
        </span>
        <div>
          <div className="mk4-hiw-mock-title">Proposal accepted</div>
          <div className="mk4-hiw-muted">Agentforce go-live · Leora G.</div>
        </div>
      </div>
      <div className="mk4-hiw-tabs-mock">
        {WORKSPACE_TABS.map((tab) => (
          <span
            key={tab}
            className={
              tab === 'Messages' ? 'mk4-hiw-tab-mock mk4-hiw-tab-mock--on' : 'mk4-hiw-tab-mock'
            }
          >
            {tab}
          </span>
        ))}
      </div>
      <div className="mk4-hiw-row mk4-hiw-row--top">
        <MockAvatar initials="LG" />
        <div className="mk4-hiw-bubble">
          Kickoff is booked for Tuesday at 10. I’ll bring a draft plan.
        </div>
      </div>
      <div className="mk4-hiw-attachments">
        <span className="mk4-hiw-attachment">
          <Paperclip size={14} />
          Discovery_plan.pdf
        </span>
        <span className="mk4-hiw-attachment">Kickoff · Tue 10:00</span>
      </div>
    </div>
  );
}

function MilestonesMock(): React.JSX.Element {
  return (
    <div className="mk4-hiw-navy-mock">
      <div className="mk4-hiw-navy-label">AGENTFORCE GO-LIVE</div>
      {MILESTONES.map((milestone) => (
        <div key={milestone.name} className="mk4-hiw-row mk4-hiw-navy-row">
          <span className="mk4-hiw-navy-dot mk4-hiw-navy-dot--done">
            <Check size={14} strokeWidth={3} />
          </span>
          <span className="mk4-hiw-grow mk4-hiw-name">{milestone.name}</span>
          <span className="mk4-hiw-navy-note">Accepted ✓</span>
        </div>
      ))}
      <div className="mk4-hiw-row mk4-hiw-navy-row">
        <span className="mk4-hiw-navy-dot" />
        <div className="mk4-hiw-grow">
          <div className="mk4-hiw-name">Go-live & handover</div>
          <div className="mk4-hiw-navy-sub">Ready for review · take until 24 Jan, no rush</div>
        </div>
        <span className="mk4-hiw-navy-btn">Review</span>
      </div>
      <div className="mk4-hiw-row mk4-hiw-row--between mk4-hiw-navy-foot">
        <span className="mk4-hiw-navy-note">Payment terms</span>
        <span>30% upfront, rest per milestone</span>
      </div>
    </div>
  );
}

function SearchMock(): React.JSX.Element {
  return (
    <div className="mk4-hiw-mock">
      <div className="mk4-hiw-row mk4-hiw-field">
        <Search size={18} />
        <span>Flow error on lead conversion</span>
      </div>
      <div className="mk4-hiw-row">
        <MockAvatar initials="GC" />
        <div className="mk4-hiw-grow">
          <div className="mk4-hiw-name">Gustavo C.</div>
          <div className="mk4-hiw-muted">Sales Cloud · Flow</div>
        </div>
        <span className="mk4-pill">Available today</span>
      </div>
      <div className="mk4-hiw-row mk4-hiw-divided">
        <MockAvatar initials="GW" />
        <div className="mk4-hiw-grow">
          <div className="mk4-hiw-name">Gerald W.</div>
          <div className="mk4-hiw-muted">Sales Cloud · Apex</div>
        </div>
        <span className="mk4-hiw-muted">Tomorrow</span>
      </div>
    </div>
  );
}

function BookMock(): React.JSX.Element {
  return (
    <div className="mk4-hiw-mock">
      <span className="mk4-hiw-mock-title">Book with Gustavo C.</span>
      <div className="mk4-hiw-row">
        {DAYS.map((entry) => (
          <span
            key={entry.day}
            className={entry.on ? 'mk4-hiw-day mk4-hiw-day--on' : 'mk4-hiw-day'}
          >
            {entry.day}
            <b>{entry.date}</b>
          </span>
        ))}
      </div>
      <div className="mk4-hiw-slots">
        {SLOTS.map((slot) => (
          <span
            key={slot.time}
            className={slot.on ? 'mk4-hiw-slot mk4-hiw-slot--on' : 'mk4-hiw-slot'}
          >
            {slot.time}
          </span>
        ))}
      </div>
      <span className="mk4-hiw-cta">Book Tue 13 at 11:00</span>
    </div>
  );
}

function SessionMock(): React.JSX.Element {
  return (
    <div className="mk4-hiw-mock">
      <div className="mk4-hiw-row mk4-hiw-row--between">
        <span className="mk4-hiw-mock-title">Session complete</span>
        <span className="mk4-pill">Flow</span>
      </div>
      <div className="mk4-hiw-muted">Flow error on lead conversion · Gustavo C.</div>
      <div className="mk4-hiw-summary">
        <div className="mk4-hiw-row mk4-hiw-row--between">
          <span>Joined</span>
          <span className="mk4-hiw-mono">11:02</span>
        </div>
        <div className="mk4-hiw-row mk4-hiw-row--between">
          <span>Left</span>
          <span className="mk4-hiw-mono">11:25</span>
        </div>
        <div className="mk4-hiw-row mk4-hiw-row--between mk4-hiw-summary-total">
          <span>Billed</span>
          <span>23 minutes</span>
        </div>
      </div>
      <div className="mk4-hiw-muted">Nothing added at checkout.</div>
    </div>
  );
}

/** The decorative product mock drawn beside each journey step (always rendered inside an `aria-hidden` stage). */
export const STEP_MOCKS: Record<StepMockKey, () => React.JSX.Element> = {
  brief: BriefMock,
  match: MatchMock,
  proposals: ProposalsMock,
  accepted: AcceptedMock,
  milestones: MilestonesMock,
  search: SearchMock,
  book: BookMock,
  session: SessionMock,
};
