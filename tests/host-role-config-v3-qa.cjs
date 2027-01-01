const {chromium}=require('playwright');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');
const html=fs.readFileSync('crossborder-v1/host.html','utf8');for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)){if(m[1].trim())new vm.Script(m[1]);}
const roleJs=fs.readFileSync('crossborder-v1/role-config-v3.js','utf8');new vm.Script(roleJs);
assert(html.includes("window.hostRoleConfigV3.validate(window.hostRoleConfigV3.read(),count)"));
assert(html.includes("if(!pendingRoleConfirmation||pendingRoleConfirmation.total!==count"));
assert(html.includes("await host('set_manual_role_mode')"));assert(html.includes("expectedRoleMode:window.__assignmentOpenedRoleMode"));
(async()=>{const browser=await chromium.launch({headless:true});
for(const [width,height] of [[1366,768],[390,844]]){
 const page=await browser.newPage({viewport:{width,height}});
 await page.route('**/*',r=>r.request().url().startsWith('http://127.0.0.1:8000/')?r.continue():r.abort());
 await page.goto('http://127.0.0.1:8000/crossborder-v1/host.html?entry=host',{waitUntil:'load'});
 await page.waitForFunction(()=>window.hostRoleConfigV3);
 await page.evaluate(()=>{const home=document.getElementById('home');home.classList.add('hidden');home.classList.remove('entry-mode');home.style.setProperty('display','none','important');document.getElementById('hostEntryPanel').classList.add('hidden');document.getElementById('host').classList.remove('hidden');document.body.classList.remove('home-mode');document.body.classList.add('host-mode');window.testPlayers=Array.from({length:15},(_,i)=>({seat:i+1,name:'QA'+(i+1)}));window.testAssignments={1:'wolf',2:'wolf',3:'wolf',4:'wolf',5:'seer',6:'witch',7:'hunter'};window.modeRender=(manual,status='waiting',cfg={wolf:4,seer:1,witch:1,hunter:1,villager:8})=>window.hostRoleConfigV3.render({room:'fixture-only',p:{status},h:{manualAssignments:window.testAssignments,roleConfig:cfg},engine:{manualRoleMode:manual,roleConfig:cfg},players:window.testPlayers});window.modeRender(true);});
 assert.equal(await page.locator('#roleCurrentMode').innerText(),'当前：手动分配');assert.equal(await page.locator('#autoModeBtn').innerText(),'自动分配');
 assert.equal(await page.locator('#roleAllocatedCount').innerText(),'已分配 15 / 15');assert.equal(await page.locator('#wolf').inputValue(),'4');assert(await page.locator('#wolf').isDisabled());assert.equal(await page.locator('.rc-adjust:visible').count(),0);assert.equal(await page.locator('#saveRoleConfig:visible').count(),0);
 await page.evaluate(()=>{window.testAssignments[8]='wolf';window.modeRender(true)});assert.equal(await page.locator('#wolf').inputValue(),'5');assert.equal(await page.locator('#villager').inputValue(),'7');
 await page.evaluate(()=>window.modeRender(false));assert.equal(await page.locator('#autoModeBtn').innerText(),'手动分配');assert.equal(await page.locator('.rc-adjust:visible').count(),10);assert(await page.locator('#wolf').isEnabled());assert(await page.locator('#saveRoleConfig').isEnabled());
 await page.locator('[data-role-key="wolf"][data-role-delta="1"]').click();assert.equal(await page.locator('#wolf').inputValue(),'5');assert.equal(await page.locator('#roleAllocatedCount').innerText(),'已配置 16 / 15');assert(await page.locator('#saveRoleConfig').isDisabled());assert.equal(await page.evaluate(()=>{try{window.hostRoleConfigV3.validate(window.hostRoleConfigV3.read(),15);return false}catch(e){return e.message.includes('16')}}),true);
 await page.evaluate(()=>window.modeRender(false));assert.equal(await page.locator('#wolf').inputValue(),'5','poll preserved draft');
 await page.locator('[data-role-key="villager"][data-role-delta="-1"]').click();assert.equal(await page.locator('#roleAllocatedCount').innerText(),'已配置 15 / 15');assert(await page.locator('#saveRoleConfig').isEnabled());assert.equal(await page.evaluate(()=>window.hostRoleConfigV3.validate(window.hostRoleConfigV3.read(),15).wolf),5);
 const cols=await page.locator('#autoRoleGrid').evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length);assert.equal(cols,width>700?5:2);
 const dims=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth}));assert(dims.scroll<=dims.client+3,JSON.stringify(dims));
 await page.evaluate(()=>window.modeRender(false,'in_game'));assert(await page.locator('#wolf').isDisabled());assert(await page.locator('#autoModeBtn').isDisabled());assert.equal(await page.locator('.rc-adjust:visible').count(),0);
 await page.evaluate(()=>window.modeRender(true));assert.equal(await page.locator('#autoModeBtn').innerText(),'自动分配');assert(await page.locator('#wolf').isDisabled());
 console.log('ROLE CONFIG UI PASS '+width+'x'+height+' manual realtime stats, auto steppers and draft, mismatch rejected, active game lock');await page.close();}
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});