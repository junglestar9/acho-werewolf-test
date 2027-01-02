const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
const effects=[['HUANSHUAI','换帅','huanshuai'],['FANSHUI','反水','fanshui'],['FUHUO','复活','fuhuo'],['YIZHI','遗志','yizhi'],['SHIJIAN','视奸','shijian'],['DIANSHICHENGSHA','点石成渣','dianshichengzha'],['YIHUAJEMU','移花接木','yihuajiemu'],['SHENFA','神罚','shenfa'],['FANTAN','反弹','fantan'],['BUXIN','不信','buxin']].map(([code,name,file],i)=>({id:'e'+i,card_code:code,cardCode:code,name,file,enabled:true,effect_text:'测试',usage_condition:'测试'}));
const skills=[['AW-001','万镜','wanjing'],['AW-002','寻香魅影','xunxiangmeiying'],['AW-003','斩击','zhanji'],['AW-004','守护','shouhu'],['AW-005','沉默','chenmo'],['AW-006','烈焰重生','lieyanchongsheng']].map(([code,name,file],i)=>({id:'a'+i,code,skill_code:code,name,file,enabled:true,description:'测试',rules_json:{}}));
(async()=>{const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
try{
for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
const context=await browser.newContext({viewport});
await context.route('**/*',async r=>{const url=r.request().url();if(!url.startsWith('http://127.0.0.1:8765/'))return r.abort();const path=new URL(url).pathname;if(path.endsWith('/host.html')||path.endsWith('/player.html')){let html=fs.readFileSync('.'+path,'utf8');const exposes=path.endsWith('/host.html')?'window.__qaRenderEffects=renderEffectCards;window.__qaRenderSkills=renderAwakeningSkills;':'window.__qaInventory=renderPlayerInventory;window.__qaOpening=renderOpeningOperations;';const needle="(()=>{'use strict';";assert(html.includes(needle));html=html.replace(needle,needle+exposes);return r.fulfill({contentType:'text/html;charset=utf-8',body:html})}return r.continue()});
const page=await context.newPage();
const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.log('pageerror:',e.message)});
await page.goto('http://127.0.0.1:8765/crossborder-v1/host.html?entry=host',{waitUntil:'domcontentloaded'});
await page.waitForFunction(()=>typeof window.renderCardLibraryV2==='function'&&typeof window.__qaRenderEffects==='function');
await page.evaluate(({effects,skills})=>{document.getElementById('home')?.classList.add('hidden');document.getElementById('host')?.classList.remove('hidden');document.getElementById('hostPageEffectCards').classList.remove('hidden');document.getElementById('hostPageAwakeningSkills').classList.remove('hidden');window.__qaRenderEffects(effects);window.__qaRenderSkills(skills)},{effects,skills});
await page.waitForFunction(()=>Array.from(document.querySelectorAll('.cl-art img')).length===16&&Array.from(document.querySelectorAll('.cl-art img')).every(x=>x.complete&&x.naturalWidth===256));
const hostRows=await page.evaluate(()=>Array.from(document.querySelectorAll('.cl-face img')).map(x=>({src:x.getAttribute('src'),n:x.naturalWidth})));
assert.equal(hostRows.length,16);for(const item of [...effects,...skills])assert(hostRows.some(row=>row.src.endsWith('/'+item.file+'.png')));
await page.evaluate(effects=>{window.__qaRenderEffects([{...effects[0],image_url:'./assets/card-icons/effects/fantan.png'},{...effects[1],image_url:'./missing-upload.png'}])},effects);
await page.waitForFunction(()=>Array.from(document.querySelectorAll('#effectCardList .cl-art img')).every(x=>x.complete&&x.naturalWidth===256));
const img=await page.locator('#effectCardList .cl-art img').evaluateAll(xs=>xs.map(x=>x.getAttribute('src')));
assert(img[0].endsWith('/fantan.png'));assert(img[1].endsWith('/fanshui.png'));
await page.locator('#effectCardList .cl-face').first().evaluate(x=>x.click());
assert(await page.locator('#cardLibraryDetailV2').evaluate(x=>x.open));
assert(await page.locator('#cardLibraryDetailV2 .cl-art img').getAttribute('src').then(x=>x.endsWith('/fantan.png')));
await page.goto('http://127.0.0.1:8765/crossborder-v1/player.html?entry=player',{waitUntil:'domcontentloaded'});
await page.waitForFunction(()=>typeof window.__qaInventory==='function'&&!!window.AchoCardIcons);
await page.evaluate(({effects,skills})=>{document.getElementById('home')?.classList.add('hidden');document.getElementById('player').classList.remove('hidden');document.getElementById('player').style.display='block';window.__qaInventory({publicState:{phase:'night',round:2,players:[]},me:{id:'fixture',seat:1,alive:true,awakeningSkills:skills,effectCards:[...effects,{...effects[8],id:'transient',cardCode:'UNKNOWN',name:'反弹.转瞬'}]},privateState:{}})},{effects,skills});
await page.waitForFunction(()=>Array.from(document.querySelectorAll('#player .player-card-title img.acho-card-symbol')).length===17&&Array.from(document.querySelectorAll('#player .player-card-title img.acho-card-symbol')).every(x=>x.complete&&x.naturalWidth===256));
const playerRows=await page.locator('#player .player-card-title img.acho-card-symbol').evaluateAll(xs=>xs.map(x=>({src:x.getAttribute('src'),label:x.parentElement.textContent,rect:x.getBoundingClientRect().width})));
assert.equal(playerRows.length,17);assert(playerRows.some(row=>row.rect>=20));for(const item of [...effects,...skills])assert(playerRows.some(row=>row.src.endsWith('/'+item.file+'.png')));
assert(playerRows.some(row=>row.label==='反弹.转瞬'&&row.src.endsWith('/fantan.png')));
assert((await page.evaluate(()=>Array.from(document.querySelectorAll('#player .player-card-title button')).every(b=>b.scrollWidth<=b.clientWidth+4))));
await page.evaluate(()=>{window.__qaOpening({active:true,deadline:Date.now()+60000,serverNow:Date.now(),tasks:[{id:'t',kind:'silence_activation',legalChoices:['启用'],status:'pending'}]});clearInterval(window.__playerOpeningClock)});
await page.waitForFunction(()=>document.querySelector('#playerOpeningTaskList img.acho-card-symbol')?.naturalWidth===256);
assert((await page.locator('#playerOpeningTaskList img.acho-card-symbol').getAttribute('src')).endsWith('/chenmo.png'));
assert(await page.locator('#playerOpeningTaskList [data-opening-choice]').count()===1);
console.log(JSON.stringify({viewport,host:hostRows.length,player:playerRows.length,custom:true,brokenCustomFallback:true,opening:true,transient:true,errors}));
await context.close();
}
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
