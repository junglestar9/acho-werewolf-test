const {chromium}=require('playwright'); const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const assert=require('node:assert/strict');
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+A5xQAAAAASUVORK5CYII=','base64');
const keys=['plate','plateBg','unified','egDarkBg','egLightBg','egPlateBg','infoFrame','titleImage','egDarkTitle','danmakuFrame','egLightTitle','egPlateFrame','egStatsFrame'];
const assetUrl=(k,i)=>'https://yukyfbxyhpkoaxrgvxfs.supabase.co/storage/v1/object/public/ww-screen-preset-assets/shared/qa-preset/'+k+'-00000000-0000-4000-8000-'+String(i+1).padStart(12,'0')+'.png';
const originalPreset={id:'screen-preset-fixture',name:'旧墓圣堂 fixture',version:52,preset:{settings:{bgMode:'unified',previewTime:'day',seatGap:24,danmakuSize:28,danmakuTextColor:'#123456'},assets:Object.fromEntries(keys.map((k,i)=>[k,assetUrl(k,i)])),defaultAvatars:[assetUrl('defaultAvatar_0',20),assetUrl('defaultAvatar_1',21)],endgameSettings:{avatarSize:22}}};
(async()=>{const browser=await chromium.launch({headless:true});
 for(const [width,height,hasCreds] of [[1366,768,false],[390,844,true]]){
 const page=await browser.newPage({viewport:{width,height}}),writes=[],downloads=[],errors=[];let listCalls=0,activeDownloads=0,maxConcurrent=0;const preset=structuredClone(originalPreset);
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
 const req=route.request(),u=req.url();
 if(u.startsWith('http://127.0.0.1:8765/'))return route.continue();
 if(u.includes('/functions/v1/acho-screen-presets')){
  const action=req.postDataJSON()?.action;
  if(action!=='list'){writes.push(action);return route.fulfill({status:409,contentType:'application/json',body:'{"error":"fixture_writes_forbidden"}',headers:{'Access-Control-Allow-Origin':'*'}})}
  listCalls++;return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ok:true,presets:[preset]}),headers:{'Access-Control-Allow-Origin':'*'}});
 }
 if(u.includes('/storage/v1/object/public/ww-screen-preset-assets/shared/qa-preset/')){downloads.push(u);activeDownloads++;maxConcurrent=Math.max(maxConcurrent,activeDownloads);await sleep(220);activeDownloads--;if(u.includes('failplate-'))return route.fulfill({status:503,body:'fixture unavailable',headers:{'Access-Control-Allow-Origin':'*'}});return route.fulfill({status:200,contentType:'image/png',body:PNG,headers:{'Access-Control-Allow-Origin':'*','Cache-Control':'public,max-age=31536000'}});}
 return route.abort();
 });
 await page.goto('http://127.0.0.1:8765/crossborder-v1/host.html?entry=host',{waitUntil:'load'});
 await page.waitForTimeout(350);assert.equal(listCalls,0,'host entrance should not prefetch projection list');
 await page.evaluate((hasCreds)=>{document.getElementById('home').classList.add('hidden');document.getElementById('home').classList.remove('entry-mode');document.getElementById('hostEntryPanel').classList.add('hidden');document.getElementById('home').style.setProperty('display','none','important');document.getElementById('host').classList.remove('hidden');document.body.classList.remove('home-mode');document.body.classList.add('host-mode');window.__fixtureAvatarReads=0;if(hasCreds){window.__achoHasProjectionRoomCredentials=()=>true;window.loadSharedDefaultAvatars=async()=>{window.__fixtureAvatarReads++;window.__achoSharedAvatarLoadSucceeded=true;window.__achoSharedAvatarRecords=[];return []}}},hasCreds);
 await page.locator('[data-host-page="projectionSettings"]').click();
 assert(await page.locator('#hostPageProjectionSettings').isVisible());await page.waitForFunction(()=>document.getElementById('psCloudStatus').textContent.includes('已读取 1 个云端预设'));assert.equal(await page.locator('#psCloudPresetSelect').inputValue(),preset.id);
 const firstStart=Date.now();await page.locator('#psCloudLoad').click();
 await page.waitForFunction(()=>document.getElementById('psCloudStatus').textContent.includes('已载入「旧墓圣堂 fixture」'),null,{timeout:15000});
 const firstMs=Date.now()-firstStart;await page.waitForTimeout(500);
 assert(writes.length===0,JSON.stringify(writes));
 assert(listCalls>=2);
 assert.deepEqual([...new Set(downloads)].sort(),[...Object.values(preset.preset.assets),...preset.preset.defaultAvatars].sort());assert(maxConcurrent>=3&&maxConcurrent<=4,'max concurrent '+maxConcurrent);
 const state=await page.evaluate(async()=>{const keys=await new Promise((resolve,reject)=>{const req=indexedDB.open('acho_projection_assets_v1',1);req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result,r=db.transaction('images').objectStore('images').getAllKeys();r.onerror=()=>reject(r.error);r.onsuccess=()=>{db.close();resolve(r.result)}}});return{local:JSON.parse(localStorage.getItem('acho_projection_studio_v1')),keys,avatarReads:window.__fixtureAvatarReads,background:document.getElementById('psPreview').style.backgroundImage,title:document.getElementById('psTableTitleImage').src,plate:document.getElementById('psPlateStatus').textContent,info:document.getElementById('psInfoFrameStatus').textContent}});
 assert.equal(state.local.seatGap,24);assert.equal(state.local.danmakuSize,28);assert.equal(state.local.danmakuTextColor,'#123456');
 assert.deepEqual(state.keys.slice().sort(),[...keys,'defaultAvatar_0','defaultAvatar_1'].sort());
 assert(state.background.includes('blob:'));assert(state.title.startsWith('blob:'));assert(state.plate.includes('已上传'));assert(state.info.includes('已上传'));
 assert.equal(state.avatarReads>0,hasCreds);
 assert(!errors.some(x=>/s is not defined/.test(x)),JSON.stringify(errors));
 const firstDownloads=downloads.length;const secondStart=Date.now();await page.locator('#psCloudLoad').click();await page.waitForFunction(()=>document.getElementById('psCloudStatus').textContent.includes('已载入「旧墓圣堂 fixture」'),null,{timeout:15000});const secondMs=Date.now()-secondStart;assert.equal(downloads.length,firstDownloads,'repeat load should use immutable local cache');
 const cached=await page.evaluate(async()=>{const cache=await caches.open('acho-screen-preset-images-v1');return (await cache.keys()).length});assert.equal(cached,15);
 preset.preset.settings.seatGap=99;preset.preset.assets.plate=assetUrl('failplate',44);preset.preset.assets.unified=assetUrl('replacement',45);await page.locator('#psCloudLoad').click();await page.waitForFunction(()=>document.getElementById('psCloudStatus').textContent.includes('载入失败：图片下载失败'),null,{timeout:15000});const after=await page.evaluate(()=>JSON.parse(localStorage.getItem('acho_projection_studio_v1')));assert.equal(after.seatGap,24,'failed image must leave prior settings untouched');assert.equal(writes.length,0);
 console.log('PROJECTION SPEED PASS',width+'x'+height,JSON.stringify({firstMs,secondMs,firstDownloads,repeatDownloads:0,maxConcurrent,failedDownloadPreservedSettings:true,cached}));
 console.log('PROJECTION PRESET PASS',width+'x'+height,JSON.stringify({cloudLists:listCalls,loadedAssets:keys.length,cloudWrites:writes.length,credentialedAvatarRead:state.avatarReads,localSettings:true,previewBackground:true,title:true,plate:true,infoFrame:true,referenceErrors:errors.filter(x=>/s is not defined/.test(x)).length}));
 await page.close();
 }
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1)});