import { Note, Switch } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { FEATURES, type Outlet, useOutletKeys } from './data.ts';

export function Features({ outlet: o }: { outlet: Outlet }) {
  const { t } = useI18n();
  const { can } = useSession();
  const b = useBranch();
  const save = useAction({ refresh: useOutletKeys() });
  const may = can('features.manage');
  return (
    <div className="max-w-2xl">
      {!may && <Note className="mb-4">{t('settings.features_owner')}</Note>}
      <div className="divide-y divide-border border-y border-border">
        {FEATURES.map((f) => (
          <Switch
            key={f}
            className="py-4"
            label={t(`settings.feature.${f}`)}
            hint={t(`settings.feature.${f}_hint`)}
            checked={o.features[f]}
            // Outside services are not part of the app, so there is nothing to switch on yet.
            disabled={!may || save.busy || (f === 'integrations' && !o.features[f])}
            onCheckedChange={(enabled) => save.run({ method: 'PUT', path: `/v1/branches/${b.id}/features`, body: { feature: f, enabled } })}
          />
        ))}
      </div>
    </div>
  );
}
