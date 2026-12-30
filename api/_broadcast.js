// POST /api/broadcast-media (multipart: bot_id, caption, optional file). Underscore file: not a separate function.
const crypto = require('crypto');
const { put } = require('@vercel/blob');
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
    const file = form.get('file');
    if (!/^\d{3,}$/.test(botid)) return fail(400, 'Choose a bot.');
    if (!file && !text) return fail(400, 'Write a message or add media.');
    let type = '';
    if (file) {
      type = /^image\//.test(file.type) ? 'photo' : /^video\//.test(file.type) ? 'video' : '';
      if (!type) return fail(400, 'Choose a photo or a video.');
      if (file.size > 4 * 1024 * 1024) return fail(413, 'File must be 4 MB or smaller.');
    }
    if (text.length > (file ? 1024 : 4000)) return fail(400, 'Message is too long.');
    if (!(await owns(session.email, botid))) return fail(403, 'This is not your bot.');
    const call = await connect(process.env.TBC_API_KEY);

    if (!file) {
      const before = await call('list_broadcasts', { botid });
      const reply = await call('send_broadcast', { botid, text, parse_mode: '' });
      const after = await call('list_broadcasts', { botid });
      // No new entry in TBC means nothing was queued: show what TBC said.
      if (after === before) return fail(502, 'TBC did not start it: ' + reply.slice(0, 250));
      return res.json({ ok: true, report: reply });
    }

    const token = process.env.MEDIA_READ_WRITE_TOKEN;
    if (!token) return fail(503, 'Media storage is not connected.');
    const ext = (String(file.type).split('/')[1] || 'bin').replace(/[^a-z0-9]/gi, '');
    const blob = await put('broadcast/' + crypto.randomUUID() + '.' + ext,
      Buffer.from(await file.arrayBuffer()), { access: 'public', token, contentType: file.type });

    // TBC send_broadcast is text only, so run Bot.broadcast from a temporary command.
    const command = '/bc_' + crypto.randomBytes(12).toString('hex');
    const code = 'Bot.broadcast(function="send_' + type + '", ' + type + '=' + JSON.stringify(blob.url) +
      (text ? ', caption=' + JSON.stringify(text) : '') + ', warnings=False)';
    await call('save_command', { botid, command, code });
    try {
      const before = await call('list_broadcasts', { botid });
      const reply = await call('test_command', { botid, command });
      const after = await call('list_broadcasts', { botid });
      if (after === before) return fail(502, 'Broadcast did not start: ' + reply.slice(0, 250));
      return res.json({ ok: true, report: reply });
    } finally {
      await call('delete_command', { botid, command }).catch(() => {});
    }
  } catch (e) {
    return fail(502, String(e.message).slice(0, 300));
  }
};
