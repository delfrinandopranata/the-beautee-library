import { PackageCheck } from 'lucide-react';
import { Button, Note, PartFailed } from '@/components/ui';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { useMoneyKeys, useOutletPath, useOutletQuery } from './data.ts';

interface VisitPackages {
  items: {
    id: string;
    title: Bilingual;
    use: { id: string; state: 'reserved' | 'used'; nameId: string; nameEn: string } | null;
    options: { id: string; nameId: string; nameEn: string; left: number }[];
  }[];
}

/** Services of this visit that a package of the client covers, or could cover. */
export function PackageOffers({ visitId, saleId }: { visitId: string; saleId: string }) {
  const { t, pick } = useI18n();
  const { can } = useSession();
  const at = useOutletPath();
  const query = useOutletQuery<VisitPackages>(`packages:${saleId}`, `visits/${visitId}/packages`);
  const change = useAction({ refresh: useMoneyKeys() });
  const rows = (query.data?.items ?? []).filter((i) => i.use?.state === 'reserved' || i.options.length > 0);
  if (!can('visits.write')) return null;
  if (!rows.length) return <PartFailed query={query} part={t('pos.packages')} />;
  return (
    <div className="grid gap-2">
      {rows.map((i) => {
        const option = i.options[0];
        const name = i.use ?? option;
        const values = { item: pick(i.title), name: name ? pick({ id: name.nameId, en: name.nameEn }) : '', n: option?.left ?? 0 };
        return (
          <Note
            key={i.id}
            action={
              i.use ? (
                <Button variant="outline" busy={change.busy} onClick={() => change.run({ path: at(`package-uses/${i.use?.id}/release`) })}>
                  {t('pos.package_release')}
                </Button>
              ) : (
                <Button variant="outline" busy={change.busy} onClick={() => change.run({ path: at(`visits/${visitId}/packages`), body: { itemId: i.id, packageId: option?.id } })}>
                  <PackageCheck aria-hidden /> {t('pos.package_use')}
                </Button>
              )
            }
          >
            {t(i.use ? 'pos.package_covers' : 'pos.package_can', values)}
          </Note>
        );
      })}
    </div>
  );
}
