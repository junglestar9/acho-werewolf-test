const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({headless:true});
for(const [width,height] of [[1366,768],[390,844]]){
 const page=await browser.newPage({viewport:{width,height}});
 await page.route('**/*',r=>r.request().url().startsWith('http://127.0.0.1:8000/')?r.continue():r.abort());
 await page.goto('http://127.0.0.1:8000/crossborder-v1/host.html?entry=host',{waitUntil:'load'});
 await page.waitForFunction(()=>document.querySelector('link[href*="host-console-theme"]').sheet);
 const unchangedEntry=await page.evaluate(()=>{const l=document.querySelector('link[href*="host-console-theme"]');let e=document.querySelector('#hostEntryPanel');let a=[getComputedStyle(e).height,getComputedStyle(e).backgroundImage,getComputedStyle(document.querySelector('#hostRestoreCode')).fontSize];l.sheet.disabled=true;let b=[getComputedStyle(e).height,getComputedStyle(e).backgroundImage,getComputedStyle(document.querySelector('#hostRestoreCode')).fontSize];l.sheet.disabled=false;return JSON.stringify(a)===JSON.stringify(b)});assert(unchangedEntry,'entry preserved');
 await page.evaluate(()=>{document.getElementById('home').classList.add('hidden');document.getElementById('home').classList.remove('entry-mode');document.getElementById('hostEntryPanel').classList.add('hidden');document.getElementById('home').style.setProperty('display','none','important');document.getElementById('host').classList.remove('hidden');document.body.classList.remove('home-mode');document.body.classList.add('host-mode');document.getElementById('players').innerHTML='<div class="seat">1号 测试玩家 <span style="color:#35c979">在线</span><span class="seat-actions"><button class="alt">改号</button></span></div>';});
 const rgb=async(sel,prop='backgroundColor')=>page.locator(sel).first().evaluate((el,p)=>getComputedStyle(el)[p],prop);
 const expectPanel=async(sel)=>assert.equal(await rgb(sel),'rgb(23, 30, 39)',sel);
 await expectPanel('#gameSessionControls');await expectPanel('#hostPlayerList');assert.equal(await rgb('#players .seat'),'rgb(16, 24, 32)');assert.equal(await rgb('#totalPlayers','borderTopColor'),'rgb(117, 99, 67)');
 const nav=async(key,sel)=>{await page.locator('[data-host-page="'+key+'"]').click();assert(await page.locator(sel).isVisible(),key+' visible');};
 await nav('flow','#hostPageFlow');await nav('summary','#hostPageSummary');await expectPanel('#hostSummaryVotes .phase-controls');
 await page.locator('[data-summary-tab="awakening"]').click();assert(await page.locator('#hostPageUsageRecords').isVisible());
 await nav('cardManagement','#hostPageIdentityCards');
 for(const [k,id] of [['awakening','hostPageAwakeningSkills'],['effects','hostPageEffectCards'],['identity','hostPageIdentityCards']]){await page.locator('[data-host-card-tab="'+k+'"]').click();assert(await page.locator('#'+id).isVisible(),id);}
 await nav('conflicts','#hostPageConflicts');await expectPanel('#conflictRulesPane .phase-controls');
 await page.evaluate(()=>document.getElementById('conflictRuleDialog').showModal());await expectPanel('#conflictRuleDialog');assert.equal(await rgb('#conflictRuleType','borderTopColor'),'rgb(117, 99, 67)');await page.evaluate(()=>document.getElementById('conflictRuleDialog').close());
 await nav('projectionSettings','#hostPageProjectionSettings');await expectPanel('.projection-studio');await expectPanel('.projection-setting-group.ps-accordion');
 if(!(await page.locator('.ps-accordion').first().evaluate(e=>e.open)))await page.locator('.ps-accordion summary').first().click();assert(await page.locator('.ps-accordion').first().evaluate(e=>e.open));
 const previewUnchanged=await page.evaluate(()=>{const l=document.querySelector('link[href*="host-console-theme"]');const e=document.getElementById('psPreview');const vals=()=>{const c=getComputedStyle(e); return [c.backgroundImage,c.backgroundSize,c.aspectRatio,c.borderTopColor,c.filter,getComputedStyle(document.getElementById('psPreviewTimer')).color];};const a=vals();l.sheet.disabled=true;const b=vals();l.sheet.disabled=false;return {a,b}});assert.deepEqual(previewUnchanged.a,previewUnchanged.b,'projection design preserved');
 await page.evaluate(()=>document.getElementById('credentialManager').showModal());await expectPanel('#credentialManager');await page.evaluate(()=>document.getElementById('credentialManager').close());
 await nav('main','#hostPageMain');assert(await page.locator('#saveRoleConfig').isVisible());
 const res=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,view:document.documentElement.clientWidth}));assert(res.scroll<=res.view+3,JSON.stringify(res));
 await page.close(); console.log('HOST THEME PASS '+width+'x'+height+' main/history/cards/conflicts/projection/management; entry and projection preserved');
}
await browser.close()})().catch(e=>{console.error(e);process.exit(1)});