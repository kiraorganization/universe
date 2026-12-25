import { describe, expect, it } from 'vitest';
import { dualNext, dualPrev, dualWalk, initDual, dualCanNext, dualCanPrev } from '../../src/engines/manga-reader/dualSequence';

describe('dual pane sequence (spec §4)', () => {
  it('follows the exact alternating order from the spec', () => {
    const walk = dualWalk(6).slice(0, 5);
    expect(walk.map(([a, b]) => [a + 1, b + 1])).toEqual([
      [1, 2],
      [3, 2],
      [3, 4],
      [5, 4],
      [5, 6],
    ]);
  });

  it('never advances a pane past the chapter', () => {
    let state = initDual(3);
    while (dualCanNext(state)) state = dualNext(state);
    expect(state.a).toBe(2);
    expect(state.b).toBe(1);
    expect(state.next).toBe(3);
    expect(dualNext(state)).toBe(state);
  });

  it('walks back to the start', () => {
    let state = initDual(6);
    while (dualCanNext(state)) state = dualNext(state);
    let guard = 0;
    while (dualCanPrev(state) && guard++ < 20) state = dualPrev(state);
    expect([state.a, state.b]).toEqual([0, 1]);
  });

  it('handles a single page chapter without inventing a second pane', () => {
    const state = initDual(1);
    expect(state.a).toBe(0);
    expect(state.b).toBe(0);
    expect(dualCanNext(state)).toBe(false);
  });
});
