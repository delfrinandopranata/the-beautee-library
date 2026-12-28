import { ExternalLink } from 'lucide-react';
import { useI18n } from '@/lib/i18n';

/** Stands at the end of a link that opens a new tab, for the eye and for a screen reader. */
export function NewTab() {
  const { t } = useI18n();
  return (
    <>
      <ExternalLink className="size-4 shrink-0" aria-hidden />
      <span className="sr-only">{t('common.new_tab')}</span>
    </>
  );
}
