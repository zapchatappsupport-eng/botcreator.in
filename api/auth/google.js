const {createSession}=require('../_auth');
module.exports=async function handler(req,res){
  if(req.method!=='POST')return res.status(405).json({error:'POST only'});
  const access_token=String(req.body?.access_token||'');
  if(!access_token)return res.status(400).json({error:'Missing Google access token.'});
  try{
    const r=await fetch('https://www.googleapis.com/oauth2/v3/tokeninfo?access_token='+encodeURIComponent(access_token));
    const info=await r.json();
    if(!r.ok||info.aud!==process.env.GOOGLE_CLIENT_ID||!info.email||String(info.email_verified)!=='true'){
      return res.status(401).json({error:'Google sign-in failed. Please try again.'});
    }
    const email=String(info.email).trim().toLowerCase();
    const session=createSession(email);
    return res.status(200).json({email,session});
  }catch(_){
    return res.status(500).json({error:'Google sign-in could not be completed.'});
  }
};
