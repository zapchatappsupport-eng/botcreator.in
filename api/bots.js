const { requireSession } = require('./_auth');

const MCP_URL = 'https://api.telebotcreator.com/v2/mcp/build';
const OWNER_KEY = 'FACTORY_OWNER_EMAIL';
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

function send(res, status, data) {
  return res.status(status).json(data);
}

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
    throw new Error('TBC returned an unreadable MCP event.');
  }

  try { return JSON.parse(raw); }
  catch (_) { throw new Error('TBC returned an unreadable response.'); }
}

function createMcpClient(apiKey) {
  let sessionId = '';
  let protocolVersion = '';
  let requestId = 0;

  async function request(method, params, notification = false) {
    const headers = {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream'
    };
    if (sessionId) headers['Mcp-Session-Id'] = sessionId;
    if (protocolVersion) headers['MCP-Protocol-Version'] = protocolVersion;

    const body = { jsonrpc: '2.0', method };
    if (!notification) body.id = ++requestId;
    if (params !== undefined) body.params = params;

    const response = await fetch(MCP_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    });

    const returnedSession = response.headers.get('mcp-session-id');
    if (returnedSession) sessionId = returnedSession;

    if (notification && (response.status === 202 || response.ok)) return null;

    const payload = await readMcpResponse(response);
    if (!response.ok) {
      throw new Error('TBC MCP request failed (' + response.status + ').');
    }
    if (payload && payload.error) {
      throw new Error(payload.error.message || 'TBC MCP request failed.');
    }
    return payload && payload.result;
  }

  return {
    async initialize() {
      const result = await request('initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'BotCreator-Vercel', version: '1.0.0' }
      });
      if (!result) throw new Error('TBC did not initialize the connection.');
      protocolVersion = result.protocolVersion || '2025-03-26';
      await request('notifications/initialized', undefined, true);
    },
    callTool(name, args) {
      return request('tools/call', { name, arguments: args || {} });
    },
    listTools() {
      return request('tools/list', {});
    }
  };
}

function contentValue(toolResult) {
  if (!toolResult) return null;
  if (toolResult.structuredContent) return toolResult.structuredContent;
  const block = Array.isArray(toolResult.content)
    ? toolResult.content.find(item => item && item.type === 'text' && item.text)
    : null;
  if (block) {
    try { return JSON.parse(block.text); } catch (_) { return { message: block.text }; }
  }
  return toolResult;
}

