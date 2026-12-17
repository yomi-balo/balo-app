import Image from 'next/image';
import type { ExpertCardData } from '@/components/expert/expert-card.types';
import { getAvatarUrl } from '@/lib/storage/avatar-url';
import { CtaLink } from '../_home/cta-link';
import { StartProjectButton } from './start-project-button';

const MIN_FACES = 3;

interface FinalCtaSectionProps {
  readonly experts: readonly ExpertCardData[];
}

/** Photo URLs of the spotlight experts that have one, in spotlight order, deduplicated by expert. */
function facePhotos(experts: readonly ExpertCardData[]): readonly { id: string; url: string }[] {
  const faces: { id: string; url: string }[] = [];
  for (const expert of experts) {
    const url = getAvatarUrl(expert.avatarUrl, 'thumbnail');
    if (url !== null) faces.push({ id: expert.id, url });
  }
  return faces;
}

/**
 * BAL-715 — the closing "Tell us what you need." band. The faces row is decoration (`alt=""`),
 * built from the spotlight experts' photos, and hidden unless at least three exist so it never
 * looks sparse.
 */
export function FinalCtaSection({ experts }: Readonly<FinalCtaSectionProps>): React.JSX.Element {
  const faces = facePhotos(experts);

  return (
    <section id="final" className="mk4-section mk4-section--final">
      <div className="mk4-wrap">
        <div className="mk4-final-card">
          {faces.length >= MIN_FACES ? (
            <div className="mk4-faces">
              {faces.map((face) => (
                <Image
                  key={face.id}
                  className="mk4-face"
                  src={face.url}
                  alt=""
                  width={52}
                  height={52}
                  unoptimized
                />
              ))}
            </div>
          ) : null}
          <h2 className="mk4-final-title">Tell us what you need.</h2>
          <p className="mk4-final-sub">Proposals from vetted experts in about two days.</p>
          <div className="mk4-final-actions">
            <StartProjectButton placement="final" className="mk4-btn mk4-btn-white" />
            <CtaLink
              homeVersion="v4"
              placement="final"
              label="Talk to our team"
              href="/contact"
              className="mk4-btn mk4-btn-outline-light"
            >
              Talk to our team
            </CtaLink>
          </div>
        </div>
      </div>
    </section>
  );
}
