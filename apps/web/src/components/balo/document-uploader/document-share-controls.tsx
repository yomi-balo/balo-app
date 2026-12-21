'use client';

import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';

/**
 * Raise-mode sharing state handed to the uploader and the review summary. Keyed by R2 key: the
 * uploader is uncontrolled and republishes its document refs wholesale, so the flag cannot live
 * on a ref. Absent means a client mount, where every file is shared and no control renders.
 */
export interface DocumentSharing {
  isShared: (r2Key: string) => boolean;
  setShared: (r2Key: string, shared: boolean) => void;
  clientCompanyName: string;
}

interface DocumentShareToggleProps {
  r2Key: string;
  fileName: string;
  sharing: DocumentSharing;
}

/** Per-file tick: share the file with the expert and the client, or keep it for the brief only. */
export function DocumentShareToggle({
  r2Key,
  fileName,
  sharing,
}: Readonly<DocumentShareToggleProps>): React.JSX.Element {
  return (
    <label className="text-foreground inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs">
      <Checkbox
        checked={sharing.isShared(r2Key)}
        onCheckedChange={(checked) => sharing.setShared(r2Key, checked === true)}
        aria-label={`Share ${fileName} with the expert and client`}
      />
      <span>Share with the expert and client</span>
    </label>
  );
}

/** "Shared" or "Brief only" pill for a file row. */
export function DocumentShareTag({ shared }: Readonly<{ shared: boolean }>): React.JSX.Element {
  return shared ? (
    <Badge variant="info">Shared</Badge>
  ) : (
    <Badge variant="outline">Brief only</Badge>
  );
}
