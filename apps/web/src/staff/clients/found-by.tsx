import { FOUND_BY, type FoundBy } from '@tbl/domain';
import { Field, Select } from '@/components/ui';
import { useI18n } from '@/lib/i18n';

/** What reception writes down when a client mentions it. */
export function FoundByField({ value, onValue }: { value: FoundBy | null; onValue(by: FoundBy | null): void }) {
  const { t } = useI18n();
  return (
    <Field label={t('crm.found_by')} optional>
      <Select value={value ?? ''} onChange={(e) => onValue((e.target.value || null) as FoundBy | null)}>
        <option value="">{t('crm.found_unknown')}</option>
        {FOUND_BY.map((x) => (
          <option key={x} value={x}>
            {t(`account.found.${x}`)}
          </option>
        ))}
      </Select>
    </Field>
  );
}
