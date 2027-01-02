const {chromium}=require('playwright');const assert=require('node:assert/strict');
const base='http://127.0.0.1:8765/crossborder-v1/';
const roleMap={villager:'平民',seer:'言灵师',wolf:'夜枭',witch:'掌药者',hunter:'游侠'};
(async()=>{const browser=await chromium.launch({headless:true,args:['--no-sandbox']});try{
for(const viewport of [{width:1280,height:800},{width:390,height:844},{width:360,height:780}]){
 const context=await browser.newContext({viewport});let phase='waiting',stage='',role='villager',deadline=0,actionState={},vote=0;const calls=[],errors=[];
 const me={id:'fixture-player-id',seat:8,name:'月下听狼',alive:true,status:'存活',awakeningSkills:[],effectCards:[]},other={id:'fixture-other',seat:9,name:'测试玩家9',alive:true,status:'存活',role:'villager'},third={id:'fixture-third',seat:10,name:'测试玩家10',alive:true,status:'存活',role:'villager'};
 const state=()=>({serverNow:Date.now(),publicState:{status:phase==='waiting'?'waiting':phase==='ended'?'ended':'in_game',phase,round:2,players:[{...me,role},other,third],dayFlow:stage?{stage,deadline,currentSeat:9,speakerSeats:[8,9,10],index:0}:null,dayMode:'manual'},me:{...me,role,roleName:roleMap[role]},privateState:{},paused:false,openingOperationsCompleted:phase!=='opening',roleName:roleMap[role],identityRoleName:roleMap[role],identityRole:role,role,submittedVote:!!vote,myVoteTargetSeat:vote,openingOperations:phase==='opening'?{active:true,deadline,serverNow:Date.now(),tasks:[{id:'fixture-mirror',kind:'mirror_target',status:'pending',legalChoices:[{id:'fixture-other',seat:9,name:'测试玩家9'}]}]}:{active:false},...actionState});
 await context.route('**/*',async r=>{const req=r.request(),url=req.url();if(url.startsWith('http://127.0.0.1:8765/'))return r.continue();if(url.includes('/functions/v1/')&&req.method()==='POST'){let b={};try{b=req.postDataJSON()}catch{}
  const send=data=>r.fulfill({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(data)});
  if(url.includes('/acho-werewolf-room')&&b.action==='join_room')return send({roomCode:'123456',playerToken:'fixture-player-token',me:{...me,role},resumed:!!b.resumeToken});
  if(url.includes('/acho-werewolf-state'))return send(state());
  if(url.includes('acho-identity-card-library'))return send({assets:[{asset_key:'BACK_GLOBAL',enabled:true,image_url:base+'assets/player-task-night.png'},...Object.values(roleMap).map(n=>({asset_type:'role_front',role_key:n,enabled:true,image_url:base+'assets/player-task-night.png'}))]});
  if(b.action==='get_opening_operations')return send(state().openingOperations);
  if(b.action==='submit_vote'){calls.push({action:b.action,target:b.targetSeat});vote=Number(b.targetSeat||0);return send({ok:true})}
  if(b.action==='seer_check'){calls.push({action:b.action,target:b.targetSeat});actionState.seerResult={seat:b.targetSeat,name:'测试玩家',role:'villager',alignment:'good'};return send({ok:true})}
  if(b.action==='submit_opening_operation'){calls.push({action:b.action,target:b.choice});return send({ok:true})}
  return send({assets:[],avatars:[],presets:[]});
 }return r.abort()});
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(base+'player.html?entry=player',{waitUntil:'domcontentloaded'});await page.locator('#playerEntryPanel #code').waitFor({state:'visible'});await page.locator('#code').fill('123456');await page.locator('#name').fill('月下听狼');await page.locator('#join').click();await page.locator('#player').waitFor({state:'visible'});await page.waitForFunction(()=>document.querySelector('#playerInfo').textContent.includes('8 号'));
 const update=async(p,st='',r=role,extra={},sec=35)=>{phase=p;stage=st;role=r;deadline=Date.now()+sec*1000;actionState=extra;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));};
 const waitTitle=async(text)=>page.waitForFunction(t=>document.querySelector('#playerTaskActualTitle')?.textContent===t,text,{timeout:20000});
 await waitTitle('等待开局');await page.waitForFunction(()=>document.querySelector('.player-room-brand')?.naturalWidth===1910);
 const layout=await page.evaluate(()=>{const t=document.querySelector('.player-action-section').getBoundingClientRect(),i=document.querySelector('.player-identity-section').getBoundingClientRect();return {taskAbove:t.top<i.top,documentWidth:document.documentElement.scrollWidth,viewport:innerWidth,roleWidth:document.querySelector('.player-role-card').getBoundingClientRect().width}});assert(layout.taskAbove&&layout.documentWidth<=layout.viewport+1,JSON.stringify(layout));assert.equal(await page.locator('#home').isVisible(),false);
 assert(!(await page.locator('#playerAvatarBox').isVisible()));await page.locator('#playerAvatarToggle').click();assert(await page.locator('#playerAvatarFile').count());assert(await page.locator('#playerAvatarBox').isVisible());await page.locator('#playerAvatarToggle').click();
 await update('opening','','seer',{},60);await waitTitle('开局操作');await page.locator('#identityRevealConfirm').waitFor();await page.locator('#identityRevealConfirm').click();await page.locator('#playerLiveTaskDialog[open]').waitFor();await page.locator('[data-opening-choice]').first().waitFor();
 await page.locator('[data-opening-choice]').first().click();await page.waitForFunction(()=>document.querySelector('#playerOpeningHint')?.textContent.includes('保存'),null,{timeout:12000}).catch(()=>{});
 await page.locator('#playerLiveTaskClose').click();await page.locator('#playerTaskLaunch').click();await page.locator('#playerLiveTaskDialog[open]').waitFor();
 await update('night','','seer',{roleActionSkill:'seer',canSeerCheck:true,roleTurnDeadline:Date.now()+10000},10);await waitTitle('言灵师查验');await page.locator('#playerLiveTaskDialog[open] #roleActionPopup').waitFor();await page.locator('#playerLiveTaskDialog #playerLiveTaskRing').waitFor();
 await page.locator('[data-role-seat="9"]').click();await page.locator('#roleConfirm').click();await page.waitForFunction(()=>document.querySelector('#seerResultCard')?.textContent.includes('9 号'),null,{timeout:15000});
 await page.locator('#playerLiveTaskClose').click();await page.locator('#playerTaskLaunch').click();await page.locator('#playerLiveTaskDialog[open]').waitFor();
 await update('night','','witch',{roleActionSkill:'witch',canWitchSave:true,canWitchPoison:true,witchVictim:{seat:9,name:'测试玩家9'},roleTurnDeadline:Date.now()+10000},10);await waitTitle('掌药者行动');await page.locator('#playerLiveTaskDialog[open] #roleActionPopup').waitFor();assert((await page.locator('#roleActionPopup').innerText()).includes('9 号'));
 await update('night','','hunter',{},15);await waitTitle('今夜无需行动');assert.equal(await page.locator('#playerLiveTaskDialog').isVisible(),false);
 await update('night','','wolf',{canWolfVote:true,wolfTurnDeadline:Date.now()+20000,wolfTeamVotes:[]},20);await waitTitle('夜枭行动');await page.locator('#playerLiveTaskDialog[open] #wolfActionPopup').waitFor();
 await update('day','discussion','villager',{},300);await waitTitle('公讨时间');await page.locator('#playerTaskActualClock').waitFor({state:'visible'});assert.equal(await page.locator('#playerLiveTaskDialog').isVisible(),false);
 await update('voting','voting','villager',{},20);await waitTitle('白天投票');await page.locator('#playerLiveTaskDialog[open] #dayVoteSeats').waitFor();await page.locator('#dayVoteSeats [data-day-vote="9"]').click();await page.waitForFunction(()=>document.querySelector('#dayVoteSelection')?.textContent.includes('9 号'),null,{timeout:15000});
 await page.locator('#dayVoteSeats [data-day-vote="10"]').click();await page.waitForFunction(()=>document.querySelector('#dayVoteSelection')?.textContent.includes('10 号'),null,{timeout:15000});
 await page.locator('#playerLiveTaskClose').click();await page.locator('#playerTaskLaunch').click();await page.locator('#playerLiveTaskDialog[open]').waitFor();
 await update('night','','villager',{},20);await waitTitle('今夜无需行动');assert.equal(await page.locator('#playerLiveTaskDialog').isVisible(),false);
 assert(calls.some(x=>x.action==='seer_check'&&x.target===9));assert(calls.some(x=>x.action==='submit_vote'&&x.target===9));assert(calls.some(x=>x.action==='submit_vote'&&x.target===10));assert(calls.some(x=>x.action==='submit_opening_operation'));
 assert.equal(errors.length,0,JSON.stringify(errors));console.log('PLAYER_LAYOUT_V24_PASS '+JSON.stringify({viewport,layout,calls,errors}));await context.close();
}
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
