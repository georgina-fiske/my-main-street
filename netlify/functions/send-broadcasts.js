// Sends one-off "thank you" emails that are due (table: broadcasts). Netlify runs it every 5 minutes (see netlify.toml).
// Safe to run again and again: each person is logged once, and a finished email is marked 'sent'.
// To stop one: update broadcasts set status = 'cancelled' where key = '...';
const makeMessages = require('../../js/messages.js');
const { client } = require('./_supabase.js');
const { sendSms } = require('./_sms.js');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BATCH = 100;

exports.handler = async (event, ...rest) => {
  const inject = rest[1];
  const fetchFn = (inject && inject.fetch) || fetch;
  const env = (inject && inject.env) || process.env;
  const now = (inject && inject.now) || new Date().toISOString();
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY || !env.RESEND_API_KEY) { console.error('send-broadcasts: not set up'); return { statusCode: 200, body: 'not set up' }; }
  const sb = client(env, fetchFn);
  const due = await sb.rows('/rest/v1/broadcasts?select=*&status=in.(waiting,sending)&send_at=lte.' + encodeURIComponent(now));
  const report = [];
  for (const b of due) {
    const set = (status) => sb.call('/rest/v1/broadcasts?key=eq.' + encodeURIComponent(b.key), { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ status }) });
    await set('sending');
    const area = (await sb.rows('/rest/v1/areas?select=*&id=eq.' + encodeURIComponent(b.area)))[0];
    const ev = (await sb.rows('/rest/v1/events?select=name&id=eq.' + b.event))[0];
    if (!area) { await set('cancelled'); continue; }
    const done = new Set((await sb.rows('/rest/v1/broadcast_log?select=code&key=eq.' + encodeURIComponent(b.key) + '&ok=eq.true&limit=100000')).map((r) => r.code));
    const people = await sb.rows('/rest/v1/signups?select=code,name,contact&event=eq.' + b.event + '&limit=100000');
    const priv = new Map((await sb.rows('/rest/v1/signup_private?select=code,email,mobile,unsub&event=eq.' + b.event + '&optin=eq.true&limit=100000')).map((r) => [r.code, r]));
    const todo = people.filter((p) => !done.has(p.code) && priv.has(p.code) && (p.contact === 'text' ? priv.get(p.code).mobile : priv.get(p.code).email));
    const emailTo = todo.filter((p) => p.contact !== 'text'), textTo = todo.filter((p) => p.contact === 'text');
    const baseDomain = env.BASE_DOMAIN || 'my-mainstreet.com.au';
    const host = area.id + '.' + baseDomain, origin = 'https://' + host;
    const Messages = makeMessages({ domain: host, esc, money: (n) => '$' + n });
    const place = (area.brand && area.brand.place) || area.name;
    const build = (p) => Messages.thanks({
      name: p.name, place, event: (ev && ev.name) || 'the event', area: area.id, origin, subject: b.subject, groups: b.groups,
      color: area.brand && area.brand.color, headline: area.brand && area.brand.headline, palette: area.brand && area.brand.palette,
      fromName: area.email_name || place, fromAddress: area.email_address, replyTo: area.reply_to || undefined,
      unsubUrl: origin + '/u/' + priv.get(p.code).unsub, safetyUrl: 'https://' + baseDomain + '/safety'
    });
    let sent = 0, failed = 0;
    for (let i = 0; i < emailTo.length; i += BATCH) {
      const chunk = emailTo.slice(i, i + BATCH), mails = chunk.map(build);
      const r = await fetchFn('https://api.resend.com/emails/batch', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + env.RESEND_API_KEY, 'content-type': 'application/json', 'idempotency-key': 'bc-' + b.key + '-' + chunk[0].code + '-' + chunk.length },
        body: JSON.stringify(mails.map((m, k) => ({ from: m.from, to: [priv.get(chunk[k].code).email], subject: m.subject, html: m.html, reply_to: m.replyTo || undefined, headers: { 'List-Unsubscribe': `<${origin}/u/${priv.get(chunk[k].code).unsub}>` } })))
      });
      const ok = r.ok;
      if (!ok) console.error('send-broadcasts: Resend error', r.status, await r.text().catch(() => ''));
      await sb.call('/rest/v1/broadcast_log?on_conflict=key,code', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(chunk.map((p) => ({ key: b.key, code: p.code, ok, note: ok ? '' : 'Resend ' + r.status, at: now }))) });
      if (ok) sent += chunk.length; else failed += chunk.length;
    }
    // texts: one at a time, to the people who chose text
    const textBody = 'Thanks for choosing to Scan, Spin & Win with ' + place + '! Our prizes are thanks to local businesses. See them here: ' + host + '/shops Reply STOP to opt out';
    if (textTo.length && !(env.SMS_PROVIDER && env.SMS_API_KEY)) { console.error('send-broadcasts: texts are not switched on'); failed += textTo.length; }
    else for (const p of textTo) {
      const r = await sendSms(fetchFn, env, priv.get(p.code).mobile, textBody);
      await sb.call('/rest/v1/broadcast_log?on_conflict=key,code', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify([{ key: b.key, code: p.code, ok: r.ok, note: r.ok ? '' : String(r.why).slice(0, 200), at: now }]) });
      if (r.ok) sent++; else failed++;
    }
    await set(failed ? 'waiting' : 'sent');           // failed ones are tried again on the next run
    report.push({ key: b.key, sent, failed });
  }
  console.error('send-broadcasts', JSON.stringify(report));
  return { statusCode: 200, body: JSON.stringify(report) };
};
