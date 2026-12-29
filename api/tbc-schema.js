// Temporary, preview only: shows the input format of a few TBC MCP tools.
module.exports = async (req, res) => {
  const key = process.env.TBC_API_KEY;
  if (process.env.VERCEL_ENV !== 'preview') return res.status(404).end();
  if (!key) return res.status(500).json({ error: 'TBC_API_KEY missing in preview' });
  let sid = '';
  async function rpc(method, params, id) {
    const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream' };
    if (sid) headers['Mcp-Session-Id'] = sid;
    const r = await fetch('https://api.telebotcreator.com/v2/mcp/build', {
      method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id, method, params })
    });
    sid = r.headers.get('mcp-session-id') || sid;
    const raw = await r.text();
    if (!raw) return null;
    const data = raw.split(/\r?\n/).filter(l => l.startsWith('data:')).pop();
    return JSON.parse(data ? data.slice(5) : raw).result;
  }
  try {
    await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {},
      clientInfo: { name: 'BotCreator-Schema', version: '1.0.0' } }, 1);
    await rpc('notifications/initialized');
    const list = await rpc('tools/list', {}, 2);
    const wanted = /broadcast|test_command|save_command|user/i;
    res.json({ names: list.tools.map(t => t.name), tools: list.tools.filter(t => wanted.test(t.name)) });
  } catch (e) {
    res.status(502).json({ error: String(e.message).slice(0, 200) });
  }
};
