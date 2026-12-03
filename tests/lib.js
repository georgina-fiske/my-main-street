// Test helpers: a throwaway local Postgres loaded with the real SQL, a small static web server for the site,
// and a fake Supabase that turns each browser request into a real database call (with the login's role, so the locks are really tested).
// Run tests/startpg.sh once first. Then: node tests/<test>.js
const http = require('http'), fs = require('fs'), path = require('path');
const { Pool, types } = require('pg');
types.setTypeParser(1082, (v) => v);              // date -> string, like PostgREST
types.setTypeParser(20, (v) => parseInt(v, 10));  // bigint -> number
const ROOT = path.join(__dirname, '..');
const SQL = path.join(ROOT, 'sql', 'live');
const pool = new Pool({ host: '/tmp', port: 5544, user: 'postgres', database: 'postgres', max: 4 });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const SUPABASE = 'https://*.supabase.co/**';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };

function startStatic(port) {
  return new Promise((res) => {
    const srv = http.createServer((req, rsp) => {
      const p = decodeURIComponent(req.url.split('?')[0]);
      let f = path.join(ROOT, p);
      if (p === '/' || !path.extname(p)) f = path.join(ROOT, 'index.html');
      if (!f.startsWith(ROOT) || !fs.existsSync(f)) { rsp.writeHead(404); return rsp.end('nope'); }
      let body = fs.readFileSync(f);
      if (p === '/js/config.js') body = Buffer.from(body.toString().replace(/mode: '(local|live)'/, "mode: 'live'"));
      rsp.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
      rsp.end(body);
    }).listen(port, () => res(srv));
  });
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const makeJwt = (email) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'user-' + email, email, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
const claimsOf = (req) => {
  const t = String(req.headers()['authorization'] || '').replace(/^Bearer\s+/i, '');
  if (!t || t.split('.').length < 3) return null;
  try { return JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()); } catch (e) { return null; }
};
// Run SQL as the public (claims = null) or as a logged-in email ({email}).
async function q(claims, sql, params) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local role ${claims ? 'authenticated' : 'anon'}`);
    await c.query("select set_config('request.jwt.claims', $1, true)", [claims ? JSON.stringify(claims) : '']);
    const r = await c.query(sql, params);
    await c.query('commit');
    return r;
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
}
async function fakeSupabase(route) {
  const req = route.request(), url = new URL(req.url());
  const fulfill = (status, body) => route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
  if (url.pathname === '/auth/v1/user') { const c = claimsOf(req); return c ? fulfill(200, { id: c.sub, email: c.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }) : fulfill(401, {}); }
  if (url.pathname.startsWith('/auth/v1/')) return fulfill(200, {});
  const m = url.pathname.match(/^\/rest\/v1\/(.+)$/);
  if (!m) return fulfill(404, {});
  const claims = claimsOf(req);
  try {
    if (m[1].startsWith('rpc/')) {
      const fn = m[1].slice(4), args = JSON.parse(req.postData() || '{}'), keys = Object.keys(args);
      const r = await q(claims, `select ${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map((k) => args[k]));
      return fulfill(200, r.rows[0].r);
    }
    const ord = url.searchParams.get('order');
    const orderSql = ord ? ' order by ' + ord.split(',').map((o) => { const [c, d] = o.split('.'); return `"${c}" ${d === 'desc' ? 'desc' : 'asc'}`; }).join(',') : '';
    const r = await q(claims, `select * from ${m[1]}${orderSql}`);
    return fulfill(200, r.rows);
  } catch (e) { return fulfill(e.code === '42501' ? 401 : 400, { message: String(e.message) }); }
}
// Load the live database from scratch: the schema plus any patch files you name (in order).
async function loadDb(files) {
  for (const f of ['01_schema.sql'].concat(files || [])) await pool.query(fs.readFileSync(path.join(SQL, f), 'utf8'));
}
const checker = () => {
  let pass = 0, fail = 0;
  const ok = (c, n) => { c ? pass++ : fail++; console.log(c ? 'PASS' : 'FAIL', n); };
  ok.done = () => { console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0); };
  return ok;
};
module.exports = { pool, q, startStatic, fakeSupabase, makeJwt, loadDb, checker, SUPABASE, SQL, ROOT };
