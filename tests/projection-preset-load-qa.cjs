const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+A5xQAAAAASUVORK5CYII=','base64');
const keys=['plate','plateBg','unified','egDarkBg','egLightBg','egPlateBg','infoFrame','titleImage','egDarkTitle','danmakuFrame','egLightTitle','egPlateFrame','egStatsFrame'];
const preset={id:'screen-preset-fixture',name:'旧墓圣堂 fixture',version:52,preset:{settings:{bgMode:'unified',previewTime:'day',seatGap:24,danmakuSize:28,danmakuTextColor:'#123456'},assets:Object.fromEntries(keys.map(k=>[k,'https://fixture.invalid/assets/'+k+'.png'])),defaultAvatars:[],endgameSettings:{avatarSize:22}}};
(async()=>{const browser=await chromium.launch({headless:true});
 for(const [width,height,hasCreds] of [[1366,768,false],[390,844,true]]){
 const page=await browser.newPage({viewport:{width,height}}),writes=[],downloads=[],errors=[];let listCalls=0;
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
 const req=route.request(),u=req.url();
 if(u.startsWith('http://127.0.0.1:8000/'))return route.continue();
 if(u.includes('/functions/v1/acho-screen-presets')){
  const action=req.postDataJSON()?.action;
  if(action!=='list'){writes.push(action);return route.fulfill({status:409,contentType:'application/json',body:'{"error":"fixture_writes_forbidden"}',headers:{'Access-Control-Allow-Origin':'*'}})}
  listCalls++;return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,presets:[preset]}),headers:{'Access-Control-Allow-Origin':'*'}});
 }
 if(u.startsWith('https://fixture.invalid/assets/')){downloads.push(new URL(u).pathname.split('/').pop().split('.')[0]);return route.fulfill({status:200,contentType:'image/png',body:PNG,headers:{'Access-Control-Allow-Origin':'*'}});}
 return route.abort();
 });
 await page.goto('http://127.0.0.1:8000/crossborder-v1/host.html?entry=host',{waitUntil:'load'});
 await page.waitForFunction(()=>document.getElementById('psCloudStatus').textContent.includes('已读取 1 个云端预设'));
 assert.equal(await page.locator('#psCloudPresetSelect').inputValue(),preset.id);
 await page.evaluate((hasCreds)=>{document.getElementById('home').classList.add('hidden');document.getElementById('home').classList.remove('entry-mode');document.getElementById('hostEntryPanel').classList.add('hidden');document.getElementById('home').style.setProperty('display','none','important');document.getElementById('host').classList.remove('hidden');document.body.classList.remove('home-mode');document.body.classList.add('host-mode');window.__fixtureAvatarReads=0;if(hasCreds){window.__achoHasProjectionRoomCredentials=()=>true;window.loadSharedDefaultAvatars=async()=>{window.__fixtureAvatarReads++;window.__achoSharedAvatarLoadSucceeded=true;window.__achoSharedAvatarRecords=[];return []}}},hasCreds);
 await page.locator('[data-host-page="projectionSettings"]').click();
 assert(await page.locator('#hostPageProjectionSettings').isVisible());
 await page.locator('#psCloudLoad').click();
 await page.waitForFunction(()=>document.getElementById('psCloudStatus').textContent.includes('已载入「旧墓圣堂 fixture」'),null,{timeout:15000});
 await page.waitForTimeout(2000); // autosave debounce elapsed, fixture rejects any writes
 assert(writes.length===0,JSON.stringify(writes));
 assert(listCalls>=2);
 assert.deepEqual([...new Set(downloads)].sort(),keys.slice().sort());
 const state=await page.evaluate(async()=>{const keys=await new Promise((resolve,reject)=>{const req=indexedDB.open('acho_projection_assets_v1',1);req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result,r=db.transaction('images').objectStore('images').getAllKeys();r.onerror=()=>reject(r.error);r.onsuccess=()=>{db.close();resolve(r.result)}}});return{local:JSON.parse(localStorage.getItem('acho_projection_studio_v1')),keys,avatarReads:window.__fixtureAvatarReads,background:document.getElementById('psPreview').style.backgroundImage,title:document.getElementById('psTableTitleImage').src,plate:document.getElementById('psPlateStatus').textContent,info:document.getElementById('psInfoFrameStatus').textContent}});
 assert.equal(state.local.seatGap,24);assert.equal(state.local.danmakuSize,28);assert.equal(state.local.danmakuTextColor,'#123456');
 assert.deepEqual(state.keys.slice().sort(),keys.slice().sort());
 assert(state.background.includes('blob:'));assert(state.title.startsWith('blob:'));assert(state.plate.includes('已上传'));assert(state.info.includes('已上传'));
 assert.equal(state.avatarReads>0,hasCreds);
 assert(!errors.some(x=>/s is not defined/.test(x)),JSON.stringify(errors));
 console.log('PROJECTION PRESET PASS',width+'x'+height,JSON.stringify({cloudLists:listCalls,loadedAssets:keys.length,cloudWrites:writes.length,credentialedAvatarRead:state.avatarReads,localSettings:true,previewBackground:true,title:true,plate:true,infoFrame:true,referenceErrors:errors.filter(x=>/s is not defined/.test(x)).length}));
 await page.close();
 }
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});