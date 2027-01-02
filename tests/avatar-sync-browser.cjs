const {chromium}=require('playwright'),assert=require('node:assert/strict');
const base='http://127.0.0.1:8765/crossborder-v1/',sleep=ms=>new Promise(r=>setTimeout(r,ms));
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+A5xQAAAAASUVORK5CYII=','base64');
const realtimeStub="window.__fixtureChannels=[];window.supabase={createClient:()=>({channel(topic){const handlers={};const c={topic,on(type,filter,fn){handlers[filter.event]=fn;return c},subscribe(fn){queueMicrotask(()=>fn('SUBSCRIBED'));return c},send(){return Promise.resolve('ok')},handlers};window.__fixtureChannels.push(c);return c},removeChannel(){return Promise.resolve('ok')}})};window.__fixtureReceive=(topic,event,payload)=>{for(const c of window.__fixtureChannels)if(c.topic===topic&&c.handlers[event])c.handlers[event]({payload})}";
(async()=>{const browser=await chromium.launch({headless:true,args:['--no-sandbox']});try{
 for(const viewport of [{width:1280,height:800},{width:390,height:844}]){
  const ctx=await browser.newContext({viewport});const player=await ctx.newPage(),screen=await ctx.newPage();const errors=[];
  for(const p of [player,screen])p.on('pageerror',e=>errors.push(e.message));
  let version=1,uploaded='',stateRead=0,screenReads=0,saveCalls=0,releaseLatest,holdLatest=new Promise(r=>releaseLatest=r),avatarAt=0;
  const original={id:'fixture-player',seat:2,name:'测试玩家',alive:true,online:true,status:'存活',awakeningSkills:[],effectCards:[],avatar:null,customAvatar:null};
  function current(){return {...original,avatar:uploaded||null,customAvatar:uploaded||null}}
  await ctx.route('**/*',async route=>{const req=route.request(),u=req.url(),send=body=>route.fulfill({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify(body)});
   if(u.endsWith('/supabase.min.js'))return route.fulfill({status:200,contentType:'text/javascript',body:realtimeStub});
   if(u.startsWith('http://127.0.0.1:8765/'))return route.continue();
   if(u.includes('fonts.googleapis.com'))return route.fulfill({status:200,contentType:'text/css',body:''});
   if(u.includes('/functions/v1/acho-werewolf-room')&&req.postDataJSON()?.action==='join_room')return send({ok:true,roomCode:'123456',playerToken:'fixture-token',me:original});
   if(u.includes('/functions/v1/acho-werewolf-player')&&req.postDataJSON()?.action==='update_avatar'){
    saveCalls++;uploaded=req.postDataJSON().avatar;version=2;avatarAt=Date.now();
    await screen.evaluate(()=>window.__fixtureReceive('acho-room-123456','room_wakeup',{reason:'players_changed',avatarChanged:true,version:2}));
    return send({ok:true,avatarUpdated:true,avatarSyncNotified:true,version:2,me:current()});
   }
   if(u.includes('/functions/v1/acho-werewolf-state')){
    const b=req.postDataJSON(),isScreen=b.mode==='screen';
    if(isScreen){screenReads++;return send({ok:true,version,serverNow:Date.now(),publicState:{status:'waiting',phase:'waiting',scene:'lobby',round:0,players:[current()],maxPlayers:20}})}
    stateRead++;const stale=uploaded&&stateRead<4;if(uploaded&&!stale)await holdLatest;const m=stale?original:current();return send({ok:true,version:stale?1:version,serverNow:Date.now(),publicState:{status:'waiting',phase:'waiting',round:0,players:[m],maxPlayers:20},me:m,privateState:{},role:null,roleName:null,paused:false,openingOperationsCompleted:false});
   }
   if(u.includes('acho-identity-card-library'))return send({assets:[]});
   if(u.includes('/functions/v1/'))return send({ok:true,presets:[],avatars:[],assets:[]});
   return route.abort();
  });
  try{
   await screen.goto(base+'host.html?projectionRev=avatarfixture#view=screen&room=123456&t=fixture-screen',{waitUntil:'domcontentloaded'});
   await screen.waitForFunction(()=>window.__fixtureChannels?.some(c=>c.topic==='acho-room-123456'&&c.handlers.room_wakeup));
   await screen.waitForSelector('#psPreviewSeats .ps-seat',{timeout:12000});
   await player.goto(base+'player.html?entry=player&rev=avatarfixture',{waitUntil:'domcontentloaded'});
   await player.locator('#playerEntryPanel #code').fill('123456');await player.locator('#name').fill('测试玩家');await player.locator('#join').click();await player.waitForFunction(()=>document.querySelector('#playerTaskActualTitle')?.textContent==='等待开局');
   await player.locator('#playerAvatarToggle').click();await player.locator('#playerAvatarFile').setInputFiles({name:'avatar.png',mimeType:'image/png',buffer:PNG});await player.locator('#playerAvatarPreviewModal').waitFor({state:'visible'});
   const beforeScreen=screenReads;
   await player.locator('#confirmPlayerAvatar').click();await player.waitForFunction(()=>document.querySelector('.player-actual-avatar img')?.getAttribute('src')?.startsWith('data:image/webp;base64,'),null,{timeout:4000});
   await screen.waitForFunction(()=>document.querySelector('#psPreviewSeats .ps-avatar img')?.getAttribute('src')?.startsWith('data:image/webp;base64,'),null,{timeout:4000});
   assert.equal(saveCalls,1);assert(screenReads>beforeScreen);assert.equal(await player.locator('.player-actual-avatar img').getAttribute('src'),uploaded);assert.equal(await screen.locator('#psPreviewSeats .ps-avatar img').getAttribute('src'),uploaded);
   const latency=Date.now()-avatarAt;releaseLatest();await sleep(600);
   assert.equal(await player.locator('.player-actual-avatar img').getAttribute('src'),uploaded);assert.equal(errors.length,0,JSON.stringify(errors));console.log('AVATAR_SYNC_PASS '+JSON.stringify({viewport,latency,saveCalls,screenReads,stateRead,playerImmediate:true,screenWakeup:true}));
  }finally{releaseLatest();await ctx.close()}
 }
 }finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
