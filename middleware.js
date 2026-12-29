export const config={matcher:['/','/p/:path*','/v1/:path*','/api/:path*','/mcp']};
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
  if(!h.startsWith('Bearer '))return;
  const t=h.slice(7), part=t.startsWith('bc_mcp_')?t.slice(7).split('.')[0]:t.split('.')[0];
  try{
    const email=atob(part.replace(/-/g,'+').replace(/_/g,'/'));
    const r=await fetch('https://botcreator-admin.jyotirmoydas020.workers.dev/blocked?email='+encodeURIComponent(email));
    if((await r.json()).blocked)return new Response(JSON.stringify({error:'Your account is blocked.'}),{status:403,headers:{'Content-Type':'application/json'}});
  }catch(e){}
}
