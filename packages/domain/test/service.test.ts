import { expect, it } from 'vitest';
import { lowestPrice, occupied, practitionerFree, type ServiceOption, type ServiceStage, serviceProblem } from '../src/index.ts';

const step = (kind: ServiceStage['kind'], minutes: number, ...needs: string[]): ServiceStage => ({ kind, minutes, needs: needs.map((k) => ({ kind: k })) });
const COLOUR = [
  step('hands_on', 30, 'person', 'chair'),
  step('processing', 30, 'chair'),
  step('rinse', 10, 'person', 'chair', 'basin'),
  step('hands_on', 20, 'person', 'chair'),
  step('cleanup', 10, 'chair'),
];

it('TBL-027 tells when each part of the salon is in use', () => {
  expect(occupied(COLOUR, 'person')).toEqual([
    { from: 0, to: 30 },
    { from: 60, to: 90 },
  ]);
  expect(occupied(COLOUR, 'chair')).toEqual([{ from: 0, to: 100 }]);
  expect(practitionerFree(COLOUR)).toEqual([{ from: 30, to: 60 }]);
  // Cleaning by someone else is not a pause while the client is there.
  expect(practitionerFree([step('hands_on', 45, 'person'), step('cleanup', 10, 'chair')])).toEqual([]);
  expect(practitionerFree([step('hands_on', 45, 'person'), step('processing', 20, 'room')])).toEqual([{ from: 45, to: 65 }]);
});

it('TBL-028 finds the lowest price that choices can lead to', () => {
  const o = (key: string, priceDelta: number, groupKey: string | null = null, required = false): ServiceOption => ({
    key,
    groupKey,
    required,
    priceDelta,
    minutesDelta: 0,
    stageKind: 'hands_on',
  });
  expect(lowestPrice({ priceMin: 100, options: [o('a', 20, 'g', true), o('b', 40, 'g', true), o('c', -30), o('d', 10)] })).toBe(90);
  expect(lowestPrice({ priceMin: 100, options: [o('a', -20, 'g'), o('b', -40, 'g')] })).toBe(60);
  const v = { priceType: 'fixed', priceMin: 100, priceMax: 100, stages: COLOUR, options: [o('a', -101)] } as const;
  expect(serviceProblem(v)).toBe('option_price_below_zero');
  expect(serviceProblem({ ...v, options: [] })).toBeNull();
});

it('TBL-028 refuses the same person or place twice in one step', () => {
  const v = { priceType: 'fixed', priceMin: 100, priceMax: 100, options: [] } as const;
  const uses = (...needs: { kind: string; capability?: string }[]) => serviceProblem({ ...v, stages: [{ kind: 'hands_on', minutes: 30, needs }] });
  expect(uses({ kind: 'person' }, { kind: 'chair' }, { kind: 'chair', capability: ' ' })).toBe('need_repeated');
  expect(uses({ kind: 'person' }, { kind: 'person', capability: 'x' })).toBe('need_repeated');
  expect(uses({ kind: 'person' }, { kind: 'device', capability: 'steam' }, { kind: 'device', capability: 'light' })).toBeNull();
});
