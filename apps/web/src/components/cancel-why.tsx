import { CANCEL_WHY, type CancelWhy } from '@tbl/domain';
import { Choices } from '@/components/ui';
import { useI18n } from '@/lib/i18n';

export type Why = CancelWhy | 'unsaid';
/** Nothing is sent when the client does not say. */
export const said = (why: Why) => (why === 'unsaid' ? {} : { why });

/** Asks why the client cancels. Not saying is an answer too, and the one chosen at first. */
export function CancelReason({ label, value, onValue }: { label: string; value: Why; onValue(why: Why): void }) {
  const { t } = useI18n();
  return (
    <div className="grid gap-2">
      <p className="font-bold">{label}</p>
      <Choices<Why>
        layout="chips"
        label={label}
        value={value}
        onValue={onValue}
        options={(['unsaid', ...CANCEL_WHY] as const).map((w) => ({ value: w, label: t(`account.why.${w}`) }))}
      />
    </div>
  );
}
