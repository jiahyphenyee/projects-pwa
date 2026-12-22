// Sign-in by name and PIN. Users are the workbook's System config rows `PWA_USER_n = "<name>|<PIN>|<role>"`,
// or ops.users on the database (lib/pin.js), where wrong PINs lock that one user out for a while.
// The same users sign in to expense-pwa, so a PIN can be right and still have no access here:
// only the roles in lib/roles.mjs get in. Today's PINs are 4 digits; the database also takes
// the 6-digit ones set at the switch. Signing in sets the signed cookie every other route asks
// for (lib/signIn.mjs).
//   POST { name, pin } → sign in     GET → 200 while signed in, else 401     DELETE → sign out

import { verifyPin } from '@/lib/pin';
import { hasAccess } from '@/lib/roles.mjs';
import { PIN_FORMAT } from '@/lib/constants';
import { signedIn, signInCookie, tooManyTries, SIGN_OUT_COOKIE } from '@/lib/signIn.mjs';

export const GET = signedIn(() => Response.json({ ok: true }));

export const DELETE = () => Response.json({ ok: true }, { headers: { 'Set-Cookie': SIGN_OUT_COOKIE } });

export async function POST(req) {
  try {
    const { name, pin } = await req.json();

    if (!String(name ?? '').trim()) return Response.json({ error: 'Enter your name' }, { status: 400 });
    if (typeof pin !== 'string' || !PIN_FORMAT.test(pin)) {
      return Response.json({ error: 'PIN must be 4 or 6 digits' }, { status: 400 });
    }
    if (tooManyTries(req)) {
      return Response.json({ error: 'Too many tries. Wait 15 minutes.' }, { status: 429 });
    }

    const found = await verifyPin(name, pin);
    if (!found) return Response.json({ error: 'Name or PIN not right. After 5 wrong tries, wait a few minutes.' }, { status: 401 });
    if (!hasAccess(found.role)) {
      return Response.json({ error: 'No access to Projects. Ask an admin.' }, { status: 403 });
    }
    const user = { name: found.name, role: found.role.toLowerCase() };
    return Response.json({ user }, { headers: { 'Set-Cookie': signInCookie(user) } });

  } catch (err) {
    console.error('Auth error:', err.message);
    return Response.json({ error: 'Could not reach the spreadsheet' }, { status: 500 });
  }
}
