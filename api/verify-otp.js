const {sign,start}=require('./_lib');
const tries=new Map();
module.exports=(req,res)=>{
  if(!start(req,res))return;
  const {email='',code='',token=''}=req.body||{},[exp,mac=''] =String(token).split('.');
  const n=(tries.get(mac)||0)+1;tries.set(mac,n);
  if(n>5)return res.status(429).json({error:'Too many tries. Resend the code.'});
  if(!(Date.now()<+exp))return res.status(400).json({error:'Code expired. Resend it.'});
  if(sign(`${email}|${code}|${exp}`)!==mac)return res.status(400).json({error:'Wrong code. Please try again.'});
  const until=Date.now()+30*86400000;
  res.json({session:`${until}.${sign(`session|${email}|${until}`)}`});
};
