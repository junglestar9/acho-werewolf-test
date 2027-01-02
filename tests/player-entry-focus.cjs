const {chromium}=require('playwright');const assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({headless:true,args:['--no-sandbox']});try{
for(const vp of [{width:1440,height:900},{width:1280,height:720},{width:390,height:844},{width:360,height:740}]){
const context=await browser.newContext({viewport:vp});await context.route('**/*',r=>r.request().url().startsWith('http://127.0.0.1:8765/')?r.continue():r.abort());const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:8765/crossborder-v1/player.html?entry=player',{waitUntil:'domcontentloaded'});await page.locator('#playerEntryPanel #code').waitFor({state:'visible'});
for(const sel of ['#code','#name']){
const input=page.locator('#playerEntryPanel '+sel);const before=await input.evaluate(e=>{const s=getComputedStyle(e);return {background:s.backgroundImage,width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height}});
await input.click();const after=await input.evaluate(e=>{const s=getComputedStyle(e);return {active:document.activeElement===e,outline:s.outlineStyle,width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height,background:s.backgroundImage,filter:s.filter}});
assert(after.active);assert.equal(after.outline,'none');assert.equal(after.filter,'brightness(1.15)');assert(before.background.includes('night-feast-input-frame.png'));assert.equal(after.background,before.background);assert.equal(after.width,before.width);assert.equal(after.height,before.height);
}
await page.locator('#playerEntryPanel #name').fill('测试昵称');assert.equal(await page.locator('#playerEntryPanel #name').inputValue(),'测试昵称');assert.equal(errors.length,0);console.log(JSON.stringify({viewport:vp,fields:2,outlineRemoved:true,artworkPreserved:true,typing:true,errors}));await context.close();
}
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});