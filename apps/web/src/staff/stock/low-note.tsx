import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Note } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { OrderForm } from './order-form.tsx';
import { type Product, toOrder } from './parts.tsx';

/** What runs low and is not on its way yet, with one button that puts all of it on an order. */
export function LowNote({ products }: { products: Product[] }) {
  const { t } = useI18n();
  const go = useNavigate();
  const [form, setForm] = useState<Product[] | null>(null);
  const low = products.filter(toOrder);
  return (
    <>
      {low.length > 0 && (
        <Note
          tone="attention"
          className="mb-6"
          title={t('stock.low_now', { n: low.length })}
          action={
            <Button variant="outline" onClick={() => setForm(low)}>
              {t('stock.order_low')}
            </Button>
          }
        >
          {low
            .slice(0, 5)
            .map((p) => p.name)
            .join(', ')}
        </Note>
      )}
      {form && <OrderForm start={form} onClose={() => setForm(null)} onSaved={(id) => go(`/team/purchases/${id}`)} />}
    </>
  );
}
