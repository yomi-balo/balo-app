export interface DocumentSharingSplit<T> {
  /** The documents whose key is in `sharedKeys`, in their original order. */
  shared: T[];
  /** How many documents were left out. */
  privateCount: number;
}

/**
 * Splits a raised request's documents into the ones to attach and the ones kept for the brief
 * only. A document is shared only when its key is named in `sharedKeys`, so a missing key means
 * private, and a key that matches no document is ignored. The server runs this on the submitted
 * keys and never trusts the client to have dropped the private files itself.
 */
export function splitDocumentsBySharing<T extends { r2Key: string }>(
  documents: readonly T[],
  sharedKeys: readonly string[]
): DocumentSharingSplit<T> {
  const sharedSet = new Set(sharedKeys);
  const shared = documents.filter((doc) => sharedSet.has(doc.r2Key));
  return { shared, privateCount: documents.length - shared.length };
}
