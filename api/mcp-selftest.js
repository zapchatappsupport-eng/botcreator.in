const crypto = require('crypto');

function send(res, status, body) {
  return res.status(status).json(body);
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed.' });

  const supplied = String(req.query && req.query.token || '');
  const expected = crypto.createHmac('sha256', process.env.OTP_SECRET || '')
    .update('botcreator-mcp-selftest-v1').digest('base64url');
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (!process.env.OTP_SECRET || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return send(res, 404, { error: 'Not found.' });
  }

  try {
    const email = 'mcp-smoke-test@invalid.example';
    const payload = Buffer.from(email).toString('base64url');
    const signature = crypto.createHmac('sha256', process.env.OTP_SECRET)
      .update('mcp-key|' + payload).digest('base64url');
    const apiKey = 'bc_mcp_' + payload + '.' + signature;

    async function rpc(method, params, id) {
      const response = await fetch('https://www.botcreator.in/api/mcp', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })
      });
      const data = await response.json().catch(() => ({}));
      return { status: response.status, data };
    }

    const init = await rpc('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'BotCreator-MCP-selftest', version: '1.0.0' }
    }, 1);
    if (init.status !== 200 || init.data.error || init.data.result?.serverInfo?.name !== 'BotCreator MCP') {
      throw new Error('MCP initialize failed.');
    }

    const tools = await rpc('tools/list', {}, 2);
    const names = (tools.data.result?.tools || []).map(x => x.name);
    const required = ['account_action', 'get_account_overview', 'get_bot_stats', 'get_command_stats', 'list_my_bots', 'list_bot_commands', 'export_bot_source', 'create_command'];
    const missing = required.filter(x => !names.includes(x));
    if (tools.status !== 200 || tools.data.error || missing.length) {
      throw new Error('MCP tools/list failed or is missing required tools.');
    }

    const inventory = await rpc('tools/call', { name: 'list_my_bots', arguments: {} }, 3);
    if (inventory.status !== 200 || inventory.data.error || inventory.data.result?.isError) {
      throw new Error('TBC account inventory call failed for the isolated smoke-test identity.');
    }
    const inventoryResult = inventory.data.result?.structuredContent;
    if (!inventoryResult || !Array.isArray(inventoryResult)) {
      throw new Error('MCP inventory response was not structured as an array.');
    }

    const denied = await rpc('tools/call', {
      name: 'get_bot_stats',
      arguments: { bot_id: '80483461' }
    }, 4);
    const deniedMessage = String(denied.data.error?.message || '');
    const ownershipBlocked = denied.status === 200 &&
      denied.data.error?.code === -32000 &&
      deniedMessage.includes('not owned by your BotCreator account');
    if (!ownershipBlocked) throw new Error('Ownership isolation negative test did not reject an unowned bot.');

    const invalid = await fetch('https://www.botcreator.in/api/mcp', {
      method: 'POST',
      headers: { Authorization: 'Bearer bc_mcp_invalid.invalid', 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/list' })
    });
    if (invalid.status !== 401) throw new Error('Invalid API key was not rejected.');

    return send(res, 200, {
      success: true,
      checks: {
        signed_mcp_initialize: true,
        tools_list: true,
        required_tools_present: required.length,
        tbc_connection_and_inventory: true,
        synthetic_account_inventory_count: inventoryResult.length,
        unowned_bot_access_blocked: true,
        invalid_api_key_rejected: true
      },
      note: 'Synthetic identity only. No customer bot was modified and no customer account data was read.'
    });
  } catch (error) {
    return send(res, 502, { success: false, error: String(error && error.message || 'Self-test failed.') });
  }
};
