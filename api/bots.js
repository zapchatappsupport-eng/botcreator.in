const { requireSession } = require('./_auth');

const MCP_URL = 'https://api.telebotcreator.com/v2/mcp/build';
const ALLOWED_ORIGIN = 'https://botcreator.in';

function cors(req, res) {
  const origin = String(req.headers.origin || '');
  res.setHeader('Access-Control-Allow-Origin',
    origin === 'https://botcreator.in' || origin === 'https://www.botcreator.in'
      ? origin : ALLOWED_ORIGIN);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
}
function send(res, status, data) { return res.status(status).json(data); }
function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { return JSON.parse(req.body || '{}'); } catch (_) { return {}; }
}
async function readMcpResponse(response) {
  const type = String(response.headers.get('content-type') || '');
  const raw = await response.text();
  if (!raw) return null;
  if (type.includes('text/event-stream')) {
    const messages = raw.split(/\r?\n/).filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trim()).filter(Boolean);
    for (let i = messages.length - 1; i >= 0; i--) {
      try { return JSON.parse(messages[i]); } catch (_) {}
    }
    throw new Error('Unreadable TBC MCP event.');
  }
  try { return JSON.parse(raw); } catch (_) { throw new Error('Unreadable TBC response.'); }
}
function createMcpClient(apiKey) {
  let sessionId = '', protocolVersion = '', requestId = 0;
  async function request(method, params, notification = false) {
    const headers = { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream' };
    if (sessionId) headers['Mcp-Session-Id'] = sessionId;
    if (protocolVersion) headers['MCP-Protocol-Version'] = protocolVersion;
    const body = { jsonrpc: '2.0', method };
    if (!notification) body.id = ++requestId;
    if (params !== undefined) body.params = params;
    const response = await fetch(MCP_URL, { method: 'POST', headers, body: JSON.stringify(body) });
    const returnedSession = response.headers.get('mcp-session-id');
    if (returnedSession) sessionId = returnedSession;
    if (notification && (response.status === 202 || response.ok)) return null;
    const payload = await readMcpResponse(response);
    if (!response.ok) throw new Error('TBC MCP request failed.');
    if (payload && payload.error) throw new Error(payload.error.message || 'TBC MCP request failed.');
    return payload && payload.result;
  }
  return {
    async initialize() {
      const result = await request('initialize', { protocolVersion: '2025-03-26',
        capabilities: {}, clientInfo: { name: 'BotCreator-Vercel', version: '2.0.0' } });
      if (!result) throw new Error('TBC connection initialization failed.');
      protocolVersion = result.protocolVersion || '2025-03-26';
      await request('notifications/initialized', undefined, true);
    },
    callTool(name, args) { return request('tools/call', { name, arguments: args || {} }); },
    listTools() { return request('tools/list', {}); }
  };
}
function contentValue(result) {
  if (!result) return null;
  if (result.structuredContent) return result.structuredContent;
  const block = Array.isArray(result.content)
    ? result.content.find(item => item && item.type === 'text' && item.text) : null;
  if (block) { try { return JSON.parse(block.text); } catch (_) { return { message: block.text }; } }
  return result;
}
async function ownershipRequest(method, email, body) {
  const url = process.env.BOT_OWNERSHIP_API_URL;
  const secret = process.env.BOT_OWNERSHIP_API_SECRET;
  if (!url || !secret) throw new Error('Ownership service is not configured.');
  const target = new URL(url);
  if (method === 'GET') target.searchParams.set('email', email);
  const response = await fetch(target.toString(), {
    method,
    headers: { 'Content-Type': 'application/json', 'x-botcreator-secret': secret },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  let data = null;
  try { data = await response.json(); } catch (_) {}
  if (!response.ok) {
    const error = new Error(data && data.error ? data.error : 'Ownership service request failed.');
    error.status = response.status;
    throw error;
  }
  return data || {};
}
function botIdFromCreated(result, fallback) {
  const root = result && result.structuredContent ? result.structuredContent : result;
  const candidates = [root && root.botid, root && root.bot_id, root && root.botId,
    root && root.id, root && root.result && root.result.botid,
    root && root.result && root.result.bot_id];
  for (const value of candidates) if (value != null && /^\d{3,}$/.test(String(value))) return String(value);
  return String(fallback);
}

module.exports = async function handler(req, res) {
  cors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET' && req.method !== 'POST') return send(res, 405, { error: 'Method not allowed.' });

  let session;
  try { session = requireSession(req, res); }
  catch (_) { return send(res, 500, { error: 'Login security is not configured.' }); }
  if (!session) return;

  try {
    if (req.method === 'GET') {
      const data = await ownershipRequest('GET', session.email);
      const bots = (Array.isArray(data.bots) ? data.bots : []).map(bot => ({
        id: String(bot.id || ''),
        name: String(bot.name || 'Telegram bot'),
        username: String(bot.username || ''),
        on: bot.is_active === 1 || bot.is_active === true || bot.on === true,
        cmd: [], env: [], code: '', desc: ''
      })).filter(bot => bot.id);
      return send(res, 200, { bots });
    }

    const body = readBody(req);
    const token = String(body.token || '').trim();
    const name = String(body.name || '').trim();
    if (!token || token.length > 200) return send(res, 400, { error: 'Enter a valid Telegram bot token.' });
    if (name.length > 80) return send(res, 400, { error: 'Bot name must be 80 characters or fewer.' });

    const apiKey = process.env.TBC_API_KEY;
    if (!apiKey) return send(res, 500, { error: 'TBC connection is not configured.' });
    const mcp = createMcpClient(apiKey);
    await mcp.initialize();

    const toolList = await mcp.listTools();
    const available = toolList && Array.isArray(toolList.tools) ? toolList.tools.map(tool => tool.name) : [];
    if (!available.includes('create_bot')) return send(res, 502, { error: 'TBC bot registration is unavailable.' });

    const telegramResponse = await fetch('https://api.telegram.org/bot' + token + '/getMe');
    let telegramData;
    try { telegramData = await telegramResponse.json(); } catch (_) { telegramData = null; }
    if (!telegramResponse.ok || !telegramData || telegramData.ok !== true ||
        !telegramData.result || !telegramData.result.is_bot || !telegramData.result.id) {
      return send(res, 422, { error: 'Telegram rejected this bot token. Check the token from BotFather.' });
    }

    const telegramBotId = String(telegramData.result.id);
    const telegramUsername = String(telegramData.result.username || '').replace(/^@/, '').toLowerCase();
    const created = await mcp.callTool('create_bot', {
      bot_token: token, ...(name ? { bot_name: name } : {})
    });
    if (!created || created.isError || created.structuredContent?.isError) {
      return send(res, 422, { error: 'Telebot Creator could not register this bot. Check the token and try again.' });
    }

    const botid = botIdFromCreated(created, telegramBotId);
    try {
      await ownershipRequest('POST', session.email, {
        tbc_bot_id: botid,
        bot_name: name || telegramData.result.first_name || 'Telegram bot',
        bot_username: telegramUsername
      });
    } catch (error) {
      return send(res, error.status === 409 ? 409 : 502, {
        error: error.status === 409
          ? 'This bot is already linked to another website account.'
          : 'TBC accepted the bot, but BotCreator could not save account ownership. Do not retry repeatedly; contact support if it remains missing.',
        bot: { id: botid, name: name || telegramData.result.first_name || 'Telegram bot', username: telegramUsername }
      });
    }

    return send(res, 201, {
      success: true,
      message: 'Bot successfully registered with Telebot Creator.',
      bot: { id: botid, name: name || telegramData.result.first_name || 'Telegram bot', username: telegramUsername }
    });
  } catch (_) {
    return send(res, 502, { error: 'Could not connect to Telebot Creator or the ownership database. Please try again shortly.' });
  }
};
