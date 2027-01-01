// Per-screen titles, e.g. "BotCreator - Dashboard".
(function(){
  var home=document.title;
  // Keep the SEO title for crawlers; rename inside Telegram or once a person taps.
  var active=!!(window.TelegramWebviewProxy||(window.Telegram&&Telegram.WebApp&&Telegram.WebApp.initData));
  var timer;
  function shown(el){
    if(!el.getClientRects().length)return false;
    if(el.checkVisibility&&!el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false;
    var b=el.getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2;
    if(x<0||x>innerWidth)return false;
    if(y<0||y>innerHeight)return true;
    var top=document.elementFromPoint(x,y);
    return !!top&&(el===top||el.contains(top));
  }
  function first(sel){
    var list=document.querySelectorAll(sel);
    for(var i=0;i<list.length;i++){
      var text=list[i].textContent.replace(/\s+/g,' ').trim();
      if(text&&text.toLowerCase()!=='botcreator.in'&&shown(list[i]))return text.slice(0,50);
    }
  }
  function update(){
    if(!active)return;
    var name=first('dialog h2,dialog h3,[role=dialog] h2,[role=dialog] h3,[class*=modal] h2,[class*=modal] h3,[class*=sheet] h2,[class*=sheet] h3')||first('h2')||first('h1');
    var title=name?'BotCreator - '+name:home;
    if(document.title!==title)document.title=title;
  }
  function later(){clearTimeout(timer);timer=setTimeout(update,350);}
  addEventListener('click',function(){active=true;later();},true);
  addEventListener('hashchange',later);
  addEventListener('popstate',later);
  new MutationObserver(later).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['class','style','hidden','open']});
  later();
})();
