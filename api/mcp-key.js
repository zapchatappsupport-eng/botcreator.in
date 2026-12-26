const crypto = require('crypto');
const { requireSession } = require('./_auth');

function makeKey(email) {
  const normalized = String(email || '').trim().toLowerCase();
  const payload = Buffer.from(normalized).toString('base64url');
  const secret = process.env.OTP_SECRET;
  if (!secret) throw new Error('OTP_SECRET is not configured');
  const signature = crypto.createHmac('sha256', secret).update('mcp-key|' + payload).digest('base64url');
  return 'bc_mcp_' + payload + '.' + signature;
}

module.exports = async function handler(req, res) {
  const origin = String(req.headers.origin || '');
  const allowed = ['https://botcreator.in', 'https://www.botcreator.in'];
  res.setHeader('Access-Control-Allow-Origin', allowed.includes(origin) ? origin : 'https://botcreator.in');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });
  let session;
  try { session = requireSession(req, res); }
  catch (_) { return res.status(500).json({ error: 'Login security is not configured.' }); }
  if (!session) return;
  try {
    return res.status(200).json({
      apiKey: makeKey(session.email),
      endpoint: 'https://www.botcreator.in/mcp',
      account: session.email
    });
  } catch (_) {
    return res.status(500).json({ error: 'API key service is not configured.' });
  }
};
