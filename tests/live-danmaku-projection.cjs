// No rooms created: synthetic game state in isolated browser, actual app UI,
// actual Realtime transport on a unique QA-only topic if available.
const {chromium}=require('playwright'),fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const code='qa-danmaku-'+crypto.randomUUID(),started=new Date().toISOString();
const roster=Array.from({length:15},(_,i)=>({id:'fixture-'+(i+1),seat:i+1,name:'测试玩家'+(i+1),alive:true,online:true,status:'存活'}));
const state={roomCode:code,status:'in_game',phase:'day',round:1,gameStartedAt:started,players:roster,dayFlow:{stage:'discussion',deadline:Date.now()+300000},maxPlayers:15};
const out=(s,o={})=>console.log('DANMAKU_FIXTURE',s,JSON.stringify(o));
const base='http://127.0.0.1:8765/crossborder-v1/';
const dir='/tmp/danmaku-projection-qa';fs.mkdirSync(dir,{recursive:true});
async function fakeState(page,seat){
 await page.route('**/functions/v1/**',async route=>{
  const req=route.request(),endpoint=req.url().split('/').pop().split('?')[0];
  let body={};try{body=JSON.parse(req.postData()||'{}')}catch{}
  let data={ok:true};
  if(endpoint==='acho-werewolf-state'){
   data={ok:true,publicState:state,serverNow:Date.now(),...(body.mode==='player'?{me:{...roster[seat-1],effectCards:[]},role:'villager',roleName:'平民',identityRole:'villager',identityRoleName:'平民',roleActions:[],nightActionSubmitted:[],canWolfChat:false,wolfChat:[],openingOperationsCompleted:true}:{} )};
  }else if(endpoint==='acho-werewolf-room'){data={ok:true,playerTopic:'fixture-audience-'+code+'-'+seat,topic:'fixture-audience-'+code+'-'+seat};}
  else if(endpoint==='acho-room-avatars'){data={ok:true,avatars:[],records:[],urls:[]};}
  else if(endpoint==='acho-screen-presets'){data={ok:true,presets:[],items:[]};}
  await route.fulfill({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'},body:JSON.stringify(data)});
 });
}
async function main(){
 const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),args:['--no-sandbox']});
 try{
  const screen=await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1});await fakeState(screen,1);
  // Expose the actual renderer from its private script scope for this test fixture only.
  const originalPage=fs.readFileSync('crossborder-v1/index.html','utf8');
  const marker='function placeScreenDanmaku(bubble,player)';
  assert(originalPage.split(marker).length===2,'renderer hook anchor changed');
  const testPage=originalPage.replace(marker,'window.__qaEnqueueScreenDanmaku=enqueueScreenDanmaku;'+marker);
  await screen.route('**/crossborder-v1/index.html',route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:testPage}));
  await screen.goto(base+'index.html#view=screen&room='+code+'&t=fixture-screen',{waitUntil:'domcontentloaded'});
  await screen.waitForFunction(()=>window.__achoLastScreenState?.players?.length===15&&document.querySelectorAll('#screen .ps-seat').length===15,{},{timeout:20000});
  await screen.evaluate(()=>document.fonts.ready);
  await screen.waitForFunction(()=>typeof window.__qaEnqueueScreenDanmaku==='function',{},{timeout:10000});
  let realtimeOk=false;
  try{await screen.waitForFunction(()=>window.__achoGetRoomRealtimeState?.().ready===true,{},{timeout:12000});
   const player=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true});await fakeState(player,8);
   await player.addInitScript(session=>{localStorage.setItem('acho_ww_player_session_v1',JSON.stringify(session));sessionStorage.setItem('acho_ww_session_v1',JSON.stringify(session));},{mode:'player',code,player:'fixture-player-token-8',me:roster[7]});
   await player.goto(base+'player.html?entry=player',{waitUntil:'domcontentloaded'});
   await player.waitForFunction(()=>document.getElementById('playerDanmakuInput')?.dataset.bound==='1'&&window.__achoGetRoomRealtimeState?.().ready===true,{},{timeout:15000});
   const confirm=player.locator('#identityRevealConfirm');if(await confirm.isVisible())await confirm.click({timeout:8000});
   await player.locator('#playerDanmakuInput').fill('认真听发言');
   await player.locator('#playerDanmakuSend').click({timeout:8000});
   await screen.waitForFunction(()=>[...document.querySelectorAll('.screen-danmaku-bubble')].some(b=>b.dataset.seat==='8'&&b.textContent==='认真听发言'),{},{timeout:8000,polling:80});
   realtimeOk=true;out('REALTIME_CLICK_CONFIRMED',{seat:8,syntheticRoomState:true,realTransport:true});
   // Add two additional synthetic visual samples through the actual renderer while first live bubble remains.
   await screen.evaluate(()=>{window.__qaEnqueueScreenDanmaku({seat:2,message:'别急慢慢来',id:'visual-test-2'});window.__qaEnqueueScreenDanmaku({seat:14,message:'轮到谁了',id:'visual-test-14'})});
  }catch(e){
   out('REALTIME_CLICK_UNVERIFIED',{reason:e.name,detail:e.message.slice(0,180),syntheticRoomState:true});
   // Render explicit synthetic sample messages using the existing receiver function, without editing application CSS.
   await screen.evaluate(()=>{for(const [seat,message] of [[2,'别急慢慢来'],[8,'认真听发言'],[14,'轮到谁了']])window.__qaEnqueueScreenDanmaku({seat,message,id:'visual-fallback-'+seat})});
  }
  await screen.waitForFunction(()=>document.querySelectorAll('.screen-danmaku-bubble').length>=3,{},{timeout:3000,polling:50});
  await new Promise(r=>setTimeout(r,250));
  const metrics=await screen.evaluate(()=>[...document.querySelectorAll('.screen-danmaku-bubble')].map(b=>{const p=[...document.querySelectorAll('#screen .ps-seat')].find(x=>Number(x.querySelector('.ps-number').textContent)===Number(b.dataset.seat));const br=b.getBoundingClientRect(),ar=p.querySelector('.ps-avatar').getBoundingClientRect(),s=getComputedStyle(b);return {seat:Number(b.dataset.seat),message:b.textContent,fontPx:parseFloat(s.fontSize),fontWeight:s.fontWeight,color:s.color,inside:br.left>=0&&br.right<=innerWidth&&br.top>=0&&br.bottom<=innerHeight,fitsText:b.scrollWidth<=b.clientWidth+1,gap:Math.hypot(Math.max(0,br.left-ar.right,ar.left-br.right),Math.max(0,br.top-ar.bottom,ar.top-br.bottom))}}));
  await screen.screenshot({path:dir+'/projection-1920x1080.png'});
  out('RENDER_METRICS',{width:1920,height:1080,metrics,realtimeOk});
  assert(metrics.length>=3&&metrics.every(m=>m.inside&&m.fitsText&&m.gap<120),'visual placement issue');
  out('PASS',{visualScreenshot:true,realtimeOk,syntheticRoomState:true});
 }finally{await browser.close()}
}
main().catch(e=>{out('FAIL',{error:e.message.slice(0,250)});process.exitCode=1});
