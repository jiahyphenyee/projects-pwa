// MAINTENANCE=1 pauses every write while the data moves to the database (hfc-db): a write
// route answers 503 before it does anything at all, so before any read, any Xero call and any
// write. Reads still work. Set and cleared on Vercel by whoever runs the switch.

export const PAUSED_MESSAGE = 'Paused for an upgrade, back soon';

/** Wrap a write route's handler: while MAINTENANCE=1 it answers 503 and runs nothing. */
export const writeRoute = handler => (...args) =>
  process.env.MAINTENANCE === '1' ? Response.json({ error: PAUSED_MESSAGE }, { status: 503 }) : handler(...args);
