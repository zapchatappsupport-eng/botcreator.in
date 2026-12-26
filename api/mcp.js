const crypto = require('crypto');
const MCP_URL = 'https://api.telebotcreator.com/v2/mcp/build';

function send(res, status, data) { return res.status(status).json(data); }
function bodyOf(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch (_) { return {}; }
}
function verifyKey(req) {
  const auth = String(req.headers.authorization || '');
  if (!auth.startsWith('Bearer bc_mcp_')) return null;
  const token = auth.slice(7);
  const match = token.match(/^bc_mcp_([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/);
  if (!match || !process.env.OTP_SECRET) return null;
  const expected = crypto.createHmac('sha256', process.env.OTP_SECRET)
    .update('mcp-key|' + match[1]).digest('base64url');
  const a = Buffer.from(match[2]), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const email = Buffer.from(match[1], 'base64url').toString('utf8').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
    return { email };
  } catch (_) { return null; }
}
async function ownership(email) {
  const base = process.env.BOT_OWNERSHIP_API_URL;
  const secret = process.env.BOT_OWNERSHIP_API_SECRET;
  if (!base || !secret) throw new Error('Bot ownership service is not configured.');
  const url = new URL(base); url.searchParams.set('email', email);
  const response = await fetch(url.toString(), { headers: { 'x-botcreator-secret': secret } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error('Could not verify bot ownership.');
  return (Array.isArray(data.bots) ? data.bots : [])
    .map(x => ({ id: String(x.id || x.tbc_bot_id || ''), name: String(x.name || x.username || 'Telegram bot'), username: String(x.username || '') }))
    .filter(x => /^\d{3,}$/.test(x.id));
}
function makeClient(key) {
  let sid = '', version = '', seq = 0;
  async function request(method, params, notification) {
    const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
    if (sid) headers['Mcp-Session-Id'] = sid;
    if (version) headers['MCP-Protocol-Version'] = version;
    const payload = { jsonrpc: '2.0', method };
    if (!notification) payload.id = ++seq;
    if (params !== undefined) payload.params = params;
    const response = await fetch(MCP_URL, { method: 'POST', headers, body: JSON.stringify(payload) });
    const newSid = response.headers.get('mcp-session-id'); if (newSid) sid = newSid;
    const raw = await response.text();
    if (notification && response.ok) return null;
    let parsed = null;
    if (raw) {
      if ((response.headers.get('content-type') || '').includes('text/event-stream')) {
        const lines = raw.split(/\r?\n/).filter(x => x.startsWith('data:')).map(x => x.slice(5).trim());
        for (let i = lines.length - 1; i >= 0; i--) { try { parsed = JSON.parse(lines[i]); break; } catch (_) {} }
      } else { try { parsed = JSON.parse(raw); } catch (_) {} }
    }
    if (!response.ok || parsed?.error) throw new Error('Telebot Creator request failed.');
    return parsed?.result;
  }
  return {
    async init() {
      const r = await request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'BotCreator-MCP', version: '1.0.0' } }, false);
      if (!r) throw new Error('Could not initialize Telebot Creator.');
      version = r.protocolVersion || '2025-03-26';
      await request('notifications/initialized', undefined, true);
    },
    call(name, args) { return request('tools/call', { name, arguments: args || {} }, false); }
  };
}
function unwrap(result) {
  if (!result) return null;
  if (result.isError) throw new Error('Telebot Creator rejected the operation.');
  if (result.structuredContent !== undefined) return result.structuredContent;
  const item = Array.isArray(result.content) ? result.content.find(x => x && x.type === 'text' && x.text) : null;
  if (!item) return result;
  try { return JSON.parse(item.text); } catch (_) { return item.text; }
}
function codeFrom(value) {
  if (typeof value === 'string') return value.replace(/^\x60\x60\x60(?:python|tpy)?\s*/i, '').replace(/\s*\x60\x60\x60$/, '');
  if (value && typeof value === 'object') {
    for (const key of ['code', 'source', 'tpy']) if (typeof value[key] === 'string') return value[key];
    for (const key of ['structuredContent', 'result', 'data']) if (value[key] !== undefined) {
      const nested = codeFrom(value[key]);
      if (nested) return nested;
    }
  }
  return '';
}
function commandExists(value, command) {
  return commandNames(value).some(name => String(name).trim() === command);
}
function commandAdminOnly(value) {
  if (!value || typeof value !== 'object') return undefined;
  if (typeof value.admin_only === 'boolean') return value.admin_only;
  if (typeof value.adminOnly === 'boolean') return value.adminOnly;
  if (value.structuredContent) return commandAdminOnly(value.structuredContent);
  return undefined;
}
function commandNames(value) {
  if (Array.isArray(value)) return value.map(x => typeof x === 'string' ? x : x && (x.command || x.name)).filter(Boolean).map(String);
  if (value && Array.isArray(value.commands)) return commandNames(value.commands);
  if (value && Array.isArray(value.items)) return commandNames(value.items);
  return [];
}
const TOOLS = [
  { name: 'list_my_bots', description: 'List only the Telegram bots owned by the authenticated BotCreator account.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'list_bot_commands', description: 'List commands on one of your bots. Use the numeric bot_id from list_my_bots.', inputSchema: { type: 'object', properties: { bot_id: { type: 'string', description: 'Numeric TBC bot ID.' } }, required: ['bot_id'], additionalProperties: false } },
  { name: 'export_bot_source', description: 'Export the COMPLETE source of every command on one of your bots as plain text. Use this to inspect or copy the whole bot before editing individual commands.', inputSchema: { type: 'object', properties: { bot_id: { type: 'string' } }, required: ['bot_id'], additionalProperties: false } },
  { name: 'get_command_source', description: 'Read the current TPY source for one command before editing it.', inputSchema: { type: 'object', properties: { bot_id: { type: 'string' }, command: { type: 'string', description: 'For example /start.' } }, required: ['bot_id', 'command'], additionalProperties: false } },
  { name: 'replace_command_source', description: 'Replace and save the complete TPY source for one existing command. Always read it first and pass its exact current source as expected_code. The save is validated and then read back to verify it.', inputSchema: { type: 'object', properties: { bot_id: { type: 'string' }, command: { type: 'string' }, code: { type: 'string' }, expected_code: { type: 'string', description: 'Exact source returned by get_command_source immediately before this edit.' } }, required: ['bot_id', 'command', 'code', 'expected_code'], additionalProperties: false } },
  { name: 'create_command', description: 'Create a NEW command on one of your bots. Use list_bot_commands first; this tool refuses to overwrite an existing command. TPY is validated before saving and read back after saving.', inputSchema: { type: 'object', properties: { bot_id: { type: 'string' }, command: { type: 'string', description: 'New command name, for example /start.' }, code: { type: 'string', description: 'Complete TPY source code.' }, admin_only: { type: 'boolean' } }, required: ['bot_id', 'command', 'code'], additionalProperties: false } }
];
async function runTool(name, args, email, client) {
  const owned = await ownership(email);
  const allowed = new Set(owned.map(x => x.id));
  if (name === 'list_my_bots') return owned;
  const id = String(args.bot_id || '');
  if (!/^\d{3,}$/.test(id) || !allowed.has(id)) throw new Error('This bot is not owned by your BotCreator account.');
  if (name === 'list_bot_commands') {
    return commandNames(unwrap(await client.call('list_commands', { botid: id }))).filter(x => x !== '.env').map(command => ({ command }));
  }
  if (name === 'export_bot_source') {
    const result = unwrap(await client.call('export_commands', { botid: id }));
    return { bot_id: id, source: typeof result === 'string' ? result : JSON.stringify(result) };
  }
  const command = String(args.command || '').trim();
  if (!/^\/?[A-Za-z0-9_]{1,32}$/.test(command)) throw new Error('Enter a valid command name, such as /start.');
  const normalized = command.startsWith('/') ? command : '/' + command;
  if (name === 'get_command_source') {
    const available = unwrap(await client.call('list_commands', { botid: id }));
    if (!commandExists(available, normalized)) throw new Error('That command does not exist on this bot.');
    const current = unwrap(await client.call('get_command', { botid: id, command: normalized }));
    return { bot_id: id, command: normalized, code: codeFrom(current) };
  }
  if (name === 'create_command') {\n    const command = String(args.command || '').trim();\n    if (!/^\\/?[A-Za-z0-9_]{1,32}$/.test(command)) throw new Error('Enter a valid command name, such as /start.');\n    const normalized = command.startsWith('/') ? command : '/' + command;\n    const available = unwrap(await client.call('list_commands', { botid: id }));\n    if (commandExists(available, normalized)) throw new Error('That command already exists. Read it with get_command_source and use replace_command_source instead.');\n    const code = String(args.code || '');\n    if (!code.trim()) throw new Error('TPY source cannot be empty.');\n    if (code.length > 262144) throw new Error('TPY source exceeds the 256 KB limit.');\n    unwrap(await client.call('validate_tpy', { code }));\n    unwrap(await client.call('save_command', { botid: id, command: normalized, code, admin_only: args.admin_only === true }));\n    const saved = unwrap(await client.call('get_command', { botid: id, command: normalized }));\n    if (codeFrom(saved) !== code) throw new Error('TBC did not verify the new command source.');\n    return { success: true, bot_id: id, command: normalized, created: true, verified: true, message: 'New TPY command created and verified.' };\n  }\n  if (name === 'replace_command_source') {
    const code = String(args.code || '');
    if (!code.trim()) throw new Error('TPY source cannot be empty.');
    if (code.length > 262144) throw new Error('TPY source exceeds the 256 KB limit.');
    const available = unwrap(await client.call('list_commands', { botid: id }));
    if (!commandExists(available, normalized)) throw new Error('That command does not exist. This tool only replaces existing commands.');
    const current = unwrap(await client.call('get_command', { botid: id, command: normalized }));
    const liveCode = codeFrom(current);
    if (liveCode !== String(args.expected_code)) throw new Error('The live command changed. Read it again before saving.');
    unwrap(await client.call('validate_tpy', { code }));
    const adminOnly = commandAdminOnly(current);
    unwrap(await client.call('save_command', { botid: id, command: normalized, code, ...(adminOnly === undefined ? {} : { admin_only: adminOnly }) }));
    const saved = unwrap(await client.call('get_command', { botid: id, command: normalized }));
    if (codeFrom(saved) !== code) throw new Error('TBC did not verify the saved source.');
    return { success: true, bot_id: id, command: normalized, verified: true, message: 'TPY source saved and verified.' };
  }
  throw new Error('Unknown tool.');
}
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('MCP-Protocol-Version', '2025-03-26');
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST for MCP requests.' });
  const account = verifyKey(req);
  if (!account) return send(res, 401, { error: 'Invalid BotCreator API key.' });
  const body = bodyOf(req);
  if (body.jsonrpc !== '2.0' || typeof body.method !== 'string') return send(res, 400, { error: 'Invalid JSON-RPC request.' });
  if (body.method === 'notifications/initialized' || body.method.startsWith('notifications/')) return res.status(202).end();
  const id = body.id === undefined ? null : body.id;
  const answer = (result) => send(res, 200, { jsonrpc: '2.0', id, result });
  const fail = (code, message) => send(res, 200, { jsonrpc: '2.0', id, error: { code, message } });
  try {
    if (body.method === 'initialize') return answer({ protocolVersion: '2025-03-26', capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'BotCreator MCP', version: '1.0.0' } });
    if (body.method === 'ping') return answer({});
    if (body.method === 'tools/list') return answer({ tools: TOOLS });
    if (body.method === 'tools/call') {
      const params = body.params || {};
      const tool = TOOLS.find(x => x.name === params.name);
      if (!tool) return fail(-32602, 'Unknown tool.');
      const args = params.arguments || {};
      for (const field of tool.inputSchema.required || []) if (args[field] === undefined) return fail(-32602, 'Missing required field: ' + field);
      const client = makeClient(process.env.TBC_API_KEY || '');
      if (!process.env.TBC_API_KEY) throw new Error('BotCreator TBC connection is not configured.');
      await client.init();
      const value = await runTool(tool.name, args, account.email, client);
      return answer({ content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value });
    }
    return fail(-32601, 'Method not found.');
  } catch (error) {
    return fail(-32000, String(error && error.message || 'MCP operation failed.'));
  }
};
