import { ReferralCard } from './referral-card.tsx';
import { ReviewForm } from './review-form.tsx';
import { RewardsCard } from './rewards-card.tsx';

/** What a client can do around a visit: review it, bring a friend, and see points and credit. */
export function AfterVisit({ visitId }: { visitId: string }) {
  return (
    <>
      <ReviewForm visitId={visitId} />
      <ReferralCard visitId={visitId} />
      <RewardsCard />
    </>
  );
}
