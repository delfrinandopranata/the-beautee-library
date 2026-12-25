export const visitTransitions = {
  held: ['confirmed', 'cancelled', 'expired'],
  confirmed: ['arrived', 'cancelled', 'no_show'],
  arrived: ['in_service', 'cancelled'],
  in_service: ['completed'],
  completed: [],
  cancelled: [],
  expired: [],
  no_show: [],
} as const;
export type VisitState = keyof typeof visitTransitions;
export const VISIT_STATES = Object.keys(visitTransitions) as VisitState[];

export const stageTransitions = {
  planned: ['active'],
  active: ['paused', 'complete'],
  paused: ['active'],
  complete: [],
} as const;
export type StageState = keyof typeof stageTransitions;

export function canMove(from: VisitState, to: VisitState): boolean {
  return (visitTransitions[from] as readonly string[]).includes(to);
}

export function canStage(from: StageState, to: StageState): boolean {
  return (stageTransitions[from] as readonly string[]).includes(to);
}
