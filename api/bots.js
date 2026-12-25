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

function responseText(value, depth = 0) {
  if (value == null || depth > 5) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(item => responseText(item, depth + 1)).filter(Boolean).join('\n');
  if (typeof value !== 'object') return '';
  const parts = [];
  for (const key of ['message', 'text', 'error', 'content', 'structuredContent', 'result']) {
    if (value[key] !== undefined) {
      const part = responseText(value[key], depth + 1);
      if (part) parts.push(part);
    }
  }
  return parts.join('\n');
}

function extractBots(value) {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.bots)) return value.bots;
  if (value && value.result) return extractBots(value.result);
  if (value && value.structuredContent) return extractBots(value.structuredContent);

  // Some TBC MCP responses return list_bots as readable text instead of JSON.
  const textValue = typeof value === 'string'
    ? value
    : value && typeof value.message === 'string' ? value.message
    : value && typeof value.text === 'string' ? value.text
    : '';
  if (!textValue) return [];

  const bots = [];
  for (const line of textValue.split(/\r?\n/)) {
    const match = line.match(/^\s*(\d{3,})\s+(@[A-Za-z0-9_]+)\s+(.+?)\s+\[([^\]]+)\]\s+(\d+)\s+users?\s*$/i);
    if (!match) continue;
    bots.push({
      id: match[1],
      username: match[2],
      name: match[3].trim(),
      status: match[4].trim(),
      users: Number(match[5])
    });
  }
  return bots;
}

function extractCommandCode(value) {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  for (const key of ['code', 'source', 'content', 'message', 'text']) {
    if (typeof value[key] === 'string') return value[key];
  }
  if (Array.isArray(value.content)) {
    return value.content
      .filter(item => item && typeof item.text === 'string')
      .map(item => item.text)
      .join('\n');
  }
  if (value.result) return extractCommandCode(value.result);
  if (value.structuredContent) return extractCommandCode(value.structuredContent);
  return '';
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
      const code = extractCommandCode(envResult);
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
    if (!available.includes('create_bot') || !available.includes('get_command') || !available.includes('edit_command')) {
      return send(res, 502, { error: 'TBC does not expose the required bot registration tools.' });
    }

    // Verify the token independently with Telegram before asking TBC to import it.
    const telegramResponse = await fetch('https://api.telegram.org/bot' + token + '/getMe');
    let telegramData;
    try { telegramData = await telegramResponse.json(); } catch (_) { telegramData = null; }
    if (!telegramResponse.ok || !telegramData || telegramData.ok !== true ||
        !telegramData.result || !telegramData.result.is_bot || !telegramData.result.id) {
      return send(res, 422, { error: 'Telegram rejected this bot token. Check the token from BotFather.' });
    }
    const telegramBotId = String(telegramData.result.id);
    const telegramUsername = String(telegramData.result.username || '').toLowerCase();

    const created = await mcp.callTool('create_bot', {
      bot_token: token,
      ...(name ? { bot_name: name } : {})
    });
    if (!created || created.isError) {
      return send(res, 422, { error: 'Telebot Creator could not register this bot. Check the token and try again.' });
    }

    // Telegram's getMe response is the authoritative bot ID. Verify that exact ID
    // directly with TBC first; do not depend on list_bots formatting or create_bot's
    // MCP response envelope (which can vary between structured and text responses).
    const botid = telegramBotId;
    let confirmedInAccount = false;
    try {
      const direct = await mcp.callTool('get_bot', { botid });
      const directValue = contentValue(direct);
      const directText = responseText(directValue).toLowerCase();
      const hasData = !!directValue &&
        (typeof directValue === 'string' ? !!directValue.trim() :
          Array.isArray(directValue) ? directValue.length > 0 :
          typeof directValue === 'object' ? Object.keys(directValue).length > 0 : true);
      confirmedInAccount = !!direct && !direct.isError && hasData &&
        !/(bot\s+)?(not found|does not exist|unknown bot|no such bot)/i.test(directText);
    } catch (_) {
      // Fall back to an exact username + Telegram ID match in the account inventory.
    }

    if (!confirmedInAccount) {
      const listed = contentValue(await mcp.callTool('list_bots', {}));
      const match = extractBots(listed).find(bot =>
        String(bot.username || '').replace(/^@/, '').toLowerCase() === telegramUsername &&
        getBotId(bot) === telegramBotId
      );
      confirmedInAccount = !!match;
    }

    if (!confirmedInAccount) {
      return send(res, 409, {
        error: 'Telegram accepted this token, but the bot is not visible in the selected Telebot Creator hosting account. If it is already hosted in another TBC account, transfer it to the selected account first. No ownership changes were made.',
        verification: 'telegram_validated_tbc_account_not_confirmed'
      });
    }

    // Read the existing .env first and append the ownership marker without replacing user settings.
    const envResult = contentValue(await mcp.callTool('get_command', {
      botid,
      command: '.env'
    }));
    const envCode = extractCommandCode(envResult);
    const ownerPattern = /^\s*FACTORY_OWNER_EMAIL\s*=/m;
    if (ownerPattern.test(envCode)) {
      const existingOwnerLine = envCode.split(/\r?\n/).find(line =>
        /^\s*FACTORY_OWNER_EMAIL\s*=/.test(line)
      ) || '';
      const existingOwner = existingOwnerLine.slice(existingOwnerLine.indexOf('=') + 1).trim()
        .replace(/^["']|["']$/g, '');
      if (existingOwner !== session.email) {
        return send(res, 409, {
          error: 'This bot is already linked to a different website account. Contact support.',
          bot: { id: botid, name: name || telegramData.result.first_name || 'Telegram bot' }
        });
      }
    } else {
      const marker = OWNER_KEY + ' = ' + JSON.stringify(session.email);
      const marked = await mcp.callTool('edit_command', {
        botid,
        command: '.env',
        append: (envCode && !envCode.endsWith('\n') ? '\n' : '') + marker
      });
      if (!marked || marked.isError) {
        return send(res, 502, {
          error: 'The bot is registered and verified in TBC, but website ownership could not be linked. Contact support before retrying.',
          bot: { id: botid, name: name || telegramData.result.first_name || 'Telegram bot' }
        });
      }
    }

    return send(res, 201, {
      success: true,
      message: 'Bot token validated, bot ID confirmed in Telebot Creator, and webhook setup completed by TBC.',
      bot: {
        id: botid,
        name: name || telegramData.result.first_name || 'Telegram bot',
        username: telegramUsername
      }
    });
  } catch (error) {
    // Never log or return credentials, tokens, or raw upstream response bodies.
    return send(res, 502, {
      error: 'Could not connect to Telebot Creator. Please try again shortly.'
    });
  }
};
