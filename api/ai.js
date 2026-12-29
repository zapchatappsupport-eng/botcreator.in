const {requireSession}=require('./_auth');
const BASE='https://integrate.api.nvidia.com/v1/';

module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  try{
    const session=requireSession(req,res);
    if(!session)return;
    // /api/ai?broadcast=1 (kept here to stay within the function limit)
    if(req.query.broadcast)return await require('./_broadcast')(req,res,session);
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
