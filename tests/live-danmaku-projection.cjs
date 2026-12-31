// Authorized isolated preview visual QA. Real game API, real player buttons,
// actual screen renderer and Supabase realtime broadcast, no synthetic screenshots.
const {chromium}=require('playwright');
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const src=fs.readFileSync('crossborder-v1/host.html','utf8');
const cfg=src.match(/const\s+URL\s*=\s*['"]([^'"]+)['"]\s*,\s*KEY\s*=\s*['"]([^'"]+)['"]/);
assert(cfg,'existing frontend configuration unavailable');
const [_,url,key]=cfg;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const out=(s,o={})=>console.log('DANMAKU_QA',s,JSON.stringify(o));
let roomCode='',hostToken='',browser,stage='create room';
async function api(fn,body){
 const endpoint='acho-werewolf-'+fn+(['host','day','resolve'].includes(fn)?'-test':'');
 const response=await fetch(url+'/functions/v1/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
 let d;try{d=await response.json()}catch{throw Error('non-JSON response '+endpoint)}
 if(!response.ok||d.error)throw Error(endpoint+' '+(d.error||response.status));
 return d;
}
const host=(action,opts={})=>api('host',{roomCode,hostToken,action,...opts});
const base='http://127.0.0.1:8765/crossborder-v1/';
async function main(){
 fs.mkdirSync('/tmp/danmaku-projection-qa',{recursive:true});
 let room;
 for(let n=0;n<3;n++){
  roomCode=String(crypto.randomInt(100000,1000000));
  try{room=await api('room',{action:'create_room',roomCode,maxPlayers:15});break}catch(e){if(!e.message.includes('room_code_taken')||n===2)throw e}
 }
 roomCode=room.roomCode;hostToken=room.hostSessionToken||room.credentials?.hostSessionToken;
 const screenToken=room.screenTopic||room.credentials?.screenTopic;
 assert(roomCode&&hostToken&&screenToken,'missing isolated room credentials');
 const actors=[];
 for(let i=1;i<=15;i++){
  const r=await api('room',{action:'join_room',roomCode,name:'测试座位'+i,joinRequestId:crypto.randomBytes(16).toString('hex')});
  assert(r.playerToken&&r.me?.seat,'test player join failed');
  actors.push({seat:Number(r.me.seat),token:r.playerToken,me:r.me});
 }
 assert(actors.length===15&&new Set(actors.map(x=>x.token)).size===15,'test roster incorrect');
 out('ROOM_CREATED',{roomCode,players:actors.length});
 stage='start isolated game';
 await host('set_roles',{roles:{wolf:4,witch:1,seer:1,hunter:1,villager:8}});
 await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});
 await host('start_game');
 stage='launch browser';
 browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),args:['--no-sandbox']});
 const screenPages=[];
 for(const [width,height] of [[1920,1080],[1366,768]]){
  const screen=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
  // Legitimate screen credential issued by the same isolated room.
  await screen.goto(base+'index.html#view=screen&room='+encodeURIComponent(roomCode)+'&t='+encodeURIComponent(screenToken),{waitUntil:'domcontentloaded',timeout:45000});
  await screen.waitForFunction(()=>window.__achoLastScreenState?.players?.length===15&&document.querySelectorAll('#screen .ps-seat,#screen .screen-player').length>=15,{},{timeout:45000});
  await screen.waitForFunction(()=>window.__achoGetRoomRealtimeState?.().ready===true,{},{timeout:25000});
  await screen.evaluate(()=>document.fonts.ready);
  await screen.evaluate(()=>{
   window.__qaReceived=[];window.__qaBubbles=[];window.__qaErrors=[];
   const original=window.enqueueScreenDanmaku;
   if(typeof original==='function')window.enqueueScreenDanmaku=item=>{window.__qaReceived.push({seat:item.seat,message:item.message});try{return original(item)}catch(e){window.__qaErrors.push(e.name+': '+e.message);throw e}};
   new MutationObserver(()=>{for(const b of document.querySelectorAll('.screen-danmaku-bubble')){const key=b.dataset.seat+':'+b.textContent;if(!window.__qaBubbles.includes(key))window.__qaBubbles.push(key)}}).observe(document.body,{childList:true,subtree:true});
  });
  screenPages.push({screen,width,height});
 }
 stage='open individual player browser sessions';
 const sends=[{seat:2,message:'别急慢慢来'},{seat:8,message:'认真听发言'},{seat:14,message:'轮到谁了'}];
 const pages=await Promise.all(sends.map(async m=>{
  const a=actors.find(x=>x.seat===m.seat);
  const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true});
  await page.addInitScript(session=>{sessionStorage.setItem('acho_ww_session_v1',JSON.stringify(session));localStorage.setItem('acho_ww_player_session_v1',JSON.stringify(session));},{mode:'player',code:roomCode,player:a.token,me:a.me});
  await page.goto(base+'player.html?entry=player&rev=danmaku-ack-v1',{waitUntil:'domcontentloaded',timeout:45000});
  await page.locator('#playerDanmakuInput').waitFor({state:'visible',timeout:45000});
  await page.waitForFunction(()=>window.__achoGetRoomRealtimeState?.().ready===true,{},{timeout:25000});
  await page.evaluate(()=>{
   window.__qaSent=[];window.__qaHints=[];
   const channel=window.__achoGetRoomRealtimeState().channel,original=channel.send.bind(channel);
   channel.send=async (...args)=>{const isDanmaku=args[0]?.event==='room_danmaku';try{const r=await original(...args);if(isDanmaku)window.__qaSent.push({seat:args[0].payload.seat,message:args[0].payload.message,result:typeof r==='string'?r:'non-string'});return r}catch(e){if(isDanmaku)window.__qaSent.push({error:e.name});throw e}};
   const hint=document.getElementById('playerDanmakuHint');new MutationObserver(()=>window.__qaHints.push(hint.textContent)).observe(hint,{childList:true,subtree:true,characterData:true});
  });
  await page.locator('#playerDanmakuInput').fill(m.message);
  return {page,...m};
 }));
 stage='send real player messages and capture actual screen';
 for(const state of screenPages){await state.screen.evaluate(()=>window.scrollTo(0,0))}
 const captured=[];
 for(const x of pages){
  await x.page.locator('#playerDanmakuSend').click({timeout:10000});
  await Promise.all(screenPages.map(({screen})=>screen.waitForFunction(m=>[...document.querySelectorAll('.screen-danmaku-bubble')].some(b=>Number(b.dataset.seat)===m.seat&&b.textContent===m.message),{seat:x.seat,message:x.message},{timeout:5500,polling:80}).catch(()=>null)));
  const details=await x.page.evaluate(()=>({sent:window.__qaSent,hints:window.__qaHints.slice(-6),input:document.getElementById('playerDanmakuInput')?.value,button:document.getElementById('playerDanmakuSend')?.disabled}));
  out('SENDER_RESULT',{seat:x.seat,...details});
  for(const z of screenPages){const diagnostic=await z.screen.evaluate(()=>({received:window.__qaReceived,bubbles:window.__qaBubbles,errors:window.__qaErrors,active:document.querySelectorAll('.screen-danmaku-bubble').length}));out('SCREEN_DIAGNOSTIC',{width:z.width,seat:x.seat,...diagnostic});}
  // Take immediate verified screenshots; the actual UI removes a bubble after its short lifetime.
  const snaps=await Promise.all(screenPages.map(async ({screen,width,height})=>{
   const d=await screen.evaluate(m=>{const b=[...document.querySelectorAll('.screen-danmaku-bubble')].find(el=>Number(el.dataset.seat)===m.seat&&el.textContent===m.message);const p=[...document.querySelectorAll('#screen .ps-seat,#screen .screen-player')].find(el=>Number(el.querySelector('.screen-seat,.ps-number,[data-part="number"]')?.textContent)===m.seat);if(!b||!p)return null;const br=b.getBoundingClientRect(),ar=(p.querySelector('.screen-avatar,.ps-avatar')||p).getBoundingClientRect(),st=getComputedStyle(b);return {seat:m.seat,message:b.textContent,fontPx:parseFloat(st.fontSize),fontWeight:st.fontWeight,color:st.color,gap:Math.hypot(Math.max(0,br.left-ar.right,ar.left-br.right),Math.max(0,br.top-ar.bottom,ar.top-br.bottom)),inside:br.left>=0&&br.right<=innerWidth&&br.top>=0&&br.bottom<=innerHeight,fitsText:b.scrollWidth<=b.clientWidth+1,rect:{x:br.x,y:br.y,w:br.width,h:br.height}}},{seat:x.seat,message:x.message});
   if(d){await screen.screenshot({path:'/tmp/danmaku-projection-qa/projection-'+width+'x'+height+'-seat'+x.seat+'.png',timeout:10000});out('SCREEN_RENDERED',{width,height,...d})}
   return d;
  }));
  captured.push(...snaps.filter(Boolean));
 }
 for(const {screen,width,height} of screenPages){await screen.screenshot({path:'/tmp/danmaku-projection-qa/diagnostic-'+width+'x'+height+'.png',timeout:10000});}
 assert(captured.length===sends.length*screenPages.length,'not all messages visibly captured');
 assert(captured.every(d=>d.inside&&d.fitsText&&d.gap<120),'bubble clipped or far from seat');
 out('PASS',{messages:sends.length,screenSizes:screenPages.length,observations:captured.length});
 return;
 const result=await Promise.all(screenPages.map(async({screen,width,height})=>{
  const layout=await screen.evaluate(expected=>expected.map(m=>{
   const bubble=[...document.querySelectorAll('.screen-danmaku-bubble')].find(x=>Number(x.dataset.seat)===m.seat);
   const player=[...document.querySelectorAll('#screen .ps-seat,#screen .screen-player')].find(x=>Number(x.querySelector('.screen-seat,.ps-number,[data-part="number"]')?.textContent)===m.seat);
   if(!bubble||!player)return {seat:m.seat,missing:true};
   const b=bubble.getBoundingClientRect(),a=(player.querySelector('.screen-avatar,.ps-avatar')||player).getBoundingClientRect(),style=getComputedStyle(bubble);
   const gap=Math.hypot(Math.max(0,b.left-a.right,a.left-b.right),Math.max(0,b.top-a.bottom,a.top-b.bottom));
   return {seat:m.seat,message:bubble.textContent,fontPx:parseFloat(style.fontSize),fontWeight:style.fontWeight,color:style.color,bg:style.backgroundImage,rect:{x:b.x,y:b.y,w:b.width,h:b.height},avatar:{x:a.x,y:a.y,w:a.width,h:a.height},gap,fitsText:bubble.scrollWidth<=bubble.clientWidth+1,inside:b.left>=0&&b.right<=innerWidth&&b.top>=0&&b.bottom<=innerHeight};
  }),sends);
  await screen.screenshot({path:'/tmp/danmaku-projection-qa/projection-'+width+'x'+height+'.png',timeout:10000});
  out('SCREEN_RENDERED',{width,height,layout});
  assert(layout.every(x=>!x.missing&&x.inside&&x.fitsText&&x.gap<120),'bubble missing, clipped or far from its seat');
  return layout;
 }));
 assert(result.length===2,'missing screen render');
 out('PASS',{messages:sends.length,screenSizes:result.length});
}
main().catch(e=>{out('FAIL',{stage,message:e.message.replace(/([?#&](?:t|token)=)[^&\s]+/gi,'$1[redacted]').slice(0,200)});process.exitCode=1}).finally(async()=>{
 if(browser)await browser.close().catch(()=>{});
 if(hostToken&&roomCode){try{await host('end_game');out('ISOLATED_TEST_ENDED',{roomCode})}catch{out('ISOLATED_TEST_LEFT_TO_EXPIRE',{roomCode})}}
});