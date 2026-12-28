// OAuth login for the BotCreator MCP server
const crypto=require('crypto');
const HOSTS=['api.botcreator.in','www.botcreator.in','botcreator.in'];
const UP='https://www.botcreator.in/api/mcp';
const secret=()=>{if(!process.env.OTP_SECRET)throw new Error('OTP_SECRET is not set');return crypto.createHash('sha256').update('oauth:'+process.env.OTP_SECRET).digest()};
const seal=o=>{const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',secret(),iv),d=Buffer.concat([c.update(JSON.stringify(o)),c.final()]);return Buffer.concat([iv,c.getAuthTag(),d]).toString('base64url')};
const open=s=>{try{const b=Buffer.from(s,'base64url'),c=crypto.createDecipheriv('aes-256-gcm',secret(),b.subarray(0,12));c.setAuthTag(b.subarray(12,28));return JSON.parse(Buffer.concat([c.update(b.subarray(28)),c.final()]))}catch(e){return null}};
const okRedirect=r=>{try{const u=new URL(r);return !['javascript:','data:','file:'].includes(u.protocol)&&(u.protocol!=='http:'||['localhost','127.0.0.1'].includes(u.hostname))}catch(e){return false}};
const esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const body=req=>typeof req.body==='string'?Object.fromEntries(new URLSearchParams(req.body)):(req.body||{});

function page(res,q,err){
  const host=new URL(q.redirect_uri).host||q.redirect_uri.split(':')[0];
  const hidden=['redirect_uri','state','code_challenge','code_challenge_method','client_id','response_type'].map(k=>`<input type="hidden" name="${k}" value="${esc(q[k]||'')}">`).join('');
  res.setHeader('Content-Type','text/html;charset=utf-8');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect BotCreator</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;font-family:system-ui;color:#2a160c;background:linear-gradient(160deg,#fff 35%,#f3d5c1,#d08250)}form{width:100%;max-width:380px;background:#fff;border-radius:22px;padding:26px;box-shadow:0 24px 50px -26px #7a3a12;animation:u .45s cubic-bezier(.2,.8,.2,1)}@keyframes u{from{opacity:0;transform:translateY(18px)}}h1{font-size:22px;margin:0 0 6px}p{font-size:14px;color:#86665a}input[type=password]{width:100%;padding:15px;border-radius:12px;border:1.5px solid #e5c3ad;font-size:15px}button{width:100%;margin-top:14px;padding:15px;border:0;border-radius:12px;color:#fff;font:700 15px system-ui;background:linear-gradient(135deg,#d98a55,#a9531f)}em{display:block;color:#c8323c;font-style:normal;font-size:13px;margin-top:8px}</style><form method="post" action="/authorize"><h1>Connect BotCreator</h1><p>Allow <b>${esc(host)}</b> to manage your bots. Only continue if you started this.</p><input type="password" name="api_key" placeholder="Your API key" required autocomplete="off">${err?`<em>${esc(err)}</em>`:''}${hidden}<button>Connect</button><p>Find your key in BotCreator: Profile, API, Show key.</p></form>`);
}

module.exports=async(req,res)=>{
  const host=req.headers['x-forwarded-host']||req.headers.host;
  const origin='https://'+(HOSTS.includes(host)?host:'www.botcreator.in');
  const r=String(req.query.r||'');
  const json=(d,s=200)=>res.status(s).json(d);
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Methods','GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id');
  res.setHeader('Access-Control-Expose-Headers','WWW-Authenticate, Mcp-Session-Id');
  try{
    if(req.method==='OPTIONS')return res.status(204).end();
    if(r==='resource')return json({resource:origin+'/mcp',authorization_servers:[origin],bearer_methods_supported:['header']});
    if(r==='server')return json({issuer:origin,authorization_endpoint:origin+'/authorize',token_endpoint:origin+'/token',registration_endpoint:origin+'/register',response_types_supported:['code'],grant_types_supported:['authorization_code'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none']});
    if(r==='register'){
      const b=body(req);
      if(!Array.isArray(b.redirect_uris)||!b.redirect_uris.length||!b.redirect_uris.every(okRedirect))return json({error:'invalid_redirect_uri'},400);
      return json({client_id:'bc-'+crypto.randomBytes(16).toString('hex'),redirect_uris:b.redirect_uris,client_name:b.client_name,token_endpoint_auth_method:'none',grant_types:['authorization_code'],response_types:['code']},201);
    }
    if(r==='authorize'){
      const q=req.method==='POST'?body(req):req.query;
      if(!okRedirect(q.redirect_uri)||!q.code_challenge||q.code_challenge_method!=='S256')return json({error:'invalid_request'},400);
      if(req.method!=='POST')return page(res,q);
      const key=String(q.api_key||'').trim();
      const t=key.startsWith('bc_mcp_')&&await fetch(UP,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})});
      if(!t||!t.ok)return page(res,q,t&&t.status!==401&&t.status!==403?'Server not reachable. Try again later.':'That API key is not valid.');
      const to=new URL(q.redirect_uri);
      to.searchParams.set('code',seal({key,c:q.code_challenge,u:q.redirect_uri,e:Date.now()+90000}));
      if(q.state)to.searchParams.set('state',q.state);
      res.writeHead(302,{Location:to.toString()});return res.end();
    }
    if(r==='token'){
      const q=body(req),d=open(String(q.code||''));
      const hash=crypto.createHash('sha256').update(String(q.code_verifier||'')).digest('base64url');
      if(!d||d.e<Date.now()||d.u!==q.redirect_uri||d.c!==hash)return json({error:'invalid_grant'},400);
      return json({access_token:d.key,token_type:'Bearer',expires_in:31536000});
    }
    if(r==='mcp'){
      const challenge=`Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`;
      if(!req.headers.authorization){res.setHeader('WWW-Authenticate',challenge);return json({error:'unauthorized'},401)}
      const h={};for(const k of ['authorization','content-type','accept','mcp-protocol-version','mcp-session-id'])if(req.headers[k])h[k]=req.headers[k];
      const t=await fetch(UP,{method:req.method,headers:h,body:req.method==='POST'?(typeof req.body==='string'?req.body:JSON.stringify(req.body)):undefined});
      for(const k of ['content-type','mcp-session-id'])if(t.headers.get(k))res.setHeader(k,t.headers.get(k));
      if(t.status===401)res.setHeader('WWW-Authenticate',challenge);
      res.status(t.status);return res.end(Buffer.from(await t.arrayBuffer()));
    }
    json({error:'not_found'},404);
  }catch(e){json({error:'server_error'},500)}
};
