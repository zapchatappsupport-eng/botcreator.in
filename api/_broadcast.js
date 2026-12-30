// POST /api/broadcast-media (multipart: bot_id, caption). Text only. Underscore file: not a separate function.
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
    if (!r.ok || data.error) throw new Error((data.error && data.error.message) || 'TBC request failed.');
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

async function readForm(req) {
  let body = Buffer.isBuffer(req.body) ? req.body : null;
  if (!body) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    body = Buffer.concat(chunks);
  }
  return new Response(body, { headers: { 'content-type': req.headers['content-type'] || '' } }).formData();
}

module.exports = async function broadcast(req, res, session) {
  const fail = (status, error) => res.status(status).json({ error });
  if (req.method !== 'POST') return fail(405, 'Use POST.');
  try {
    const form = await readForm(req);
    const botid = String(form.get('bot_id') || '');
    const text = String(form.get('caption') || '').trim();
    if (form.get('file')) return fail(400, 'Photo and video broadcast is not available. Remove the file and send text.');
    if (!/^\d{3,}$/.test(botid)) return fail(400, 'Choose a bot.');
    if (!text) return fail(400, 'Write a message.');
    if (text.length > 4000) return fail(400, 'Message is too long.');
    if (!(await owns(session.email, botid))) return fail(403, 'This is not your bot.');
    const call = await connect(process.env.TBC_API_KEY);
    const before = await call('list_broadcasts', { botid });
    const reply = await call('send_broadcast', { botid, text, parse_mode: '' });
    const after = await call('list_broadcasts', { botid });
    // No new entry in TBC means nothing was queued: show what TBC said.
    if (after === before) return fail(502, 'TBC did not start it: ' + reply.slice(0, 250));
    return res.json({ ok: true, report: reply });
  } catch (e) {
    return fail(502, String(e.message).slice(0, 300));
  }
};
