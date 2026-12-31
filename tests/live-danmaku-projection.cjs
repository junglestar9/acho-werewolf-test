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
  else if(endpoint==='acho-screen-presets'){if(req.method()==='OPTIONS'||body.action==='list')return route.continue();return route.fulfill({status:403,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify({error:'fixture_read_only'})});}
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
  let testPage=originalPage.replace(marker,'window.__qaEnqueueScreenDanmaku=enqueueScreenDanmaku;'+marker);
  const loadMarker=" document.querySelectorAll('a[href]').forEach(link=>link.addEventListener('click',e=>{if(cloudPresetDirty||localSaveFailed)";
  assert(testPage.split(loadMarker).length===2,'preset load hook anchor changed');
  testPage=testPage.replace(loadMarker,' window.__qaLoadCloudPreset=loadCloudPreset;'+loadMarker);
  const styleMarker=".on('broadcast',{event:'room_danmaku_style'},msg=>{";
  assert(testPage.split(styleMarker).length===2,'preset style hook changed');
  testPage=testPage.replace(styleMarker,".on('broadcast',{event:'room_danmaku_style'},window.__qaStyleHandler=msg=>{");
  await screen.route('**/crossborder-v1/index.html',route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:testPage}));
  await screen.goto(base+'index.html#view=screen&room='+code+'&t=fixture-screen',{waitUntil:'domcontentloaded'});
  await screen.waitForFunction(()=>window.__achoLastScreenState?.players?.length===15&&document.querySelectorAll('#screen .ps-seat').length===15,{},{timeout:20000});
  await screen.evaluate(()=>document.fonts.ready);
  await screen.waitForFunction(()=>typeof window.__qaEnqueueScreenDanmaku==='function',{},{timeout:10000});
  // Exactly the saved cloud preset, read-only. No game room and no server writes.
  await screen.waitForFunction(()=>[...document.querySelectorAll('#psCloudPresetSelect option')].some(x=>x.textContent==='旧墓圣堂'),{},{timeout:30000});
  await screen.waitForFunction(()=>typeof window.__qaLoadCloudPreset==='function',{},{timeout:10000});
  await screen.evaluate(async()=>{
   const select=document.getElementById('psCloudPresetSelect'),option=[...select.options].find(x=>x.textContent==='旧墓圣堂');
   select.value=option.value;await window.__qaLoadCloudPreset();
  });
  await screen.waitForFunction(()=>document.getElementById('psCloudStatus')?.textContent.includes('已载入「旧墓圣堂」'),{},{timeout:45000});
  await screen.evaluate(()=>window.renderProjectionRoomPlayers?.(window.__achoLastScreenState.players));
  await screen.evaluate(async()=>{await Promise.all([...document.querySelectorAll('#screen img')].filter(i=>i.src&&i.style.display!=='none').map(i=>i.decode().catch(()=>{})));await document.fonts.ready;});
  await screen.waitForFunction(()=>typeof window.__qaStyleHandler==='function'&&!!window.__achoDanmakuFrameCloudUrl,{},{timeout:15000});
  const loaded=await screen.evaluate(()=>({name:document.querySelector('#psCloudPresetSelect').selectedOptions[0].textContent,hasBackground:document.getElementById('psPreview').classList.contains('has-custom-bg'),hasFrame:!!window.__achoDanmakuFrameCloudUrl,textColor:window.__achoGetProjectionDanmakuColor?.(),fontSize:window.__achoGetProjectionDanmakuSize?.(),hasTitle:!!document.querySelector('#screen .ps-table-title-image')?.src}));
  assert(loaded.name==='旧墓圣堂'&&loaded.hasBackground&&loaded.hasFrame&&loaded.fontSize===28&&loaded.textColor==='#000000','preset assets not loaded');
  out('PRESET_LOADED',loaded);
  await screen.evaluate(()=>window.__qaStyleHandler({payload:{frameUrl:window.__achoDanmakuFrameCloudUrl,textColor:window.__achoGetProjectionDanmakuColor?.(),fontSize:window.__achoGetProjectionDanmakuSize?.()}}));
  await screen.evaluate(async()=>{const img=new Image();img.src=window.__achoDanmakuFrameCloudUrl;await img.decode()});
  await screen.evaluate(()=>{for(const [seat,message] of [[2,'别急慢慢来'],[8,'认真听发言'],[14,'轮到谁了']])window.__qaEnqueueScreenDanmaku({seat,message,id:'visual-preset-'+seat})});
  const realtimeOk=false;
  await screen.waitForFunction(()=>document.querySelectorAll('.screen-danmaku-bubble').length>=3,{},{timeout:3000,polling:50});
  await new Promise(r=>setTimeout(r,250));
  const metrics=await screen.evaluate(()=>[...document.querySelectorAll('.screen-danmaku-bubble')].map(b=>{const p=[...document.querySelectorAll('#screen .ps-seat')].find(x=>Number(x.querySelector('.ps-number').textContent)===Number(b.dataset.seat));const br=b.getBoundingClientRect(),ar=p.querySelector('.ps-avatar').getBoundingClientRect(),s=getComputedStyle(b);return {seat:Number(b.dataset.seat),message:b.textContent,fontPx:parseFloat(s.fontSize),fontWeight:s.fontWeight,color:s.color,inside:br.left>=0&&br.right<=innerWidth&&br.top>=0&&br.bottom<=innerHeight,fitsText:b.scrollWidth<=b.clientWidth+1,gap:Math.hypot(Math.max(0,br.left-ar.right,ar.left-br.right),Math.max(0,br.top-ar.bottom,ar.top-br.bottom))}}));
  await screen.screenshot({path:dir+'/projection-1920x1080-preset-28px.png'});
  out('RENDER_METRICS',{width:1920,height:1080,metrics,realtimeOk});
  assert(metrics.length>=3&&metrics.every(m=>m.inside&&m.fitsText&&m.gap<120&&Math.abs(m.fontPx-28)<.3&&m.color==='rgb(0, 0, 0)'),'visual placement issue');
  // Verify the existing bubbles remain correctly positioned on a smaller projector too.
  await screen.setViewportSize({width:1366,height:768});
  await new Promise(r=>setTimeout(r,300));
  const resized=await screen.evaluate(()=>[...document.querySelectorAll('.screen-danmaku-bubble')].map(b=>{const r=b.getBoundingClientRect(),s=getComputedStyle(b);return {seat:Number(b.dataset.seat),fontPx:parseFloat(s.fontSize),inside:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight,fitsText:b.scrollWidth<=b.clientWidth+1}}));
  assert(resized.length>=3&&resized.every(x=>x.inside&&x.fitsText&&x.fontPx>=26),'resized bubbles clipped or too small');
  await screen.screenshot({path:dir+'/projection-1366x768-preset-28px.png'});
  out('RESIZED_METRICS',{width:1366,height:768,resized});
  out('PASS',{visualScreenshot:true,realtimeOk,syntheticRoomState:true,realPreset:true});
 }finally{await browser.close()}
}
main().catch(e=>{out('FAIL',{error:e.message.slice(0,250)});process.exitCode=1});
