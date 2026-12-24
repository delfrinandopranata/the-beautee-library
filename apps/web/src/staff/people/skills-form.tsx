import { useState } from 'react';
import { Button, Checkbox, Empty, Field, Input, Note, Sheet } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { useToday } from '../stock/parts.tsx';
import type { Person, Team } from './parts.tsx';

interface Draft {
  validFrom: string;
  validTo: string;
  evidence: string;
}

export function SkillsForm({ person, team, onClose }: { person: Person; team: Team; onClose(): void }) {
  const { t, pick } = useI18n();
  const branch = useBranch();
  const today = useToday();
  const mine = team.skills.filter((s) => s.staffId === person.id);
  const [skills, setSkills] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(mine.map((s) => [s.serviceId, { validFrom: s.validFrom, validTo: s.validTo ?? '', evidence: s.evidence }])),
  );
  const save = useAction({ refresh: [['team', branch.id], ['reassign']], onDone: onClose });
  const set = (id: string, patch: Partial<Draft>) => setSkills((all) => ({ ...all, [id]: { validFrom: today, validTo: '', evidence: '', ...all[id], ...patch } }));
  // Skills for services that are no longer offered stay as they are, so nothing disappears unseen.
  const hidden = mine.filter((s) => !team.services.some((x) => x.id === s.serviceId)).length;
  const wrong = Object.values(skills).some((s) => !s.validFrom || (s.validTo && s.validTo < s.validFrom));
  return (
    <Sheet
      open
      wide
      onOpenChange={onClose}
      title={t('people.skills_of', { name: person.name })}
      description={t('people.skills_form_hint')}
      footer={
        <Button
          busy={save.busy}
          disabled={wrong}
          onClick={() =>
            save.run({
              method: 'PUT',
              path: `/v1/branches/${branch.id}/team/${person.id}/skills`,
              body: { skills: Object.entries(skills).map(([serviceId, s]) => ({ serviceId, validFrom: s.validFrom, validTo: s.validTo || null, evidence: s.evidence })) },
            })
          }
        >
          {t('people.save_skills')}
        </Button>
      }
    >
      {team.services.length === 0 && <Empty title={t('people.no_services')}>{t('people.no_services_hint')}</Empty>}
      <ul className="divide-y divide-border">
        {team.services.map((s) => {
          const d = skills[s.id];
          return (
            <li key={s.id} className="py-1">
              <Checkbox
                label={pick(s.name)}
                checked={Boolean(d)}
                onCheckedChange={(v) => {
                  if (v === true) set(s.id, {});
                  else setSkills(({ [s.id]: _, ...rest }) => rest);
                }}
              />
              {d && (
                <div className="grid gap-4 pb-4 pl-9 sm:grid-cols-2">
                  <Field label={t('people.valid_from')}>
                    <Input type="date" value={d.validFrom} onChange={(e) => set(s.id, { validFrom: e.target.value })} />
                  </Field>
                  <Field label={t('people.valid_to')} optional error={d.validTo && d.validTo < d.validFrom ? t('error.date_order') : undefined}>
                    <Input type="date" value={d.validTo} onChange={(e) => set(s.id, { validTo: e.target.value })} />
                  </Field>
                  <Field label={t('people.evidence')} optional className="sm:col-span-2" hint={t('people.evidence_hint')}>
                    <Input maxLength={200} value={d.evidence} onChange={(e) => set(s.id, { evidence: e.target.value })} />
                  </Field>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {hidden > 0 && <Note className="mt-4">{t('people.skills_hidden', { n: hidden })}</Note>}
    </Sheet>
  );
}
