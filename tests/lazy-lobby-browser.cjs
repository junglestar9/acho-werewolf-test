const {chromium}=require('playwright'),assert=require('node:assert/strict');const base='http://127.0.0.1:8765/crossborder-v1/';
const SDK="window.__fixtureRealtimeReady=0;window.supabase={createClient:()=>({channel(topic){const c={on(){return c},subscribe(fn){window.__fixtureRealtimeReady++;queueMicrotask(()=>fn('SUBSCRIBED'));return c},send(){return Promise.resolve('ok')}};return c},removeChannel(){return Promise.resolve('ok')}})}";
const BACK=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+A5xQAAAAASUVORK5CYII=','base64');
(async()=>{const browser=await chromium.launch({headless:true,args:['--no-sandbox']});try{for(const viewport of [{width:1280,height:800},{width:390,height:844}]){
 const ctx=await browser.newContext({viewport}),page=await ctx.newPage(),errors=[];let sdk=0,presets=0,identity=0,avatars=0,states=0,joins=0;
 const me={id:'fixture-player',seat:3,name:'测试玩家',alive:true,status:'存活',awakeningSkills:[],effectCards:[]};
 page.on('pageerror',e=>errors.push(e.message));
 await ctx.route('**/*',async route=>{const req=route.request(),u=req.url(),send=body=>route.fulfill({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify(body)});
 if(u.endsWith('/supabase.min.js')){sdk++;return route.fulfill({status:200,contentType:'text/javascript',body:SDK})}if(u.startsWith('http://127.0.0.1:8765/'))return route.continue();
 if(u.includes('fonts.googleapis.com'))return route.fulfill({status:200,contentType:'text/css',body:''});
 if(u==='https://fixture.invalid/back.png')return route.fulfill({status:200,contentType:'image/png',body:BACK});
 if(u.includes('/functions/v1/acho-screen-presets')){presets++;return send({ok:true,presets:[]})}
 if(u.includes('/functions/v1/acho-identity-card-library')){identity++;return send({assets:[{asset_key:'BACK_GLOBAL',enabled:true,image_url:'https://fixture.invalid/back.png'}]})}
 if(u.includes('/functions/v1/acho-room-avatars')){avatars++;return send({avatars:[]})}
 if(u.includes('/functions/v1/acho-werewolf-room')&&req.postDataJSON()?.action==='join_room'){joins++;return send({ok:true,roomCode:'123456',playerToken:'fixture-token',me})}
 if(u.includes('/functions/v1/acho-werewolf-state')){states++;return send({ok:true,version:1,serverNow:Date.now(),publicState:{status:'waiting',phase:'waiting',round:0,players:[me],maxPlayers:20},me,privateState:{},role:null,roleName:null,paused:false,openingOperationsCompleted:false})}
 if(u.includes('/functions/v1/'))return send({ok:true,assets:[],presets:[]});return route.abort()});
 try{
 await page.goto(base+'index.html?from=player-entry',{waitUntil:'domcontentloaded'});await page.locator('#lobbyEntryChoices').waitFor({state:'visible'});await page.waitForTimeout(700);
 assert.equal(sdk,0,'lobby should not download SDK');assert.equal(presets,0,'lobby should not request projection settings');assert.equal(identity,0);assert.equal(states,0);assert.equal(avatars,0);
 await page.goto(base+'player.html?entry=player',{waitUntil:'domcontentloaded'});await page.locator('#playerEntryPanel #code').waitFor({state:'visible'});await page.waitForTimeout(500);assert.equal(sdk,0);assert.equal(presets,0);assert.equal(joins,0);assert.equal(identity,0);
 await page.locator('#playerEntryPanel #code').fill('123456');await page.locator('#name').fill('测试玩家');await page.waitForFunction(()=>!!window.supabase?.createClient,null,{timeout:8000});assert.equal(sdk,1);assert.equal(joins,0);await page.locator('#join').click();await page.waitForFunction(()=>document.querySelector('#playerTaskActualTitle')?.textContent==='等待开局');await page.waitForFunction(()=>window.__fixtureRealtimeReady>=2,null,{timeout:10000});assert.equal(joins,1);assert(states>=1);assert.equal(identity,1);assert.equal(presets,0,'player room never needs projection preset list');assert.equal(errors.length,0,JSON.stringify(errors));console.log('LAZY_LOBBY_PASS '+JSON.stringify({viewport,lobbySdk:0,lobbyProjectionRequests:0,playerProjectionRequests:presets,actualPlayerSdk:sdk,states,avatars,identity,liveRealtime:true}));
 }finally{await ctx.close()}
 }}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
