export const config={matcher:['/','/p/:path*','/v1/:path*','/api/:path*','/mcp']};

const TITLE='BotCreator - Create Telegram Bots & Mini Apps';
const DESC='BotCreator lets you create, host and manage Telegram bots and Mini Apps from your phone, with templates and an AI assistant.';
const HOME='https://www.botcreator.in/';
const SEO=`<title>${TITLE}</title>
<meta name="description" content="${DESC}">
<link rel="canonical" href="${HOME}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="BotCreator">
<meta property="og:title" content="${TITLE}">
<meta property="og:description" content="${DESC}">
<meta property="og:url" content="${HOME}">
<meta name="twitter:card" content="summary">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebApplication","name":"BotCreator","url":"${HOME}","applicationCategory":"DeveloperApplication","operatingSystem":"Web"}</script>
<script src="/seo.js" defer></script>
`;

// Adds SEO tags to the home page. Any error falls back to the normal static page.
async function home(req){
  try{
    const r=await fetch(new URL('/index.html',req.url),{headers:{cookie:req.headers.get('cookie')||''}});
    if(!r.ok)return;
    let html=await r.text();
    if(!html.includes('</head>'))return;
    html=html.replace(/<title>[\s\S]*?<\/title>/i,'')
      .replace(/<meta\s+name=["']description["'][^>]*>/i,'')
      .replace(/<link\s+rel=["']canonical["'][^>]*>/i,'')
      .replace('</head>',()=>SEO+'</head>');
    return new Response(html,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'public, max-age=0, must-revalidate'}});
  }catch(e){}
}

export default async function middleware(req){
  const url=new URL(req.url), host=req.headers.get('host'), P='https://botcreator-portal.jyotirmoydas020.workers.dev';
  const to=u=>new Response(null,{headers:{'x-middleware-rewrite':u}});
  if(host==='payments.botcreator.in'&&url.pathname==='/')return to(P+'/ad');
  if(host==='api.botcreator.in'){
    if(url.pathname==='/')return to(P+'/portal');
    if(url.pathname.startsWith('/p/'))return to(P+url.pathname);
    if(url.pathname.startsWith('/v1/'))return to(new URL('/api/v1?r='+encodeURIComponent(url.pathname.slice(4))+(url.search?'&'+url.search.slice(1):''),url).toString());
  }
  const h=req.headers.get('authorization')||'';
  if(!h.startsWith('Bearer ')){
    if(url.pathname==='/'&&req.method==='GET')return home(req);
    return;
  }
  const t=h.slice(7), part=t.startsWith('bc_mcp_')?t.slice(7).split('.')[0]:t.split('.')[0];
  try{
    const email=atob(part.replace(/-/g,'+').replace(/_/g,'/'));
    const r=await fetch('https://botcreator-admin.jyotirmoydas020.workers.dev/blocked?email='+encodeURIComponent(email));
    if((await r.json()).blocked)return new Response(JSON.stringify({error:'Your account is blocked.'}),{status:403,headers:{'Content-Type':'application/json'}});
  }catch(e){}
}
