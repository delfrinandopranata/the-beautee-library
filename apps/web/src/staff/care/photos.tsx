import { useQuery } from '@tanstack/react-query';
import { Camera, Eye, ImageOff, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button, Choices, Confirm, Empty, Loaded, Note } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { carePath, PRIVATE, useCareAction, workKey } from './data.ts';
import { cleanImage } from './image.ts';
import { Section } from './parts.tsx';

type Kind = 'before' | 'after' | 'reference';
const KINDS: readonly Kind[] = ['before', 'after', 'reference'];
interface Photo {
  id: string;
  kind: Kind;
  at: number;
  visitId: string;
  visitAt: number;
  code: string;
}
interface Photos {
  state: 'on' | 'feature_off' | 'storage_unavailable';
  allowed: boolean;
  photos: Photo[];
}

/** Private photos. Without protected storage or permission there is nothing to press. */
export function PhotoPanel({ clientId, visitId, allowed }: { clientId: string; visitId: string | null; allowed: boolean | null }) {
  const { t, date } = useI18n();
  const b = useBranch();
  const [shown, setShown] = useState<string | null>(null);
  const q = useQuery({
    queryKey: [...workKey(b.id), 'private', 'photos', clientId],
    queryFn: () => get<Photos>(`/v1/branches/${b.id}/care/clients/${clientId}/photos`),
    ...PRIVATE,
  });
  return (
    <Loaded query={q} rows={2}>
      {(d) => {
        if (d.state !== 'on') return visitId ? <Note>{t('care.photos.off')}</Note> : null;
        const visits = [...new Map(d.photos.map((p) => [p.visitId, p])).values()];
        return (
          <Section title={t('care.photos.title')} hint={t('care.photos.hint')}>
            {visitId && (d.allowed ? <Capture visitId={visitId} /> : <NoPermission visitId={visitId} asked={allowed !== null} />)}
            {visits.length === 0 && d.allowed && <Empty title={t('care.photos.empty')}>{visitId && t('care.photos.empty_hint')}</Empty>}
            {visits.map((v) => {
              const list = d.photos.filter((p) => p.visitId === v.visitId);
              return (
                <div key={v.visitId} className="grid gap-3 border-t border-border pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3>{date(v.visitAt, b.timeZone, 'full')}</h3>
                    <Button variant="outline" aria-expanded={shown === v.visitId} onClick={() => setShown(shown === v.visitId ? null : v.visitId)}>
                      {shown === v.visitId ? <ImageOff aria-hidden /> : <Eye aria-hidden />}
                      {shown === v.visitId ? t('care.photos.hide') : t('care.photos.show', { n: list.length })}
                    </Button>
                  </div>
                  {shown === v.visitId && (
                    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {list.map((p) => (
                        <Picture key={p.id} photo={p} canRemove={visitId !== null} />
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </Section>
        );
      }}
    </Loaded>
  );
}

function NoPermission({ visitId, asked }: { visitId: string; asked: boolean }) {
  const { t } = useI18n();
  return (
    <Note
      title={t(asked ? 'care.photos.refused' : 'care.photos.not_asked')}
      action={
        <Button asChild variant="outline">
          <Link to={`/team/care/${visitId}/client`}>{t('care.check.ask_client')}</Link>
        </Button>
      }
    >
      {t('care.photos.permission_hint')}
    </Note>
  );
}

function Capture({ visitId }: { visitId: string }) {
  const { t } = useI18n();
  const b = useBranch();
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<Kind>('before');
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const act = useCareAction({ success: 'care.photos.stored' });
  const take = async (file: File | undefined) => {
    if (!file) return;
    setWorking(true);
    setFailed(false);
    try {
      act.run({ path: `${carePath(b.id, visitId)}/photos`, body: { kind, data: await cleanImage(file) } });
    } catch {
      setFailed(true);
    } finally {
      setWorking(false);
      // The same picture can be chosen again, and the page keeps no reference to the original.
      if (input.current) input.current.value = '';
    }
  };
  return (
    <div className="grid gap-3">
      <Choices<Kind> layout="chips" label={t('care.photos.kind')} value={kind} onValue={setKind} options={KINDS.map((k) => ({ value: k, label: t(`care.photos.${k}`) }))} />
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('care.photos.take')}
        onChange={(e) => take(e.target.files?.[0])}
      />
      <Button size="lg" className="justify-self-start" busy={working || act.busy} onClick={() => input.current?.click()}>
        <Camera aria-hidden /> {t('care.photos.take')}
      </Button>
      <p className="text-sm text-muted-foreground">{t('care.photos.cleaned')}</p>
      {failed && (
        <Note tone="destructive" live>
          {t('care.photos.unreadable')}
        </Note>
      )}
    </div>
  );
}

function Picture({ photo: p, canRemove }: { photo: Photo; canRemove: boolean }) {
  const { t, time } = useI18n();
  const b = useBranch();
  const [asking, setAsking] = useState(false);
  const [broken, setBroken] = useState(false);
  const act = useCareAction({ success: 'care.photos.removed', onDone: () => setAsking(false) });
  const name = `${t(`care.photos.${p.kind}`)}, ${time(p.at, b.timeZone)}`;
  return (
    <li className="grid content-start gap-2">
      {broken ? (
        <Note tone="attention">{t('care.photos.gone')}</Note>
      ) : (
        <img
          src={`/v1/branches/${b.id}/care/photos/${p.id}/file`}
          alt={name}
          onError={() => setBroken(true)}
          onContextMenu={(e) => e.preventDefault()}
          draggable={false}
          className="aspect-[3/4] w-full rounded-lg bg-muted object-cover"
        />
      )}
      <div className="flex items-center justify-between gap-2">
        <span>{name}</span>
        {canRemove && (
          <Button variant="ghost" size="icon" aria-label={t('care.photos.remove_named', { name })} onClick={() => setAsking(true)}>
            <Trash2 aria-hidden />
          </Button>
        )}
      </div>
      <Confirm
        open={asking}
        onOpenChange={setAsking}
        title={t('care.photos.remove_title')}
        body={t('care.photos.remove_hint')}
        action={t('care.photos.remove')}
        busy={act.busy}
        onConfirm={() => act.run({ path: `/v1/branches/${b.id}/care/photos/${p.id}/remove` })}
      />
    </li>
  );
}
