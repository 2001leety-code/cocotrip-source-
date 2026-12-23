/**
 * 기사님 배차 화면(HTML 한 장, 2026-12-23). 손님 사이트 묶음(React)을 싣지 않는다 — 카톡 안 창과 느린 통신에서 바로 뜬다.
 * 이 HTML 에는 예약 정보가 없다. 링크의 # 뒤 열쇠로 화면이 POST 해서 받아 온다 → 카톡 미리보기나 서버 기록에 열쇠와 예약이 남지 않는다.
 * 화면 글은 한국어뿐: 한국 기사님만 쓰는 화면이다.
 */
export function driverOfferPage(nonce) {
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="format-detection" content="telephone=no">
<title>코코트립 배차</title>
<meta property="og:title" content="코코트립 배차 요청">
<meta property="og:description" content="링크를 열어 내용을 보고 수락해 주세요.">
<style nonce="${nonce}">
:root{--ink:#14213d;--soft:#55617a;--line:#dde2ea;--bg:#f4f6f9;--go:#0b6b3a;--stop:#a3231d;--gold:#fbbf24}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:18px/1.5 -apple-system,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif;-webkit-text-size-adjust:100%;word-break:keep-all;overflow-wrap:anywhere}
main{max-width:480px;margin:0 auto;padding:16px 16px calc(24px + env(safe-area-inset-bottom))}
.brand{display:flex;align-items:center;gap:8px;font-size:16px;font-weight:700;color:var(--soft);margin:4px 0 16px}
.brand i{width:12px;height:12px;border-radius:50%;background:var(--gold)}
h1{font-size:28px;line-height:1.3;margin:0 0 6px;letter-spacing:-.02em}
h1:focus{outline:none}
.lead{margin:0 0 16px;color:var(--soft)}
.card{background:#fff;border:1px solid var(--line);border-radius:16px;padding:6px 18px;margin:0 0 16px}
dl{margin:0}
dl div{padding:13px 0;border-bottom:1px solid var(--line)}
dl div:last-child{border:0}
dt{font-size:15px;color:var(--soft)}
dd{margin:2px 0 0;font-size:22px;font-weight:700;line-height:1.35}
dd.small{font-size:18px;font-weight:500}
dd p{margin:0 0 6px}
.flat dl div{display:flex;justify-content:space-between;align-items:baseline;gap:16px;padding:10px 0}
.flat dt{flex:none}
.flat dd{margin:0;font-size:20px;text-align:right}
.pay{background:#e8f5ed;border:1px solid #a9d5ba;border-radius:16px;padding:12px 18px;margin:0 0 12px}
.pay span{display:block;font-size:15px;color:var(--soft)}
.pay b{display:block;font-size:34px;line-height:1.25;letter-spacing:-.02em;color:var(--go)}
button,a.call{display:flex;align-items:center;justify-content:center;width:100%;min-height:60px;border-radius:14px;border:0;font:inherit;font-size:21px;font-weight:700;text-decoration:none;cursor:pointer;margin:0 0 12px}
.go,a.call{background:var(--go);color:#fff}
.no{background:#fff;color:var(--ink);border:1px solid #9aa5b8;font-size:18px;min-height:54px}
.copy{width:auto;min-height:44px;margin:8px 0 0;padding:0 16px;font-size:16px;background:#fff;color:var(--ink);border:1px solid #9aa5b8;border-radius:10px}
button:disabled{opacity:.55}
button:focus-visible,a:focus-visible{outline:3px solid var(--gold);outline-offset:2px}
.who{display:block;font-size:17px;font-weight:700;margin:0 0 6px}
.phone{display:block;width:100%;min-height:56px;border:1px solid #9aa5b8;border-radius:12px;background:#fff;color:var(--ink);font:inherit;font-size:24px;font-weight:700;letter-spacing:.04em;text-align:center;margin:0 0 12px}
.phone:focus-visible{outline:3px solid var(--gold);outline-offset:2px}
.note{background:#fff7db;border:1px solid #f0d98a;border-radius:12px;padding:12px 14px;margin:0 0 16px;font-size:17px}
.bad{background:#fdecea;border-color:#efb8b3;color:var(--stop)}
.fine{font-size:15px;color:var(--soft);margin:0 0 8px}
[hidden]{display:none!important}
</style>
</head>
<body>
<main>
<div class="brand"><i></i>코코트립 배차</div>
<div id="view" aria-live="polite"><h1>불러오는 중이에요</h1></div>
<noscript><p class="note bad">이 화면을 보려면 다른 브라우저로 열어 주세요.</p></noscript>
</main>
<script nonce="${nonce}">
(function(){
'use strict';
var view=document.getElementById('view'),busy=false,timer=0,last=null,turn=0,leftText=null,typed='';
var closeAt=0,okAt=0,scrolled=0,moved=0,soon=false,STALE=600000,KEEP=30*86400000;
// 본인 휴대폰 번호. 한 번 맞으면 이 폰에 이름과 함께 적어 두고, 같은 기사님 링크에서만 저절로 채운다(다른 분의 링크에는 채우지 않는다). 30일 동안 안 쓰면 지운다.
function myPhone(name,value){
  try{
    if(value)localStorage.setItem('cocotrip_driver_phone',JSON.stringify({name:name,phone:value,at:Date.now()}));
    else{var saved=JSON.parse(localStorage.getItem('cocotrip_driver_phone')||'{}');if(!(Date.now()-saved.at<KEEP)){localStorage.removeItem('cocotrip_driver_phone');return '';}return saved.name===name&&saved.phone||'';}
  }catch(e){}
  return '';
}
function read(){var m=/(?:^#|&)t=([A-Za-z0-9_-]+)/.exec(location.hash);return m?m[1]:'';}
var token=read(),memory='';
// 수락한 폰인지 알아보는 열쇠. 링크마다 하나, 이 폰에만 있다.
function device(){
  var key='cocotrip_offer_'+token.slice(0,12),value='';
  try{value=localStorage.getItem(key)||'';}catch(e){}
  value=value||memory;
  if(!value){
    var bytes=new Uint8Array(32);crypto.getRandomValues(bytes);
    value=btoa(String.fromCharCode.apply(null,bytes)).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
    memory=value;
    try{localStorage.setItem(key,value);}catch(e){}
  }
  return value;
}
function el(tag,cls,text){var n=document.createElement(tag);if(cls)n.className=cls;if(text)n.textContent=text;return n;}
function put(title,lead){view.textContent='';var h=el('h1','',title);h.tabIndex=-1;view.appendChild(h);if(lead)view.appendChild(el('p','lead',lead));return h;}
function note(text,bad){view.appendChild(el('p',bad?'note bad':'note',text));}
function day(date){
  var p=date.split('-').map(Number),w='일월화수목금토'.charAt(new Date(Date.UTC(p[0],p[1]-1,p[2])).getUTCDay());
  return p[1]+'월 '+p[2]+'일 ('+w+')';
}
function clock(time){
  var h=Number(time.slice(0,2)),m=time.slice(3);
  return (h<12?'오전 ':'오후 ')+(h%12||12)+'시'+(m==='00'?'':' '+Number(m)+'분');
}
function row(list,name,value,small){
  if(!value)return null;
  var box=el('div'),dd=el('dd',small?'small':'',value);
  box.appendChild(el('dt','',name));box.appendChild(dd);list.appendChild(box);return dd;
}
function copyButton(dd,text){
  var b=el('button','copy','주소 복사');b.type='button';
  b.onclick=function(){
    function done(ok){b.textContent=ok?'복사했어요':'길게 눌러 복사해 주세요';}
    if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(text).then(function(){done(true);},function(){done(false);});else done(false);
  };
  dd.appendChild(document.createElement('br'));dd.appendChild(b);
}
function pay(krw){
  var box=el('div','pay');
  box.appendChild(el('span','','기사님이 받는 금액'));
  box.appendChild(el('b','',krw.toLocaleString('ko-KR')+'원'));
  box.appendChild(el('span','','기름값·통행료 포함'));
  view.appendChild(box);
}
function summary(s,full){
  var card=el('div',full?'card':'card flat'),list=el('dl');
  row(list,'날짜',s.date?day(s.date)+(s.lastDay?' ~ '+day(s.lastDay):''):'운영자에게 확인해 주세요');
  row(list,'시간',s.afterShow?'공연이 끝난 뒤':s.time?clock(s.time):'운영자에게 확인해 주세요');
  row(list,'인원',s.pax?s.pax+'명':'운영자에게 확인해 주세요');
  if(!full){row(list,'타는 지역',s.from||'운영자에게 확인해 주세요');row(list,'가는 지역',s.to||'운영자에게 확인해 주세요');}
  s.ask.forEach(function(t){note(t);});
  card.appendChild(list);view.appendChild(card);return list;
}
function action(label,cls,what){
  var b=el('button',cls,label);b.type='button';b.onclick=function(){send(what);};view.appendChild(b);return b;
}
function left(ms){
  var m=Math.max(1,Math.ceil(ms/60000));
  return (m>=60?Math.floor(m/60)+'시간 '+(m%60?m%60+'분 ':''):m+'분 ')+'안에 눌러 주세요.';
}
function phoneBox(name){
  var label=el('label','who','본인 휴대폰 번호'),input=el('input','phone');
  input.id='phone';label.htmlFor='phone';input.type='tel';input.inputMode='numeric';input.maxLength=20;input.autocomplete='off';input.placeholder='01012345678';
  input.value=typed||myPhone(name);typed=input.value;
  input.oninput=function(){typed=input.value=input.value.replace(/[^0-9]/g,'');};
  view.appendChild(label);view.appendChild(input);
}
function live(){return !!last&&(last.state==='open'||last.state==='accepted'||last.state==='covered');}
// 손님 정보를 언제까지 보일지는 통신이 끊겨도 이 화면이 지킨다: 열람 기한이 지나면 닫고, 10분 넘게 서버에 확인하지 못하면 가린다.
function guard(){
  if(!last||last.state!=='accepted')return;
  if(Date.now()>=closeAt){turn++;render({state:'ended'});} // 기다리던 답이 뒤늦게 와도 다시 보이지 않는다
  else if(Date.now()-okAt>=STALE)cover();
}
function cover(){if(last&&last.state==='accepted'){scrolled=window.scrollY;render({state:'covered',driverName:last.driverName});}}
function again(){
  clearTimeout(timer);guard();if(!live())return;
  var wait=last.state==='open'?Math.min(last.msLeft+500,60000):soon?5000:60000;soon=false;
  timer=setTimeout(function(){guard();if(document.hidden)again();else ask();},wait);
}
// 저절로 다시 확인. 수락한 뒤에는 손님 정보를 달라고 묻고(guest), 서버가 그때의 배차를 다시 본다.
function ask(){if(live())send(last.state==='open'?'view':'guest',true);}
// 화면을 덮는 순간 손님 정보를 가리고, 다시 열면 서버가 아직 이 기사님 배차라고 답한 뒤에만 보인다 — 그 사이 배차가 다른 분께 넘어갔을 수 있다
function resume(){moved++;guard();cover();if(!document.hidden)ask();}
function same(a,b){function k(r){var c={};for(var i in r)if(i!=='msLeft'&&i!=='closesInMs'&&i!=='notice')c[i]=r[i];return JSON.stringify(c);}return !!a&&k(a)===k(b);}
function render(r){
  last=r;leftText=null;var s=r.state,head;
  if(s==='open'){
    head=put('새 배차 요청',r.driverName+' 기사님께 온 배차예요. 먼저 수락한 한 분으로 정해져요.');
    if(r.notice==='phone')note('본인 휴대폰 번호를 적어 주세요.',true);
    if(r.notice==='wrong_phone')note('번호가 맞지 않아요. '+r.driverName+' 기사님이 아니면 이 링크로는 답할 수 없어요. 운영자에게 알려 주세요.',true);
    if(r.notice==='changed')note('방금 예약 내용이 바뀌었어요. 다시 보고 눌러 주세요.',true);
    if(r.notice==='device')note('이 창에서는 수락할 수 없어요. 다른 브라우저로 열어 주세요.',true);
    pay(r.payKrw);summary(r.summary);
    leftText=el('p','fine',left(r.msLeft));view.appendChild(leftText);phoneBox(r.driverName);
    action('수락하기','go','accept');action('이번엔 어려워요','no','reject');
    view.appendChild(el('p','fine','호텔 이름과 손님 연락처는 수락하면 보여요.'));
  }else if(s==='accepted'){
    head=put('배차가 확정됐어요','기사님으로 정해졌어요. 이 화면은 같은 링크로 다시 볼 수 있어요.');
    if(r.changedAfter)note('수락한 뒤에 예약 내용이 바뀌었어요. 아래 내용이 지금 예약이에요.',true);
    var d=r.details;if(d.missing.length)note('예약에 '+d.missing.join(', ')+' 정보가 없어요. 운영자에게 확인해 주세요.',true);
    pay(r.payKrw);var list=summary(r.summary,true),dd;
    row(list,'상품',d.product,true);
    dd=row(list,'타는 곳',d.pickup||(d.van?'':'운영자에게 확인해 주세요'));if(dd&&d.pickup)copyButton(dd,d.pickup);
    dd=row(list,'내리는 곳',d.dropoff);if(dd)copyButton(dd,d.dropoff);else if(!d.van)row(list,'가는 지역',r.summary.to||'운영자에게 확인해 주세요');
    row(list,'항공편',d.flight,true);
    row(list,'손님',d.guest);row(list,'전화',d.phone);row(list,'메신저',d.messenger,true);
    if(d.notes.length){dd=row(list,'메모',' ',true);dd.textContent='';d.notes.forEach(function(t){dd.appendChild(el('p','',t));});}
    if(d.tel){var a=el('a','call','손님께 전화하기');a.href='tel:'+d.tel;view.appendChild(a);}
    view.appendChild(el('p','fine','못 가게 되면 운영자에게 바로 연락해 주세요. 손님 정보는 운행에만 쓰고 다른 곳에 옮기지 말아 주세요.'));
  }else if(s==='covered'){
    head=put(r.just?'배차가 확정됐어요':'배차를 확인하고 있어요','손님 정보를 불러오고 있어요. 오래 걸리면 통신이 잘 되는 곳에서 다시 열거나 운영자에게 연락해 주세요.');
    action('다시 확인하기','go','guest');
  }else{
    var text={
      taken:['다른 기사님이 먼저 수락했어요','이번 배차는 마감됐어요. 확인해 주셔서 고마워요.'],
      rejected:['이번 배차는 쉬시는 걸로 했어요','답해 주셔서 고마워요. 마음이 바뀌면 운영자에게 연락해 주세요.'],
      locked:['잠긴 링크예요','번호가 여러 번 맞지 않았어요. 운영자에게 연락해 주세요.'],
      expired:['답할 시간이 지났어요','아직 갈 수 있으면 운영자에게 연락해 주세요.'],
      cancelled:['취소된 배차예요','이 예약으로는 운행하지 않아요.'],
      check:['운영자에게 확인해 주세요','예약 상태가 바뀌어 확인하고 있어요. 운행하는지 운영자에게 꼭 물어봐 주세요.'],
      reassigned:['배차가 바뀌었어요','지금은 기사님 배차가 아니에요. 궁금한 점은 운영자에게 물어봐 주세요.'],
      replaced:['새 링크가 있어요','내용이 바뀌어서 새로 보냈어요. 나중에 받은 글에서 열어 주세요.'],
      ended:['끝난 운행이에요','손님 정보는 화면에서 지웠어요.'],
      other_device:['수락한 폰에서 열어 주세요','손님 정보를 지키려고 수락한 폰에서만 보여요. 폰을 바꿨으면 운영자에게 연락해 주세요.'],
      invalid:['링크를 다시 확인해 주세요','주소가 잘렸거나 지난 링크예요. 받은 글에서 다시 눌러 주세요.']
    }[s]||['화면을 불러오지 못했어요','잠시 뒤 다시 열어 주세요.'];
    head=put(text[0],text[1]);
  }
  return head;
}
// quiet = 저절로 다시 확인. 화면을 막지 않고, 통신이 잠깐 끊기면 보던 화면을 그대로 둔다(운행 중에 주소가 사라지지 않게). 길어지면 guard 가 가린다.
function send(what,quiet){
  if(busy)return;
  if(!quiet){
    if((what==='accept'||what==='reject')&&!/^(82)?0?1[0-9]{8,9}$/.test(typed)){last.notice='phone';render(last).focus();again();return;}
    busy=true;view.querySelectorAll('button').forEach(function(b){b.disabled=true;});
  }
  var mine=++turn,asked=Date.now(),stay=moved,shown=!!last&&last.state==='accepted';clearTimeout(timer);
  var stop=new AbortController(),limit=setTimeout(function(){stop.abort();},15000);
  fetch('/api/driver-offer',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',signal:stop.signal,
    body:JSON.stringify({action:what,token:token,device:device(),seen:last&&last.seen||'',phone:what==='accept'||what==='reject'?typed:''})})
  .then(function(res){return res.json();})
  .then(function(body){
    if(mine!==turn)return; // 그 사이 다른 단추를 눌렀거나 다른 링크를 열었다
    if(!body.ok)throw new Error('failed');
    var r=body.data,press=what==='accept'||what==='reject',just=what==='accept'&&r.state==='accepted';busy=false;
    if(press&&(r.state==='accepted'||r.state==='rejected'))myPhone(last&&last.driverName||r.driverName,typed);
    // 손님 정보(details)는 guest 로 물은 답에만 있다. 답은 물어본 뒤의 일을 모르므로, 묻고 나서 화면을 덮었다 열었거나 5초 넘게 걸린 답은 버리고 다시 묻는다.
    // 보던 화면은 느린 확인만으로 가리지 않는다(운행 중에 주소가 사라지지 않게).
    if(r.state==='accepted'&&(!r.details||stay!==moved||document.hidden||Date.now()-asked>(shown?20000:5000))){
      if(shown)cover();else if(!quiet||!last||last.state!=='covered'){render({state:'covered',just:just||!!last&&last.just,driverName:r.driverName});if(just)view.firstChild.focus();}
      if(document.hidden)again();else ask();
      return;
    }
    okAt=asked;closeAt=asked+(r.closesInMs||0);soon=!shown; // 남은 시간은 물어본 때부터 센다. 새로 보일 때는 5초 뒤에 한 번 더 확인한다
    if(quiet&&same(last,r)){last.msLeft=r.msLeft;if(leftText)leftText.textContent=left(r.msLeft);}
    else{
      var before=last,head=render(r);
      if(before&&before.just)head.focus();else if(before&&before.state==='covered'&&r.state==='accepted')window.scrollTo(0,scrolled);else if(press)head.focus(); // 지도나 전화 앱에 다녀와도 보던 자리로
    }
    again(); // 맨 먼저 guard: 이미 지났으면 같은 순간에 닫는다
  })
  .catch(function(){
    if(mine!==turn)return;
    if(quiet){again();return;}
    busy=false;
    if(last&&last.state==='covered'){render(last).focus();again();return;}
    last=null;
    // 수락이 저장됐는지 모른다 — 됐다고도 안 됐다고도 하지 않고 다시 확인하게 한다.
    put('연결이 끊겼어요',what==='accept'?'수락이 됐는지 아직 몰라요. 아래를 눌러 확인해 주세요.':'통신 상태를 보고 다시 눌러 주세요.').focus();
    action('다시 확인하기','go','view');
  })
  .then(function(){clearTimeout(limit);});
}
window.addEventListener('hashchange',function(){token=read();memory='';last=null;busy=false;typed='';turn++;put('불러오는 중이에요');send('view');}); // 앞 배차의 손님 정보를 먼저 지운다
document.addEventListener('visibilitychange',resume);
window.addEventListener('online',ask);
window.addEventListener('pageshow',function(e){if(e.persisted)resume();});
setInterval(guard,1000); // 서버의 답을 기다리는 동안에도 제때 가린다
send('view');
})();
</script>
</body>
</html>`;
}
