import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, globSync } from 'node:fs';
import { signedIn, signInCookie, sessionUser, tooManyTries, SIGN_OUT_COOKIE } from '../lib/signIn.mjs';
import { PERMISSIONS } from '../lib/roles.mjs';

process.env.GOOGLE_PRIVATE_KEY = 'a test key';
const DAY = 24 * 60 * 60 * 1000;
const cookieOf = (user, now) => signInCookie(user, now).split(';')[0];
const request = (cookie, headers = {}) => new Request('http://x/api', { headers: { ...(cookie && { cookie }), ...headers } });
const admin = { name: 'Ann Tan 陈', role: 'admin' };
const office = { name: 'Bo', role: 'office' };

test('a signed-in user is read back from the cookie, beside other cookies', () => {
  assert.deepEqual(sessionUser(request(`a=1; ${cookieOf(admin)}; b=2`)), admin);
});

test('no cookie, a changed one, another key, an expired one, or a role without access is nobody', () => {
  const good = cookieOf(office);
  const [body, mac] = good.slice('projects_session='.length).split('.');
  const asAdmin = Buffer.from(JSON.stringify({ ...admin, expiresAt: Date.now() + DAY })).toString('base64url');
  for (const cookie of ['', 'projects_session=', 'projects_session=x.y', `projects_session=${body}`, `projects_session=${asAdmin}.${mac}`,
    `x${good}`, SIGN_OUT_COOKIE.split(';')[0], cookieOf({ name: 'Cy', role: 'senior_worker' })]) {
    assert.equal(sessionUser(request(cookie)), null, cookie);
  }
  assert.ok(sessionUser(request(cookieOf(admin, 0)), 7 * DAY - 1));
  assert.equal(sessionUser(request(cookieOf(admin, 0)), 7 * DAY), null);

  process.env.GOOGLE_PRIVATE_KEY = 'another key';
  assert.equal(sessionUser(request(good)), null);
  process.env.GOOGLE_PRIVATE_KEY = 'a test key';
});

test('signedIn runs the handler only for a signed-in user with the permission', async () => {
  let ran = 0;
  const handler = () => { ran += 1; return Response.json({ ok: true }); };
  assert.equal((await signedIn(handler)(request())).status, 401);
  assert.equal((await signedIn(handler, PERMISSIONS.SUMMARY)(request(cookieOf(office)))).status, 403);
  assert.equal(ran, 0);
  assert.equal((await signedIn(handler)(request(cookieOf(office)))).status, 200);
  assert.equal((await signedIn(handler, PERMISSIONS.SUMMARY)(request(cookieOf(admin)))).status, 200);
});

test('ten PIN tries per address, then none until the 15 minutes are up', () => {
  const from = ip => request('', { 'x-real-ip': ip });
  const start = Date.now() + DAY;
  for (let i = 0; i < 10; i += 1) assert.equal(tooManyTries(from('1.1.1.1'), start), false);
  assert.equal(tooManyTries(from('1.1.1.1'), start), true);
  assert.equal(tooManyTries(from('2.2.2.2'), start), false);
  assert.equal(tooManyTries(from('1.1.1.1'), start + 15 * 60 * 1000), false);
});

test('every handler in app/api is wrapped in signedIn(), except signing in, which sets the cookie, and out', () => {
  const read = route => readFileSync(new URL(`../app/api/${route}/route.js`, import.meta.url), 'utf8');
  assert.match(read('auth'), /'Set-Cookie': signInCookie\(user\)/);
  for (const route of ['overview', 'insights', 'money']) assert.match(read(route), /\), PERMISSIONS\.SUMMARY\);/, route);

  const files = globSync('app/api/**/route.js', { cwd: new URL('..', import.meta.url) });
  assert.ok(files.length > 10);
  const open = files.flatMap(file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').split('\n')
    .filter(line => /^export /.test(line) && !/^export const [A-Z]+ = signedIn\(/.test(line))
    .map(line => `${file}: ${line}`));
  assert.deepEqual(open.map(line => line.split(' =')[0]).sort(),
    ['app/api/auth/route.js: export async function POST(req) {', 'app/api/auth/route.js: export const DELETE']);
});
