const { requireSession } = require('../../_auth');
const { put } = require('@vercel/blob');
const { unzipSync } = require('fflate');
const { randomBytes } = require('crypto');

const MCP_URL = 'https://api.telebotcreator.com/v2/mcp/build';
const MAX_UPLOAD = 4 * 1024 * 1024;
const MAX_EXPANDED = 40 * 1024 * 1024;
const MAX_FILES = 250;

function cors(req, res) {
  const origin = String(req.headers.origin || '');
  const allowed = ['https://botcreator.in', 'https://www.botcreator.in'];
  res.setHeader('Access-Control-Allow-Origin', allowed.includes(origin) ? origin : allowed[0]);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
}
function send(res, status, data) { return res.status(status).json(data); }
function readMcp(response) {
  return response.text().then(raw => {
    if (!raw) return null;
    if (String(response.headers.get('content-type') || '').includes('text/event-stream')) {
      const lines = raw.split(/\r?\n/).filter(x => x.startsWith('data:')).map(x => x.slice(5).trim());
      for (let i = lines.length - 1; i >= 0; i--) {
        try { return JSON.parse(lines[i]); } catch (_) {}
      }
      throw new Error('Unreadable TBC response');
    }
    return JSON.parse(raw);
  });
}
function makeMcp(key) {
  let sid = '', version = '', seq = 0;
  async function request(method, params, notification) {
    const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
    if (sid) headers['Mcp-Session-Id'] = sid;
    if (version) headers['MCP-Protocol-Version'] = version;
    const payload = { jsonrpc: '2.0', method };
    if (!notification) payload.id = ++seq;
    if (params !== undefined) payload.params = params;
    const response = await fetch(MCP_URL, { method: 'POST', headers, body: JSON.stringify(payload) });
    if (response.headers.get('mcp-session-id')) sid = response.headers.get('mcp-session-id');
    if (notification && response.ok) return null;
    const data = await readMcp(response);
    if (!response.ok || (data && data.error)) throw new Error('TBC request failed');
    return data && data.result;
  }
  return {
    init: async function() {
      const result = await request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'BotCreator-MiniApps', version: '1.0.0' } }, false);
      if (!result) throw new Error('TBC initialization failed');
      version = result.protocolVersion || '2025-03-26';
      await request('notifications/initialized', undefined, true);
    },
    call: async function(name, args) { return request('tools/call', { name, arguments: args || {} }, false); }
  };
}
function unwrap(result) {
  if (!result) return null;
  if (result.isError) throw new Error('TBC operation failed');
  if (result.structuredContent !== undefined) return result.structuredContent;
  const item = Array.isArray(result.content) ? result.content.find(x => x && x.type === 'text' && x.text) : null;
  if (!item) return result;
  try { return JSON.parse(item.text); } catch (_) { return item.text; }
}
async function readUpload(req) {
  const type = String(req.headers['content-type'] || '');
  const match = type.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!type.toLowerCase().startsWith('multipart/form-data') || !match) throw new Error('Choose an HTML or ZIP file.');
  const boundary = Buffer.from('--' + (match[1] || match[2]));
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_UPLOAD + 128 * 1024) throw new Error('File is larger than 10 MB.');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks);
  const fields = {};
  let file = null;
  let pos = 0;
  while (pos < raw.length) {
    const start = raw.indexOf(boundary, pos);
    if (start < 0) break;
    let headStart = start + boundary.length;
    if (raw.subarray(headStart, headStart + 2).toString() === '--') break;
    if (raw.subarray(headStart, headStart + 2).toString() === '\r\n') headStart += 2;
    const headEnd = raw.indexOf(Buffer.from('\r\n\r\n'), headStart);
    if (headEnd < 0) break;
    const next = raw.indexOf(boundary, headEnd + 4);
    if (next < 0) break;
    let dataEnd = next;
    if (raw.subarray(dataEnd - 2, dataEnd).toString() === '\r\n') dataEnd -= 2;
    const headers = raw.subarray(headStart, headEnd).toString('utf8');
    const disposition = headers.match(/content-disposition:\s*form-data;([^\r\n]+)/i);
    const name = disposition && disposition[1].match(/name="([^"]+)"/i);
    const filename = disposition && disposition[1].match(/filename="([^"]*)"/i);
    const data = raw.subarray(headEnd + 4, dataEnd);
    if (name) {
      if (filename) file = { name: filename[1], data: Buffer.from(data), contentType: (headers.match(/content-type:\s*([^\r\n]+)/i) || [])[1] || '' };
      else fields[name[1]] = data.toString('utf8');
    }
    pos = next;
  }
  if (!file || !file.data.length) throw new Error('Upload an HTML or ZIP file first.');
  if (file.data.length > MAX_UPLOAD) throw new Error('File is larger than 10 MB.');
  return { file, fields };
}
function safePath(path) {
  const p = String(path || '').replace(/\\/g, '/');
  if (!p || p.startsWith('/') || /^[A-Za-z]:/.test(p)) return false;
  return p.split('/').every(part => part && part !== '.' && part !== '..');
}
function mime(path) {
  const ext = String(path).split('.').pop().toLowerCase();
  return ({ html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
    js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json',
    svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
    gif: 'image/gif', ico: 'image/x-icon', txt: 'text/plain; charset=utf-8', woff: 'font/woff',
    woff2: 'font/woff2', ttf: 'font/ttf', mp4: 'video/mp4', mp3: 'audio/mpeg', pdf: 'application/pdf' })[ext] || 'application/octet-stream';
}
function zipFiles(file) {
  const archive = unzipSync(new Uint8Array(file.data));
  const entries = Object.keys(archive).filter(name => !name.endsWith('/') && safePath(name));
  if (!entries.length || entries.length > MAX_FILES) throw new Error('ZIP must contain between 1 and 250 safe files.');
  let total = 0;
  for (const name of entries) total += archive[name].length;
  if (total > MAX_EXPANDED) throw new Error('Expanded ZIP is larger than 40 MB.');
  const indexes = entries.filter(name => /(^|\/)index\.html?$/i.test(name)).sort((a,b) => a.length-b.length);
  if (!indexes.length) throw new Error('ZIP must contain an index.html file.');
  const index = indexes[0];
  const base = index.slice(0, index.lastIndexOf('/') + 1);
  const selected = entries.filter(name => name.startsWith(base)).map(name => ({ path: name.slice(base.length), data: Buffer.from(archive[name]) }))
    .filter(x => safePath(x.path));
  if (!selected.some(x => /^index\.html?$/i.test(x.path))) throw new Error('ZIP index.html could not be found.');
  return selected;
}

