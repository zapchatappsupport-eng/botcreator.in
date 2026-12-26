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
    if (size > MAX_UPLOAD + 128 * 1024) throw new Error('Upload exceeds the 4 MB limit.');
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
  if (file.data.length > MAX_UPLOAD) throw new Error('Upload exceeds the 4 MB limit.');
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
  // Preserve the archive's directory tree. Moving a nested index.html to the
  // root breaks ../asset references used by many exported websites.
  const indexPath = indexes[0];
  const selected = entries.map(name => ({ path: name, data: Buffer.from(archive[name]) }))
    .filter(x => safePath(x.path));
  if (!selected.some(x => x.path.toLowerCase() === indexPath.toLowerCase())) throw new Error('ZIP index.html could not be found.');
  return { files: selected, indexPath };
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
    let files, indexPath = 'index.html';
    if (extension === 'zip') {
      const unpacked = zipFiles(upload.file);
      files = unpacked.files;
      indexPath = unpacked.indexPath;
    } else files = [{ path: 'index.html', data: upload.file.data }];
    let appUrl = '';
    for (const item of files) {
      const result = await put('mini-apps/' + appId + '/' + item.path, item.data, {
        access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: mime(item.path),
        token: process.env.BLOB_READ_WRITE_TOKEN
      });
      // Confirm every uploaded file is actually publicly served before we
      // publish its URL to Telegram. This catches storage/ACL/path failures.
      const hosted = await fetch(result.url, { method: 'HEAD', redirect: 'follow' });
      if (!hosted.ok) throw new Error('Public hosting check failed for ' + item.path + ' (' + hosted.status + ').');
      if (item.path.toLowerCase() === indexPath.toLowerCase()) appUrl = result.url;
    }
    if (!/^https:\/\//i.test(appUrl)) throw new Error('Mini App index.html was not hosted.');

    stage = 'Telebot Creator connection';
    const mcp = makeMcp(process.env.TBC_API_KEY);
    await mcp.init();
    // Telegram command names must use lowercase letters, digits and underscores only.
    // Keep the trigger stable, valid and unique per bot (no hyphen from the Blob path).
    const command = '/miniappsetup' + botid;
    const verifyKey = 'mini_app_menu_verify_' + botid;
    const nameKey = 'mini_app_menu_name_' + botid;
    const code = 'menu_button = {"type":"web_app","text":"Open","web_app":{"url":' + JSON.stringify(appUrl) + '}}\n' +
      // Set the bot-wide default. This works for every private chat and avoids
      // a per-chat lookup that can fail when Telegram has no chat record yet.
      'global_set = bot.setChatMenuButton(menu_button=menu_button)\n' +
      'global_readback = str(bot.getChatMenuButton())\n' +
      'if "web_app" not in global_readback or "Open" not in global_readback or ' + JSON.stringify(appUrl) + ' not in global_readback:\n' +
      '    raise ValueError("Telegram did not confirm the global Mini App menu button.")\n' +
      'Bot.saveData(' + JSON.stringify(verifyKey) + ', ' + JSON.stringify(appUrl) + ')\n' +
      'Bot.saveData(' + JSON.stringify(nameKey) + ', ' + JSON.stringify(JSON.stringify(appName)) + ')'
    // Keep a persistent, bot-specific setup command in TBC so the owner can
    // inspect the generated TPY source. save_command is an upsert, so re-uploads
    // safely replace this command with the latest Mini App URL.
    stage = 'Telebot Creator TPY validation';
    unwrap(await mcp.call('validate_tpy', { code }));
    stage = 'Telebot Creator command save';
    unwrap(await mcp.call('save_command', { botid, command, code, admin_only: false }));

    // Do not trust save_command's transport response alone. Confirm that TBC
    // can read back the exact command source before attempting to execute it.
    stage = 'Telebot Creator command persistence verification';
    let savedCommand = unwrap(await mcp.call('get_command', { botid, command }));
    let savedCommandText = typeof savedCommand === 'string' ? savedCommand : JSON.stringify(savedCommand || {});
    if (!savedCommandText.includes(appUrl) || !savedCommandText.includes(verifyKey)) {
      // save_command is an upsert; one retry safely repairs a transient missed write.
      unwrap(await mcp.call('save_command', { botid, command, code, admin_only: false }));
      savedCommand = unwrap(await mcp.call('get_command', { botid, command }));
      savedCommandText = typeof savedCommand === 'string' ? savedCommand : JSON.stringify(savedCommand || {});
    }
    if (!savedCommandText.includes(appUrl) || !savedCommandText.includes(verifyKey)) {
      throw new Error('Telebot Creator did not persist the generated setup command.');
    }

    stage = 'Telebot Creator webhook activation';
    const botInfo = unwrap(await mcp.call('get_bot', { botid }));
    const botState = String(botInfo && (botInfo.status || botInfo.state) || '').toLowerCase();
    const stopped = botInfo && (botInfo.running === false || botInfo.is_running === false || botState === 'stopped' || botState === 'inactive');
    if (stopped) unwrap(await mcp.call('start_bot', { botid }));
    stage = 'Telegram menu-button activation and verification';
    // test_command routes a synthetic update through the same webhook used by Telegram.
    const tested = unwrap(await mcp.call('test_command', { botid, command }));
    const testText = JSON.stringify(tested || {});
    if (/\bDID NOT RUN\b|\bruntime error(?=[\s:])|\bsyntaxerror\b|\btraceback\b/i.test(testText) || !/No runtime errors were recorded/i.test(testText)) throw new Error('TBC webhook execution failed.');

    // TBC data reads can briefly lag behind a successful command execution.
    // Poll for the exact proof value; never report success without it.
    stage = 'Telegram menu-button proof read-back';
    let proofText = '';
    for (let attempt = 0; attempt < 6; attempt++) {
      const proof = unwrap(await mcp.call('get_bot_data', { botid, name: verifyKey }));
      proofText = typeof proof === 'string' ? proof : JSON.stringify(proof || {});
      if (proofText.includes(appUrl)) break;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    if (!proofText.includes(appUrl)) throw new Error('Telegram menu-button proof was not saved after repeated read-back checks.');
    return send(res, 200, { success: true, appName, activated: true });
  } catch (error) {
    console.error('[mini-app] operation failed at stage:', stage, 'reason:', String(error && error.message || 'unknown').slice(0, 240));
    return send(res, 502, { error: 'Mini App failed during ' + stage + '. No success was reported; please retry.' });
  }
};

module.exports.config = { api: { bodyParser: false } };
