// End-to-end isolated game QA. No production player data, no preset writes.
const {chromium}=require('playwright'),fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const cfg=fs.readFileSync('crossborder-v1/host.html','utf8').match(/const\s+URL\s*=\s*['"]([^'"]+)['"]\s*,\s*KEY\s*=\s*['"]([^'"]+)['"]/);
assert(cfg,'frontend config unavailable');
const [,url,key]=cfg,base='http://127.0.0.1:8765/crossborder-v1/',origin='http://127.0.0.1:8765';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const out=(step,result={})=>console.log('E2E_QA',step,JSON.stringify(result)); 
let roomCode='',hostToken='',recovery='',browser,stage='create',failures=[];
const secrets=new Set([key]);
function safe(error){let s=String(error?.message||error).split('\n')[0];for(const t of secrets)if(t)s=s.split(t).join('[redacted]');return s.replace(/([?#&](?:t|token)=)[^&\s]+/gi,'$1[redacted]').slice(0,220)}
async function api(fn,body){const endpoint='acho-werewolf-'+fn;const r=await fetch(url+'/functions/v1/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json','apikey':key},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});const d=await r.json();if(!r.ok||d.error)throw Error(endpoint+' '+(d.error||r.status));return d}
const host=(action,opts={})=>api('host',{roomCode,hostToken,action,...opts});
const getState=(mode,token)=>api('state',{mode,roomCode,...(mode==='host'?{hostToken:token}:{playerToken:token})});
const wait=(page,fn,arg,ms=40000)=>page.waitForFunction(fn,arg,{timeout:ms});
function watch(page,mode){
 const log={state:[],errors:[],requests:0};
 page.on('response',async r=>{if(!r.url().includes('/functions/v1/acho-werewolf-state')||r.request().method()!=='POST')return;try{const b=r.request().postDataJSON();if(b.mode!==mode||b.roomCode!==roomCode)return;const d=await r.json();if(d.ok&&d.publicState)log.state.push({at:Date.now(),phase:d.publicState.phase,status:d.publicState.status,round:d.publicState.round,gameStartedAt:d.publicState.gameStartedAt||null,count:d.publicState.players?.length,seat:d.me?.seat,role:d.roleName,alive:d.me?.alive})}catch{}});
 page.on('requestfailed',r=>{if(r.url().includes('/functions/v1/acho-werewolf-state'))log.requests++});
 page.on('pageerror',e=>{if(log.errors.length<8)log.errors.push(safe(e))});
 return log;
}
async function noPresetWrites(page){await page.route('**/functions/v1/acho-screen-presets',async r=>{const q=r.request();let b={};try{b=q.postDataJSON()}catch{} if(q.method()==='OPTIONS'||b?.action==='list')return r.continue();return r.fulfill({status:403,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:'{"error":"qa_read_only"}'})})}
async function sessionPage(mode,session,mobile=false){
 const k='acho_ww_'+mode+'_session_v1';
 const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1366,height:768},isMobile:mobile,hasTouch:mobile,storageState:{cookies:[],origins:[{origin,localStorage:[{name:k,value:JSON.stringify(session)}]}]}});
 const page=await context.newPage();await noPresetWrites(page);const log=watch(page,mode);
 await page.goto(base+mode+'.html?entry='+mode,{waitUntil:'domcontentloaded',timeout:45000});
 return {context,page,log};
}
async function playerReady(x,seat,active=true){
 await wait(x.page,({seat,code,active})=>{const info=document.querySelector('#playerInfo')?.textContent||'',role=document.querySelector('#role')?.textContent||'';return info.includes(code)&&info.includes(seat+' 号')&&document.querySelector('#playerDanmakuInput')?.dataset.bound==='1'&&(!active||!!role&&role!=='等待分配身份')},{seat,code:roomCode,active});
 await wait(x.page,code=>{const st=window.__achoGetRoomRealtimeState?.();return st?.ready&&st.roomCode===code},roomCode,30000);
 const modal=x.page.locator('#identityRevealConfirm');if(await modal.isVisible())await modal.click({timeout:10000});
 await wait(x.page,()=>{const m=document.querySelector('#identityRevealModal');return !m||m.classList.contains('hidden')||getComputedStyle(m).display==='none'},null,10000);
 return x.page.evaluate(()=>({role:document.querySelector('#role')?.textContent,info:document.querySelector('#playerInfo')?.textContent,bound:document.querySelector('#playerDanmakuInput')?.dataset.bound,modal:!!document.querySelector('#identityRevealModal:not(.hidden)'),ready:window.__achoGetRoomRealtimeState?.().ready}));
}
async function hostReady(x,active=true){await wait(x.page,({code,active})=>{const t=document.querySelector('#hostInfo')?.textContent||'';return t.includes(code)&&t.includes('已同步 15 名玩家')&&(!active||t.includes('游戏进行中'))},{code:roomCode,active});return x.page.locator('#hostInfo').textContent()}
async function stageTest(name,fn){stage=name;try{await fn();out('PASS_'+name)}catch(e){failures.push(name);out('FAIL_'+name,{error:safe(e)})}}
async function screenPage(){
 const page=await browser.newPage({viewport:{width:1920,height:1080}});await noPresetWrites(page);watch(page,'screen');
 const original=fs.readFileSync('crossborder-v1/index.html','utf8'),marker=" document.querySelectorAll('a[href]').forEach(link=>link.addEventListener('click',e=>{if(cloudPresetDirty||localSaveFailed)";
 assert(original.split(marker).length===2,'preset hook changed');
 await page.route('**/crossborder-v1/index.html',r=>r.fulfill({status:200,contentType:'text/html; charset=utf-8',body:original.replace(marker,' window.__qaLoadCloudPreset=loadCloudPreset;'+marker)}));
 await page.goto(base+'index.html#view=screen&room='+roomCode+'&t='+encodeURIComponent(screenToken),{waitUntil:'domcontentloaded',timeout:45000});
 await wait(page,()=>window.__achoLastScreenState?.players?.length===15&&document.querySelectorAll('#screen .ps-seat,#screen .screen-player').length>=15,null);
 await wait(page,()=>window.__achoGetRoomRealtimeState?.().ready===true,null,30000);
 await wait(page,()=>[...document.querySelectorAll('#psCloudPresetSelect option')].some(x=>x.textContent==='旧墓圣堂'),null,30000);
 await page.evaluate(async()=>{const sel=document.querySelector('#psCloudPresetSelect');sel.value=[...sel.options].find(x=>x.textContent==='旧墓圣堂').value;await window.__qaLoadCloudPreset()});
 await wait(page,()=>window.__achoGetProjectionDanmakuSize?.()===28,null,15000);
 await page.evaluate(()=>{window.__qaBubbles=[];new MutationObserver(()=>{for(const b of document.querySelectorAll('.screen-danmaku-bubble')){const v={seat:Number(b.dataset.seat),message:b.textContent,font:parseFloat(getComputedStyle(b).fontSize),time:Date.now()};if(!window.__qaBubbles.some(x=>x.seat===v.seat&&x.message===v.message))window.__qaBubbles.push(v)}}).observe(document.body,{childList:true,subtree:true})});
 out('SCREEN_READY',{preset:'旧墓圣堂',font:await page.evaluate(()=>window.__achoGetProjectionDanmakuSize())});
 return page;
}
let screenToken='';
async function send(x,screen,seat,message){const p=x.page;await playerReady(x,seat);
 await p.locator('#playerDanmakuInput').fill(message);
 await p.evaluate(()=>{window.__qaSent=[];const c=window.__achoGetRoomRealtimeState().channel;if(!c.__qaWrapped){const send=c.send.bind(c);c.send=async a=>{const r=await send(a);if(a?.event==='room_danmaku')window.__qaSent.push({seat:a.payload.seat,result:r});return r};c.__qaWrapped=true;}});
 const before=Date.now();
 await p.locator('#playerDanmakuSend').click({timeout:10000});
 await wait(p,()=>window.__qaSent?.length>0,null,12000).catch(()=>{});
 const sender=await p.evaluate(()=>({sent:window.__qaSent,hint:document.querySelector('#playerDanmakuHint').textContent,input:document.querySelector('#playerDanmakuInput').value,bound:document.querySelector('#playerDanmakuInput').dataset.bound,modal:!!document.querySelector('#identityRevealModal:not(.hidden)'),ready:window.__achoGetRoomRealtimeState?.().ready}));
 out('SENDER',{seat,...sender});
 await wait(screen,m=>window.__qaBubbles.some(x=>x.seat===m.seat&&x.message===m.message),{seat,message},10000);
 const bubble=await screen.evaluate(m=>window.__qaBubbles.find(x=>x.seat===m.seat&&x.message===m.message),{seat,message});
 out('RECEIVED',{seat,message,latencyMs:bubble.time-before,font:bubble.font});
 assert(sender.sent.some(x=>x.result==='ok')&&sender.input==='','sender has no successful acknowledgment');
 assert(bubble.font>=27,'saved font not applied');
}
async function main(){
 let room;for(let i=0;i<3;i++){roomCode=String(crypto.randomInt(100000,1000000));try{room=await api('room',{action:'create_room',roomCode,maxPlayers:15});break}catch(e){if(!e.message.includes('room_code_taken')||i===2)throw e}}
 roomCode=room.roomCode;hostToken=room.hostSessionToken||room.credentials?.hostSessionToken;recovery=room.hostToken||room.credentials?.hostToken;screenToken=room.screenTopic||room.credentials?.screenTopic;
 assert(roomCode&&hostToken&&recovery&&screenToken,'missing room credential');[hostToken,recovery,screenToken].forEach(t=>secrets.add(t));
 const actors=[];for(let i=1;i<=15;i++){const d=await api('room',{action:'join_room',roomCode,name:'测试座位'+i,joinRequestId:crypto.randomBytes(16).toString('hex')});assert(d.playerToken&&d.me?.seat,'join failed');secrets.add(d.playerToken);actors.push({seat:Number(d.me.seat),token:d.playerToken,me:d.me})}
 out('ROOM_CREATED',{roomCode,players:actors.length});
 browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),args:['--no-sandbox']});
 stage='open browser sessions';
 const hc=await sessionPage('host',{mode:'host',code:roomCode,host:hostToken,hostRecovery:recovery,deviceId:room.deviceId||'',hostSlot:Number(room.hostSlot||1),screen:screenToken});
 const selected=[2,8,14].map(seat=>actors.find(x=>x.seat===seat)),ps=await Promise.all(selected.map(a=>sessionPage('player',{mode:'player',code:roomCode,player:a.token,me:a.me},true)));
 await Promise.all([hostReady(hc,false),...ps.map((x,i)=>playerReady(x,selected[i].seat,false))]);
 await stageTest('basic_only_host_ui',async()=>{
  assert(!(await hc.page.locator('[data-host-page="conflicts"]').isVisible()),'advanced conflicts tab visible');
  await hc.page.locator('[data-assign-player-seat="2"]').click({timeout:10000});
  await hc.page.locator('#playerAssignModal').waitFor({state:'visible',timeout:10000});
  assert(!(await hc.page.locator('[data-assignment-tab="awakening"]').isVisible())&&!(await hc.page.locator('[data-assignment-tab="effects"]').isVisible()),'advanced assignment tabs visible');
  await hc.page.locator('[data-assign-role="wolf"]').click();
  await hc.page.locator('#assignPlayerSave').click();
  await hc.page.locator('#playerAssignModal').waitFor({state:'hidden',timeout:15000});
  const st=await getState('host',hostToken);
  assert(st.engineState.manualRoleMode===true&&st.engineState.manualAssignments['2']==='wolf','manual role did not save');
  out('BASIC_ROLE_ASSIGNMENT',{seat:2,role:'wolf',awakeningAndEffectsHidden:true});
 });
 let screen;
 await stageTest('screen_saved_preset',async()=>{screen=await screenPage()});
 stage='start normal game';
 await host('set_roles',{roles:{wolf:4,witch:1,seer:1,hunter:1,villager:8}});
 await host('set_flow_modes',{nightMode:'auto',dayMode:'auto'});await host('start_game');
 const started=await getState('host',hostToken);assert(started.engineState.players.length===15&&started.engineState.players.every(p=>!(p.effectCards||[]).length&&!(p.awakeningSkills||[]).length),'advanced items unexpectedly issued');
 out('BASIC_ONLY_START',{players:15,awakening:0,effects:0});
 await Promise.all([hostReady(hc),...ps.map(async(x,i)=>{const d=await playerReady(x,selected[i].seat);out('HYDRATED',{seat:selected[i].seat,...d})})]);
 if(screen)await stageTest('real_danmaku',async()=>{for(let i=0;i<ps.length;i++)await send(ps[i],screen,selected[i].seat,['认真听发言','别急慢慢来','轮到谁了'][i])});
 const p=ps[0],a=selected[0],before=await getState('player',a.token);
 assert(before.me.seat===a.seat&&before.publicState.status==='in_game');
 await stageTest('player_network_reconnect',async()=>{
  const at=Date.now();await p.context.setOffline(true);await sleep(8500);await p.context.setOffline(false);const restored=Date.now();
  await wait(p.page,()=>navigator.onLine,null,15000);
  for(let i=0;i<40&&!p.log.state.some(s=>s.at>=restored);i++)await sleep(1000);
  assert(p.log.state.some(s=>s.at>=restored&&s.seat===a.seat&&s.role===before.roleName&&s.status==='in_game'),'no matching player state received after restoring network');
  const d=await playerReady(p,a.seat);assert(d.role===before.roleName,'role changed');
  out('PLAYER_NETWORK',{seat:a.seat,role:d.role,outageMs:restored-at,stateFailures:p.log.requests,recoveredMs:p.log.state.find(s=>s.at>=restored).at-restored});
 });
 await stageTest('player_reload',async()=>{
  await p.page.reload({waitUntil:'domcontentloaded',timeout:45000});
  const d=await playerReady(p,a.seat);assert(d.role===before.roleName,'role changed after refresh');
  const st=await getState('player',a.token);assert(st.me.seat===a.seat&&st.roleName===before.roleName&&st.publicState.players.length===15,'seat/role/roster changed');
  out('PLAYER_RELOAD',{seat:a.seat,role:d.role,players:st.publicState.players.length,phase:st.publicState.phase});
 });
 if(screen)await stageTest('danmaku_after_reconnect',()=>send(p,screen,a.seat,'我回来了'));
 await stageTest('host_network_reconnect',async()=>{
  await hc.context.setOffline(true);await sleep(8500);await hc.context.setOffline(false);const restored=Date.now();
  for(let i=0;i<40&&!hc.log.state.some(s=>s.at>=restored);i++)await sleep(1000);
  assert(hc.log.state.some(s=>s.at>=restored&&s.count===15&&s.status==='in_game'),'no matching host state received after restoring network');
  out('HOST_NETWORK',{info:await hostReady(hc),failedRequests:hc.log.requests,recoveredMs:hc.log.state.find(s=>s.at>=restored).at-restored});
 });
 await stageTest('host_reload',async()=>{await hc.page.reload({waitUntil:'domcontentloaded',timeout:45000});const info=await hostReady(hc);out('HOST_RELOAD',{info})});
 await stageTest('host_recovery_new_browser',async()=>{
  await hc.context.close();
  const c=await browser.newContext({viewport:{width:1366,height:768}}),page=await c.newPage();await noPresetWrites(page);watch(page,'host');
  await page.goto(base+'host.html?entry=host',{waitUntil:'domcontentloaded',timeout:45000});
  await page.locator('#hostRestoreCode').fill(roomCode);await page.locator('#hostRestoreToken').fill(recovery);await page.locator('#restoreHost').click({timeout:10000});
  await wait(page,()=>!!JSON.parse(localStorage.getItem('acho_ww_host_session_v1')||'null')?.host,null,30000);
  const token=await page.evaluate(()=>JSON.parse(localStorage.getItem('acho_ww_host_session_v1')||'null')?.host);assert(token,'recovered host token missing');secrets.add(token);hostToken=token;const info=await hostReady({page});
  const state=await getState('host',hostToken);assert(state.publicState.status==='in_game'&&state.publicState.players.length===15,'wrong recovered state');
  out('HOST_NEW_BROWSER',{info,players:state.publicState.players.length,phase:state.publicState.phase,round:state.publicState.round});
 });
 for(const [i,x] of ps.entries())out('PLAYER_DIAGNOSTIC',{seat:selected[i].seat,pageErrors:x.log.errors,stateResponses:x.log.state.length});
 out('SUMMARY',{failures,roomCode});if(failures.length)process.exitCode=1;
}
main().catch(e=>{out('FATAL',{stage,error:safe(e)});process.exitCode=1}).finally(async()=>{if(browser)await browser.close().catch(()=>{});if(hostToken&&roomCode){try{await host('end_game');out('ISOLATED_TEST_ENDED',{roomCode})}catch(e){out('ISOLATED_TEST_LEFT_TO_EXPIRE',{roomCode,error:safe(e)})}}});