function findBotId(value, depth = 0) {
  if (!value || depth > 5) return '';
  if (typeof value === 'string') {
    try { return findBotId(JSON.parse(value), depth + 1); } catch (_) {
      const match = value.match(/\bbot\s*(?:with\s*)?(?:id|_id)\s*(?:(?:is|:|=|#)\s*)?([0-9]{3,})/i) ||
        value.match(/\bid\s*(?:(?:is|:|=|#)\s*)([0-9]{3,})/i) ||
        value.match(/\bcreated\s+(?:successfully\s+)?(?:bot\s+)?(?:id\s*)?(?:is\s*)?([0-9]{3,})/i) ||
        (/^\s*[0-9]{3,}\s*$/.test(value) ? [value, value.trim()] : null);
      return match ? match[1] : '';
    }
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findBotId(item, depth + 1);
      if (found) return found;
    }
    return '';
  }
  if (typeof value === 'object') {
    for (const key of ['botid', 'bot_id', 'botId', 'id']) {
      if (value[key] !== undefined && value[key] !== null) return String(value[key]);
    }
    for (const key of Object.keys(value)) {
      const found = findBotId(value[key], depth + 1);
      if (found) return found;
    }
  }
  return '';
}

function extractBots(value) {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.bots)) return value.bots;
  if (value && value.result) return extractBots(value.result);
  if (value && value.structuredContent) return extractBots(value.structuredContent);
  return [];
}

function getBotId(bot) {
  return String(bot.botid || bot.bot_id || bot.botId || bot.id || '');
}

function getBotName(bot) {
  return String(bot.name || bot.bot_name || bot.first_name || bot.username || 'Telegram bot');
}

function isRunning(bot) {
  const status = String(bot.status || bot.state || '').toLowerCase();
  return bot.running === true || bot.is_running === true ||
    status === 'working' || status === 'running';
}

async function getOwnedBots(mcp, email) {
  const listed = contentValue(await mcp.callTool('list_bots', {}));
  const allBots = extractBots(listed);
  const owned = [];

  for (const bot of allBots) {
    const botid = getBotId(bot);
    if (!botid) continue;
    try {
      const envResult = contentValue(await mcp.callTool('get_command', {
        botid,
        command: '.env'
      }));
      const code = String(
        (envResult && (envResult.code || envResult.content || envResult.source)) || ''
      );
      const ownerLine = code.split(/\r?\n/).find(line => {
        const trimmed = line.trim();
        return trimmed.startsWith(OWNER_KEY + '=') ||
          trimmed.startsWith(OWNER_KEY + ' =');
      });
      if (!ownerLine) continue;
      const ownerValue = ownerLine.slice(ownerLine.indexOf('=') + 1).trim();
      let parsedOwner = '';
      try {
        parsedOwner = JSON.parse(ownerValue);
      } catch (_) {
        parsedOwner = ownerValue.replace(/^["']|["']$/g, '').trim();
      }
      if (parsedOwner !== email) continue;
      owned.push({
        id: botid,
        name: getBotName(bot),
        username: bot.username || '',
        on: isRunning(bot),
        cmd: [],
        env: [],
        code: '',
        desc: ''
      });
    } catch (_) {
      // Bots without the Factory ownership marker are not shown to this user.
    }
  }
  return owned;
}

module.exports = async function handler(req, res) {
  cors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET' && req.method !== 'POST') {
    return send(res, 405, { error: 'Method not allowed.' });
  }

  let session;
  try {
    session = requireSession(req, res);
  } catch (_) {
    return send(res, 500, { error: 'Login security is not configured.' });
  }
  if (!session) return;

  const apiKey = process.env.TBC_API_KEY;
  if (!apiKey) return send(res, 500, { error: 'TBC connection is not configured.' });

  try {
    const mcp = createMcpClient(apiKey);
    await mcp.initialize();

    if (req.method === 'GET') {
      const bots = await getOwnedBots(mcp, session.email);
      return send(res, 200, { bots });
    }

    const body = readBody(req);
    const token = String(body.token || '').trim();
    const name = String(body.name || '').trim();

    if (!token || token.length > 200) {
      return send(res, 400, { error: 'Enter a valid Telegram bot token.' });
    }
    if (name.length > 80) {
      return send(res, 400, { error: 'Bot name must be 80 characters or fewer.' });
    }

    const toolList = await mcp.listTools();
    const available = (toolList && Array.isArray(toolList.tools))
      ? toolList.tools.map(tool => tool.name) : [];
    if (!available.includes('create_bot') || !available.includes('save_command')) {
      return send(res, 502, { error: 'TBC does not expose the required bot registration tools.' });
    }

    const created = await mcp.callTool('create_bot', {
      bot_token: token,
      ...(name ? { bot_name: name } : {})
    });
    if (!created || created.isError) {
      return send(res, 422, { error: 'Telebot Creator could not register this bot. Check the token and try again.' });
    }

    const createdData = contentValue(created);
    const botid = findBotId(createdData);
    if (!botid) {
      return send(res, 502, {
        error: 'TBC responded, but the new bot ID could not be confirmed. Please refresh Bots before retrying.'
      });
    }

    const ownerCode = OWNER_KEY + ' = ' + JSON.stringify(session.email);
    const marked = await mcp.callTool('save_command', {
      botid,
      command: '.env',
      code: ownerCode
    });
    if (!marked || marked.isError) {
      return send(res, 502, {
        error: 'The bot was created, but its account ownership marker could not be saved. Contact support before retrying.',
        bot: { id: botid, name: name || 'Telegram bot' }
      });
    }

    return send(res, 201, {
      success: true,
      message: 'Bot registered and webhook setup was requested by Telebot Creator.',
      bot: { id: botid, name: name || 'Telegram bot' }
    });
  } catch (error) {
    // Never log or return credentials, tokens, or raw upstream response bodies.
    return send(res, 502, {
      error: 'Could not connect to Telebot Creator. Please try again shortly.'
    });
  }
};
