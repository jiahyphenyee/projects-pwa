// PIN login. Users are the workbook's System config rows `PWA_USER_n = "<name>|<PIN>|<role>"`,
// or ops.users on the database (lib/pin.js). The same users sign in to expense-pwa, so a PIN
// can be right and still have no access here: only the roles in lib/roles.mjs get in.
// Today's PINs are 4 digits; the database also takes the 6-digit ones set at the switch.

import { verifyPin } from '@/lib/pin';
import { hasAccess } from '@/lib/roles.mjs';

export async function POST(req) {
  try {
    const { pin } = await req.json();

    if (typeof pin !== 'string' || !/^\d{4}(\d{2})?$/.test(pin)) {
      return Response.json({ error: 'PIN must be 4 or 6 digits' }, { status: 400 });
    }

    const user = await verifyPin(pin);
    if (!user) return Response.json({ error: 'Incorrect PIN' }, { status: 401 });
    if (!hasAccess(user.role)) {
      return Response.json({ error: 'No access to Projects. Ask an admin.' }, { status: 403 });
    }
    return Response.json({ user: { name: user.name, role: user.role.toLowerCase() } });

  } catch (err) {
    console.error('Auth error:', err.message);
    return Response.json({ error: 'Could not reach the spreadsheet' }, { status: 500 });
  }
}
