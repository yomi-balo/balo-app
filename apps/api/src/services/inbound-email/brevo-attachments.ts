/**
 * Download one inbound-email attachment's bytes from Brevo by its download token.
 *
 * The client is created lazily (so importing this module never needs `BREVO_API_KEY`) and typed
 * through a narrow interface — the same shape `email.adapter.ts` uses for the send side.
 */

interface BrevoBinaryResponse {
  arrayBuffer: () => Promise<ArrayBuffer>;
}

interface BrevoInboundClient {
  inboundParsing: {
    getInboundEmailAttachment: (request: {
      downloadToken: string;
    }) => PromiseLike<BrevoBinaryResponse>;
  };
}

let brevoClient: BrevoInboundClient | null = null;

async function getBrevoInboundClient(): Promise<BrevoInboundClient> {
  if (brevoClient) return brevoClient;

  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) {
    throw new Error('BREVO_API_KEY is not configured');
  }

  const { BrevoClient } = await import('@getbrevo/brevo');
  brevoClient = new BrevoClient({ apiKey }) as unknown as BrevoInboundClient;
  return brevoClient;
}

/**
 * The attachment's bytes. Throws Brevo's own error on a failed fetch (its `statusCode` tells the
 * job whether to retry); never logs the token, which is a credential for the download.
 */
export async function downloadInboundAttachment(downloadToken: string): Promise<Uint8Array> {
  const client = await getBrevoInboundClient();
  const response = await client.inboundParsing.getInboundEmailAttachment({ downloadToken });
  return new Uint8Array(await response.arrayBuffer());
}
