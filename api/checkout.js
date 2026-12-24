// Starts the one-time payment that unlocks a site on the free version.
// The page calls this, gets back a link to Stripe's hosted checkout page, and sends the
// visitor there. Card details never touch this app. When the payment goes through, Stripe
// calls /api/stripe-webhook, which does the unlocking.
//
// Needs STRIPE_SECRET_KEY. Optional: UNLOCK_PRICE_CENTS (default 500, i.e. $5.00) and
// UNLOCK_CURRENCY (default usd).
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  const key = process.env.STRIPE_SECRET_KEY;
  const url = process.env.SUPABASE_URL, anon = process.env.SUPABASE_ANON_KEY;
  if (!key || !url || !anon) return res.status(501).json({ error: 'Payments are not set up on this site.' });

  // Only a site on the free version that hasn't been unlocked has anything to buy.
  try {
    const r = await fetch(url.replace(/\/$/, '') + '/rest/v1/rpc/gm_plan_get', {
      method: 'POST', headers: { apikey: anon, Authorization: 'Bearer ' + anon, 'Content-Type': 'application/json' }, body: '{}'
    });
    const plan = r.ok ? await r.json() : null;
    if (!plan || plan.mode !== 'free' || plan.unlocked) return res.status(409).json({ error: 'This site is already unlimited.' });
  } catch (e) {
    return res.status(502).json({ error: "Couldn't reach the database." });
  }

  const cents = Math.max(100, Math.min(100000, parseInt(process.env.UNLOCK_PRICE_CENTS, 10) || 500));
  const origin = 'https://' + String(req.headers['x-forwarded-host'] || req.headers.host || '').replace(/[^a-zA-Z0-9.:-]/g, '');
  const form = new URLSearchParams({
    mode: 'payment',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': (process.env.UNLOCK_CURRENCY || 'usd').toLowerCase(),
    'line_items[0][price_data][unit_amount]': String(cents),
    'line_items[0][price_data][product_data][name]': 'Gift Master: unlimited lists',
    'line_items[0][price_data][product_data][description]': 'One-time unlock for this site. No subscription.',
    'metadata[purpose]': 'gift-master-unlock',
    success_url: origin + '/?unlocked=1',
    cancel_url: origin + '/'
  });
  try {
    const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString()
    });
    const session = await r.json();
    if (!r.ok || !session.url) return res.status(502).json({ error: "Couldn't start the payment. Please try again." });
    return res.status(200).json({ url: session.url });
  } catch (e) {
    return res.status(502).json({ error: "Couldn't start the payment. Please try again." });
  }
};
