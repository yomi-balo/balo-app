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
  /**
   * True (the default) when the AI brief reads every file, shared or not, so an unshared file is
   * "Brief only". False on the write-it-yourself path, where nothing reads the files and an
   * unshared file is simply "Private".
   */
  readByBrief?: boolean;
  /**
   * Per-file override of `readByBrief`: false for a file no AI brief read (added on the
   * write-it-yourself step after an AI draft). Absent: every file follows `readByBrief`.
   */
  isReadByBrief?: (r2Key: string) => boolean;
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

/** "Shared" pill, or "Brief only" / "Private" for an unshared file, for a file row. */
export function DocumentShareTag({
  shared,
  readByBrief = true,
}: Readonly<{ shared: boolean; readByBrief?: boolean }>): React.JSX.Element {
  if (shared) return <Badge variant="info">Shared</Badge>;
  return <Badge variant="outline">{readByBrief ? 'Brief only' : 'Private'}</Badge>;
}
