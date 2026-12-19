import { Send } from 'lucide-react';
import { StartProjectButton } from '../../_shared/start-project-button';
import { SKIP_FORM_COPY } from './copy';

/**
 * BAL-717 — "Ready to start? Skip the form." Flat bordered card under the form; its button opens
 * the shared project panel. Server component (the button is the only client island).
 */
export function SkipFormCard(): React.JSX.Element {
  return (
    <section className="mk4-ct-skip">
      <div className="mk4-wrap">
        <div className="mk4-ct-skip-card">
          <div className="mk4-ct-skip-lead">
            <span className="mk4-icon-tile">
              <Send size={22} aria-hidden="true" />
            </span>
            <div>
              <h2 className="mk4-ct-skip-title">{SKIP_FORM_COPY.title}</h2>
              <p className="mk4-ct-skip-sub">{SKIP_FORM_COPY.sub}</p>
            </div>
          </div>
          <StartProjectButton
            cta={{ surface: 'page', page: 'contact', placement: 'skip-form' }}
            className="mk4-btn mk4-btn-primary"
          />
        </div>
      </div>
    </section>
  );
}
