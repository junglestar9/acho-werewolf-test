const {chromium}=require('playwright');const assert=require('node:assert/strict');
const base='http://127.0.0.1:8765/';
const players=[{id:'qa-one',seat:1,name:'甲',role:'seer',roleName:'言灵师',alive:true,online:true},{id:'qa-two',seat:2,name:'乙',role:'wolf',roleName:'夜枭',alive:false,online:true},{id:'qa-three',seat:3,name:'丙',role:'witch',roleName:'掌药者',alive:true,online:true}];
const usage=[
{id:'u1',event_type:'awakening_mirror_resolved',created_at:'2027-01-01T00:00:01Z',payload:{skillCode:'AW-001',playerSeat:3,playerName:'丙',targetSeat:1,targetName:'甲',targetRoleName:'言灵师',outcome:'success',phase:'opening'}},
{id:'u2',event_type:'awakening_skill_activation_changed',created_at:'2027-01-01T00:00:02Z',payload:{skillCode:'AW-006',playerSeat:1,playerName:'甲',enabled:true,phase:'opening'}},
{id:'u3',event_type:'effect_card_used',created_at:'2027-01-01T00:00:03Z',payload:{cardName:'神罚',playerSeat:3,playerName:'丙',targetSeat:2,targetName:'乙',outcome:'failed',round:2,phase:'night'}},
{id:'u4',event_type:'conflict_rule_applied',created_at:'2027-01-01T00:00:04Z',payload:{conflictType:'card_skill',itemA:'神罚',itemB:'守护',targetSeat:2,targetName:'乙',resolution:'item_a',attackType:'夜间'}},
{id:'u5',event_type:'effect_card_used',created_at:'2027-01-01T00:00:05Z',payload:{cardName:'移花接木',cardCode:'YIHUA',playerSeat:2,playerName:'乙',targetSeat:3,targetName:'丙',targetRole:'witch',outcome:'success',phase:'opening'}},
{id:'u6',event_type:'awakening_guard_decision_saved',created_at:'2027-01-01T00:00:06Z',payload:{skillCode:'AW-004',guardianSeat:1,targetSeat:3,decision:'failed',round:1,phase:'night'}}
];
const nights=[{round:1,wolfVotes:[{voter:players[1],target:players[2]}],wolfCounts:[{target:players[2],votes:1}],wolfFinalTarget:players[2],witchActions:[{action:'解救',target:players[2]}],seerChecks:[{seer:players[0],target:players[1],targetRoleName:'夜枭',result:'黑暗阵营'}]},{round:2,wolfVotes:[],wolfCounts:[],wolfFinalTarget:null,witchActions:[],seerChecks:[]}];
const days=[{round:2,ballot:'投票',votes:[{voter:players[0],target:players[1]},{voter:players[2],target:players[1]},{voter:players[1],abstain:true}],counts:[{target:players[1],votes:2}],eliminated:[players[1]]}];
(async()=>{const browser=await chromium.launch({headless:true,args:['--no-sandbox']});try{
 for(const viewport of [{width:1366,height:768},{width:390,height:844},{width:320,height:720}]){
 const ctx=await browser.newContext({viewport}),page=await ctx.newPage(),writes=[],errors=[];let reads=0;
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{localStorage.setItem('acho_ww_host_session_v1',JSON.stringify({mode:'host',code:'123456',host:'fixture-host',screen:'fixture-screen'}));sessionStorage.setItem('acho_ww_host_page_v1','summary')});
 await ctx.route('**/*',async route=>{const req=route.request(),u=req.url();if(u.startsWith(base))return route.continue();const send=body=>route.fulfill({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify(body)});
 if(u.includes('/functions/v1/acho-werewolf-state')){reads++;return send({ok:true,serverNow:Date.now(),historyGameId:'fixture-game',publicState:{status:'in_game',phase:'day',round:3,maxPlayers:20,players},engineState:{phase:'day',round:3,dayMode:'manual',nightMode:'manual',nightHistory:nights,dayVoteHistory:days,hunterHistory:[],dayFlow:{stage:'discussion'},actions:[],pendingHunters:[],rules:{revealVotes:true}},hostState:{players,usageRecords:usage,manualRoleMode:true},canWolfChat:false})}
 if(u.includes('/functions/v1/acho-screen-presets'))return send({ok:true,presets:[]});
 if(u.includes('/functions/v1/acho-room-avatars'))return send({ok:true,avatars:[]});
 if(u.includes('/functions/v1/acho-werewolf-host-test')||u.includes('/functions/v1/acho-werewolf-day-test')||u.includes('/functions/v1/acho-werewolf-resolve-test')){writes.push(req.postDataJSON());return send({error:'fixture_write_forbidden'})}
 if(u.includes('/functions/v1/'))return send({ok:true,cards:[],skills:[],rules:[],avatars:[],assets:[]});
 return route.abort();
 });
 await page.goto(base+'crossborder-v1/host.html?entry=host',{waitUntil:'load'});
 await page.waitForFunction(()=>document.querySelectorAll('#hostRecordRounds .record-round').length===2,null,{timeout:25000});
 assert.equal(await page.locator('#hostRecordLegacy').isVisible(),false);assert.equal(await page.locator('#hostRecordRounds .record-stage .day-vote-card').count(),1);
 const round1=page.locator('#hostRecordRounds .record-round[data-round="1"]');await round1.locator('summary').first().click();assert((await round1.innerText()).includes('夜枭')&&(await round1.innerText()).includes('乙 出局'));assert.equal(await round1.locator('.record-vote-bar').count(),2);
 await round1.locator('.day-vote-details summary').click();assert(await round1.locator('.day-vote-details').getAttribute('open')!==null);
 await page.locator('#hostRecordRoundSelect').selectOption('1');assert.equal(await page.locator('#hostRecordRounds .record-round:visible').count(),1);await page.locator('#hostRecordRoundSelect').selectOption('all');assert.equal(await page.locator('#hostRecordRounds .record-round:visible').count(),2);
 await page.locator('[data-summary-tab=awakening]').click();assert.equal(await page.locator('#hostAwakeningUsageRecords .record-table-row').count(),3);assert((await page.locator('#hostAwakeningUsageRecords').innerText()).includes('获得言灵师.万镜'));assert((await page.locator('#hostAwakeningUsageRecords').innerText()).includes('守护失败'));assert.equal(await page.locator('#hostAwakeningUsageRecords .record-badge.pending').count(),1);
 await page.locator('[data-summary-tab=effects]').click();assert.equal(await page.locator('#hostEffectUsageRecords .record-table-row').count(),2);assert((await page.locator('#hostEffectUsageRecords').innerText()).includes('使用失败'));assert((await page.locator('#hostEffectUsageRecords').innerText()).includes('一瓶药剂'));
 const geom=await page.evaluate(()=>{const active=document.querySelector('.summary-subtabs .active'),panel=document.getElementById('hostPageUsageRecords'),a=active.getBoundingClientRect(),p=panel.getBoundingClientRect();return{gap:p.top-a.bottom,width:a.width,activeBg:getComputedStyle(active).backgroundColor,panelBg:getComputedStyle(panel).backgroundColor,overflow:document.documentElement.scrollWidth>innerWidth,otherGap:[...document.querySelectorAll('.summary-subtabs .host-tab:not(.active)')].map(x=>p.top-x.getBoundingClientRect().bottom)}});
 assert(geom.width<120&&Math.abs(geom.gap)<2&&geom.activeBg===geom.panelBg&&geom.otherGap.every(x=>x>=3),JSON.stringify(geom));
 await page.locator('.record-conflict summary').click();assert((await page.locator('#hostConflictUsageRecords').innerText()).includes('神罚优先'));
 await page.locator('#clearUsageRecords').click();assert((await page.locator('#clearUsageRecordsModal').innerText()).includes('所有技能使用记录和效果卡使用记录'));await page.locator('#cancelClearUsageRecords').click();assert.equal(await page.locator('#clearUsageRecordsModal').isVisible(),false);
 await page.locator('[data-host-page=main]').click();await page.locator('[data-host-page=summary]').click();assert.equal(await page.locator('[data-summary-tab=votes]').getAttribute('aria-selected'),'true');assert(await page.locator('#hostRecordRounds').isVisible());
 await page.evaluate(()=>{window.qaOpened=null;window.open=(url,name)=>{window.qaOpened={url,name};return {focus(){}}}});await page.locator('#openScreen').click();const opened=await page.evaluate(()=>window.qaOpened);assert(opened?.url.includes('#view=screen&room=123456')&&opened.name==='achoScreenWindow');
 assert(reads>0);assert.equal(writes.length,0,JSON.stringify(writes));assert(!errors.some(x=>/AchoHostRecords|renderUsage|syncHistory|URL is not a constructor/.test(x)),JSON.stringify(errors));console.log('HOST_RECORDS_V4_PASS '+JSON.stringify({viewport,reads,geom,rows:5,history:2,clearCancelled:true,projectionClick:true,writes:0,errors}));await ctx.close();
 }
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});