import { useQuery } from '@tanstack/react-query';
import { ImagePlus } from 'lucide-react';
import { useRef, useState } from 'react';
import { FormSheet } from '@/components/form-sheet';
import { Badge, Button, Checkbox, Choices, Confirm, Empty, Field, Group, Input, Loaded, Note, Sheet } from '@/components/ui';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { cleanImage } from '../care/image.ts';
import { Section } from '../stock/parts.tsx';

interface Picture {
  id: string;
  state: 'private' | 'published';
  alt: Bilingual;
  ofClient: boolean;
  allowed: boolean;
}
interface Portfolio {
  storage: boolean;
  canPublish: boolean;
  canLink: boolean;
  most: number;
  rights: { id: string; text: Bilingual };
  photos: Picture[];
}

const pathOf = (branchId: string, staffId: string) => `/v1/branches/${branchId}/team/${staffId}/portfolio`;
const keyOf = (staffId: string) => ['portfolio', staffId];

/** Pictures on the public profile. Nothing appears there before a manager publishes it. */
export function PortfolioSection({ staffId, shown }: { staffId: string; shown: boolean }) {
  const { t } = useI18n();
  const b = useBranch();
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: [...keyOf(staffId), b.id], queryFn: () => get<Portfolio>(pathOf(b.id, staffId)) });
  const d = q.data;
  return (
    <Section
      title={t('menu.portfolio')}
      hint={t('menu.portfolio_hint')}
      action={
        d?.storage &&
        d.photos.length > 0 &&
        d.photos.length < d.most && (
          <Button variant="outline" onClick={() => setAdding(true)}>
            <ImagePlus aria-hidden /> {t('menu.picture_add')}
          </Button>
        )
      }
    >
      <Loaded query={q} rows={2}>
        {(p) => {
          if (!p.storage) return <Note title={t('menu.no_storage')}>{t('menu.no_storage_hint')}</Note>;
          if (p.photos.length === 0)
            return (
              <Empty
                title={t('menu.no_pictures')}
                action={
                  <Button onClick={() => setAdding(true)}>
                    <ImagePlus aria-hidden /> {t('menu.picture_add')}
                  </Button>
                }
              >
                {t('menu.no_pictures_hint')}
              </Empty>
            );
          return (
            <>
              {!shown && p.photos.some((x) => x.state === 'published') && <Note className="mb-4">{t('menu.pictures_hidden')}</Note>}
              <ul className="grid gap-6 sm:grid-cols-2">
                {p.photos.map((x) => (
                  <PictureItem key={x.id} staffId={staffId} picture={x} canPublish={p.canPublish} />
                ))}
              </ul>
            </>
          );
        }}
      </Loaded>
      {adding && d && <AddPicture staffId={staffId} portfolio={d} onClose={() => setAdding(false)} />}
    </Section>
  );
}

