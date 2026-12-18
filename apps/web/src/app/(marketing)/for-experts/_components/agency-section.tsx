import { ArrowRight, Users } from 'lucide-react';
import { MarketingPageLink } from '../../_shared/marketing-page-link';
import { AGENCY_COPY, APPLY_HREF } from './copy';

/** BAL-716 — the flat "Run a Salesforce consultancy?" card; its link goes to the same application. */
export function AgencySection(): React.JSX.Element {
  return (
    <section className="mk4-fe-agency-section">
      <div className="mk4-wrap">
        <div className="mk4-fe-agency">
          <div className="mk4-fe-agency-text">
            <span className="mk4-icon-tile">
              <Users size={22} aria-hidden="true" />
            </span>
            <div>
              <h2 className="mk4-fe-agency-title">{AGENCY_COPY.title}</h2>
              <p className="mk4-body mk4-fe-agency-body">{AGENCY_COPY.body}</p>
            </div>
          </div>
          <MarketingPageLink
            page="for-experts"
            placement="agency"
            label={AGENCY_COPY.linkLabel}
            href={APPLY_HREF}
            className="mk4-link"
          >
            {AGENCY_COPY.linkLabel}
            <ArrowRight size={16} aria-hidden="true" />
          </MarketingPageLink>
        </div>
      </div>
    </section>
  );
}
