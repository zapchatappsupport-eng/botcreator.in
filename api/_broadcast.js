// Broadcast for owned bots. Not a separate Vercel function (underscore file).
const crypto = require('crypto');
const MCP_URL = 'https://api.telebotcreator.com/v2/mcp/build';

async function connect(key) {
  let sid = '', seq = 0;
  async function rpc(method, params, notify) {
    const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream' };
    if (sid) headers['Mcp-Session-Id'] = sid;
    const r = await fetch(MCP_URL, { method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', ...(notify ? {} : { id: ++seq }), method, params }) });
    sid = r.headers.get('mcp-session-id') || sid;
    const raw = await r.text();
    if (notify) return null;
    const line = raw.split(/\r?\n/).filter(l => l.startsWith('data:')).pop();
    const data = JSON.parse(line ? line.slice(5) : raw);
    if (!r.ok || data.error) throw new Error('TBC request failed.');
    return data.result;
  }
  await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {},
    clientInfo: { name: 'BotCreator-Broadcast', version: '1.0.0' } });
  await rpc('notifications/initialized', undefined, true);
  return async (name, args) => {
    const res = await rpc('tools/call', { name, arguments: args });
    const text = (res.content || []).map(c => c.text || '').join('\n');
    if (res.isError) throw new Error(text.slice(0, 300) || 'TBC rejected the request.');
    return text;
  };
}

async function owns(email, botid) {
  const url = new URL(process.env.BOT_OWNERSHIP_API_URL);
  url.searchParams.set('email', email);
  const r = await fetch(url, { headers: { 'x-botcreator-secret': process.env.BOT_OWNERSHIP_API_SECRET } });
  if (!r.ok) throw new Error('Could not verify bot ownership.');
  const data = await r.json();
  return (data.bots || []).some(b => String(b.id || b.tbc_bot_id) === botid);
}

// POST body: { botid, text, mediaUrl?, mediaType?: 'photo'|'video', testUserId?, confirm: true }
module.exports = async function broadcast(req, res, session) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  const b = req.body || {};
  const botid = String(b.botid || '');
  const text = String(b.text || '').trim();
  const mediaUrl = String(b.mediaUrl || '');
  const type = b.mediaType === 'video' ? 'video' : 'photo';
  if (!/^\d{3,}$/.test(botid) || b.confirm !== true) return res.status(400).json({ error: 'botid and confirm are required.' });
  if (!text && !mediaUrl) return res.status(400).json({ error: 'Add a message, photo or video.' });
  if (text.length > (mediaUrl ? 1024 : 4000)) return res.status(400).json({ error: 'Message is too long.' });
  if (mediaUrl) {
    let host = '';
    try { const u = new URL(mediaUrl); if (u.protocol === 'https:') host = u.hostname; } catch (_) {}
    if (!host.endsWith('.public.blob.vercel-storage.com')) return res.status(400).json({ error: 'Upload the file first.' });
  }
  try {
    if (!(await owns(session.email, botid))) return res.status(403).json({ error: 'This is not your bot.' });
    const call = await connect(process.env.TBC_API_KEY);
    if (!mediaUrl) {
      const report = await call('send_broadcast', { botid, text, parse_mode: '' });
      return res.json({ ok: true, report });
    }
    // send_broadcast is text only, so run Bot.broadcast from a temporary command.
    const command = '/bc_' + crypto.randomBytes(12).toString('hex');
    const code = 'Bot.broadcast(function="send_' + type + '", ' + type + '=' + JSON.stringify(mediaUrl) +
      (text ? ', caption=' + JSON.stringify(text) : '') + ', warnings=False)';
    await call('save_command', { botid, command, code });
    try {
      const report = await call('test_command', { botid, command,
        ...(b.testUserId ? { test_user_id: String(b.testUserId) } : {}) });
      if (/did not run/i.test(report)) return res.status(502).json({ error: 'Broadcast did not start.', report });
      return res.json({ ok: true, report });
    } finally {
      await call('delete_command', { botid, command }).catch(() => {});
    }
  } catch (e) {
    return res.status(502).json({ error: String(e.message).slice(0, 300) });
  }
};