function PictureItem({ staffId, picture: p, canPublish }: { staffId: string; picture: Picture; canPublish: boolean }) {
  const { t, pick } = useI18n();
  const b = useBranch();
  const [asking, setAsking] = useState<'publish' | 'remove' | 'describe' | null>(null);
  const close = () => setAsking(null);
  const refresh = [keyOf(staffId), ['catalog']];
  const publish = useAction({ refresh, success: 'menu.picture_published', onDone: close });
  const remove = useAction({ refresh, success: 'menu.picture_removed', onDone: close });
  const path = `${pathOf(b.id, staffId)}/${p.id}`;
  const name = pick(p.alt);
  const waiting = p.state === 'private';
  return (
    <li className="grid content-start gap-2">
      <img src={`${path}/file`} alt={name} loading="lazy" className="aspect-[4/5] w-full rounded-lg bg-muted object-cover" />
      <p className="flex flex-wrap gap-2">
        <Badge tone={waiting ? 'attention' : 'success'}>{t(waiting ? 'menu.picture_waiting' : 'menu.picture_live')}</Badge>
        {p.ofClient && <Badge>{t('menu.picture_of_client')}</Badge>}
      </p>
      <p>{name}</p>
      <div className="flex flex-wrap gap-2">
        {waiting && canPublish && (
          <Button aria-label={`${t('menu.picture_publish')}: ${name}`} onClick={() => setAsking('publish')}>
            {t('menu.picture_publish')}
          </Button>
        )}
        {(waiting || canPublish) && (
          <Button variant="outline" aria-label={`${t('menu.picture_describe')}: ${name}`} onClick={() => setAsking('describe')}>
            {t('menu.picture_describe')}
          </Button>
        )}
        <Button variant="ghost" aria-label={`${t(waiting ? 'menu.picture_delete' : 'menu.picture_take_down')}: ${name}`} onClick={() => setAsking('remove')}>
          {t(waiting ? 'menu.picture_delete' : 'menu.picture_take_down')}
        </Button>
      </div>
      <Confirm
        open={asking === 'publish'}
        onOpenChange={close}
        destructive={false}
        busy={publish.busy}
        title={t('menu.picture_publish_ask')}
        body={t(p.ofClient ? 'menu.picture_publish_client' : 'menu.picture_publish_own')}
        action={t('menu.picture_publish')}
        onConfirm={() => publish.run({ path: `${path}/publish` })}
      />
      <Confirm
        open={asking === 'remove'}
        onOpenChange={close}
        busy={remove.busy}
        title={t(waiting ? 'menu.picture_delete_ask' : 'menu.picture_take_down_ask')}
        body={t('menu.picture_remove_body')}
        action={t(waiting ? 'menu.picture_delete' : 'menu.picture_take_down')}
        onConfirm={() => remove.run({ path: `${path}/remove` })}
      />
      {asking === 'describe' && <Describe path={path} staffId={staffId} alt={p.alt} onClose={close} />}
    </li>
  );
}

function AltFields({ id, en, onId, onEn }: { id: string; en: string; onId(v: string): void; onEn(v: string): void }) {
  const { t } = useI18n();
  return (
    <>
      <Field label={t('menu.alt_id')} hint={t('menu.alt_hint')}>
        <Input lang="id" required maxLength={200} value={id} onChange={(e) => onId(e.target.value)} />
      </Field>
      <Field label={t('menu.alt_en')}>
        <Input lang="en" required maxLength={200} value={en} onChange={(e) => onEn(e.target.value)} />
      </Field>
    </>
  );
}

function Describe({ path, staffId, alt, onClose }: { path: string; staffId: string; alt: Bilingual; onClose(): void }) {
  const { t } = useI18n();
  const [altId, setId] = useState(alt.id);
  const [altEn, setEn] = useState(alt.en);
  const save = useAction({ refresh: [keyOf(staffId), ['catalog']], onDone: onClose });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('menu.picture_describe')}
      footer={
        <Button type="submit" form="describe" busy={save.busy}>
          {t('common.save')}
        </Button>
      }
    >
      <form
        id="describe"
        className="grid gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.run({ method: 'PUT', path, body: { altId, altEn } });
        }}
      >
        <AltFields id={altId} en={altEn} onId={setId} onEn={setEn} />
      </form>
    </Sheet>
  );
}

