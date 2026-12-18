import Image from 'next/image';
import type { ExpertCardData } from '@/components/expert/expert-card.types';
import { getAvatarUrl } from '@/lib/storage/avatar-url';

const MIN_FACES = 3;

interface FacesRowProps {
  readonly experts: readonly ExpertCardData[];
}

/** Photo URLs of the experts that have one, in order, deduplicated by expert. */
function facePhotos(experts: readonly ExpertCardData[]): readonly { id: string; url: string }[] {
  const faces: { id: string; url: string }[] = [];
  for (const expert of experts) {
    const url = getAvatarUrl(expert.avatarUrl, 'thumbnail');
    if (url !== null) faces.push({ id: expert.id, url });
  }
  return faces;
}

/**
 * BAL-715 — the closing band's faces row: decoration (`alt=""`) built from the featured experts'
 * photos, and omitted unless at least three exist so it never looks sparse.
 */
export function FacesRow({ experts }: Readonly<FacesRowProps>): React.JSX.Element | null {
  const faces = facePhotos(experts);
  if (faces.length < MIN_FACES) return null;

  return (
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
  );
}
