const {requireSession}=require('./_auth');
const BASE='https://integrate.api.nvidia.com/v1/';

// Temporary, preview only: input format of a few TBC MCP tools. Remove before merge.
async function tbcSchema(res){
  const key=process.env.TBC_API_KEY;
  if(!key)return res.status(500).json({error:'TBC_API_KEY missing in preview'});
  let sid='';
  async function rpc(method,params,id){
    const headers={Authorization:'Bearer '+key,'Content-Type':'application/json',Accept:'application/json, text/event-stream'};
    if(sid)headers['Mcp-Session-Id']=sid;
    const r=await fetch('https://api.telebotcreator.com/v2/mcp/build',{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
    sid=r.headers.get('mcp-session-id')||sid;
    const raw=await r.text();
    if(!raw)return null;
    const data=raw.split(/\r?\n/).filter(l=>l.startsWith('data:')).pop();
    return JSON.parse(data?data.slice(5):raw).result;
  }
  await rpc('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'BotCreator-Schema',version:'1.0.0'}},1);
  await rpc('notifications/initialized');
  const list=await rpc('tools/list',{},2);
  res.json({names:list.tools.map(t=>t.name),tools:list.tools.filter(t=>/broadcast|test_command|save_command|user/i.test(t.name))});
}

module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  try{
    if(process.env.VERCEL_ENV==='preview'&&req.query.schema)return await tbcSchema(res);
    if(!requireSession(req,res))return;
    const key=process.env.NVIDIA_API_KEY;
    if(!key)return res.status(503).json({error:{message:'NVIDIA_API_KEY is not set in Vercel.'}});
    const chat=req.method==='POST';
    const body=req.body||{};
    const r=await fetch(BASE+(chat?'chat/completions':'models'),{
      method:chat?'POST':'GET',
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:chat?JSON.stringify({model:body.model,messages:body.messages,stream:true,max_tokens:2048}):undefined
    });
    res.status(r.status);
    res.setHeader('Content-Type',r.headers.get('content-type')||'application/json');
    for await(const chunk of r.body)res.write(chunk);
    res.end();
  }catch(e){
    if(!res.headersSent)res.status(500).json({error:{message:'AI request failed.'}});
    else res.end();
  }
};