function AddPicture({ staffId, portfolio, onClose }: { staffId: string; portfolio: Portfolio; onClose(): void }) {
  const { t, pick } = useI18n();
  const b = useBranch();
  const input = useRef<HTMLInputElement>(null);
  const [from, setFrom] = useState<'own' | 'client'>('own');
  const [data, setData] = useState('');
  const [photoId, setPhoto] = useState('');
  const [rights, setRights] = useState(false);
  const [altId, setId] = useState('');
  const [altEn, setEn] = useState('');
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const save = useAction({ refresh: [keyOf(staffId)], success: portfolio.canPublish ? 'menu.picture_added' : 'menu.picture_sent', onDone: onClose });
  const choose = async (file: File | undefined) => {
    if (!file) return;
    setWorking(true);
    setFailed(false);
    try {
      setData(await cleanImage(file));
    } catch {
      setFailed(true);
    } finally {
      setWorking(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <FormSheet
      title={t('menu.picture_add')}
      description={t(portfolio.canPublish ? 'menu.picture_add_manager' : 'menu.picture_add_hint')}
      action={t(portfolio.canPublish ? 'menu.picture_add' : 'menu.picture_send')}
      busy={save.busy}
      disabled={working}
      onClose={onClose}
      onSave={() =>
        save.run({
          path: pathOf(b.id, staffId),
          body: { altId, altEn, source: from === 'own' ? { type: 'own', data, rights: portfolio.rights.id } : { type: 'client', photoId } },
        })
      }
    >
      {portfolio.canLink && (
        <Choices<'own' | 'client'>
          label={t('menu.picture_from')}
          value={from}
          onValue={setFrom}
          options={[
            { value: 'own', label: t('menu.picture_from_own'), hint: t('menu.picture_from_own_hint') },
            { value: 'client', label: t('menu.picture_from_client'), hint: t('menu.picture_from_client_hint') },
          ]}
        />
      )}
      {from === 'own' ? (
        <div className="grid gap-3">
          <Group label={t('menu.picture')} needed={!data && t('menu.picture_needed')}>
            <div className="grid gap-3">
              {data && <img src={`data:image/jpeg;base64,${data}`} alt={t('menu.picture_chosen')} className="max-h-72 justify-self-start rounded-lg" />}
              <input
                ref={input}
                type="file"
                accept="image/*"
                className="sr-only"
                tabIndex={-1}
                aria-label={t('menu.picture_choose')}
                onChange={(e) => choose(e.target.files?.[0])}
              />
              <Button variant="outline" className="justify-self-start" busy={working} onClick={() => input.current?.click()}>
                {t(data ? 'menu.picture_other' : 'menu.picture_choose')}
              </Button>
              <p className="text-sm text-muted-foreground">{t('care.photos.cleaned')}</p>
            </div>
          </Group>
          {failed && (
            <Note tone="destructive" live>
              {t('menu.picture_unreadable')}
            </Note>
          )}
          <Checkbox label={pick(portfolio.rights.text)} needed={!rights && t('booking.need_terms')} checked={rights} onCheckedChange={(v) => setRights(v === true)} />
        </div>
      ) : (
        <Group label={t('menu.picture')} needed={!photoId && t('common.wrong.choose')}>
          <ClientPhotos staffId={staffId} value={photoId} onValue={setPhoto} />
        </Group>
      )}
      <AltFields id={altId} en={altEn} onId={setId} onEn={setEn} />
    </FormSheet>
  );
}

function ClientPhotos({ staffId, value, onValue }: { staffId: string; value: string; onValue(id: string): void }) {
  const { t, date } = useI18n();
  const b = useBranch();
  // Private photos are read again each time and never kept.
  const q = useQuery({
    queryKey: ['portfolio-sources', b.id, staffId],
    queryFn: () => get<{ photos: { id: string; kind: 'before' | 'after'; code: string; visitAt: number }[] }>(`${pathOf(b.id, staffId)}/sources`),
    gcTime: 0,
    staleTime: 0,
  });
  return (
    <Loaded query={q} rows={2}>
      {({ photos }) => {
        if (photos.length === 0) return <Note title={t('menu.no_client_photos')}>{t('menu.no_client_photos_hint')}</Note>;
        const chosen = photos.find((p) => p.id === value);
        return (
          <div className="grid gap-3">
            <Choices
              label={t('menu.picture_from_client')}
              value={value}
              onValue={onValue}
              options={photos.map((p) => ({ value: p.id, label: `${t(`care.photos.${p.kind}`)}, ${date(p.visitAt, b.timeZone)}`, hint: p.code }))}
            />
            {/* Opening a private photo is recorded, so only the chosen one is shown. */}
            {chosen && <img src={`/v1/branches/${b.id}/care/photos/${chosen.id}/file`} alt={t('menu.picture_chosen')} className="max-h-72 justify-self-start rounded-lg" />}
          </div>
        );
      }}
    </Loaded>
  );
}