module.exports = async function handler(req, res) {
  cors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed.' });

  let user;
  try { user = requireSession(req, res); } catch (_) { return send(res, 500, { error: 'Login security is not configured.' }); }
  if (!user) return;

  const botid = String(req.query.id || '').trim();
  if (!/^\d{3,}$/.test(botid)) return send(res, 400, { error: 'Invalid bot ID.' });
  if (!process.env.TBC_API_KEY || !process.env.BOT_OWNERSHIP_API_URL || !process.env.BOT_OWNERSHIP_API_SECRET ||
      !process.env.BLOB_READ_WRITE_TOKEN) return send(res, 500, { error: 'Mini App service is not configured.' });

  let upload;
  try { upload = await readUpload(req); }
  catch (e) { return send(res, 400, { error: e.message || 'Could not read the uploaded file.' }); }

  const appName = String(upload.fields.name || '').trim();
  if (!appName || appName.length > 40) return send(res, 400, { error: 'Enter an app name up to 40 characters.' });
  const extension = upload.file.name.toLowerCase().split('.').pop();
  if (!['html','htm','zip'].includes(extension)) return send(res, 400, { error: 'Choose an HTML or ZIP file.' });

  let stage = 'ownership verification';
  try {
    const ownerUrl = new URL(process.env.BOT_OWNERSHIP_API_URL);
    ownerUrl.searchParams.set('email', String(user.email || '').toLowerCase());
    const ownerResponse = await fetch(ownerUrl.toString(), { headers: { 'x-botcreator-secret': process.env.BOT_OWNERSHIP_API_SECRET } });
    const ownerData = await ownerResponse.json().catch(() => ({}));
    if (!ownerResponse.ok) return send(res, 503, { error: 'Could not verify bot ownership.' });
    const owned = (Array.isArray(ownerData.bots) ? ownerData.bots : []).some(row => String(row.id || row.tbc_bot_id || '') === botid);
    if (!owned) return send(res, 404, { error: 'This bot is not owned by your account.' });

    stage = 'file storage';
    // One stable Blob path per bot: re-uploads replace the existing Mini App instead of creating new URLs.
    const appId = 'bot-' + botid;
    let files;
    if (extension === 'zip') files = zipFiles(upload.file);
    else files = [{ path: 'index.html', data: upload.file.data }];
    let appUrl = '';
    for (const item of files) {
      const result = await put('mini-apps/' + appId + '/' + item.path, item.data, {
        access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: mime(item.path),
        token: process.env.BLOB_READ_WRITE_TOKEN
      });
      if (/^index\.html?$/i.test(item.path)) appUrl = result.url;
    }
    if (!/^https:\/\//i.test(appUrl)) throw new Error('Mini App URL was not created.');

    stage = 'Telebot Creator connection';
    const mcp = makeMcp(process.env.TBC_API_KEY);
    await mcp.init();
    // Telegram command names must use lowercase letters, digits and underscores only.
    // Keep the trigger stable, valid and unique per bot (no hyphen from the Blob path).
    const command = 'miniappsetup' + botid;
    const verifyKey = 'mini_app_menu_verify_' + botid;
    const code = 'menu_button = {"type":"web_app","text":"Open","web_app":{"url":' + JSON.stringify(appUrl) + '}}\n' +
      // Set both the bot-wide default and the current Telegram chat. A per-chat
      // menu-button override takes precedence over the global default.
      'global_set = bot.setChatMenuButton(menu_button=menu_button)\n' +
      'chat_set = bot.setChatMenuButton(chat_id=u, menu_button=menu_button)\n' +
      'global_readback = str(bot.getChatMenuButton())\n' +
      'chat_readback = str(bot.getChatMenuButton(chat_id=u))\n' +
      'if "web_app" not in global_readback or "Open" not in global_readback or ' + JSON.stringify(appUrl) + ' not in global_readback:\n' +
      '    raise ValueError("Telegram did not confirm the global Mini App menu button.")\n' +
      'if "web_app" not in chat_readback or "Open" not in chat_readback or ' + JSON.stringify(appUrl) + ' not in chat_readback:\\n' +
      '    raise ValueError("Telegram did not confirm the current chat Mini App menu button.")\\n' +
      'Bot.saveData(' + JSON.stringify(verifyKey) + ', ' + JSON.stringify(appUrl) + ')';
    // Check the command inventory and read the exact command before writing.
    stage = 'Telebot Creator command inventory';
    const listed = unwrap(await mcp.call('list_commands', { botid }));
    const listedText = JSON.stringify(listed || {});
    if (listedText.includes(command)) throw new Error('Temporary setup command already exists.');
    // The generated name is unique and was checked against the full command inventory above.
    // TBC test_command expects the Telegram message text, including the leading slash.
    stage = 'Telebot Creator TPY validation';
    unwrap(await mcp.call('validate_tpy', { code }));
    stage = 'Telebot Creator command save';
    unwrap(await mcp.call('save_command', { botid, command, code, admin_only: false }));
    try {
      stage = 'Telebot Creator webhook activation';
      const botInfo = unwrap(await mcp.call('get_bot', { botid }));
      const botState = String(botInfo && (botInfo.status || botInfo.state) || '').toLowerCase();
      const stopped = botInfo && (botInfo.running === false || botInfo.is_running === false || botState === 'stopped' || botState === 'inactive');
      if (stopped) unwrap(await mcp.call('start_bot', { botid }));
      stage = 'Telegram menu-button activation and verification';
      // test_command routes a synthetic update through the same webhook used by Telegram.
      const tested = unwrap(await mcp.call('test_command', { botid, command: '/' + command }));
      const testText = JSON.stringify(tested || {});
      if (/\\bDID NOT RUN\\b|\\bruntime error(?=[\\s:])|\\bsyntaxerror\\b|\\btraceback\\b/i.test(testText) || !/No runtime errors were recorded/i.test(testText)) throw new Error('TBC webhook execution failed.');
      // Require independent proof written only after both exact Telegram read-backs.
      stage = 'Telegram menu-button proof read-back';
      const proof = unwrap(await mcp.call('get_bot_data', { botid, name: verifyKey }));
      const proofText = JSON.stringify(proof || {});
      if (!proofText.includes(appUrl)) throw new Error('Telegram menu-button proof was not saved; setup did not complete the verified path.');
    } finally {
      try { await mcp.call('delete_command', { botid, command }); } catch (_) {}
    }
    return send(res, 200, { success: true, appName, activated: true });
  } catch (error) {
    console.error('[mini-app] operation failed at stage:', stage, 'reason:', String(error && error.message || 'unknown').slice(0, 240));
    return send(res, 502, { error: 'Mini App failed during ' + stage + '. No success was reported; please retry.' });
  }
};

module.exports.config = { api: { bodyParser: false } };
