const { chromium }=require('playwright');const assert=require('node:assert/strict');
const base='http://127.0.0.1:8765/crossborder-v1/';
const H={mode:'host',code:'123456',host:'fixture-host',hostRecovery:'fixture-recovery',screen:'fixture-screen'},P={mode:'player',code:'123456',player:'fixture-player',me:{seat:8,name:'fixture-player'}};
const cases=[
 {name:'brand new lobby no saved room',path:'index.html',url:'/index.html',visible:'#lobbyEntryChoices'},
 {name:'new lobby tab resumes host same room and tab',path:'index.html',h:H,hostPage:'projectionSettings',url:'/host.html',visible:'#hostPageProjectionSettings',room:'123456'},
 {name:'new lobby tab resumes player same room and seat',path:'index.html',p:P,url:'/player.html',visible:'#player',resume:true},
 {name:'new lobby tab both sessions last host',path:'index.html',h:H,p:P,last:'host',url:'/host.html',visible:'#host',room:'123456'},
 {name:'new lobby tab both sessions last player',path:'index.html',h:H,p:P,last:'player',url:'/player.html',visible:'#player',resume:true},
 {name:'explicit return to lobby from host',path:'index.html?from=host-entry',h:H,url:'/index.html',visible:'#lobbyEntryChoices'},
 {name:'explicit return to lobby from player',path:'index.html?from=player-entry',p:P,url:'/index.html',visible:'#lobbyEntryChoices'},
 {name:'new host route same session',path:'host.html?entry=host',h:H,url:'/host.html',visible:'#host',room:'123456'},
 {name:'new player route same session',path:'player.html?entry=player',p:P,url:'/player.html',visible:'#player',resume:true},
 {name:'explicit player route not hijacked by host',path:'player.html?entry=player',h:H,url:'/player.html',visible:'#playerEntryPanel'},
 {name:'expired or invalid player recovery returns player entry',path:'index.html',p:P,url:'/player.html',visible:'#playerEntryPanel',invalid:true},
 {name:'explicit screen hash from host unchanged',path:'host.html#view=screen&room=123456&t=fixture-screen',h:H,p:P,url:'/host.html',visible:'#screen'}
];
(async()=>{const browser=await chromium.launch({headless:true});try {
for(const mobile of [false,true])for(const c of cases){
 const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:830,height:890},isMobile:mobile,hasTouch:mobile});
 await context.addInitScript(({h,p,last,hostPage})=>{if(!localStorage.getItem('fixture-loaded')){if(h)localStorage.setItem('acho_ww_host_session_v1',JSON.stringify(h));if(p)localStorage.setItem('acho_ww_player_session_v1',JSON.stringify(p));if(last)localStorage.setItem('acho_ww_last_active_role_v1',last);if(hostPage)localStorage.setItem('acho_ww_host_page_v2',JSON.stringify({code:h.code,page:hostPage}));localStorage.setItem('fixture-loaded','yes')}},{h:c.h,p:c.p,last:c.last,hostPage:c.hostPage});
 let joined=0,created=0; await context.route('**/*',async route=>{const req=route.request();if(req.url().startsWith('http://127.0.0.1:8765/'))return route.continue();if(req.url().includes('/acho-werewolf-room')&&req.method()==='POST'){let b={};try{b=req.postDataJSON()}catch{}if(b.action==='create_room')created++;if(b.action==='join_room'){assert.equal(b.resumeToken,'fixture-player','resume existing player not new join');assert.equal(b.roomCode,'123456');joined++;if(c.resume||c.invalid)return route.fulfill({status:c.invalid?409:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(c.invalid?{error:'invalid_player_token'}:{playerToken:'fixture-player-renewed',me:{seat:8,name:'fixture-player'}})})}}return route.abort();});
 const page=await context.newPage();try{await page.goto(base+c.path,{waitUntil:'domcontentloaded'})}catch(e){if(!String(e).includes('ERR_ABORTED'))throw e}
 await page.waitForURL(u=>u.pathname.endsWith(c.url),{timeout:10000});
 await page.locator(c.visible).waitFor({state:'visible',timeout:10000});
 if(c.room)assert.equal((await page.locator('#roomCodeDisplay').textContent()).trim(),c.room);
 if(c.resume){await page.waitForFunction(()=>JSON.parse(localStorage.getItem('acho_ww_player_session_v1')||'null')?.player==='fixture-player-renewed',null,{timeout:8000});assert.equal(joined,1);const s=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('acho_ww_session_v1')));assert.equal(s.me.seat,8);assert.equal(s.code,'123456');}
 if(c.invalid){assert.equal(joined,1);assert.equal(await page.locator('#player').isVisible(),false);}
 assert.equal(created,0,'must never create room on resume');
 if(c.h)assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('acho_ww_host_session_v1')).host),'fixture-host');
 console.log('PASS',c.name,'mobile',mobile);await context.close();
}
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exit(1)});
