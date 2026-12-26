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
function responseText(value, depth = 0) {
  if (value == null || depth > 8) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(item => responseText(item, depth + 1)).filter(Boolean).join('\n');
  if (typeof value !== 'object') return '';
  return ['message','text','error','content','structuredContent','result','bots']
    .map(key => value[key] === undefined ? '' : responseText(value[key], depth + 1))
    .filter(Boolean).join('\n');
}
function extractBots(value, depth = 0) {
  if (!value || depth > 8) return [];
  if (Array.isArray(value)) {
    const direct = value.filter(item => item && typeof item === 'object' &&
      (item.botid || item.bot_id || item.botId || item.id) && (item.username || item.name));
    if (direct.length) return direct;
    return value.flatMap(item => extractBots(item, depth + 1));
  }
  if (typeof value === 'object') {
    if (Array.isArray(value.bots)) return extractBots(value.bots, depth + 1);
    for (const key of ['structuredContent','result','content','message','text']) {
      if (value[key] !== undefined) {
        const found = extractBots(value[key], depth + 1);
        if (found.length) return found;
      }
    }
  }
  const textValue = typeof value === 'string' ? value : responseText(value);
  const bots = [];
  for (const line of textValue.split(/\r?\n/)) {
    const match = line.match(/^\s*(\d{3,})\s+(@[A-Za-z0-9_]+)\s+(.+?)\s+\[([^\]]+)\]\s+(\d+)\s+users?\s*$/i);
    if (match) bots.push({ id: match[1], username: match[2], name: match[3].trim(), status: match[4].trim() });
  }
  return bots;
}
function getBotId(bot) { return String(bot.botid || bot.bot_id || bot.botId || bot.id || ''); }
function getBotName(bot) { return String(bot.name || bot.bot_name || bot.first_name || bot.username || 'Telegram bot'); }
function isRunning(bot) {
  const status = String(bot.status || bot.state || '').toLowerCase();
  return bot.running === true || bot.is_running === true || status === 'working' || status === 'running';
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
function botIdFromCreated(result) {
  const root = result && result.structuredContent ? result.structuredContent : result;
  const candidates = [root && root.botid, root && root.bot_id, root && root.botId,
    root && root.id, root && root.result && root.result.botid,
    root && root.result && root.result.bot_id];
  for (const value of candidates) if (value != null && /^\d{3,}$/.test(String(value))) return String(value);
  return '';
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
      const ownedRows = (Array.isArray(data.bots) ? data.bots : [])
        .map(bot => ({ ...bot, id: String(bot.id || '') })).filter(bot => bot.id);
      const liveById = new Map();
      let mcp = null;
      if (process.env.TBC_API_KEY && ownedRows.length) {
        try {
          mcp = createMcpClient(process.env.TBC_API_KEY);
          await mcp.initialize();
          const inventory = await mcp.callTool('list_bots', {});
          for (const bot of extractBots(inventory)) liveById.set(getBotId(bot), bot);
        } catch (_) { mcp = null; }
      }

      // Rebuild the Mini Apps list from the proof keys stored on each owned bot.
      const appById = new Map();
      if (mcp) {
        const liveOwned = ownedRows.filter(bot => liveById.has(bot.id));
        for (let i = 0; i < liveOwned.length; i += 10) {
          await Promise.all(liveOwned.slice(i, i + 10).map(async bot => {
            const urlKey = 'mini_app_menu_verify_' + bot.id;
            const nameKey = 'mini_app_menu_name_' + bot.id;
            try {
              const [urlResult, nameResult] = await Promise.all([
                mcp.callTool('get_bot_data', { botid: bot.id, name: urlKey }),
                mcp.callTool('get_bot_data', { botid: bot.id, name: nameKey })
              ]);
              const readValue = (result, key) => {
                const value = contentValue(result);
                const output = typeof value === 'string' ? value : responseText(value);
                const marker = key + ' = ';
                const position = output.indexOf(marker);
                if (position < 0) return '';
                const raw = output.slice(position + marker.length).trim();
                try { return JSON.parse(raw); } catch (_) { return raw.replace(/^["']|["']$/g, ''); }
              };
              const appUrl = readValue(urlResult, urlKey);
              const appName = readValue(nameResult, nameKey);
              if (typeof appUrl === 'string' && appUrl.startsWith('https://')) {
                appById.set(bot.id, { app: true, appUrl, appName: String(appName || 'Mini App') });
              }
            } catch (_) {}
          }));
        }
      }
      const bots = ownedRows.map(bot => {
        const live = liveById.get(bot.id);
        const app = appById.get(bot.id) || { app: false, appUrl: '', appName: '' };
        return {
          id: bot.id,
          name: live ? getBotName(live) : String(bot.name || 'Telegram bot'),
          username: live ? String(live.username || '') : String(bot.username || ''),
          on: live ? isRunning(live) : false,
          ...app,
          cmd: [], env: [], code: '', desc: ''
        };
      });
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

    // TBC inventory is the source of truth. A numeric ID in create_bot's
    // response is not enough: deleted, paused, or not-yet-imported bots must
    // never be reported as successfully registered or written to ownership.
    let confirmedBot = null;
    let inventoryError = false;
    for (let attempt = 0; attempt < 4 && !confirmedBot; attempt++) {
      try {
        const inventory = await mcp.callTool('list_bots', {});
        const matches = extractBots(inventory).filter(bot =>
          String(bot.username || '').replace(/^@/, '').toLowerCase() === telegramUsername
        );
        // If an older copy is in TBC's Recycle Bin and the same token is
        // imported again, prefer the active record over the stale deleted one.
        const activeMatches = matches.filter(bot => {
          const status = String(bot.status || bot.state || '').toLowerCase();
          return !/deleted|recycle|trash|permanent/.test(status);
        });
        const match = activeMatches.find(isRunning) || activeMatches[0] || null;
        if (match) confirmedBot = match;
      } catch (_) {
        inventoryError = true;
      }
      if (!confirmedBot && attempt < 3) await new Promise(resolve => setTimeout(resolve, 1000));
    }
    const botid = confirmedBot ? getBotId(confirmedBot) : '';
    if (!/^\d{3,}$/.test(botid)) {
      return send(res, 502, { error: inventoryError
        ? 'TBC inventory could not be verified. The bot was not added to your BotCreator account.'
        : 'TBC received the request, but the bot is not present in the selected hosting account. No ownership was saved.' });
    }
    const tbcStatus = String(confirmedBot.status || confirmedBot.state || '').toLowerCase();
    if (/deleted|recycle|paused|stopped|stop|suspend/.test(tbcStatus) || !isRunning(confirmedBot)) {
      return send(res, 409, { error: /deleted|recycle/.test(tbcStatus)
        ? 'TBC has this bot in its Recycle Bin. Restore it in TBC first; BotCreator has not confirmed an active registration.'
        : 'TBC lists this bot as paused or stopped. Start it in TBC first; BotCreator has not confirmed an active registration.' });
    }
    try {
      await ownershipRequest('POST', session.email, {
        email: session.email,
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
,'m'));
                if (!match) return '';
                try { return JSON.parse(match[1]); } catch (_) { return match[1].replace(/^["']|["']$/g, ''); }
              };
              const appUrl = readValue(urlResult, urlKey);
              const appName = readValue(nameResult, nameKey);
              if (typeof appUrl === 'string' && /^https:\\/\\//i.test(appUrl)) {
                appById.set(bot.id, { app: true, appUrl, appName: String(appName || 'Mini App') });
              }
            } catch (_) {}
          }));
        }
      }
      const bots = ownedRows.map(bot => {
        const live = liveById.get(bot.id);
        const app = appById.get(bot.id) || { app: false, appUrl: '', appName: '' };
        return {
          id: bot.id,
          name: live ? getBotName(live) : String(bot.name || 'Telegram bot'),
          username: live ? String(live.username || '') : String(bot.username || ''),
          on: live ? isRunning(live) : false,
          ...app,
          cmd: [], env: [], code: '', desc: ''
        };
      });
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

    // TBC inventory is the source of truth. A numeric ID in create_bot's
    // response is not enough: deleted, paused, or not-yet-imported bots must
    // never be reported as successfully registered or written to ownership.
    let confirmedBot = null;
    let inventoryError = false;
    for (let attempt = 0; attempt < 4 && !confirmedBot; attempt++) {
      try {
        const inventory = await mcp.callTool('list_bots', {});
        const matches = extractBots(inventory).filter(bot =>
          String(bot.username || '').replace(/^@/, '').toLowerCase() === telegramUsername
        );
        // If an older copy is in TBC's Recycle Bin and the same token is
        // imported again, prefer the active record over the stale deleted one.
        const activeMatches = matches.filter(bot => {
          const status = String(bot.status || bot.state || '').toLowerCase();
          return !/deleted|recycle|trash|permanent/.test(status);
        });
        const match = activeMatches.find(isRunning) || activeMatches[0] || null;
        if (match) confirmedBot = match;
      } catch (_) {
        inventoryError = true;
      }
      if (!confirmedBot && attempt < 3) await new Promise(resolve => setTimeout(resolve, 1000));
    }
    const botid = confirmedBot ? getBotId(confirmedBot) : '';
    if (!/^\d{3,}$/.test(botid)) {
      return send(res, 502, { error: inventoryError
        ? 'TBC inventory could not be verified. The bot was not added to your BotCreator account.'
        : 'TBC received the request, but the bot is not present in the selected hosting account. No ownership was saved.' });
    }
    const tbcStatus = String(confirmedBot.status || confirmedBot.state || '').toLowerCase();
    if (/deleted|recycle|paused|stopped|stop|suspend/.test(tbcStatus) || !isRunning(confirmedBot)) {
      return send(res, 409, { error: /deleted|recycle/.test(tbcStatus)
        ? 'TBC has this bot in its Recycle Bin. Restore it in TBC first; BotCreator has not confirmed an active registration.'
        : 'TBC lists this bot as paused or stopped. Start it in TBC first; BotCreator has not confirmed an active registration.' });
    }
    try {
      await ownershipRequest('POST', session.email, {
        email: session.email,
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
