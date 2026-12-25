const crypto=require('crypto'),nodemailer=require('nodemailer'),{sign,start}=require('./_lib'),template=require('./_mail');
const last=new Map();
module.exports=async(req,res)=>{
  if(!start(req,res))return;
  const email=String(req.body?.email||'').trim().toLowerCase();
  if(!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email))return res.status(400).json({error:'Invalid email'});
  if(Date.now()-(last.get(email)||0)<30000)return res.status(429).json({error:'Wait 30 seconds, then try again.'});
  last.set(email,Date.now());
  const code=String(crypto.randomInt(100000,1000000)),exp=Date.now()+10*60000;
  try{
    const mail=nodemailer.createTransport({service:'gmail',auth:{user:process.env.GMAIL_USER,pass:process.env.GMAIL_APP_PASSWORD}});
    await mail.sendMail({from:`BotCreator <${process.env.GMAIL_USER}>`,to:email,...template(req.body.purpose,code)});
  }catch(e){last.delete(email);return res.status(502).json({error:'Email could not be sent.'})}
  res.json({token:`${exp}.${sign(`${email}|${code}|${exp}`)}`});
};
