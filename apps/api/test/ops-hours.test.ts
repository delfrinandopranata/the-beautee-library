import { describe, expect, it } from 'vitest';
import { type ClockEntry, effective, nextKinds, openMinutes, plannedMinutes, workDays } from '../src/modules/operations/hours.ts';

const T = Date.UTC(2026, 5, 1, 2, 0) / 1000; // 09:00 in Jakarta
let n = 0;
const e = (kind: ClockEntry['kind'], minutes: number, extra: Partial<ClockEntry> = {}): ClockEntry => ({
  id: `e${++n}`,
  staffId: 's',
  kind,
  at: T + minutes * 60,
  corrects: null,
  void: 0,
  ...extra,
});

describe('hours', () => {
  it('counts work without breaks and keeps a shift past midnight on the day it began', () => {
    expect(workDays([e('in', 0), e('break_start', 180), e('break_end', 210), e('out', 480)], 'Asia/Jakarta')).toEqual([
      { date: '2026-06-01', worked: 450, breaks: 30, open: false },
    ]);
    expect(workDays([e('in', 660), e('out', 960)], 'Asia/Jakarta')).toEqual([{ date: '2026-06-01', worked: 300, breaks: 0, open: false }]);
  });
  it('uses the correction instead of the original, and drops removed entries', () => {
    const wrong = e('out', 300);
    const extra = e('in', 600);
    const list = [e('in', 0), wrong, e('out', 480, { corrects: wrong.id }), extra, e('in', 600, { corrects: extra.id, void: 1 })];
    expect(effective(list)).toHaveLength(2);
    expect(workDays(list, 'Asia/Jakarta')).toEqual([{ date: '2026-06-01', worked: 480, breaks: 0, open: false }]);
  });
  it('does not guess the hours of a missing clock-out', () => {
    expect(workDays([e('in', 0), e('in', 1440), e('out', 1500)], 'Asia/Jakarta')).toEqual([
      { date: '2026-06-01', worked: 0, breaks: 0, open: true },
      { date: '2026-06-02', worked: 60, breaks: 0, open: false },
    ]);
  });
  it('offers only what can come next', () => {
    expect([nextKinds(null), nextKinds('in'), nextKinds('break_start'), nextKinds('out')]).toEqual([['in'], ['break_start', 'out'], ['break_end'], ['in']]);
  });
  it('training is paid but not bookable', () => {
    const rows = [
      { kind: 'work', starts: 540, ends: 1080 },
      { kind: 'break', starts: 720, ends: 780 },
      { kind: 'training', starts: 900, ends: 960 },
    ];
    expect(plannedMinutes(rows)).toBe(480);
    expect(openMinutes(rows)).toEqual([
      { start: 540, end: 720 },
      { start: 780, end: 900 },
      { start: 960, end: 1080 },
    ]);
  });
});
