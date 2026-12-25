const { requireSession } = require('./_auth');

function send(res, status, data) {
  return res.status(status).json(data);
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin',
    req.headers.origin === 'https://www.botcreator.in' ||
    req.headers.origin === 'https://botcreator.in'
      ? req.headers.origin : 'https://botcreator.in');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') {
    return send(res, 405, { error: 'Method not allowed.' });
  }

  let session;
  try {
    session = requireSession(req, res);
  } catch (_) {
    return send(res, 500, { error: 'Login security is not configured.' });
  }
  if (!session) return;

  // The account database/profile API is not enabled yet. Return only safe,
  // session-derived defaults so the Bots dashboard can load without a missing
  // /api/me route. Do not imply that profile settings are persisted.
  const email = String(session.email || '').trim().toLowerCase();
  const name = email ? email.split('@')[0] : 'User';

  return send(res, 200, {
    email,
    name,
    username: '',
    public: false,
    twoFactor: false,
    photo: '',
    keyMasked: '',
    templates: []
  });
};
