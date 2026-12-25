const TYPES={
  signup:['Verify your email','Use this code to finish creating your account.','verification code'],
  verify:['Verify your email','Use this code to verify your email address.','verification code'],
  login:['Log in to your account','Use this code to log in.','login code'],
  recovery:['Account recovery','Use this code to recover your account.','account recovery code'],
  '2fa':['Two-factor verification','Use this code to complete two-factor verification.','2-factor verification code']
};
module.exports=(purpose,code)=>{
  const [title,line,name]=Object.hasOwn(TYPES,purpose)?TYPES[purpose]:TYPES.verify;
  return{
    subject:`${code} is your BotCreator ${name}`,
    text:`Your BotCreator ${name} is ${code}\n\n${line} It expires in 10 minutes.\nNever share this code with anyone.`,
    html:`<div style="background:#f3f4f8;padding:24px 12px;font-family:Roboto,Arial,sans-serif">
<div style="max-width:460px;margin:0 auto;background:#ffffff;border:1px solid #e3e4ee;border-radius:16px;overflow:hidden">
<div style="background:#3a2ffb;color:#ffffff;padding:22px 28px;font-size:20px;font-weight:700">BotCreator</div>
<div style="padding:28px">
<h1 style="margin:0 0 10px;font-size:22px;color:#14142b">${title}</h1>
<p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:#55566e">${line} It expires in <b>10 minutes</b>.</p>
<p style="margin:0 0 8px;font-size:13px;color:#55566e">Your code is</p>
<div style="background:#f1f0ff;border:1px solid #dddafe;border-radius:12px;padding:20px 8px;text-align:center;font:700 34px 'Courier New',monospace;letter-spacing:8px;color:#3a2ffb">${code}</div>
<p style="margin:22px 0 0;font-size:13px;line-height:1.6;color:#7a7b91">Didn’t request this? You can safely ignore this email. Never share this code with anyone; our team will never ask for it.</p>
</div></div></div>`
  };
};
