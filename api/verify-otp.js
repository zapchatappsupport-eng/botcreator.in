const {sign,start}=require('./_lib');
const {createSession}=require('./_auth');
const tries=new Map();
module.exports=(req,res)=>{
  if(!start(req,res))return;
  const {email='',code='',token=''}=req.body||{};
  const normalized=String(email).trim().toLowerCase();
  const [exp,mac='']=String(token).split('.');
  const n=(tries.get(mac)||0)+1;tries.set(mac,n);
  if(n>5)return res.status(429).json({error:'Too many tries. Resend the code.'});
  if(!(Date.now()<Number(exp)))return res.status(400).json({error:'Code expired. Resend it.'});
  if(sign(normalized+'|'+String(code)+'|'+exp)!==mac)return res.status(400).json({error:'Wrong code. Please try again.'});
  res.json({session:createSession(normalized)});
};
