import type { Metadata } from 'next';
import { Mail } from 'lucide-react';
import { MarketingPlaceholder } from '@/components/marketing/marketing-placeholder';

export const metadata: Metadata = {
  title: 'Contact — Balo',
  robots: { index: false },
};

/**
 * Placeholder for the home page's "Talk to our team" and "Salesforce AE?" links until the real
 * contact destination exists.
 */
// TODO(MJ): replace with the real contact / AE partner destination.
export default function ContactPage(): React.JSX.Element {
  return (
    <MarketingPlaceholder
      icon={Mail}
      title="Contact"
      body="We're setting up a simple way to reach our team. It will be here soon."
      primaryCta={{ label: 'Find an expert', href: '/experts' }}
    />
  );
}
