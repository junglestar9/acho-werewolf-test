const {chromium}=require('playwright');const assert=require('node:assert/strict');
(async()=>{const b=await chromium.launch({headless:true});for(const [width,height] of [[1366,768],[390,844]]){
 const page=await b.newPage({viewport:{width,height}});
 await page.route('**/*',r=>r.request().url().startsWith('http://127.0.0.1:8000/')?r.continue():r.abort());
 await page.goto('http://127.0.0.1:8000/crossborder-v1/host.html?entry=host',{waitUntil:'load'});
 await page.evaluate(()=>{document.getElementById('playerAssignModal').classList.remove('hidden');document.querySelector('[data-assign-role="hunter"]').click();});
 const svg=page.locator('#playerAssignModal .assignment-connected-outline'),path=svg.locator('path');
 await page.waitForFunction(()=>document.querySelector('.assignment-connected-outline')?.dataset.activeTab==='role'&&document.querySelector('.assignment-connected-outline path')?.getAttribute('d')?.length>40);
 const basePath=await path.getAttribute('d');assert(basePath.includes('Q'),'curves');
 const dims=await page.evaluate(()=>{const q=s=>document.querySelector(s).getBoundingClientRect();const v=q('[data-assign-role="villager"]'),h=q('[data-assign-role="hunter"]'),w=q('[data-assign-role="wolf"]'),a=q('.assignment-role-options'),l=q('#playerAssignModal .assignment-layout'),c=q('#playerAssignModal .assignment-content'),t=q('[data-assignment-tab="role"]'),m=q('#playerAssignModal .assignment-modal-card');return{v:v.width,w:w.width,h:h.width,vHeight:v.height,hHeight:h.height,center:h.left+h.width/2,gridCenter:a.left+a.width/2,seam:c.left-t.right,layoutWidth:l.width,modalLeft:m.left,modalRight:m.right,viewport:innerWidth,clip:getComputedStyle(document.querySelector('#playerAssignModal .assignment-modal-card')).clipPath,activeBackground:getComputedStyle(document.querySelector('[data-assignment-tab="role"]')).backgroundColor,roleInactive:getComputedStyle(document.querySelector('[data-assign-role="wolf"]')).backgroundColor}});
 assert(Math.abs(dims.h-dims.v)<1.5&&Math.abs(dims.h-dims.w)<1.5,JSON.stringify(dims));
 assert(Math.abs(dims.hHeight-dims.vHeight)<1.5,JSON.stringify(dims));
 assert(Math.abs(dims.center-dims.gridCenter)<1.5,JSON.stringify(dims));assert(Math.abs(dims.seam)<2,JSON.stringify(dims));
 assert(dims.modalLeft>=0&&dims.modalRight<=dims.viewport+1,JSON.stringify(dims));assert(dims.clip.startsWith('polygon('));assert.equal(dims.activeBackground,'rgba(0, 0, 0, 0)');assert.equal(dims.roleInactive,'rgb(16, 22, 27)');
 await page.locator('[data-assignment-tab="awakening"]').click();await page.waitForFunction(()=>document.querySelector('.assignment-connected-outline')?.dataset.activeTab==='awakening');const aw=await path.getAttribute('d');assert.notEqual(aw,basePath);assert(await page.locator('[data-assignment-pane="awakening"]').isVisible());
 await page.locator('[data-assignment-tab="effects"]').click();await page.waitForFunction(()=>document.querySelector('.assignment-connected-outline')?.dataset.activeTab==='effects');assert.notEqual(await path.getAttribute('d'),aw);assert(await page.locator('[data-assignment-pane="effects"]').isVisible());
 await page.evaluate(()=>{document.querySelector('[data-assignment-tab="role"]').hidden=true;});await page.waitForFunction(()=>getComputedStyle(document.querySelector('[data-assignment-tab="role"]')).display==='none');assert.equal(await svg.getAttribute('data-active-tab'),'effects');
 await page.close();console.log('CONNECTED ASSIGNMENT UI PASS '+width+'x'+height,JSON.stringify(dims));}
 await b.close()})().catch(e=>{console.error(e);process.exit(1)});
