/**
 * The clock of a test that writes in its own process: it stands still at the
 * second it was made in, and the function returned moves it on. Two writes then
 * fall in one second, or in different ones, because the test says so and not
 * because a machine is slow.
 */
export function steppedClock(t) {
  const Real = Date;
  let now = Math.floor(Real.now() / 1000) * 1000;
  globalThis.Date = class extends Real {
    constructor(...given) { if (given.length === 0) super(now); else super(...given); }
    static now() { return now; }
  };
  t.after(() => { globalThis.Date = Real; });
  return ms => { now += ms; };
}
