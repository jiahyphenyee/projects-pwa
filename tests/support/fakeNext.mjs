// next/server for tests: after() callbacks are kept until the test runs them with flushAfter().
const pending = [];

export const after = fn => { pending.push(fn); };

export async function flushAfter() {
  while (pending.length) await pending.shift()();
}
