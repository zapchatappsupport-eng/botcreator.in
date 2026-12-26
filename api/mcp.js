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
function parseBotInventory(value) {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.bots)) return value.bots;
  if (typeof value !== 'string') return [];
  return value.split(/\r?\n/).map(line => {
    const m = line.match(/^\s*(\d+)\s+(@\S+)\s+(.+?)\s+\[([^\]]+)\]\s+(\d+)\s+users?\s*$/i);
    return m ? { id: m[1], username: m[2], name: m[3], running: m[4], users: Number(m[5]) } : null;
  }).filter(Boolean);
}
function commandNames(value) {
  if (typeof value === 'string') {
    return value.split(/\r?\n/).map(line => {
      const match = line.match(/^\s*(\/?[A-Za-z0-9_]{1,32})\s+\[\d+\s+chars?\]/i);
      return match ? match[1] : null;
    }).filter(Boolean);
  }
  if (Array.isArray(value)) return value.map(x => typeof x === 'string' ? x : x && (x.command || x.name)).filter(Boolean).map(String);
  if (value && Array.isArray(value.commands)) return commandNames(value.commands);
  if (value && Array.isArray(value.items)) return commandNames(value.items);
  return [];
}
const TOOLS = [
  { name: 'account_action', description: "Manage an owned bot through Telebot Creator. Every action is restricted to a botid verified against this signed-in user's ownership list. Supports bot details/stats, command listing/search/export/create/edit/delete/import, validation/testing, start/stop, user and bot data reads, runtime errors, pending waits, direct messaging and broadcasts. Account-wide operations, bot creation/cloning, bot profile name/photo changes, and .env secret reads are not exposed because they cannot be safely scoped to one user's owned bots.", inputSchema: { type: 'object', properties: { action: { type: 'string' }, arguments: { type: 'object' } }, required: ['action'], additionalProperties: false } },
  { name: 'get_account_overview', description: 'Live overview of ONLY this authenticated account: total owned bots and each owned bot user count, running state and command count where TBC provides them.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'get_bot_stats', description: 'Live statistics for one owned bot: total users, points consumed, command count and running state.', inputSchema: { type: 'object', properties: { bot_id: { type: 'string' } }, required: ['bot_id'], additionalProperties: false } },
  { name: 'get_command_stats', description: 'Command usage and runtime error statistics for one owned bot. days: 1-30.', inputSchema: { type: 'object', properties: { bot_id: { type: 'string' }, days: { type: 'integer', minimum: 1, maximum: 30 } }, required: ['bot_id'], additionalProperties: false } },
  { name: 'get_user_data', description: 'Read data stored by one owned bot for a specific Telegram user.', inputSchema: { type: 'object', properties: { bot_id: { type: 'string' }, user_id: { type: 'string' }, name: { type: 'string' } }, required: ['bot_id','user_id'], additionalProperties: false } },
  { name: 'get_bot_data', description: 'Read data stored by one owned bot.', inputSchema: { type: 'object', properties: { bot_id: { type: 'string' }, name: { type: 'string' } }, required: ['bot_id','name'], additionalProperties: false } },
  { name: 'get_bot_errors', description: 'Read recent runtime errors for one owned bot.', inputSchema: { type: 'object', properties: { bot_id: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, required: ['bot_id'], additionalProperties: false } },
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
  if (name === 'account_action') {
    const action = String(args.action || '');
    const allowedActions = new Set([
      'get_bot', 'start_bot', 'stop_bot', 'delete_bot',
      'list_deleted_commands', 'restore_command', 'import_commands', 'get_errors',
      'get_bot_stats', 'get_command_stats', 'get_user_data',
      'get_bot_data', 'send_broadcast', 'send_message',
      'get_pending_wait', 'clear_wait', 'search_commands', 'get_command',
      'export_commands', 'list_commands', 'edit_command', 'save_command',
      'delete_command', 'validate_tpy', 'test_command'
    ]);
    if (!allowedActions.has(action)) throw new Error('This Telebot Creator account action is not available through BotCreator MCP.');
    const input = args.arguments && typeof args.arguments === 'object' ? { ...args.arguments } : {};
    if (input.bot_id !== undefined && input.botid === undefined) input.botid = input.bot_id;
    if (input.botId !== undefined && input.botid === undefined) input.botid = input.botId;
    delete input.bot_id; delete input.botId;
    delete input.reveal_secrets;
    if (action === 'get_command' && String(input.command || '') === '.env') {
      throw new Error('Reading .env values is blocked to protect bot secrets.');
    }
    if (input.botid !== undefined) {
      const targetId = String(input.botid);
      if (!/^\d{3,}$/.test(targetId) || !allowed.has(targetId)) throw new Error('This bot is not owned by your authenticated BotCreator account.');
    } else if (['get_bot','clone_bot','start_bot','stop_bot','delete_bot','list_deleted_commands','restore_command','import_commands','get_errors','get_bot_stats','get_command_stats','get_user_data','get_bot_data','list_broadcasts','send_broadcast','send_message','get_pending_wait','clear_wait','search_commands','get_command','export_commands','list_commands','edit_command','save_command','delete_command','test_command'].includes(action)) {
      throw new Error('A botid from your own account is required for this action.');
    }
    if (action === 'delete_bot') {
      const ownerRecord = owned.find(x => x.id === String(input.botid));
      const expectedUsername = String(ownerRecord && ownerRecord.username || '').replace(/^@/, '').trim().toLowerCase();
      const suppliedUsername = String(input.confirm || '').replace(/^@/, '').trim().toLowerCase();
      if (!expectedUsername || !suppliedUsername || suppliedUsername !== expectedUsername) {
        throw new Error('Deleting a bot requires the exact @username recorded for this owned bot (without @).');
      }
    }
    if (action === 'import_commands' && input.confirm !== 'REPLACE COMMANDS') throw new Error('Importing a complete command set requires confirm: REPLACE COMMANDS.');
    if (action === 'import_commands') delete input.confirm;
    if (action === 'send_broadcast' && !String(input.text || '').trim()) throw new Error('A broadcast requires the exact message text.');
    if (action === 'send_broadcast' && input.confirm !== 'SEND TO ALL USERS') throw new Error('A broadcast requires confirm: SEND TO ALL USERS after the exact message is approved.');
    if (action === 'send_broadcast') delete input.confirm;
    return unwrap(await client.call(action, input));
  }
  if (name === 'get_account_overview' || name === 'list_my_bots') {
    const live = unwrap(await client.call('list_bots', { limit: 1000 }));
    const rows = parseBotInventory(live);
    const byId = new Map(rows.map(x => [String(x.id || x.botid || x.bot_id || ''), x]));
    const bots = owned.filter(o => byId.has(o.id)).map(o => {
      const b = byId.get(o.id) || {};
      return {
        bot_id: o.id,
        name: b.name || o.name,
        username: b.username || o.username,
        running: b.running ?? b.is_running ?? b.status ?? null,
        total_users: b.users ?? b.user_count ?? b.total_users ?? null,
        command_count: b.command_count ?? b.commands_count ?? b.commands ?? null
      };
    });
    if (name === 'list_my_bots') return bots;
    const enriched = [];
    for (let i = 0; i < bots.length; i += 10) {
      const batch = await Promise.all(bots.slice(i, i + 10).map(async bot => {
        if (String(bot.running || '').toUpperCase() === 'DELETED BOT') return bot;
        try {
          const stats = unwrap(await client.call('get_bot_stats', { botid: bot.bot_id }));
          return {
            ...bot,
            name: stats.name || bot.name,
            username: stats.username ? (String(stats.username).startsWith('@') ? stats.username : '@' + stats.username) : bot.username,
            running: stats.running ?? bot.running,
            total_users: stats.all_time_users ?? stats.total_users ?? bot.total_users,
            points_used: stats.points_used ?? null,
            command_count: stats.commands ?? stats.command_count ?? bot.command_count
          };
        } catch (_) {
          return bot;
        }
      }));
      enriched.push(...batch);
    }
    return {
      total_bots: enriched.length,
      bots: enriched,
      ownership_records_not_in_live_inventory: owned.length - enriched.length,
      note: 'Only bots present in the live Telebot Creator inventory and verified as owned by this signed-in BotCreator account are included. Per-bot statistics are fetched live where available.'
    };
  }
  const id = String(args.bot_id || '');
  if (!/^\d{3,}$/.test(id) || !allowed.has(id)) throw new Error('This bot is not owned by your BotCreator account.');
  if (name === 'get_bot_stats') return unwrap(await client.call('get_bot_stats', { botid: id }));
  if (name === 'get_command_stats') return unwrap(await client.call('get_command_stats', { botid: id, ...(args.days ? { days: args.days } : {}) }));
  if (name === 'get_user_data') return unwrap(await client.call('get_user_data', { botid: id, user_id: String(args.user_id), ...(args.name ? { name: args.name } : {}) }));
  if (name === 'get_bot_data') return unwrap(await client.call('get_bot_data', { botid: id, name: args.name }));
  if (name === 'get_bot_errors') return unwrap(await client.call('get_errors', { botid: id, limit: args.limit || 25 }));
  if (name === 'list_bot_broadcasts') return unwrap(await client.call('list_broadcasts', { botid: id }));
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
  if (name === 'create_command') {
    const requested = String(args.command || '').trim();
    if (!/^\/?[A-Za-z0-9_]{1,32}$/.test(requested)) throw new Error('Enter a valid command name, such as /start.');
    const normalized = requested.startsWith('/') ? requested : '/' + requested;
    const available = unwrap(await client.call('list_commands', { botid: id }));
    if (commandExists(available, normalized)) throw new Error('That command already exists. Read it with get_command_source and use replace_command_source instead.');
    const code = String(args.code || '');
    if (!code.trim()) throw new Error('TPY source cannot be empty.');
    if (code.length > 262144) throw new Error('TPY source exceeds the 256 KB limit.');
    unwrap(await client.call('validate_tpy', { code }));
    unwrap(await client.call('save_command', { botid: id, command: normalized, code, admin_only: args.admin_only === true }));
    const saved = unwrap(await client.call('get_command', { botid: id, command: normalized }));
    if (codeFrom(saved) !== code) throw new Error('TBC did not verify the new command source.');
    return { success: true, bot_id: id, command: normalized, created: true, verified: true, message: 'New TPY command created and verified.' };
  }
  if (name === 'replace_command_source') {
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
