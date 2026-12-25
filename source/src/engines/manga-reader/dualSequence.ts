/**
 * The two independent panes, exactly as the spec orders them:
 *   A shows 1, B shows 2, A moves to 3 while B stays on 2,
 *   B moves to 4 while A stays on 3, and so on.
 * Pure logic, no React, so it can be tested directly.
 */

export interface DualState {
  a: number;
  b: number;
  /** the pane that moves on the next step */
  active: 'A' | 'B';
  /** the image index that will be shown by the moving pane */
  next: number;
  total: number;
}

export function initDual(total: number): DualState {
  return { a: 0, b: total > 1 ? 1 : 0, active: 'A', next: 2, total };
}

export function dualNext(state: DualState): DualState {
  if (state.next >= state.total) return state;
  const next = state.next;
  if (state.active === 'A') {
    return { ...state, a: next, next: next + 1, active: 'B' };
  }
  return { ...state, b: next, next: next + 1, active: 'A' };
}

export function dualPrev(state: DualState): DualState {
  if (state.active === 'A') {
    if (state.b <= 1) return state;
    return { ...state, b: state.b - 2, next: state.next - 1, active: 'B' };
  }
  if (state.a < 2) return state;
  return { ...state, a: state.a - 2, next: state.next - 1, active: 'A' };
}

export function dualCanNext(state: DualState): boolean {
  return state.next < state.total;
}

export function dualCanPrev(state: DualState): boolean {
  return state.next > 2;
}

/** Sequence of [a, b] pairs for a chapter, used by the tests and the spec check. */
export function dualWalk(total: number): Array<[number, number]> {
  let state = initDual(total);
  const out: Array<[number, number]> = [[state.a, state.b]];
  while (dualCanNext(state)) {
    state = dualNext(state);
    out.push([state.a, state.b]);
  }
  return out;
}
