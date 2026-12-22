// Keeps the free Supabase project awake. Free projects pause after about a week with
// no activity, and a gift app goes quiet for months at a time. Vercel calls this once
// a day (see vercel.json); it makes one tiny database call and nothing else.
module.exports = async (req, res) => {
  const url = process.env.SUPABASE_URL, anon = process.env.SUPABASE_ANON_KEY;
  res.setHeader('Cache-Control', 'no-store');
  if (!url || !anon) return res.status(200).json({ ok: true, skipped: 'no database configured' });
  try {
    const r = await fetch(url.replace(/\/$/, '') + '/rest/v1/rpc/gl_rate_hit', {
      method: 'POST',
      headers: { apikey: anon, Authorization: 'Bearer ' + anon, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_key: 'keep-alive', p_limit: 1000000 })
    });
    return res.status(r.ok ? 200 : 502).json({ ok: r.ok });
  } catch (e) {
    return res.status(502).json({ ok: false });
  }
};
