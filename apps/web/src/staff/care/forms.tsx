import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Checkbox, Empty, Loaded, Select, Sheet } from '@/components/ui';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useCareAction, workKey } from './data.ts';
import { Line, Lines, Section } from './parts.tsx';

interface FormLine {
  key: string;
  title: Bilingual;
  audience: 'client' | 'team';
  published: number | null;
  draft: number | null;
}
interface ServiceLine {
  id: string;
  name: Bilingual;
  requirements: { formKey: string; validDays: number }[];
}
interface Overview {
  forms: FormLine[];
  services: ServiceLine[];
}

export default function FormsPage() {
  const { t, pick } = useI18n();
  const b = useBranch();
  const [service, setService] = useState<ServiceLine | null>(null);
  const q = useQuery({ queryKey: [...workKey(b.id), 'forms'], queryFn: () => get<Overview>('/v1/forms') });
  return (
    <>
      <PageHeader
        title={t('care.forms.title')}
        description={t('care.forms.lead')}
        actions={
          <Button asChild>
            <Link to="/team/forms/new">
              <Plus aria-hidden /> {t('care.forms.add')}
            </Link>
          </Button>
        }
      />
      <Loaded query={q}>
        {(d) => (
          <div className="grid gap-10">
            {d.forms.length === 0 ? (
              <Empty title={t('care.forms.empty')}>{t('care.forms.empty_hint')}</Empty>
            ) : (
              <Lines label={t('care.forms.title')}>
                {d.forms.map((f) => (
                  <li key={f.key}>
                    <Link to={`/team/forms/${f.key}`} className="flex min-h-16 flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-secondary">
                      <span>
                        <span className="block font-bold">{pick(f.title)}</span>
                        <span className="text-muted-foreground">{t(f.audience === 'client' ? 'care.forms.by_client' : 'care.forms.by_team')}</span>
                      </span>
                      <span className="flex flex-wrap gap-2">
                        {f.published !== null && <Badge tone="success">{t('care.forms.live')}</Badge>}
                        {f.draft !== null && <Badge tone="attention">{t('care.forms.draft')}</Badge>}
                      </span>
                    </Link>
                  </li>
                ))}
              </Lines>
            )}
            {d.forms.some((f) => f.published !== null) && d.services.length > 0 && (
              <Section title={t('care.forms.services')} hint={t('care.forms.services_hint')}>
                <Lines label={t('care.forms.services')}>
                  {d.services.map((s) => (
                    <Line
                      key={s.id}
                      title={pick(s.name)}
                      detail={s.requirements.length ? s.requirements.map((r) => pick(d.forms.find((f) => f.key === r.formKey)?.title)).join(', ') : t('care.forms.none_needed')}
                      end={
                        <Button variant="outline" onClick={() => setService(s)}>
                          {t('care.forms.choose')}
                          <span className="sr-only">: {pick(s.name)}</span>
                        </Button>
                      }
                    />
                  ))}
                </Lines>
              </Section>
            )}
            {service && <Needs service={service} forms={d.forms.filter((f) => f.published !== null)} onClose={() => setService(null)} />}
          </div>
        )}
      </Loaded>
    </>
  );
}

const DAYS = [0, 30, 90, 180, 365] as const;

function Needs({ service, forms, onClose }: { service: ServiceLine; forms: FormLine[]; onClose(): void }) {
  const { t, pick } = useI18n();
  const [list, setList] = useState(service.requirements);
  const act = useCareAction({ onDone: onClose });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={pick(service.name)}
      description={t('care.forms.needs_hint')}
      footer={
        <Button busy={act.busy} onClick={() => act.run({ method: 'PUT', path: `/v1/services/${service.id}/requirements`, body: { requirements: list } })}>
          {t('common.save')}
        </Button>
      }
    >
      <ul className="divide-y divide-border">
        {forms.map((f) => {
          const need = list.find((r) => r.formKey === f.key);
          return (
            <li key={f.key} className="grid gap-2 py-3">
              <Checkbox
                label={pick(f.title)}
                checked={need !== undefined}
                disabled={!need && list.length >= 10}
                onCheckedChange={(on) => setList((l) => (on === true ? [...l, { formKey: f.key, validDays: 0 }] : l.filter((r) => r.formKey !== f.key)))}
              />
              {need && (
                <Select
                  aria-label={t('care.forms.valid', { form: pick(f.title) })}
                  value={need.validDays}
                  onChange={(e) => setList((l) => l.map((r) => (r.formKey === f.key ? { ...r, validDays: Number(e.target.value) } : r)))}
                >
                  {[...new Set([...DAYS, need.validDays])]
                    .sort((a, b) => a - b)
                    .map((n) => (
                      <option key={n} value={n}>
                        {n === 0 ? t('care.forms.every_visit') : t('care.forms.for_days', { n })}
                      </option>
                    ))}
                </Select>
              )}
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
