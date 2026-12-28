import { CircleCheck, CircleDashed, CircleX, type LucideIcon, PackageOpen, Stamp } from 'lucide-react';
import { Badge, type Tone } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import type { Unit } from './parts.tsx';

export type OrderState = 'draft' | 'approved' | 'partial' | 'received' | 'cancelled';
const LOOK: Record<OrderState, { tone: Tone; icon: LucideIcon }> = {
  draft: { tone: 'attention', icon: CircleDashed },
  approved: { tone: 'neutral', icon: Stamp },
  partial: { tone: 'attention', icon: PackageOpen },
  received: { tone: 'success', icon: CircleCheck },
  cancelled: { tone: 'neutral', icon: CircleX },
};
export function OrderBadge({ state }: { state: OrderState }) {
  const { t } = useI18n();
  return (
    <Badge tone={LOOK[state].tone} icon={LOOK[state].icon}>
      {t(`stock.order.${state}`)}
    </Badge>
  );
}

export interface OrderLine {
  productId: string;
  qty: number;
  cost: number;
  received: number;
  due: number;
  product: { id: string; name: string; sku: string; baseUnit: Unit; packSize: number; lotTracked: boolean } | null;
}
export interface Order {
  id: string;
  number: string;
  state: OrderState;
  total: number;
  version: number;
  supplier: { id: string; name: string; contact: string; terms: string };
  createdBy: string | null;
  approvedBy: string | null;
  expectedOn: string | null;
  note: string;
  createdAt: number;
  approvedAt: number | null;
  sentAt: number | null;
  /** Where the outlet is, for the supplier. */
  address: string;
  mayApprove: boolean;
  lines: OrderLine[];
  receipts: {
    id: string;
    reference: string;
    invoiceReference: string;
    discrepancy: string;
    total: number;
    at: number;
    receivedBy: string | null;
    lines: { productId: string; qty: number; cost: number | null; lotCode: string }[];
  }[];
}
export interface Supplier {
  id: string;
  name: string;
  contact: string;
  terms: string;
  status: 'active' | 'retired';
}
