// BotCreator developer API and payment emails
const crypto=require('crypto'),nodemailer=require('nodemailer');
const {createSession,requireSession}=require('./_auth');
const SITE='https://www.botcreator.in', PORTAL='https://botcreator-portal.jyotirmoydas020.workers.dev', ADMIN='jyotirmoydas020@gmail.com';

const esc=v=>String(v).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
function receipt(o){
  const date=new Date(o.created_at).toLocaleDateString('en-IN',{day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Kolkata'});
  const row=(k,v)=>`<tr><td style="padding:11px 0;border-bottom:1px solid #f0e4dc;color:#8a7266">${k}</td><td style="padding:11px 0;border-bottom:1px solid #f0e4dc;text-align:right;font-weight:600;color:#2a160c">${esc(v)}</td></tr>`;
  return{
    subject:'Payment confirmed: your BotCreator API key is ready',
    text:`Hello,\n\nWe have confirmed your payment of Rs. ${o.amount} (UTR ${o.utr}, ${date}).\n\nTo get your API key, log in at https://api.botcreator.in and tap "Reveal key". The key is shown once, so store it safely.\n\nNever share your key. BotCreator will never ask for it.\n\nTeam BotCreator`,
    html:`<div style="background:#f7f1ed;padding:32px 14px;font-family:Helvetica,Arial,sans-serif"><div style="max-width:520px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #eee0d6">
<div style="background:#a9531f;padding:24px 32px;color:#fff;font-size:19px;font-weight:700">BotCreator</div>
<div style="padding:32px"><h1 style="margin:0 0 12px;font-size:22px;color:#2a160c">Your payment is confirmed</h1>
<p style="margin:0 0 22px;font-size:15px;line-height:1.65;color:#5d483d">Thank you for your purchase. Your lifetime API key is ready to be revealed in your account.</p>
<table width="100%" cellspacing="0" style="font-size:14px;border-collapse:collapse;margin-bottom:26px">${row('Product','Developer API key (lifetime)')}${row('Amount paid','\u20b9'+o.amount)}${row('UTR',o.utr)}${row('Payment date',date)}</table>
<a href="https://api.botcreator.in" style="display:block;text-align:center;background:#a9531f;color:#fff;text-decoration:none;font-weight:700;font-size:15px;padding:15px;border-radius:10px">Reveal my API key</a>
<p style="margin:24px 0 0;font-size:13px;line-height:1.6;color:#8a7266">The key is shown only once. Keep it on your server and never share it. BotCreator will never ask you for it.</p></div>
<div style="padding:18px 32px;background:#fbf6f3;font-size:12px;color:#a08a7e">BotCreator &middot; botcreator.in</div></div></div>`
  };
}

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
      try{
        if(!process.env.GMAIL_USER||!process.env.GMAIL_APP_PASSWORD)throw new Error('Gmail variables are not set');
        const mail=nodemailer.createTransport({service:'gmail',auth:{user:process.env.GMAIL_USER,pass:process.env.GMAIL_APP_PASSWORD}});
        await mail.sendMail({from:`BotCreator <${process.env.GMAIL_USER}>`,to:o.email,...receipt(o)});
      }catch(e){return res.status(502).json({error:'Email failed: '+String(e.message).slice(0,160)})}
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
