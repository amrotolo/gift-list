// Tells the page which mode to run in. Settings come from environment variables,
// so no keys live in the repository.
//
//   SUPABASE_URL + SUPABASE_ANON_KEY set  -> "live" mode (shared lists in your database)
//   neither set, or DEMO_MODE=1           -> "demo" mode (saved in each visitor's browser)
module.exports = (req, res) => {
  const url = process.env.SUPABASE_URL || '';
  const key = process.env.SUPABASE_ANON_KEY || '';
  const demo = process.env.DEMO_MODE === '1' || !url || !key;
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    mode: demo ? 'demo' : 'live',
    supabaseUrl: demo ? null : url,
    supabaseAnonKey: demo ? null : key,   // the anon key is meant to be public
    smartFill: !!process.env.ANTHROPIC_API_KEY,
    // true when this site can take the one-time unlock payment (see api/checkout.js)
    unlock: !demo && !!process.env.STRIPE_SECRET_KEY,
    unlockPrice: '$' + ((parseInt(process.env.UNLOCK_PRICE_CENTS, 10) || 500) / 100).toFixed(2).replace(/\.00$/, '')
  });
};
