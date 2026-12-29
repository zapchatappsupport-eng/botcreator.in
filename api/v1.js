// BotCreator developer API and payment emails
const crypto=require('crypto'),nodemailer=require('nodemailer');
const {createSession,requireSession}=require('./_auth');
const SITE='https://www.botcreator.in', PORTAL='https://botcreator-portal.jyotirmoydas020.workers.dev', ADMIN='jyotirmoydas020@gmail.com';

module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');
  res.setHeader('Access-Control-Allow-Methods','GET, POST, DELETE, OPTIONS');
  if(req.method==='OPTIONS')return res.status(204).end();
  const route=String(req.query.r||'');
  try{
    if(route==='notify'){
      const s=requireSession(req,res);if(!s)return;
      if(s.email!==ADMIN)return res.status(403).json({error:'Admin only'});
      const r=await fetch(PORTAL+'/p/admin',{headers:{Authorization:req.headers.authorization}});
      const o=(await r.json()).orders.find(x=>x.id===(req.body||{}).id);
      if(!o||o.status!=='approved')return res.status(400).json({error:'Order is not approved'});
      const mail=nodemailer.createTransport({service:'gmail',auth:{user:process.env.GMAIL_USER,pass:process.env.GMAIL_APP_PASSWORD}});
      await mail.sendMail({from:`BotCreator <${process.env.GMAIL_USER}>`,to:o.email,subject:'Your BotCreator API key is ready',text:'Your payment is confirmed. Log in at https://api.botcreator.in and tap Reveal key.'});
      return res.json({ok:true});
    }
    const key=String(req.headers.authorization||'').replace(/^Bearer /,'');
    if(!/^bc_live_[a-f0-9]{48}$/.test(key))return res.status(401).json({error:'Invalid API key'});
    const c=await fetch(PORTAL+'/p/check',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({hash:crypto.createHash('sha256').update(key).digest('hex')})});
    if(!c.ok)return res.status(401).json({error:'Invalid API key'});
    const session=createSession((await c.json()).email);
    const call=(path,method,body,token=session)=>fetch(SITE+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:body?JSON.stringify(body):undefined});
    const pass=async r=>res.status(r.status).json(await r.json().catch(()=>({error:'Upstream error'})));
    if(route==='bots'&&['GET','POST'].includes(req.method))return pass(await call('/api/bots',req.method,req.method==='POST'?req.body:undefined));
    if(route==='miniapp'){const q=req.method==='GET'?'?bot='+encodeURIComponent(req.query.bot||''):'';return pass(await call('/api/miniapp'+q,req.method,req.method==='GET'?undefined:req.body))}
    if(route==='tools'||route==='tool'){
      const k=await (await call('/api/mcp-key','GET')).json();
      const params=route==='tool'?{name:(req.body||{}).name,arguments:(req.body||{}).arguments||{}}:undefined;
      const d=await (await call('/api/mcp','POST',{jsonrpc:'2.0',id:1,method:route==='tool'?'tools/call':'tools/list',params},k.apiKey)).json();
      if(d.error)return res.status(400).json({error:d.error.message||d.error});
      return res.json(route==='tool'?d.result.structuredContent??d.result:d.result);
    }
    res.status(404).json({error:'Unknown endpoint'});
  }catch(e){res.status(500).json({error:'Server error'})}
};
