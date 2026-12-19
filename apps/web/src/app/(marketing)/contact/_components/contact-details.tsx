import Link from 'next/link';
import { CONTACT_DETAILS } from './copy';

/**
 * BAL-717 — the Email / Phone / Help centre rows beside the form. No Office row (the reference
 * draws one; the business has no public address yet). Server component. Each value is a real
 * link: `mailto:`, `tel:` and `/help`.
 */
export function ContactDetails(): React.JSX.Element {
  return (
    <ul className="mk4-ct-details">
      {CONTACT_DETAILS.map(({ key, label, icon: Icon, value, href }) => (
        <li key={key} className="mk4-ct-detail">
          <span className="mk4-icon-tile">
            <Icon size={22} aria-hidden="true" />
          </span>
          <span className="mk4-ct-detail-text">
            <span className="mk4-ct-detail-label">{label}</span>
            {href.startsWith('/') ? (
              <Link href={href} className="mk4-ct-detail-value">
                {value}
              </Link>
            ) : (
              <a href={href} className="mk4-ct-detail-value">
                {value}
              </a>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
