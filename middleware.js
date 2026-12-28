export const config={matcher:['/api/:path*','/mcp']};
export default async function middleware(req){
  const h=req.headers.get('authorization')||'';
  if(!h.startsWith('Bearer '))return;
  const t=h.slice(7), part=t.startsWith('bc_mcp_')?t.slice(7).split('.')[0]:t.split('.')[0];
  try{
    const email=atob(part.replace(/-/g,'+').replace(/_/g,'/'));
    const r=await fetch('https://botcreator-admin.jyotirmoydas020.workers.dev/blocked?email='+encodeURIComponent(email));
    if((await r.json()).blocked)return new Response(JSON.stringify({error:'Your account is blocked.'}),{status:403,headers:{'Content-Type':'application/json'}});
  }catch(e){}
}
