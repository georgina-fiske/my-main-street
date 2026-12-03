// The private demo (/demo) runs in the browser on made-up data. Check every step opens with no script errors.
const { chromium } = require('playwright');
const { startStatic, fakeSupabase, SUPABASE, checker } = require('./lib.js');
const ok = checker();
(async () => {
  const srv = await startStatic(8099), b = await chromium.launch(), errs = [];
  const c = await b.newContext({ viewport: { width: 1300, height: 900 } }); await c.route(SUPABASE, fakeSupabase); await c.route(/fonts\./, (r) => r.abort());
  const p = await c.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  for (const step of ['', '/4', '/5', '/6', '/7', '/8', '/9', '/10', '/11', '/12']) {
    await p.goto('http://localhost:8099/demo' + step); await p.waitForTimeout(1500);
    ok((await p.locator('body').innerText()).length > 200, 'demo step ' + (step || '(start)') + ' opens');
  }
  ok(errs.length === 0, 'no script errors ' + errs.slice(0, 2).join('|'));
  await b.close(); srv.close(); ok.done();
})().catch((e) => { console.error('CRASH', e.message); process.exit(1); });
