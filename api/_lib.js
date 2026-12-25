const crypto=require('crypto');
exports.sign=v=>crypto.createHmac('sha256',process.env.OTP_SECRET).update(v).digest('hex');
exports.start=(req,res)=>{
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  if(req.method==='OPTIONS'){res.status(204).end();return false}
  if(req.method!=='POST'){res.status(405).json({error:'POST only'});return false}
  if(!process.env.OTP_SECRET){res.status(500).json({error:'OTP_SECRET is not set'});return false}
  return true;
};
