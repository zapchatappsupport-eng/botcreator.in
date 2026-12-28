const crypto=require('crypto');
const {requireSession}=require('./_auth');
const fail=(m,s=400)=>Object.assign(new Error(m),{status:s});

async function vc(method,path,body){
  const u=new URL('https://api.vercel.com'+path);
  if(process.env.VERCEL_TEAM_ID)u.searchParams.set('teamId',process.env.VERCEL_TEAM_ID);
  const r=await fetch(u,{method,headers:{Authorization:'Bearer '+process.env.VERCEL_TOKEN,'Content-Type':'application/json'},body:body&&JSON.stringify(body)});
  const d=r.status===204?{}:await r.json().catch(()=>({}));
  if(!r.ok)throw fail(d.error?.message||'Hosting request failed',502);
  return d;
}
async function tg(token,method,body){
  const r=await fetch(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});
  const d=await r.json().catch(()=>({}));
  if(!d.ok)throw fail('Telegram: '+(d.description||'request failed'));
  return d.result;
}
const allowed=f=>typeof f==='string'&&!/(^|\/)\.|\.\.|^\/|^api\/|^(vercel\.json|package\.json|middleware\.[jt]s)$/i.test(f)&&/\.(html?|css|js|mjs|json|txt|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|mp3|mp4|webm|wasm|tgs)$/i.test(f);

const note=(req,body)=>fetch('https://botcreator-admin.jyotirmoydas020.workers.dev/mini',{method:'POST',headers:{Authorization:req.headers.authorization,'Content-Type':'application/json'},body:JSON.stringify(body)}).catch(()=>{});

module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  try{
    if(!requireSession(req,res))return;
    if(!process.env.VERCEL_TOKEN)throw fail('VERCEL_TOKEN is not set in Vercel.',503);
    const b=req.method==='GET'?req.query:(req.body||{});
    const bot=String(b.bot||'');
    if(!/^[A-Za-z0-9_-]{1,40}$/.test(bot))throw fail('Choose a bot.');
    const own=await fetch('https://botcreator-code.jyotirmoydas020.workers.dev/?bot='+bot,{headers:{Authorization:req.headers.authorization}});
    if(!own.ok)throw fail('This bot is not linked to your account.',403);
    const prefix=('bc-app-'+bot+'-').toLowerCase().replace(/_/g,'-');
    const found=(await vc('GET','/v9/projects?limit=20&search='+prefix)).projects.filter(p=>p.name.startsWith(prefix));
    if(req.method==='GET')return res.json({published:found.length>0});
    const token=String(b.token||'').trim();
    if(!/^\d+:[A-Za-z0-9_-]{30,}$/.test(token))throw fail('Enter this bot\'s token.');
    const me=await tg(token,'getMe');
    if(String(me.username).toLowerCase()!==String(b.username||'').toLowerCase())throw fail('This token belongs to another bot.');
    if(req.method==='DELETE'){
      await tg(token,'setChatMenuButton',{menu_button:{type:'commands'}});
      for(const p of found)await vc('DELETE','/v9/projects/'+p.id);
      await note(req,{bot,remove:true});
      return res.json({published:false});
    }
    if(req.method!=='POST')throw fail('Method not allowed',405);
    const files=(Array.isArray(b.files)?b.files:[]).filter(f=>f&&allowed(f.file)).slice(0,200);
    if(!files.some(f=>f.file==='index.html'))throw fail('Your upload needs an index.html file.');
    const name=found[0]?.name||prefix+crypto.randomBytes(8).toString('hex');
    let d=await vc('POST','/v13/deployments?skipAutoDetectionConfirmation=1',{name,project:name,target:'production',projectSettings:{framework:null},files:files.map(f=>({file:f.file,data:String(f.data),encoding:'base64'}))});
    await vc('PATCH','/v9/projects/'+name,{ssoProtection:null});
    for(let i=0;i<20&&d.readyState!=='READY';i++){
      if(d.readyState==='ERROR')throw fail('Publishing failed.',502);
      await new Promise(r=>setTimeout(r,1000));
      d=await vc('GET','/v13/deployments/'+d.id);
    }
    if(d.readyState!=='READY')throw fail('Still building. Press Publish again in a minute.',504);
    await tg(token,'setChatMenuButton',{menu_button:{type:'web_app',text:'Open App',web_app:{url:`https://${name}.vercel.app`}}});
    await note(req,{bot,username:me.username,domain:name+'.vercel.app'});
    res.json({published:true});
  }catch(e){
    res.status(e.status||500).json({error:e.status?e.message:'Server error'});
  }
};
