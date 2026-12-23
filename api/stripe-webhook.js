// Stripe calls this when a payment finishes. It checks that the call really came from
// Stripe (using the signing secret), and then unlocks the site in the database.
//
// Needs STRIPE_WEBHOOK_SECRET (from the webhook's page in Stripe) and
// SUPABASE_SERVICE_ROLE_KEY (Supabase: Project Settings, API). The service-role key is
// the only thing allowed to unlock a site, and it stays on the server.
const crypto = require('crypto');

// The exact bytes Stripe sent are needed to check the signature.
async function rawBody(req) {
  if (typeof req.rawBody === 'string') return req.rawBody;   // the local dev server provides this
  const chunks = [];
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks).toString('utf8');
}

// Stripe-Signature looks like "t=1700000000,v1=<hex>". The signature is an HMAC-SHA256 of
// "<t>.<body>" with the signing secret. Old timestamps are refused so a captured call
// can't be replayed later.
function verify(body, header, secret, nowSeconds) {
  const parts = String(header || '').split(',').map((p) => p.trim().split('='));
  const t = (parts.find((p) => p[0] === 't') || [])[1];
  const sigs = parts.filter((p) => p[0] === 'v1').map((p) => p[1]);
  if (!t || !sigs.length || !/^\d+$/.test(t)) return false;
  if (Math.abs(nowSeconds - Number(t)) > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(t + '.' + body).digest('hex');
  return sigs.some((s) => s && s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const url = process.env.SUPABASE_URL, service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret || !url || !service) return res.status(501).json({ error: 'Payments are not set up on this site.' });

  let body;
  try { body = await rawBody(req); } catch (e) { return res.status(400).json({ error: 'Unreadable.' }); }
  if (!verify(body, req.headers['stripe-signature'], secret, Math.floor(Date.now() / 1000))) return res.status(400).json({ error: 'Bad signature.' });

  let event;
  try { event = JSON.parse(body); } catch (e) { return res.status(400).json({ error: 'Unreadable.' }); }
  const session = event && event.data && event.data.object;
  const paid = event.type === 'checkout.session.completed' && session && session.payment_status === 'paid'
    && session.metadata && session.metadata.purpose === 'gift-master-unlock';
  if (!paid) return res.status(200).json({ ok: true, ignored: true });

  try {
    const r = await fetch(url.replace(/\/$/, '') + '/rest/v1/rpc/gm_plan_unlock', {
      method: 'POST',
      headers: { apikey: service, Authorization: 'Bearer ' + service, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_ref: String(session.id || '') })
    });
    // Anything but success makes Stripe try again later, so a brief outage doesn't lose the unlock.
    return res.status(r.ok ? 200 : 502).json({ ok: r.ok });
  } catch (e) {
    return res.status(502).json({ ok: false });
  }
};
module.exports.verify = verify;
