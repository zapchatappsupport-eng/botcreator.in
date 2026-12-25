const crypto=require('crypto');
function sign(value){
  const secret=process.env.OTP_SECRET;
  if(!secret)throw new Error('OTP_SECRET is not configured');
  return crypto.createHmac('sha256',secret).update(value).digest('hex');
}
function createSession(email){
  const normalized=String(email||'').trim().toLowerCase();
  if(!normalized)throw new Error('Email is required');
  const expires=Date.now()+30*24*60*60*1000;
  const payload=Buffer.from(normalized).toString('base64url');
  const value=payload+'.'+expires;
  return value+'.'+sign('session|'+value);
}
function verifySession(value){
  const parts=String(value||'').split('.');
  if(parts.length!==3)return null;
  const [payload,expires,mac]=parts;
  if(!/^\d+$/.test(expires)||Date.now()>=Number(expires))return null;
  const valueToSign='session|'+payload+'.'+expires;
  const expected=sign(valueToSign);
  const a=Buffer.from(mac),b=Buffer.from(expected);
  if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return null;
  try{
    const email=Buffer.from(payload,'base64url').toString('utf8').trim().toLowerCase();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return null;
    return {email,expires:Number(expires)};
  }catch(_){return null}
}
function requireSession(req,res){
  const header=String(req.headers.authorization||'');
  const token=header.startsWith('Bearer ')?header.slice(7):'';
  const session=verifySession(token);
  if(!session){res.status(401).json({error:'Session expired. Please log in again.'});return null}
  return session;
}
module.exports={createSession,verifySession,requireSession};
