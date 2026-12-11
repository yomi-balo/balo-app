import { Loader2 } from 'lucide-react';
import { OnboardingFrame } from '../../_components/onboarding-frame';

export default function InviteAcceptLoading(): React.JSX.Element {
  return (
    <OnboardingFrame>
      <div className="flex w-full flex-col items-center gap-3 py-10 text-center" role="status">
        <Loader2 className="text-primary h-7 w-7 animate-spin" aria-hidden="true" />
        <p className="text-muted-foreground text-sm">Opening your invite&hellip;</p>
      </div>
    </OnboardingFrame>
  );
}
