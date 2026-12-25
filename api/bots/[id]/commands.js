const { requireSession } = require('../../_auth');
const MCP_URL = 'https://api.telebotcreator.com/v2/mcp/build';

function cors(req, res) {
  const origin = String(req.headers.origin || '');
  const allowed = ['https://botcreator.in', 'https://www.botcreator.in'].includes(origin);
  res.setHeader('Access-Control-Allow-Origin', allowed ? origin : 'https://botcreator.in');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
}
function send(res, status, data) { return res.status(status).json(data); }
function bodyOf(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch (_) { return {}; }
}
async function readMcp(response) {
  const raw = await response.text();
  if (!raw) return null;
  if (String(response.headers.get('content-type') || '').includes('text/event-stream')) {
    const lines = raw.split('\n').filter(x => x.startsWith('data:')).map(x => x.slice(5).trim());
    for (let i = lines.length - 1; i >= 0; i--) {
      try { return JSON.parse(lines[i]); } catch (_) {}
    }
    throw new Error('Unreadable TBC response');
  }
  return JSON.parse(raw);
}
function makeClient(key) {
  let sid = '', version = '', seq = 0;
  async function request(method, params, notification) {
    const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
    if (sid) headers['Mcp-Session-Id'] = sid;
    if (version) headers['MCP-Protocol-Version'] = version;
    const payload = { jsonrpc: '2.0', method: method };
    if (!notification) payload.id = ++seq;
    if (params !== undefined) payload.params = params;
    const response = await fetch(MCP_URL, { method: 'POST', headers: headers, body: JSON.stringify(payload) });
    if (response.headers.get('mcp-session-id')) sid = response.headers.get('mcp-session-id');
    if (notification && response.ok) return null;
    const data = await readMcp(response);
    if (!response.ok || (data && data.error)) throw new Error('TBC request failed');
    return data && data.result;
  }
  return {
    init: async function() {
      const result = await request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'BotCreator', version: '2.1.0' } }, false);
      if (!result) throw new Error('TBC initialization failed');
      version = result.protocolVersion || '2025-03-26';
      await request('notifications/initialized', undefined, true);
    },
    call: async function(name, args) { return request('tools/call', { name: name, arguments: args || {} }, false); }
  };
}
function unwrap(result) {
  if (!result) return null;
  if (result.isError) throw new Error('TBC command operation failed');
  if (result.structuredContent !== undefined) return result.structuredContent;
  const item = Array.isArray(result.content) ? result.content.find(x => x && x.type === 'text' && x.text) : null;
  if (!item) return result;
  try { return JSON.parse(item.text); } catch (_) { return item.text; }
}
function codeFrom(value) {
  if (typeof value === 'string') return value.replace(/^\x60\x60\x60(?:python|tpy)?\s*/i, '').replace(/\s*\x60\x60\x60$/, '');
  if (value && typeof value === 'object') {
    if (typeof value.code === 'string') return value.code;
    if (typeof value.source === 'string') return value.source;
    if (typeof value.tpy === 'string') return value.tpy;
  }
  return '';
}
function replyFromCode(code) {\n  const match = String(code || '').trim().match(/^bot\\.sendMessage\\(("(?:\\\\.|[^"\\\\])*")\\)\\s*;?$/);\n  if (!match) return '';\n  try { return JSON.parse(match[1]); } catch (_) { return ''; }\n}\nfunction namesFrom(value) {
  if (Array.isArray(value)) {
    return value.map(x => typeof x === 'string' ? x : (x && (x.command || x.name))).filter(Boolean).map(String);
  }
  if (value && typeof value === 'object') {
    if (Array.isArray(value.commands)) return namesFrom(value.commands);
    if (Array.isArray(value.items)) return namesFrom(value.items);
  }
  const txt = typeof value === 'string' ? value : JSON.stringify(value || {});
  return (txt.match(/\/[A-Za-z0-9_]{1,32}/g) || []).filter((name, index, all) => all.indexOf(name) === index);
}

module.exports = async function handler(req, res) {
  cors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!['GET', 'POST', 'PUT', 'DELETE'].includes(req.method)) return send(res, 405, { error: 'Method not allowed.' });
  let user;
  try { user = requireSession(req, res); } catch (_) { return send(res, 500, { error: 'Login security is not configured.' }); }
  if (!user) return;
  const id = String(req.query.id || '').trim();
  if (!/^\d{3,}$/.test(id)) return send(res, 400, { error: 'Invalid bot ID.' });
  const ownershipUrl = process.env.BOT_OWNERSHIP_API_URL;
  const ownershipSecret = process.env.BOT_OWNERSHIP_API_SECRET;
  const apiKey = process.env.TBC_API_KEY;
  if (!ownershipUrl || !ownershipSecret || !apiKey) return send(res, 500, { error: 'Command service is not configured.' });
  try {
    const target = new URL(ownershipUrl);
    target.searchParams.set('email', String(user.email || '').toLowerCase());
    const ownRes = await fetch(target.toString(), { headers: { 'x-botcreator-secret': ownershipSecret } });
    const ownData = await ownRes.json().catch(() => ({}));
    if (!ownRes.ok) return send(res, 503, { error: 'Could not verify bot ownership.' });
    const owned = (Array.isArray(ownData.bots) ? ownData.bots : []).some(x => String(x.id || x.tbc_bot_id || '') === id);
    if (!owned) return send(res, 404, { error: 'This bot is not owned by your account.' });

    const mcp = makeClient(apiKey);
    await mcp.init();
    const call = async function(name, args) {
      const result = unwrap(await mcp.call(name, Object.assign({ botid: id }, args || {})));
      return result;
    };

    if (req.method === 'GET') {
      const command = String(req.query.command || '').trim();
      if (command) {
        if (!/^\/?[A-Za-z0-9_]{1,32}$/.test(command)) return send(res, 400, { error: 'Invalid command name.' });
        const result = await call('get_command', { command: command.charAt(0) === '/' ? command : '/' + command });
        const code = codeFrom(result);\n        return send(res, 200, { command: command, code: code, reply: replyFromCode(code) });
      }
      const result = await call('list_commands', {});
      const commands = namesFrom(result).filter(x => x !== '.env').map(x => ({ command: x, chars: 0 }));
      return send(res, 200, { commands: commands });
    }

    const body = bodyOf(req);
    const command = String(body.command || req.query.command || '').trim();
    if (!/^\/?[A-Za-z0-9_]{1,32}$/.test(command)) return send(res, 400, { error: 'Enter a valid command name, such as /start.' });
    const normalized = command.charAt(0) === '/' ? command : '/' + command;

    if (req.method === 'DELETE') {
      await call('delete_command', { command: normalized });
      return send(res, 200, { success: true });
    }

    const reply = String(body.reply || '');\n    if (!reply.trim()) return send(res, 400, { error: 'Command reply cannot be empty.' });\n    if (reply.length > 4000) return send(res, 413, { error: 'Command reply exceeds the 4,000 character limit.' });\n    const generatedCode = 'bot.sendMessage(' + JSON.stringify(reply) + ')';\n    const code = String(body.code || generatedCode);\n    if (code !== generatedCode) return send(res, 400, { error: 'Generated command code did not match the reply text.' });\n    if (req.method === 'PUT') {
      const current = await call('get_command', { command: normalized });
      if (typeof body.expectedCode !== 'string' || codeFrom(current) !== body.expectedCode) {
        return send(res, 409, { error: 'This command changed elsewhere. Reload it before saving.' });
      }
    } else {
      const existing = namesFrom(await call('list_commands', {}));
      if (existing.includes(normalized)) return send(res, 409, { error: 'That command already exists. Open it to edit.' });
    }
    unwrap(await mcp.call('validate_tpy', { code: code }));
    await call('save_command', { command: normalized, code: code, admin_only: false });
    return send(res, 200, { success: true, command: normalized });
  } catch (_) {
    return send(res, 502, { error: 'Telebot Creator could not complete this command operation. Please retry.' });
  }
};
