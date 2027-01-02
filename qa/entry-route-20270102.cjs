const {chromium}=require('playwright');const assert=require('node:assert/strict');
const base='http://127.0.0.1:8765/crossborder-v1/';
const host={mode:'host',code:'123456',host:'fixture-host',hostRecovery:'fixture-recovery',screen:'fixture-screen'};
const player={mode:'player',code:'234567',player:'fixture-player',me:{seat:8,name:'fixture-player'}};
(async()=>{const browser=await chromium.launch({headless:true});try {
const cases=[
 {name:'new lobby with host session',path:'index.html',h:host,current:host,visible:'#lobbyEntryChoices',hidden:'#host'},
 {name:'new player tab with host session',path:'player.html?entry=player',h:host,current:host,visible:'#playerEntryPanel',hidden:'#host'},
 {name:'new host tab with player session',path:'host.html?entry=host',p:player,current:player,visible:'#hostEntryPanel',hidden:'#player'},
 {name:'host restore chooses host even if current is player',path:'host.html?entry=host',h:host,p:player,current:player,visible:'#roomCodeDisplay',hidden:'#home',room:'123456'},
 {name:'player restore chooses player even if current is host',path:'player.html?entry=player',h:host,p:player,current:host,visible:'#player',hidden:'#host',resume:true},
 {name:'screen hash explicit from host',path:'host.html#view=screen&room=123456&t=fixture-screen',h:host,p:player,current:host,visible:'#screen',hidden:'#host'}
];
for (const mobile of [false,true]) for(const c of cases){
 const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:830,height:890},isMobile:mobile,hasTouch:mobile});
 await context.addInitScript(({h,p,current})=>{if(h)localStorage.setItem('acho_ww_host_session_v1',JSON.stringify(h));if(p)localStorage.setItem('acho_ww_player_session_v1',JSON.stringify(p));if(current)sessionStorage.setItem('acho_ww_session_v1',JSON.stringify(current));},{h:c.h,p:c.p,current:c.current});
 let resumed=0;await context.route('**/*',async route=>{const req=route.request();if(req.url().startsWith('http://127.0.0.1:8765/'))return route.continue();if(c.resume&&req.url().includes('/acho-werewolf-room')&&req.method()==='POST'){let body={};try{body=req.postDataJSON()}catch{}if(body.action==='join_room'&&body.resumeToken==='fixture-player'){resumed++;return route.fulfill({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({playerToken:'fixture-player-renewed',me:{seat:8,name:'fixture-player'}})})}}return route.abort();});
 const page=await context.newPage();await page.goto(base+c.path,{waitUntil:'domcontentloaded'});
 await page.locator(c.visible).waitFor({state:'visible',timeout:7000});
 assert.equal(await page.locator(c.hidden).isVisible(),false,c.name);
 if(c.room)assert.equal(await page.locator('#roomCodeDisplay').textContent(),c.room);
 if(c.resume){await page.waitForFunction(()=>JSON.parse(localStorage.getItem('acho_ww_player_session_v1')||'null')?.player==='fixture-player-renewed',null,{timeout:8000});assert.equal(resumed,1,'player resume');}
 const saved=await page.evaluate(()=>({host:JSON.parse(localStorage.getItem('acho_ww_host_session_v1')||'null'),player:JSON.parse(localStorage.getItem('acho_ww_player_session_v1')||'null')}));
 if(c.h)assert.equal(saved.host.host,'fixture-host',c.name+' host preserved');if(c.p)assert.equal(saved.player.player,c.resume?'fixture-player-renewed':'fixture-player',c.name+' player preserved');console.log('PASS',c.name,'mobile',mobile);
 await context.close();
}
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exit(1)});
