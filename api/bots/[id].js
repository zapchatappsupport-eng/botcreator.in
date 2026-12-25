const { requireSession } = require('../_auth');

const MCP_URL = 'https://api.telebotcreator.com/v2/mcp/build';
function cors(req, res) {
  const origin = String(req.headers.origin || '');
  res.setHeader('Access-Control-Allow-Origin',
    origin === 'https://botcreator.in' || origin === 'https://www.botcreator.in'
      ? origin : 'https://botcreator.in');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
}

module.exports = async function handler(req, res) {
  cors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed.' });

  let session;
  try { session = requireSession(req, res); }
  catch (_) { return res.status(500).json({ error: 'Login security is not configured.' }); }
  if (!session) return;

  const id = String(req.query.id || '').trim();
  if (!/^\d{3,}$/.test(id)) return res.status(400).json({ error: 'Invalid bot ID.' });

  const url = process.env.BOT_OWNERSHIP_API_URL;
  const secret = process.env.BOT_OWNERSHIP_API_SECRET;
  if (!url || !secret) return res.status(500).json({ error: 'Ownership service is not configured.' });

  try {
    const response = await fetch(url, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', 'x-botcreator-secret': secret },
      body: JSON.stringify({ email: session.email, tbc_bot_id: id })
    });
    let data = {};
    try { data = await response.json(); } catch (_) {}
    if (!response.ok) return res.status(response.status).json({ error: data.error || 'Could not update bot ownership.' });
    if (!data.changed) return res.status(404).json({ error: 'This bot is not owned by your account or is already removed.' });
    return res.status(200).json({ success: true, message: 'Bot removed from BotCreator. Its Telebot Creator hosting record was not changed.' });
  } catch (_) {
    return res.status(502).json({ error: 'Ownership service is temporarily unavailable.' });
  }
};
