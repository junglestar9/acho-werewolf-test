const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({headless:true,args:['--no-sandbox']});try{
for(const viewport of [{width:1366,height:820},{width:390,height:844}]){
 const ctx=await browser.newContext({viewport}),page=await ctx.newPage();
 await ctx.route('**/*',async r=>{const u=r.request().url();if(u.startsWith('http://127.0.0.1:8765/'))return r.continue();if(u.includes('/functions/v1/'))return r.fulfill({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:'{"ok":true,"assets":[],"avatars":[],"presets":[]}' });return r.abort()});
 await page.goto('http://127.0.0.1:8765/crossborder-v1/host.html?entry=host',{waitUntil:'load'});
 await page.evaluate(()=>{document.getElementById('home').style.setProperty('display','none','important');document.getElementById('host').style.setProperty('display','block','important');document.getElementById('hostPageProjectionSettings').style.setProperty('display','block','important');document.getElementById('psPreview').style.setProperty('display','block','important');document.body.classList.remove('home-mode');document.body.classList.add('host-mode')});
 await page.waitForFunction(()=>typeof window.renderProjectionRoomPlayers==='function'&&document.getElementById('psPreview').clientHeight>0);
 await page.evaluate(()=>window.renderProjectionRoomPlayers(Array.from({length:4},(_,i)=>({seat:i+1,name:'测试'+(i+1),alive:true}))));
 const png=await page.evaluate(()=>{let c=document.createElement('canvas');c.width=180;c.height=270;const x=c.getContext('2d');x.fillStyle='#a88b54';x.fillRect(0,0,180,270);return c.toDataURL().split(',')[1]});
 await page.locator('#psPlateFile').setInputFiles({name:'tall-fixture.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('#psPreviewSeats .ps-seat')).every(e=>e.style.getPropertyValue('--ps-plate-ratio').includes('0.6667')));
 await page.evaluate(()=>{const d=document.getElementById('psPlateEditorDialog');if(d.open)d.close()});
 const inspect=()=>page.evaluate(()=>{const rows=[...document.querySelectorAll('#psPreviewSeats .ps-seat-row')];let boxes=rows.map(r=>[...r.querySelectorAll('.ps-seat')].map(e=>{const b=e.getBoundingClientRect();return {top:b.top,left:b.left,right:b.right,bottom:b.bottom,width:b.width,height:b.height}}));const root=document.getElementById('psPreview').getBoundingClientRect();return {boxes,root:{top:root.top,left:root.left,right:root.right,bottom:root.bottom},max:document.getElementById('psSeatGap').max}});
 let tested=0;for(const count of [2,4,7,12,20])for(const gap of [10,22,50,100]){
 await page.evaluate(({count,gap})=>{const el=document.getElementById('psSeatGap');el.value=String(gap);el.dispatchEvent(new Event('input',{bubbles:true}));window.renderProjectionRoomPlayers(Array.from({length:count},(_,i)=>({seat:i+1,name:'测试'+(i+1),alive:true})))},{count,gap});
 await page.waitForTimeout(35);const {boxes,root,max}=await inspect();assert.equal(max,'100');assert.equal(boxes.flat().length,count);assert(boxes[0].every(b=>b.width>0));assert(Math.max(...boxes[0].map(b=>b.bottom))<Math.min(...boxes[1].map(b=>b.top)),JSON.stringify({viewport,count,gap,boxes,root}));for(const row of boxes){for(const b of row)assert(b.left>=root.left-1&&b.right<=root.right+1,JSON.stringify({viewport,count,gap,b,root}));for(let i=1;i<row.length;i++)assert(row[i].left>row[i-1].right-1)}tested++;
 }
 // This is the very same shared modal shown when removing a test bot.
 await page.evaluate(()=>{const el=document.getElementById('playerActionModal');el.hidden=false;el.classList.remove('hidden');el.removeAttribute('aria-hidden');el.removeAttribute('style');document.getElementById('playerActionTitle').textContent='移除测试人机';document.getElementById('playerActionDescription').textContent='确定移除 4 号测试人机？';document.getElementById('playerActionConfirm').textContent='确认移除'});
 assert((await page.locator('#playerActionModal>.modal-card').evaluate(el=>getComputedStyle(el).backgroundImage)).includes('104, 73, 47'));await page.locator('#playerActionCancel').click();assert(await page.locator('#playerActionModal').isHidden());console.log('SPACING_PASS',viewport,tested,'tall plaque, all rows clear; remove-bot modal warm theme');await ctx.close();
}
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exit(1)});
