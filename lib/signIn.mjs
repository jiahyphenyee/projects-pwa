// The server's own record of who is signed in: a signed, httpOnly cookie set when the PIN is
// right, checked by every API route through signedIn(). Checked in each route rather than in
// proxy.js because Next.js advises against a proxy as the only check. The key is derived from
// the service account key, so there is nothing extra to set up on Vercel. `.mjs` so
// `node --test` runs it.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { SESSION_TTL_DAYS } from './constants.js';
import { hasAccess, can } from './roles.mjs';

const COOKIE  = 'projects_session';
const IN_HEADER = new RegExp(`(?:^|; )${COOKIE}=([\\w-]+)\\.([\\w-]+)`);
const TTL_SEC = SESSION_TTL_DAYS * 24 * 60 * 60;

function sign(body) {
  const secret = process.env.GOOGLE_PRIVATE_KEY;
  if (!secret) throw new Error('GOOGLE_PRIVATE_KEY is not set');
  // Change v1 to sign everyone out. The sheet id keeps a preview on a copy apart from the live app.
  return createHmac('sha256', `projects-pwa session v1 ${process.env.GOOGLE_SHEET_ID} ${secret}`).update(body).digest();
}

const setCookie = (value, maxAge) =>
  `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`;

/** The Set-Cookie value that signs this user in for SESSION_TTL_DAYS. */
export function signInCookie({ name, role }, now = Date.now()) {
  const body = Buffer.from(JSON.stringify({ name, role, expiresAt: now + TTL_SEC * 1000 })).toString('base64url');
  return setCookie(`${body}.${sign(body).toString('base64url')}`, TTL_SEC);
}

export const SIGN_OUT_COOKIE = setCookie('', 0);

/** The signed-in { name, role }, or null: no cookie, not ours, expired, or a role without access. */
export function sessionUser(req, now = Date.now()) {
  const [, body, mac] = (req.headers.get('cookie') || '').match(IN_HEADER) || [];
  if (!body) return null;
  const given = Buffer.from(mac, 'base64url');
  const right = sign(body);
  if (given.length !== right.length || !timingSafeEqual(given, right)) return null;
  const { name, role, expiresAt } = JSON.parse(Buffer.from(body, 'base64url'));
  return expiresAt > now && hasAccess(role) ? { name, role } : null;
}

/** Wrap a route handler: 401 unless signed in, 403 without `permission` when one is given. */
export const signedIn = (handler, permission) => (req, ...rest) => {
  const user = sessionUser(req);
  if (!user) return Response.json({ error: 'Please sign in again' }, { status: 401 });
  if (permission && !can(user.role, permission)) return Response.json({ error: 'Your role cannot open this' }, { status: 403 });
  return handler(req, ...rest);
};

// PIN tries per address, right or wrong. Counted before the PIN is read, so tries sent at
// once all count. In memory, so each server instance keeps its own.
const MAX_TRIES = 10;
const WINDOW_MS = 15 * 60 * 1000;
let tries = new Map();
let windowEnds = 0;

export function tooManyTries(req, now = Date.now()) {
  if (now >= windowEnds) { tries = new Map(); windowEnds = now + WINDOW_MS; }
  const from  = req.headers.get('x-real-ip') || 'unknown';
  const count = (tries.get(from) || 0) + 1;
  tries.set(from, count);
  return count > MAX_TRIES;
}
