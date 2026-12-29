/**
 * 기사님 배차 화면(HTML 한 장, 2026-12-23). 손님 사이트 묶음(React)을 싣지 않는다 — 카톡 안 창과 느린 통신에서 바로 뜬다.
 * 이 HTML 에는 예약 정보가 없다. 링크의 # 뒤 열쇠로 화면이 POST 해서 받아 온다 → 카톡 미리보기나 서버 기록에 열쇠와 예약이 남지 않는다.
 * 화면 글은 한국어뿐: 한국 기사님만 쓰는 화면이다.
 * 2026-12-24 도로 표지판 모양: 초록 표지판에 어디로 가는지, 흰 판에 언제, 도로 위에 금액. 수락하면 길을 달려 다음 표지판(확정)에 닿는다.
 *   움직임은 꾸밈일 뿐이다 — 금액과 단추는 첫 순간부터 보이고 눌리며, 서버에 묻고 답을 다루는 차례는 움직임을 기다리지 않는다. 움직임 줄이기를 켠 폰에서는 없다.
 */
import { STOP_NOTES_CHECKED } from './stop-notes.js';

/** 꽃무늬 표시(public/brand/flower-mark-512.png 를 56px 로 줄인 것) */
const MARK = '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';
export function driverOfferPage(nonce) {
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#2b2a28">
<meta name="robots" content="noindex,nofollow">
<meta name="format-detection" content="telephone=no">
<title>코코트립 배차</title>
<meta property="og:title" content="코코트립 배차 요청">
<meta property="og:description" content="링크를 열어 내용을 보고 수락해 주세요.">
<style nonce="${nonce}">
:root{--road:#2b2a28;--soft:#e6e1d8;--sign:#0a5c3c;--gold:#ffc916;--ink:#111;color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--road);color:#fff;font:18px/1.5 Pretendard,-apple-system,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif;-webkit-text-size-adjust:100%;word-break:keep-all;overflow-wrap:anywhere;overflow-x:hidden}
main{max-width:480px;margin:0 auto;padding:16px 16px calc(24px + env(safe-area-inset-bottom));position:relative}
.brand{display:flex;align-items:center;min-height:26px;font-size:17px;font-weight:700;margin:0 0 14px}
.brand i{width:26px;height:26px;margin-right:7px;background:url(data:image/png;base64,${MARK}) center/contain no-repeat}
h1{font-size:32px;line-height:1.25;margin:0 0 4px}
h1:focus{outline:none}
.lead{margin:0 0 14px;color:var(--soft);font-size:17px}
.quiet{position:absolute;width:1px;height:1px;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
dl,dd,dt,p{margin:0}
.top{position:absolute;top:16px;right:16px;max-width:calc(100% - 150px);min-height:26px;font-size:16px;line-height:26px;font-weight:600;color:var(--gold);text-align:right}
.scene{position:relative;margin:0 0 20px}
.sign{position:relative;margin:0 -6px;padding:6px;border-radius:14px;background:var(--sign)}
.sign dl{position:relative;border:4px solid #fff;border-radius:9px;padding:15px 14px 15px 78px}
.sign .near{margin-top:12px}
.sign dt{font-size:17px;line-height:1.4;color:#d9ebe2}
.sign dd{font-size:22px;font-weight:700;line-height:1.3}
.sign .far dd{font-size:clamp(36px,12.4vw,50px);font-weight:800;line-height:1.18}
.sign .far.long dd{font-size:29px;line-height:1.22}
.arrow{position:absolute;left:24px;top:26px;bottom:26px;width:46px}
.arrow i{position:absolute;left:17px;width:12px;top:26px;bottom:0;background:#fff;transform-origin:50% 100%}
.arrow b{position:absolute;left:0;top:0;width:46px;height:34px;background:#fff;clip-path:polygon(50% 0,100% 100%,50% 78%,0 100%)}
.sign.full dl{padding-left:56px}
.sign.full .near{margin-top:18px}
.sign.full dd{font-size:23px;line-height:1.32}
.full .arrow{left:22px;top:26px;width:24px}
.full .arrow i{left:9px;width:6px;top:14px}
.full .arrow b{width:24px;height:22px}
.full .near{position:relative}
.full .near::after{content:"";position:absolute;z-index:1;left:-42px;top:20px;bottom:-10px;width:24px;background:var(--sign)}
.full .near::before{content:"";position:absolute;z-index:2;left:-40px;top:3px;width:20px;height:20px;border:5px solid #fff;border-radius:50%;background:var(--sign)}
.posts{display:flex;justify-content:space-between;width:58%;margin:0 auto}
.posts i{width:12px;height:24px;background:#8d8a85}
.plate{width:max-content;max-width:100%;min-width:76%;margin:0 auto;padding:8px 12px;border:3px solid var(--ink);box-shadow:0 0 0 3px #fff;background:#fff;color:var(--ink);text-align:center;font-size:22px;font-weight:800;line-height:1.34}
.plate dt{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.plate div{display:inline}
.plate dd{display:inline-block;margin:0 .14em}
.plate .pax dd{display:block}
.pay{padding:0 8px;margin:0 0 4px}
.pay span{display:block;font-size:17px;color:var(--soft)}
.pay b{display:block;font-size:clamp(44px,14vw,54px);line-height:1.2;font-weight:800;letter-spacing:.01em;margin:0 0 10px}
.pay+.lead{padding:0 8px}
.rows{margin:0 0 16px;padding:0 8px}
.rows div{display:flex;padding:12px 0;border-top:1px solid #5d5a55}
.rows div:first-child{border:0}
.rows dt{flex:none;width:76px;font-size:17px;line-height:1.6;color:#d5cec2}
.rows dd{flex:1;min-width:0;font-size:21px;font-weight:700;line-height:1.4}
.rows dd.small{font-size:18px;font-weight:500;line-height:1.5}
.rows .won dd{font-size:27px}
.rows .won small{display:block;margin-top:5px;font-size:16px;font-weight:500}
button,a.call{display:flex;align-items:center;justify-content:center;width:100%;min-height:66px;border-radius:4px;border:0;font:inherit;font-size:24px;font-weight:800;text-decoration:none;cursor:pointer;margin:0 0 10px}
.go,a.call{background:var(--gold);color:var(--ink)}
.go:active,a.call:active{background:#dba700}
.no,a.call.no{background:none;color:#fff;font-size:19px;font-weight:600;min-height:54px;text-decoration:underline;text-underline-offset:4px}
.copy{width:auto;min-height:44px;margin:9px 0 0;padding:0 14px;font-size:16px;font-weight:600;background:none;color:#fff;border:1.5px solid #fff;border-radius:0}
button:disabled{opacity:.55}
button:focus-visible,a:focus-visible,summary:focus-visible,.phone:focus-visible,.find:focus-visible{outline:3px solid #fff;outline-offset:3px}
.who{display:block;font-weight:700;margin:16px 0 7px}
.phone{display:block;width:100%;min-height:58px;border:0;border-radius:4px;background:#fff;color:var(--ink);font:inherit;font-size:25px;font-weight:700;letter-spacing:.05em;text-align:center;margin:0 0 12px}
.phone::placeholder{color:#66635e;opacity:1;font-weight:500}
.from{margin:0 28px 8px;border:3px solid var(--ink);outline:3px solid #fff;background:#fff;color:var(--ink);padding:6px 8px;text-align:center;font-size:19px;font-weight:700}
.find{display:block;width:100%;min-height:52px;border:0;border-radius:4px;background:#fff;color:var(--ink);font:inherit;font-size:20px;font-weight:700;padding:0 12px;margin:0 0 8px}
.find::placeholder{color:#66635e;opacity:1;font-weight:500}
.tip{margin:0;font-size:17px;color:#d5cec2}
.map{display:flex;gap:9px;margin:12px 0 4px}
.map a.call{flex:1;min-width:0;margin:0;font-size:21px}
.map a.no{flex:0 1 38%}
.steps{margin:16px 0 14px}
.steps p{margin:0 0 9px;font-size:18px;font-weight:700}
.steps div{display:grid;grid-template-columns:1fr 1fr;gap:9px}
.steps button{flex-direction:column;min-height:74px;margin:0;border:2.5px solid #8d8a85;background:none;color:#d5cec2;font-size:20px;font-weight:700;line-height:1.3}
.steps button.next{border-color:#fff;background:#fff;color:var(--ink);font-weight:800}
.steps button.done{border-color:#fff;background:var(--sign);color:#fff;opacity:1}
.steps small{font-size:16px;font-weight:500}
.note{background:var(--gold);color:var(--ink);padding:11px 13px;margin:0 0 14px;font-size:17px;font-weight:700;line-height:1.45}
.stops{padding:0 8px;margin:14px 0 16px}
.stops h2{font-size:21px;line-height:1.35;margin:0 0 2px}
.stops details{border-top:1px solid #5d5a55}
.stops summary{display:flex;align-items:center;min-height:56px;font-size:20px;font-weight:700;cursor:pointer;list-style:none}
.stops summary::-webkit-details-marker{display:none}
.stops summary span{flex:1}
.stops summary b{padding-left:10px;flex:none;font-size:16px;color:var(--gold)}
.stops summary::after{content:"";flex:none;width:9px;height:9px;margin:0 4px 4px 12px;border:solid #fff;border-width:0 2.5px 2.5px 0;transform:rotate(45deg)}
.stops [open] summary::after{margin-bottom:-5px;transform:rotate(-135deg)}
.stops dt{font-size:16px;color:#d5cec2}
.stops dd{font-size:18px;line-height:1.45;margin:0 0 10px}
.fine{font-size:16px;color:var(--soft);margin:4px 0 8px}
/* 길 위에 떠 있어야 하는 것: 제목, 알림, 표지판. 나머지는 길이 걷히면 드러난다 */
h1,.lead,.note,.scene,.brand,.wait{position:relative;z-index:3}
.drive{position:fixed;left:0;top:0;width:100%;height:100%;z-index:2;pointer-events:none}
.over{position:fixed;z-index:4;pointer-events:none}
@media (prefers-reduced-motion:no-preference){
.near-by{animation:near-by .5s cubic-bezier(.16,.8,.3,1) both}
.near-by .arrow i{animation:rise .5s .42s cubic-bezier(.2,.7,.3,1) both}
.near-by .arrow b{animation:climb .5s .42s cubic-bezier(.2,.7,.3,1) both}
.over .scene{animation:over .42s cubic-bezier(.6,0,1,.7) both}
.arrive{animation:arrive 1s linear both}
.wait{animation:wait 1.6s both}
}
@keyframes near-by{from{transform:scale(.57)}}
@keyframes rise{from{transform:scaleY(0)}}
@keyframes climb{from{transform:translateY(var(--up,90px))}}
@keyframes over{to{transform:translateY(-75vh) scale(3.2)}}
@keyframes arrive{0%{transform:scale(.07)}20%{transform:scale(.1)}40%{transform:scale(.18)}60%{transform:scale(.38)}75%{transform:scale(.66)}88%{transform:scale(.91)}100%{transform:none}}
@keyframes wait{0%,75%{opacity:0;visibility:hidden}}
[hidden]{display:none!important}
</style>
</head>
<body>
<main>
<div class="brand"><i></i>CocoTrip</div>
<div id="view" aria-live="polite"><h1>불러오는 중이에요</h1></div>
<noscript><p class="note bad">이 화면을 보려면 다른 브라우저로 열어 주세요.</p></noscript>
</main>
<script nonce="${nonce}">
(function(){
'use strict';
var view=document.getElementById('view'),busy=false,timer=0,last=null,turn=0,leftText=null,typed='',pressed='',sure=0,inApp=false; // inApp = 배차 바로가기에서 열었다. 주소 줄도 뒤로 단추도 없는 창이라 목록으로 돌아가는 길을 둔다
var road=null; // 달리는 길 그림. 손님 정보와 상관없는 꾸밈이다
var closeAt=0,okAt=0,wonAt=0,scrolled=0,moved=0,soon=false,STALE=600000,KEEP=30*86400000,CHECKED=${JSON.stringify(STOP_NOTES_CHECKED)};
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
// 다른 회사 사장님이 보낸 배차면(sender) "운영자에게"를 그 회사 이름으로 바꿔 말한다
var sender='';
function say(t){return sender&&t?t.replace(/운영자에게/g,function(){return sender+'에';}):t;}
function put(title,lead){title=say(title);lead=say(lead);view.textContent='';var h=el('h1','',title);h.tabIndex=-1;view.appendChild(h);if(lead)view.appendChild(el('p','lead',lead));return h;}
function note(text,bad){view.appendChild(el('p',bad?'note bad':'note',say(text)));}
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
function pay(krw,how){
  var box=el('div','pay');
  box.appendChild(el('span','','기사님이 받는 금액'));
  box.appendChild(el('b','',won(krw)));
  box.appendChild(el('span','',how||'기름값·통행료 포함'));
  view.appendChild(box);
}
function won(krw){return krw.toLocaleString('ko-KR')+'원';}
/** 표지판 한 벌: 초록 표지판(어디로, 어디서)과 흰 판(언제, 몇 명). rows = [이름, 글, 복사할 글] 가는 쪽이 먼저. 비면 흰 판만. */
function scene(s,rows,full){
  var box=el('div','scene'),plate=el('dl','plate'),ask='운영자에게 확인해 주세요';
  rows=rows.filter(function(one){return one[1];});
  if(rows.length){
    var sign=el('div',full?'sign full':'sign'),arrow=el('div','arrow'),list=el('dl');
    arrow.setAttribute('aria-hidden','true');arrow.appendChild(el('i'));arrow.appendChild(el('b'));
    rows.forEach(function(one,i){var dd=row(list,one[0],one[1]);dd.parentNode.className=(i?'near':'far')+(one[1].length>7?' long':'');if(one[2])copyButton(dd,one[2]);});
    list.appendChild(arrow);sign.appendChild(list);box.appendChild(sign);
    var posts=el('div','posts');posts.appendChild(el('i'));posts.appendChild(el('i'));box.appendChild(posts);
  }
  row(plate,'날짜',s.date?day(s.date)+(s.lastDay?' ~ '+day(s.lastDay):''):'날짜는 '+ask);
  row(plate,'시간',s.afterShow?'공연이 끝난 뒤':s.time?clock(s.time):'시간은 '+ask);
  row(plate,'인원',s.pax?s.pax+'명':'인원은 '+ask).parentNode.className='pax';
  box.appendChild(plate);view.appendChild(box);return box;
}
var opened={}; // 펼쳐 둔 곳. 지도에 다녀와 화면을 다시 그려도 그대로 둔다
/** 가는 곳마다 접어 둔 안내. 우리 표의 글자뿐이고 손님 정보는 없다. */
function stops(list){
  if(!list||!list.length)return;
  var box=el('section','stops');box.appendChild(el('h2','','가는 곳 주차와 주의할 점'));box.appendChild(el('p','fine',CHECKED));
  list.forEach(function(one){
    var item=el('details'),head=el('summary'),lines=el('dl');head.appendChild(el('span','',one.name));if(one.warn)head.appendChild(el('b','',one.warn));
    one.lines.forEach(function(line){lines.appendChild(el('dt','',line[0]));lines.appendChild(el('dd','',line[1]));});
    item.open=!!opened[one.name];item.addEventListener('toggle',function(){opened[one.name]=item.open;});
    item.appendChild(head);item.appendChild(lines);box.appendChild(item);
  });
  view.appendChild(box);
}
function asks(s){s.ask.forEach(function(t){note(t);});}
// ── 움직임 ── 창이 움직임을 모르거나 움직임 줄이기를 켰으면 아무것도 하지 않는다. 여기서 무엇이 잘못돼도 배차에는 영향이 없다.
function calm(){return !window.matchMedia||!window.requestAnimationFrame||matchMedia('(prefers-reduced-motion:reduce)').matches;}
/** 보던 표지판이 머리 위로 지나간다. */
function pass(old){
  var at=old.getBoundingClientRect(),over=el('div','over');
  over.setAttribute('aria-hidden','true');over.style.left=at.left+'px';over.style.top=at.top+'px';over.style.width=at.width+'px';
  old.className='scene';over.appendChild(old);document.body.appendChild(over);
  setTimeout(function(){over.remove();},440);
}
function stopRoad(){var over=document.querySelector('.over');if(over)over.remove();if(road){road.node.remove();road=null;}}
/** 밤길이 이쪽으로 흘러온다. 확정된 내용이 오면(road.end) 1초 동안 멈춰 서고 걷힌다. */
function drive(){
  var node=el('canvas','drive'),ink=node.getContext&&node.getContext('2d'),me,before=0,gone=0,born=0;
  if(!ink)return;
  node.setAttribute('aria-hidden','true');document.body.appendChild(node);
  me=road={node:node,top:0,end:0};
  function flat(color,points){ink.fillStyle=color;ink.beginPath();points.forEach(function(p){ink.lineTo(p[0],p[1]);});ink.closePath();ink.fill();}
  function frame(now){
    if(road!==me)return;
    var k=Math.min(window.devicePixelRatio||1,2),w=innerWidth,h=innerHeight,step=before?Math.min(now-before,50)/1000:0,rest=1;
    before=now;born=born||now;if(!me.end&&now-born>8000)me.end=now+1000; // 통신이 끊겨 답이 없으면 그림만 걷고 다시 확인하기를 남긴다
    if(me.end){rest=Math.max(0,(me.end-now)/1000);if(!rest){stopRoad();return;}}
    var want=Math.min(Math.max(290,view.firstChild.getBoundingClientRect().top+150),h*.6);me.top=me.top||want;
    gone+=step*8*Math.min(1,rest*1.6);node.style.opacity=me.end?Math.min(1,rest*4):1;
    if(node.width!==Math.round(w*k)||node.height!==Math.round(h*k)){node.width=Math.round(w*k);node.height=Math.round(h*k);}
    ink.setTransform(k,0,0,k,0,0);ink.clearRect(0,0,w,h);
    var t=me.top,c=w/2,half=Math.min(w*.8,420),y=function(z){return t+(h-t)/z;},x=function(z,o){return c+o*half/z;};
    flat('#262624',[[0,t],[w,t],[w,h],[0,h]]);
    flat('#3a3937',[[c-2,t],[c+2,t],[c+half,h],[c-half,h]]);
    [-1,1].forEach(function(s){flat('#e8e5de',[[x(60,s*.9),y(60)],[x(60,s*.93),y(60)],[x(1,s*.93),h],[x(1,s*.9),h]]);});
    for(var z=1-gone%1.6;z<40;z+=1.6){var a=Math.max(z,.92),b=z+.8;if(b>a)flat('#ffc916',[[x(a,-.022),y(a)],[x(a,.022),y(a)],[x(b,.022),y(b)],[x(b,-.022),y(b)]]);}
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
/** 운행하는 날: 타는 곳과 내리는 곳 길찾기, 그리고 상황 단추. 위치는 묻지 않는다 — 누른 때만 알린다. */
var STEPS=[['go','출발했어요'],['here','타는 곳에 왔어요'],['aboard','손님 태웠어요'],['done','끝났어요']];
function at(ms){var d=new Date(ms+324e5);return clock(('0'+d.getUTCHours()).slice(-2)+':'+('0'+d.getUTCMinutes()).slice(-2));}
var mapTexts={}; // 기사님이 고친 말. 이 배차의 확정 화면을 보는 동안에만 있다
/** 지도 앱으로 보내면 안 되는 글이면 까닭. '한 번 더' 는 예약에서 옮긴 말이라 기사님이 보고 한 번 더 누르면 보낸다. */
var TWICE='예약에 적힌 말을 옮겼어요. 손님 이름, 호수, 비밀번호가 없으면 한 번 더 눌러 주세요.';
// 도로명과 지번에 붙은 숫자, 그리고 호선, 출구, 터미널. 이것 말고 예약에 있는 숫자는 무엇인지 몰라 보내지 않는다
var ROAD=/[가-힣0-9]*([^으\\s]로|길)\\s*[0-9]+(-[0-9]+)?(?![0-9]|번?길)|[a-z0-9-]*-(ro|gil)\\s*[0-9]+(-[0-9]+)?(?![0-9])|[0-9]+(-[0-9]+)?,?\\s*[a-z0-9-]+-(ro|gil)(?![a-z])|[가-힣]+[0-9]*(동|리)\\s*[0-9]+-[0-9]+(?![0-9])/g,STATION=/(^|[^0-9])제?[0-9]{1,2}\\s*(여객)?(터미널|호선|번\\s*출구)|(terminal|exit|line)\\s*[0-9]{1,2}(?![0-9])/g;
function loose(t){return t.normalize('NFKC').toLowerCase().replace(STATION,' ').replace(ROAD,' ').match(/[0-9]+/g)||[];}
function notForMap(text,where,guess){
  var flat=function(t){return t.normalize('NFKC').replace(/\\s/g,'');},mine=flat(text);
  // 예약에 손님 이름이 있으면 그 이름도 본다(한글 두 글자, 영어 네 글자부터)
  var names=(where.guest||'').normalize('NFKC').toLowerCase().split(/[\\s,./()]+/).concat(flat(where.guest||'').toLowerCase()).filter(function(one){return one.length>=(/[a-z]/.test(one)?4:2);});
  if(!mine)return '도로명이나 건물 이름을 적어 주세요.';
  if(/[0-9]+(호(?!선)|층)|[0-9]{2,}동|비번|비밀|번호|암호|현관|공동|출입|도어|열쇠|님|pin[0-9]|(pass|gate|door|entry|access|key)code|password|room[0-9]|[*#\\/:]|[0-9]{5}|01[0-9]-/i.test(mine)||names.some(function(name){return mine.toLowerCase().indexOf(name)>=0;}))return '손님 이름, 호수, 비밀번호, 전화번호로 보이는 글이 있어요. 도로명이나 건물 이름만 남겨 주세요.';
  if(mine===flat(guess))return '';
  // 타는 곳을 찾을 때 내리는 곳을 붙이는 수도 있어 두 주소를 다 본다. 무엇인지 모르는 숫자는 막는다.
  // 그 밖에는 말의 종류를 가리지 않는다: 두 글자라도, 숫자 하나라도 예약과 겹치면 기사님이 보고 한 번 더 누른다
  var both=[where.pickup||'',where.dropoff||''],bare=function(t){return flat(t).toLowerCase().replace(/[^0-9a-z\\u0080-\\uffff]|·/g,'');};
  var whole=both.some(function(one){return one&&mine.indexOf(flat(one))>=0;});
  if(whole&&/[0-9]/.test(mine)||loose(text).some(function(one){return loose(both[0]).concat(loose(both[1])).indexOf(one)>=0;}))return '예약에서 옮긴 숫자는 호수나 비밀번호일 수 있어요. 도로명이나 건물 이름만 남겨 주세요.';
  return both.some(function(one){
    var from=bare(one),to=bare(text),digits=one.normalize('NFKC').match(/[0-9]+/g)||[];
    for(var i=0;i+1<to.length;i++)if(from.indexOf(to.slice(i,i+2))>=0)return true;
    return (text.normalize('NFKC').toLowerCase().replace(STATION,' ').match(/[0-9]+/g)||[]).some(function(n){return digits.indexOf(n)>=0;});
  })?TWICE:'';
}
function rideDay(day,where){
  sure=0;
  var steps=day.steps,side=steps.aboard?'내리는 곳':'타는 곳',address=steps.aboard?where.dropoff:where.pickup;
  if(!day.map&&!steps.done)note('지금 주소를 확인하고 있어요. 확인되면 길찾기가 나와요.');
  if(day.map&&address&&!steps.done){
    // 지도 앱에는 이 칸의 글만 넘어간다. 주소가 도로명, 호텔, 역 이름뿐일 때만 미리 적혀 있고(mapQuery) 아니면 비어 있다
    var key=side+address,box=el('input','find'),label=el('label','who',side+', 지도에서 찾을 말'),map=el('div','map'),tip=el('p','tip','지도 앱에는 이 칸의 글만 넘어가요. 호수, 비밀번호, 손님 이름은 적지 마세요.'),links,bad='',seen='';
    tip.setAttribute('role','status');
    box.id='find';label.htmlFor='find';box.type='text';box.maxLength=300;box.autocomplete='off';box.placeholder='도로명이나 건물 이름';
    var guess=(steps.aboard?day.map.dropoff:day.map.pickup)||'';box.value=key in mapTexts?mapTexts[key]:guess;
    links=[['카카오맵','call','https://map.kakao.com/link/search/'],['네이버 지도','call no','https://map.naver.com/p/search/']].map(function(one){
      var a=el('a',one[1],one[0]);a.target='_blank';a.rel='noopener noreferrer';
      a.onclick=function(e){if(a.href)return;e.preventDefault();tip.textContent=bad;if(bad===TWICE){seen=box.value;aim();}else box.focus();};map.appendChild(a);return [a,one[2]];
    });
    // 보내면 안 되는 글일 때는 링크 자체가 없다. 길게 눌러 새 탭으로 열 수도 없다
    function aim(){
      bad=notForMap(box.value,where,guess);if(bad===TWICE&&seen===box.value)bad='';
      links.forEach(function(one){if(bad)one[0].removeAttribute('href');else one[0].href=one[1]+encodeURIComponent(box.value.trim());one[0].tabIndex=0;one[0].setAttribute('role',bad?'button':'link');});
    }
    box.oninput=function(){mapTexts[key]=box.value;aim();};aim();
    view.appendChild(label);view.appendChild(box);
    view.appendChild(tip);view.appendChild(map);
  }
  if(!day.open&&!steps.go&&!steps.here&&!steps.aboard&&!steps.done)return;
  var pad=el('section','steps'),grid=el('div'),last=-1;
  STEPS.forEach(function(one,i){if(steps[one[0]])last=i;});
  pad.appendChild(el('p','',say(last===3?'운행을 끝냈어요. 고생하셨어요.':'누르면 운영자에게 알려 드려요')));
  STEPS.forEach(function(one,i){
    var ms=steps[one[0]],b=el('button',ms?'done':i===last+1?'next':'',one[1]);b.type='button';b.disabled=!!ms||i<last||!day.open;
    if(ms)b.appendChild(el('small','',at(ms)));
    b.onclick=function(){
      // 끝났다는 것은 되돌릴 수 없다. 한 번 더 누를 때만 보낸다(두 번 연달아 톡톡 친 것은 한 번으로 본다)
      var since=Date.now()-(one[0]==='done'?sure:0);
      if(since<700)return;
      if(one[0]==='done'&&since>15000){sure=Date.now();b.firstChild.nodeValue='한 번 더 누르면 끝나요';pad.firstChild.textContent='손님이 모두 내리셨으면 한 번 더 눌러 주세요';return;}
      pressed=one[0];sure=0;send('step');
    };grid.appendChild(b);
  });
  pad.appendChild(grid);view.appendChild(pad);
}
/** 확정 표지판이 멀리서 다가와 제자리에 선다. */
function arrive(box){
  if(!road)return;
  box.style.transformOrigin='50% '+(road.top-box.getBoundingClientRect().top)+'px';box.className+=' arrive';
  road.end=performance.now()+1000;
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
  // 수락한 뒤 10분 동안 한 번도 다시 확인하지 못했으면 확정됐다고 말하지 않는다 — 그 사이 배차가 바뀌었을 수 있다
  if(last&&last.state==='covered'&&last.just&&Date.now()-wonAt>=STALE){moved++;render({state:'covered',driverName:last.driverName});}
  if(!last||last.state!=='accepted')return;
  if(Date.now()>=closeAt){turn++;render({state:'ended'});} // 기다리던 답이 뒤늦게 와도 다시 보이지 않는다
  else if(Date.now()-okAt>=STALE)cover();
}
// moved++ = 가리기 전(10분이 지나기 전)에 물은 답은 늦게 와도 보이지 않고 다시 묻는다
function cover(){if(last&&last.state==='accepted'){moved++;scrolled=window.scrollY;render({state:'covered',driverName:last.driverName});}}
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
  var prev=last,old=view.querySelector('.scene'),go=!!r.just&&r.state==='covered',came=r.state==='accepted'&&!!prev&&!!prev.just,box;
  if(!go&&!came)stopRoad();
  if(go&&!road&&!calm()){if(old)pass(old);drive();}
  last=r;leftText=null;inApp=inApp||!!r.known;sender=r.sender||sender;var s=r.state,head;if(s!=='accepted'&&s!=='covered')mapTexts={};
  if(s==='open'){
    head=put('새 배차 요청');head.className='quiet';
    leftText=el('p','top',left(r.msLeft));view.appendChild(leftText);
    if(r.notice==='phone')note('본인 휴대폰 번호를 적어 주세요.',true);
    if(r.notice==='wrong_phone')note('번호가 맞지 않아요. '+r.driverName+' 기사님이 아니면 이 링크로는 답할 수 없어요. 운영자에게 알려 주세요.',true);
    if(r.notice==='changed')note('방금 예약 내용이 바뀌었어요. 다시 보고 눌러 주세요.',true);
    if(r.notice==='device')note('이 창에서는 수락할 수 없어요. 다른 브라우저로 열어 주세요.',true);
    asks(r.summary);
    box=scene(r.summary,[['가는 지역',r.summary.to||'운영자에게 확인해 주세요'],['타는 지역',r.summary.from||'운영자에게 확인해 주세요']]);
    if(!prev)box.className+=' near-by';
    if(sender){var from=el('p','from');from.appendChild(el('b','',sender));from.appendChild(document.createTextNode('에서 보낸 배차'));view.insertBefore(from,box);}
    pay(r.payKrw,r.payNote);view.appendChild(el('p','lead',r.driverName+' 기사님께 온 배차예요.'+(sender?'':' 먼저 수락한 한 분으로 정해져요.')));if(!r.known)phoneBox(r.driverName);
    if(r.keepsPhone)view.appendChild(el('p','fine keep','수락하시면 이 번호를 배차 기록에 저장하고, 손님께 기사님 이름, 차와 함께 메일로 알려 드려요. 운행이 끝나면 다음 날까지 배차 기록에서 지워요.'));
    action('수락하기','go','accept');action('이번엔 어려워요','no','reject');
    view.appendChild(el('p','fine',sender?'정확한 주소는 수락하면 보여요. 궁금한 것은 '+sender+'에 물어보세요.':'호텔 이름과 손님 연락처는 수락하면 보여요.'));
  }else if(s==='accepted'){
    head=put('배차가 확정됐어요','기사님으로 정해졌어요. 이 화면은 '+(inApp?'배차 바로가기에서':'같은 링크로')+' 다시 볼 수 있어요.');
    if(r.changedAfter)note('수락한 뒤에 예약 내용이 바뀌었어요. 아래 내용이 지금 예약이에요.',true);
    var d=r.details;if(d.missing.length)note('예약에 '+d.missing.join(', ')+' 정보가 없어요. 운영자에게 확인해 주세요.',true);
    asks(r.summary);
    box=scene(r.summary,[d.dropoff?['내리는 곳',d.dropoff,d.dropoff]:['가는 지역',d.van?'':r.summary.to||'운영자에게 확인해 주세요'],
      ['타는 곳',d.pickup||(d.van?'':'운영자에게 확인해 주세요'),d.pickup]],true);
    if(came)arrive(box);
    if(r.day)rideDay(r.day,d);if(r.missed)note('통신이 끊겨 알리지 못했어요. 다시 눌러 주세요.',true);
    var list=el('dl','rows'),dd;view.appendChild(list);
    row(list,'손님',d.guest);row(list,'전화',d.phone);row(list,'메신저',d.messenger,true);
    row(list,'상품',d.product,true);row(list,'항공편',d.flight,true);
    if(d.notes.length){dd=row(list,'메모',' ',true);dd.textContent='';d.notes.forEach(function(t){dd.appendChild(el('p','',t));});}
    dd=row(list,'받는 금액',won(r.payKrw));dd.appendChild(el('small','',r.payNote||'기름값·통행료 포함'));dd.parentNode.className='won';
    if(r.balanceKRW){dd=row(list,'손님 잔금',won(r.balanceKRW));dd.appendChild(el('small','','손님이 만나는 날 낼 돈이에요. 받는 방법은 운영자가 알려 드려요.'));}
    if(d.tel){var a=el('a','call','손님께 전화하기');a.href='tel:'+d.tel;view.appendChild(a);}
    stops(r.stops);
    view.appendChild(el('p','fine',sender?'손님 이름과 연락처는 '+sender+'에서 따로 알려 드려요. 못 가게 되면 '+sender+'에 바로 연락해 주세요.':'못 가게 되면 운영자에게 바로 연락해 주세요. 손님 정보는 운행에만 쓰고 다른 곳에 옮기지 말아 주세요.'));
  }else if(s==='covered'){
    head=put(r.just?'배차가 확정됐어요':'배차를 확인하고 있어요','손님 정보를 불러오고 있어요. 오래 걸리면 통신이 잘 되는 곳에서 다시 열거나 운영자에게 연락해 주세요.');
    action('다시 확인하기',r.just?'go wait':'go','guest');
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
      by_link:['카카오톡 링크로 수락한 배차예요','손님 정보는 수락할 때 연 링크에서만 보여요. 받은 카카오톡 글에서 다시 열어 주세요.'],
      reopen:['배차 바로가기에서 다시 열어 주세요','이 화면은 오래됐거나 로그인이 바뀌었어요. 바로가기를 열고 배차를 다시 눌러 주세요.'],
      invalid:['링크를 다시 확인해 주세요','주소가 잘렸거나 지난 링크예요. 받은 글에서 다시 눌러 주세요.']
    }[r.known&&s==='other_device'?'by_link':s]||['화면을 불러오지 못했어요','잠시 뒤 다시 열어 주세요.'];
    head=put(text[0],text[1]);
  }
  if(inApp||s==='reopen'){var back=el('a',s==='reopen'?'call':'call no','내 배차 보기');back.href='/driver';view.appendChild(back);}
  return head;
}
// quiet = 저절로 다시 확인. 화면을 막지 않고, 통신이 잠깐 끊기면 보던 화면을 그대로 둔다(운행 중에 주소가 사라지지 않게). 길어지면 guard 가 가린다.
function send(what,quiet){
  if(busy)return;
  if(!quiet){
    if((what==='accept'||what==='reject')&&!last.known&&!/^(82)?0?1[0-9]{8,9}$/.test(typed)){last.notice='phone';render(last).focus();again();return;}
    busy=true;view.querySelectorAll('button').forEach(function(b){b.disabled=true;});
  }
  var mine=++turn,asked=Date.now(),stay=moved,shown=!!last&&last.state==='accepted';clearTimeout(timer);
  var stop=new AbortController(),limit=setTimeout(function(){stop.abort();},15000);
  fetch('/api/driver-offer',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',signal:stop.signal,
    body:JSON.stringify({action:what,token:token,device:device(),seen:last&&last.seen||'',phone:what==='accept'||what==='reject'?typed:'',told:what==='accept'&&!!last.keepsPhone||undefined,step:what==='step'?pressed:undefined})})
  .then(function(res){return res.json();})
  .then(function(body){
    guard(); // 10분을 새 답으로 고쳐 세기 전에 먼저 본다 — 1초마다 도는 확인 사이에 온 답도 가린 뒤에 온 답으로 다룬다
    if(mine!==turn)return; // 그 사이 다른 단추를 눌렀거나 다른 링크를 열었다
    if(!body.ok)throw new Error('failed');
    // 단추의 답에는 누른 때만 있다. 보던 글은 두고 단추만 바꾼 뒤 바로 지금의 주소를 묻는다. 그 사이 주소가 바뀌었을 수 있어 길찾기는 그 답이 온 뒤에 나온다
    if(what==='step'&&body.data.state==='accepted'&&last&&last.state==='accepted'){busy=false;last.day=body.data.day;last.missed=false;render(last);ask();return;}
    var r=body.data,press=what==='accept'||what==='reject',just=what==='accept'&&r.state==='accepted';busy=false;if(just)wonAt=asked;
    if(press&&typed&&(r.state==='accepted'||r.state==='rejected'))myPhone(last&&last.driverName||r.driverName,typed);
    // 손님 정보(details)는 guest 로 물은 답에만 있다. 답은 물어본 뒤의 일을 모르므로, 묻고 나서 화면을 덮었다 열었거나 5초 넘게 걸린 답은 버리고 다시 묻는다.
    // 보던 화면은 느린 확인만으로 가리지 않는다(운행 중에 주소가 사라지지 않게).
    // due = 마지막으로 확인된 때에서 10분. 그 앞에 물은 답이 그 뒤에 오면, 이미 가려진 화면에서도 버리고 다시 묻는다.
    var due=Math.max(okAt,wonAt)+STALE;
    if(r.state==='accepted'&&(!r.details||stay!==moved||document.hidden||Date.now()-asked>(shown?20000:5000)||asked<due&&Date.now()>=due)){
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
    if(quiet){if(last&&last.day&&!last.day.map)soon=true;again();return;}
    busy=false;
    if(last&&last.state==='covered'){render(last).focus();again();return;}
    if(what==='step'&&last&&last.state==='accepted'){last.missed=true;render(last);again();return;} // 운행 중에 주소를 거두지 않는다
    last=null;stopRoad();
    // 수락이 저장됐는지 모른다 — 됐다고도 안 됐다고도 하지 않고 다시 확인하게 한다.
    put('연결이 끊겼어요',what==='accept'?'수락이 됐는지 아직 몰라요. 아래를 눌러 확인해 주세요.':'통신 상태를 보고 다시 눌러 주세요.').focus();
    action('다시 확인하기','go','view');
  })
  .then(function(){clearTimeout(limit);});
}
window.addEventListener('hashchange',function(){token=read();memory='';opened={};mapTexts={};last=null;okAt=wonAt=scrolled=0;busy=false;typed='';inApp=false;sender='';turn++;stopRoad();put('불러오는 중이에요');send('view');}); // 앞 배차의 손님 정보를 먼저 지우고, 10분도 보던 자리도 새로 센다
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
