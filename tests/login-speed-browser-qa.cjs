const {chromium}=require('playwright');const assert=require('node:assert/strict');const base='http://127.0.0.1:8765/crossborder-v1/';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{const browser=await chromium.launch({headless:true,args:['--no-sandbox']});try{
 for(const viewport of [{width:1280,height:800},{width:390,height:844}]){
 const ctx=await browser.newContext({viewport}),page=await ctx.newPage(),joins=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
 let fontsReleased=false,releaseFonts,releaseState;const fontGate=new Promise(r=>releaseFonts=r),stateGate=new Promise(r=>releaseState=r);
 let stateReads=0,identityReads=0,avatarReads=0,roomJoined=false;const me={id:'fixture-player',seat:8,name:'模拟玩家',alive:true,status:'存活',awakeningSkills:[],effectCards:[]};
 await ctx.route('**/*',async route=>{
 const req=route.request(),u=req.url();if(u.startsWith('http://127.0.0.1:8765/'))return route.continue();
 const send=body=>route.fulfill({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify(body)});
 if(u.includes('fonts.googleapis.com')){await fontGate;return route.fulfill({status:200,contentType:'text/css',body:''}).catch(()=>{})}
 if(u.includes('/functions/v1/acho-werewolf-room')&&req.postDataJSON()?.action==='join_room'){const b=req.postDataJSON();joins.push({fastJoin:b.fastJoin,requestId:b.joinRequestId,resume:!!b.resumeToken});if(!b.resumeToken&&joins.length===1)return route.fulfill({status:409,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:'{"error":"seat_race_retry_join"}'});await sleep(500);roomJoined=true;return send({ok:true,roomCode:'123456',playerToken:'fixture-token',me,resumed:!!b.resumeToken})}
 if(u.includes('/functions/v1/acho-werewolf-state')){assert.equal(req.postDataJSON()?.compactPlayerRoster,true);stateReads++;await stateGate;return send({ok:true,serverNow:Date.now(),publicState:{status:'waiting',phase:'waiting',round:0,players:[me],maxPlayers:20},me,privateState:{},role:null,roleName:null,paused:false,openingOperationsCompleted:false})}
 if(u.includes('acho-identity-card-library')){identityReads++;await sleep(650);return send({assets:[{asset_key:'BACK_GLOBAL',enabled:true,image_url:base+'assets/player-task-night.png'}]})}
 if(u.includes('acho-room-avatars')){avatarReads++;await sleep(500);return send({avatars:[{url:'https://fixture.invalid/avatar.webp'},{url:'https://fixture.invalid/avatar2.webp'}]})}
 if(u.startsWith('https://fixture.invalid/'))return route.fulfill({status:200,contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVQIHWMABQABAAEAAa+kVLAAAAAASUVORK5CYII=','base64')});
 if(u.includes('/functions/v1/'))return send({ok:true,assets:[],avatars:[],presets:[]});
 return route.abort()});
 try {
 const start=Date.now();await page.goto(base+'player.html?entry=player&rev=fastlogin1',{waitUntil:'domcontentloaded',timeout:12000});
 const input=page.locator('#playerEntryPanel #code');await input.waitFor({state:'visible',timeout:8000});
 assert(!fontsReleased,'external font must not block login entry');const entryMs=Date.now()-start;
 const resources=()=>page.evaluate(()=>performance.getEntriesByType('resource').map(x=>({name:x.name,bytes:x.transferSize||x.encodedBodySize})));
 await page.waitForFunction(()=>performance.getEntriesByType('resource').some(x=>x.name.includes('/fast/lobby-title-v1.webp'))&&performance.getEntriesByType('resource').some(x=>x.name.includes('/fast/entry-background-v1.webp')),null,{timeout:10000});
 const first=await resources();assert(!first.some(x=>x.name.endsWith('/entry-gothic/entry-background.png')),JSON.stringify(first.filter(x=>x.name.includes('entry-gothic'))));
 await input.fill('123456');await page.locator('#name').fill('模拟玩家');await page.locator('#join').click();await page.locator('#joinPendingStatus').waitFor({state:'visible'});await page.locator('#player').waitFor({state:'visible',timeout:8000});
 assert(roomJoined);assert(await page.locator('#home').isHidden());assert(await page.locator('#joinPendingStatus').isHidden());
 assert((await page.locator('#playerInfo').innerText()).includes('8 号'));
 assert((await page.locator('#playerInfo').innerText()).includes('123456'));
 assert.equal(joins.length,2);assert.equal(joins[0].requestId,joins[1].requestId);assert(joins.every(x=>x.fastJoin===true));
 // The first player view is already visible while the real state request remains delayed.
 assert.equal(await page.locator('#playerTaskActualTitle').innerText(),'正在同步房间');
 releaseState();await page.waitForFunction(()=>document.querySelector('#playerTaskActualTitle')?.textContent==='等待开局',null,{timeout:12000});
 await page.locator('.player-room-brand').waitFor({state:'visible'});await page.waitForFunction(()=>document.querySelector('.player-room-brand')?.naturalWidth===1910);
 assert((await page.locator('.player-room-brand').getAttribute('src')).includes('/fast/lobby-title-v1.webp'));
 assert.equal(identityReads,1);
 await page.waitForFunction(()=>document.querySelectorAll('.player-avatar-shared-choice').length===2);
 await page.evaluate(()=>{window.__qaAvatarTile=document.querySelector('.player-avatar-shared-choice')});
 const priorReads=stateReads;for(let j=0;j<24&&stateReads===priorReads;j++)await sleep(500);assert(stateReads>priorReads,'expected periodic player refresh');await sleep(600);
 const avatarResult=await page.evaluate(()=>({same:window.__qaAvatarTile===document.querySelector('.player-avatar-shared-choice'),lazy:window.__qaAvatarTile.querySelector('img').loading==='lazy'}));
 assert(avatarResult.same);assert(avatarResult.lazy);assert(avatarReads<=2,'duplicate avatar metadata requests: '+avatarReads);
 fontsReleased=true;releaseFonts();
 const resumed=await ctx.newPage();resumed.on('pageerror',e=>errors.push(e.message));await resumed.goto(base+'player.html?entry=player&rev=fastlogin1',{waitUntil:'domcontentloaded'});
 await resumed.waitForFunction(()=>document.querySelector('#playerInfo')?.textContent.includes('8 号'),null,{timeout:12000});assert.equal(joins.at(-1).resume,true);assert.equal(joins.at(-1).fastJoin,true);
 assert.equal(errors.length,0,JSON.stringify(errors));console.log('LOGIN_SPEED_PASS '+JSON.stringify({viewport,entryMs,fontNonblocking:true,optimizedAssetCount:first.filter(x=>x.name.includes('/fast/')).length,identityReads:1,fastJoinAttempts:2,reconnectSameSeat:true,pageErrors:errors}));
 }finally{releaseFonts();releaseState();await ctx.close()}
 }
 }finally{await browser.close()}})().catch(err=>{console.error(err);process.exitCode=1});