// Take a picture of the prize desk with stores set (for a quick look). Usage: node tests/shot_desk.js out.png
const fs = require('fs');
const { chromium } = require('playwright');
const { pool, q, startStatic, fakeSupabase, makeJwt, loadDb, SUPABASE, SQL } = require('./lib.js');
(async () => {
  await loadDb(['03_croydon.sql']);
  await pool.query(fs.readFileSync(SQL + '/02_first_staff.sql', 'utf8').replace('PUT-YOUR-EMAIL-HERE@example.com', 'hq@x.com'));
  await pool.query("update areas set status='live' where id='croydon'; insert into staff(email,role,area) values ('desk@x.com','desk','croydon')");
  await pool.query("update prizes set store = case name when 'Chocolate bar' then 'Jason''s Bakehouse' when 'Bubbles' then 'Hannah Grocery' when '$5 coupon' then 'Zelena Cafe' when '$10 coupon' then 'Croydon Camera House' else '' end");
  const su = (await q(null, "select signup('croydon','Sam','Smith','sam@x.com','0411000001','3136','email',true,true) r")).rows[0].r;
  const srv = await startStatic(8099), b = await chromium.launch(), c = await b.newContext({ viewport: { width: 1100, height: 820 } });
  await c.route(SUPABASE, fakeSupabase); await c.route(/fonts\./, (r) => r.abort());
  const p = await c.newPage(); const H = 'http://croydon.localhost:8099';
  await p.goto(H + '/login#access_token=' + makeJwt('desk@x.com') + '&refresh_token=r&expires_in=3600&token_type=bearer&type=magiclink'); await p.waitForTimeout(1200);
  await p.goto(H + '/desk'); await p.waitForSelector('#desk-in'); await p.fill('#desk-in', su.code.slice(-4)); await p.press('#desk-in', 'Enter'); await p.waitForSelector('.wheelbtn'); await p.waitForTimeout(500);
  await p.screenshot({ path: process.argv[2] || 'desk.png' }); await b.close(); srv.close(); process.exit(0);
})();
