// api/auth/google.js
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();

  const { access_token } = req.body || {};
  if (!access_token) return res.status(400).json({ error: 'Missing token.' });

  try {
    // Ask Google who this token belongs to
    const r = await fetch(
      'https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=' +
        encodeURIComponent(access_token)
    );
    const info = await r.json();

    // Must be issued for your app, with a verified email
    if (
      !r.ok ||
      info.aud !== process.env.GOOGLE_CLIENT_ID ||
      !info.email ||
      info.email_verified !== 'true'
    ) {
      return res.status(401).json({ error: 'Google sign-in failed.' });
    }

    const session = await createSession(info.email);
    return res.status(200).json({ email: info.email, session });
  } catch (err) {
    return res.status(500).json({ error: 'Server error. Please try again.' });
  }
}

// Not set up yet. Google login stays disabled until this is replaced
// with the same session code your verify-otp.js uses.
async function createSession(email) {
  throw new Error('Google login is not set up yet.');
}
