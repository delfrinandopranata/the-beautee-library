import { CircleCheck, TriangleAlert } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Badge, Button, Checkbox, Empty, Field, Input, Sheet } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { Section } from '../stock/parts.tsx';
import { DRILL_CHECKS, type DrillCheck, OPS, type Operations, useWords } from './data.ts';

export function Drills({ operations: o }: { operations: Operations }) {
  const { t } = useI18n();
  const { when } = useWords();
  const [adding, setAdding] = useState(false);
  const minutes = (d: { startedAt: number; finishedAt: number }) => Math.max(1, Math.round((d.finishedAt - d.startedAt) / 60));
  return (
    <Section
      title={t('system.drills')}
      hint={t('system.drills_hint')}
      action={
        <Button variant="outline" onClick={() => setAdding(true)}>
          {t('system.drill_record')}
        </Button>
      }
    >
      {o.drills.length === 0 ? (
        <Empty title={t('system.drills_none')} />
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {o.drills.map((d) => (
            <li key={d.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3">
              <div className="min-w-0">
                <p className="font-bold">{when(d.startedAt)}</p>
                <p className="text-sm text-muted-foreground">{t('system.drill_line', { minutes: minutes(d), who: d.who ?? t('audit.by.staff') })}</p>
                {!d.passed && (
                  <p className="text-sm">
                    {t('system.drill_missed', {
                      list: DRILL_CHECKS.filter((c) => !d.checks[c])
                        .map((c) => t(`system.drill.${c}`))
                        .join(', '),
                    })}
                  </p>
                )}
              </div>
              <Badge tone={d.passed ? 'success' : 'destructive'} icon={d.passed ? CircleCheck : TriangleAlert}>
                {t(d.passed ? 'system.drill_passed' : 'system.drill_failed')}
              </Badge>
            </li>
          ))}
        </ul>
      )}
      {adding && <RecordDrill release={o.release} onClose={() => setAdding(false)} />}
    </Section>
  );
}

const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

function RecordDrill({ release: current, onClose }: { release: string; onClose(): void }) {
  const { t } = useI18n();
  const [started, setStarted] = useState(() => local(new Date(Date.now() - 3600_000)));
  const [minutes, setMinutes] = useState('');
  const [release, setRelease] = useState(current);
  const [checks, setChecks] = useState<DrillCheck[]>([]);
  const save = useAction({ refresh: [OPS], success: 'system.drill_saved', onDone: onClose });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const startedAt = Math.floor(new Date(started).getTime() / 1000);
    save.run({
      path: '/v1/ops/drills',
      body: {
        startedAt,
        finishedAt: startedAt + Number(minutes) * 60,
        release: release.trim(),
        checks: Object.fromEntries(DRILL_CHECKS.map((c) => [c, checks.includes(c)])),
      },
    });
  };
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('system.drill_record')}
      description={t('system.drills_hint')}
      footer={
        <Button type="submit" form="record-drill" busy={save.busy}>
          {t('system.drill_record')}
        </Button>
      }
    >
      <form id="record-drill" className="grid gap-5" onSubmit={submit}>
        <Field label={t('system.drill_started')}>
          <Input type="datetime-local" required value={started} max={local(new Date())} onChange={(e) => setStarted(e.target.value)} />
        </Field>
        <Field label={t('system.drill_minutes')}>
          <Input inputMode="numeric" required pattern="[1-9][0-9]{0,3}" className="max-w-32" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ''))} />
        </Field>
        <Field label={t('system.drill_release')}>
          <Input required maxLength={80} autoComplete="off" spellCheck={false} value={release} onChange={(e) => setRelease(e.target.value)} />
        </Field>
        <fieldset>
          <legend className="font-bold">{t('system.drill_checks')}</legend>
          <p className="text-sm text-muted-foreground">{t('system.drill_checks_hint')}</p>
          {DRILL_CHECKS.map((c) => (
            <Checkbox
              key={c}
              label={t(`system.drill.${c}`)}
              checked={checks.includes(c)}
              onCheckedChange={(on) => setChecks((list) => (on === true ? [...list, c] : list.filter((x) => x !== c)))}
            />
          ))}
        </fieldset>
      </form>
    </Sheet>
  );
}
