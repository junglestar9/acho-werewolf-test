const { chromium }=require('playwright'); const assert=require('node:assert/strict');
const expected=["psBgMode","psUnifiedUpload","psUnifiedFile","psDayNightUpload","psDayFile","psDayFileStatus","psNightFile","psNightFileStatus","psTransitionControls","psPreviewTime","psTransitionButtons","psNightDemo","psDawnDemo","psSeatGap","psDefaultAvatarFile","psDefaultAvatarGallery","psDefaultAvatarStatus","psPlateFile","psPlateActions","psPlateEdit","psPlateRemove","psPlateStatus","psPlateBgFile","psPlateBgActions","psPlateBgRemove","psPlateBgStatus","psInfoFrameFile","psInfoFrameActions","psInfoFrameEdit","psInfoFrameRemove","psInfoFrameStatus","psShowRound","psShowPhase","psShowTimer","psTitleImageFile","psTitleImageRemove","psTitleX","psTitleY","psTitleWidth","psTitleImageStatus","psDanmakuFrameFile","psDanmakuFramePreview","psDanmakuFrameRemove","psDanmakuFrameStatus","psShowDanmaku","psDanmakuSize","psDanmakuTextColor"];
(async()=>{const browser=await chromium.launch({headless:true});
try { for(const [width,height,mobile] of [[1366,900,false],[1024,768,false],[390,844,true],[320,700,true],[980,900,true]]) {
 const context=await browser.newContext({viewport:{width,height},hasTouch:mobile,isMobile:mobile});
 let remote=0; await context.route('**/*',route=>{if(route.request().url().startsWith('http://127.0.0.1:8765/'))return route.continue();remote++;return route.abort();});
 const page=await context.newPage();
 await page.goto('http://127.0.0.1:8765/crossborder-v1/host.html?entry=host',{waitUntil:'domcontentloaded'});
 await page.evaluate(()=>{document.querySelector('#host').classList.remove('hidden');document.querySelector('#hostEntryPanel')?.classList.add('hidden');document.querySelector('#hostPageProjectionSettings').classList.remove('hidden');document.querySelector('#hostPageMain')?.classList.add('hidden');});
 const sections=page.locator('#hostPageProjectionSettings .ps-live-group');
 assert.equal(await sections.count(),4);
 assert.deepEqual(await sections.locator('.ps-accordion-title').allTextContents(),['场景布局背景 · 座位距离','玩家外观默认头像 · 玩家铭牌','画面文字游戏信息 · 游戏标题','弹幕设置气泡 · 显示 · 字号 · 颜色']);
 assert.equal(await page.locator('#psEndgameSettings').isVisible(),false);
 for(const id of expected) assert.equal(await page.locator('#'+id).count(),1,id);
 const assertFullWidth=async()=>{const dims=await sections.evaluateAll(els=>els.map(e=>({width:e.getBoundingClientRect().width,x:e.getBoundingClientRect().x,container:e.parentElement.clientWidth-parseFloat(getComputedStyle(e.parentElement).paddingLeft||0)-parseFloat(getComputedStyle(e.parentElement).paddingRight||0)})));for(const d of dims){assert(Math.abs(d.width-d.container)<=3, 'not full width '+width+' '+JSON.stringify(dims));assert(Math.abs(d.x-dims[0].x)<=2,'not same column');}};await assertFullWidth();
 for(const [i,ids] of [[0,['psBgMode','psSeatGap']],[1,['psDefaultAvatarFile','psPlateFile']],[2,['psInfoFrameFile','psTitleImageFile']],[3,['psDanmakuFrameFile','psDanmakuSize']]]) {
  await sections.nth(i).locator('summary').click();await page.waitForTimeout(80); const hints=await sections.nth(i).locator('.ps-accordion-body p.muted:not([id])').evaluateAll(els=>els.every(x=>getComputedStyle(x).display==='none'));assert(hints,'redundant hints shown');
  assert.equal(await page.locator('.ps-live-group[open]').count(),1); await assertFullWidth();
  for(const id of ids) assert.equal(await page.locator('#'+id).isVisible(),true,id);
  assert.equal(await sections.nth(i).evaluate(el=>el.scrollWidth<=el.clientWidth+2),true,'overflow at '+width+' group '+i);
 }
 await sections.nth(2).locator('summary').click(); await page.waitForTimeout(80);
 const checkbox=page.locator('#psShowRound');const toggleStyle=await checkbox.evaluate(x=>({grid:getComputedStyle(x).gridColumnStart,appearance:getComputedStyle(x).appearance}));assert.equal(toggleStyle.grid,'2');assert.equal(toggleStyle.appearance,'none');
 const checked=await checkbox.isChecked();await checkbox.click();assert.equal(await checkbox.isChecked(),!checked);await checkbox.click();assert.equal(await checkbox.isChecked(),checked);
 assert.equal(await page.locator('#psInfoFrameStatus').evaluate(x=>x.getBoundingClientRect().width<=2),true);
 await page.locator('#psPreviewEndgameMode').click();
 await page.waitForTimeout(150);
 assert.equal(await page.locator('#psEndgameSettings').isVisible(),true,'end mode');
 assert.equal(await sections.first().isVisible(),false);
 assert.equal(await page.locator('#psEndgameWinnerSwitch').isVisible(),true);
 await page.locator('#psEndgameSettings>details').first().locator('summary').click();
 assert.equal(await page.locator('#egLightBgFile').isVisible(),true); assert.equal(await page.locator('#egLightBgFile').evaluate(x=>getComputedStyle(x.parentElement).display),'grid'); assert(await page.locator('#psEndgameSettings .ps-accordion-body p.muted:not([id])').evaluateAll(els=>els.every(x=>getComputedStyle(x).display==='none')));
 await page.locator('#psPreviewLiveMode').click(); await page.waitForTimeout(100);
 assert.equal(await sections.first().isVisible(),true);
 assert.equal(await page.locator('#psEndgameSettings').isVisible(),false);
 for (const id of ['psCloudPresetSelect','psSave','psReset','psCloudLoad','psCloudDelete']) assert.equal(await page.locator('#'+id).count(),1);
 console.log('PASS',width,height,'touch',mobile,'remote blocked',remote);
 await context.close();
 } }finally{await browser.close();}})().catch(e=>{console.error(e);process.exit(1);});
