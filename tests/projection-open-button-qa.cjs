const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {analyzeAlpha}=require('../crossborder-v1/assets/projection-avatar-aperture.js');
const base='http://127.0.0.1:8765/';
const keys=['plate','plateBg','unified','egDarkBg','egLightBg','egPlateBg','infoFrame','titleImage','egDarkTitle','danmakuFrame','egLightTitle','egPlateFrame','egStatsFrame'];
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+A5xQAAAAASUVORK5CYII=','base64');
// Pixel-level checks: an exterior-connected opening and an opaque image must never be guessed.
{const w=200,h=240,rgba=new Uint8ClampedArray(w*h*4);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const inside=(x-100)**2/80**2+(y-100)**2/92**2<1,opening=(x-100)**2/61**2+(y-100)**2/67**2<1;rgba[(y*w+x)*4+3]=inside&&!opening?255:0}
 const mask=analyzeAlpha(rgba,w,h,50,42);assert(mask);assert.equal(mask.mask[100*w+100],255);assert.equal(mask.mask[10*w+10],0);
 assert.equal(analyzeAlpha(new Uint8ClampedArray(w*h*4),w,h,50,42),null);
 const opaque=new Uint8ClampedArray(w*h*4).fill(255);assert.equal(analyzeAlpha(opaque,w,h,50,42),null);
 for(let x=100;x<w;x++)for(let y=97;y<=103;y++)rgba[(y*w+x)*4+3]=0;assert.equal(analyzeAlpha(rgba,w,h,50,42),null);
 console.log('APERTURE_ALPHA_PASS');
}
(async()=>{const browser=await chromium.launch({headless:true,args:['--no-sandbox']});try{
 for(const viewport of [{width:1366,height:768},{width:390,height:844}]){
  const ctx=await browser.newContext({viewport}),page=await ctx.newPage(),writes=[],downloads=[],errors=[];let listCalls=0;
  page.on('pageerror',e=>errors.push(e.message));
  const data=await page.evaluate(()=>{
   const c=document.createElement('canvas');c.width=320;c.height=370;const g=c.getContext('2d');
   g.fillStyle='#a3834d';g.beginPath();g.ellipse(160,150,137,136,0,0,2*Math.PI);g.fill();
   g.fillStyle='#5f4531';g.fillRect(68,278,184,45);
   g.globalCompositeOperation='destination-out';g.beginPath();g.moveTo(160,44);g.bezierCurveTo(245,44,269,104,258,167);g.bezierCurveTo(251,227,224,257,160,258);g.bezierCurveTo(94,256,70,218,62,167);g.bezierCurveTo(55,105,78,44,160,44);g.closePath();g.fill();g.globalCompositeOperation='source-over';
   const plate=c.toDataURL('image/png');const p=document.createElement('canvas');p.width=360;p.height=190;const a=p.getContext('2d');a.fillStyle='#326faf';a.fillRect(0,0,360,190);a.fillStyle='#f4dc98';a.fillRect(190,24,30,50);const cut=document.createElement('canvas');cut.width=320;cut.height=320;const cg=cut.getContext('2d');cg.fillStyle='#c9b07e';cg.beginPath();cg.ellipse(160,160,96,135,0,0,2*Math.PI);cg.fill();return {plate,avatar:p.toDataURL('image/png'),cutout:cut.toDataURL('image/png')};
  });
  const fixturePlate=Buffer.from(data.plate.split(',')[1],'base64');
  const players=[{id:'fixture-a',seat:1,name:'QA自定义',alive:true,status:'存活',avatar:data.avatar,customAvatar:data.avatar},{id:'fixture-b',seat:2,name:'QA默认',alive:true,status:'存活',avatar:data.cutout},{id:'fixture-c',seat:3,name:'QA出局',alive:false,status:'出局',avatar:data.avatar,customAvatar:data.avatar}];
  const preset={id:'fixture-aperture',name:'头像遮罩测试',version:1,preset:{settings:{bgMode:'unified',previewTime:'day',seatGap:24,avatarSize:70,layout:{avatar:{x:50,y:41},number:{x:50,y:8},name:{x:50,y:86},status:{x:50,y:92}}},assets:Object.fromEntries(keys.map(k=>[k,'https://fixture.invalid/assets/'+k+'.png'])),defaultAvatars:[],endgameSettings:{avatarSize:22}}};
  await ctx.route('**/*',async route=>{const req=route.request(),u=req.url();if(u.startsWith(base))return route.continue();
   const send=body=>route.fulfill({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify(body)});
   if(u.includes('/functions/v1/acho-screen-presets')){const action=req.postDataJSON()?.action;if(action!=='list'){writes.push(action);return route.fulfill({status:409,contentType:'application/json',body:'{"error":"fixture_writes_forbidden"}',headers:{'Access-Control-Allow-Origin':'*'}})}listCalls++;return send({ok:true,presets:[preset]});}
   if(u.startsWith('https://fixture.invalid/assets/')){const k=new URL(u).pathname.split('/').pop().split('.')[0];downloads.push(k);return route.fulfill({status:200,contentType:'image/png',body:k==='plate'?fixturePlate:PNG,headers:{'Access-Control-Allow-Origin':'*'}})}
   if(u.includes('/functions/v1/acho-werewolf-state'))return send({serverNow:Date.now(),publicState:{status:'waiting',phase:'waiting',round:1,maxPlayers:20,players:players.map(p=>({...p,customAvatar:null})),dayFlow:null}});
   if(u.includes('/functions/v1/acho-room-avatars'))return send({avatars:[]});
   return route.abort();
  });
  await page.goto(base+'crossborder-v1/host.html?entry=host',{waitUntil:'load'});
  await page.waitForFunction(()=>document.getElementById('psCloudStatus').textContent.includes('已读取 1 个云端预设'),null,{timeout:15000});
  await page.evaluate(()=>{const h=document.getElementById('home');h.classList.add('hidden');h.classList.remove('entry-mode');h.style.setProperty('display','none','important');document.getElementById('hostEntryPanel').classList.add('hidden');document.getElementById('host').classList.remove('hidden');document.body.classList.remove('home-mode');document.body.classList.add('host-mode');window.renderAchoHostRoomStatus({status:'waiting',maxPlayers:20},8);});
  assert.equal(await page.locator('#hostInfo').isVisible(),false);assert.equal(await page.locator('#gameSessionStatus').innerText(),'等待开局 · 房间人数 8 / 20 人');assert(!(await page.locator('#gameSessionControls').innerText()).includes('结束本局会保留房间'));assert((await page.locator('#endGameModal').textContent()).includes('房间和玩家座位将保留')||(await page.locator('#endGameModal').textContent()).includes('房间和玩家座位会保留'));
  for(const id of ['roomCodeDisplay','hostExit','openScreen','copyRoomCode'])assert(await page.locator('#'+id).isVisible(),id);
  await page.evaluate(()=>{window.qaOpened=null;window.open=(url,name,features)=>{window.qaOpened={url,name,features,focused:false};return {focus(){window.qaOpened.focused=true}}}});await page.locator('#openScreen').click();const opened=await page.evaluate(()=>window.qaOpened);assert(opened&&opened.focused&&opened.name==='achoScreenWindow',JSON.stringify(opened));assert(new URL(opened.url).searchParams.get('projectionRev')==='aperture3');assert(opened.url.includes('#view=screen&room='));console.log('PROJECTION_BUTTON_CLICK_PASS '+JSON.stringify({viewport,opened:!!opened,focused:opened.focused}));
  await page.locator('[data-host-page="projectionSettings"]').click();await page.locator('#psCloudLoad').click();
  await page.waitForFunction(()=>document.getElementById('psCloudStatus').textContent.includes('已载入「头像遮罩测试」'),null,{timeout:18000});
  await page.evaluate(p=>window.renderProjectionRoomPlayers(p),players);
  await page.waitForFunction(()=>document.querySelectorAll('#psPreviewSeats .ps-avatar-aperture.has-aperture').length===3&&document.querySelector('#psPreviewSeats .ps-seat .ps-avatar.is-full-bleed-avatar'),null,{timeout:15000});
  const check=async(tab)=>tab.evaluate(()=>{const layers=[...document.querySelectorAll('#psPreviewSeats .ps-avatar-aperture')];const layer=layers[0],a=layer.querySelector('.ps-avatar'),frame=layer.parentElement.querySelector('.ps-seat-plate'),r=layer.getBoundingClientRect(),ar=a.getBoundingClientRect(),cs=getComputedStyle(layer),img=a.querySelector('img');return{count:layers.length,masked:layers.filter(x=>x.classList.contains('has-aperture')).length,maskImage:cs.maskImage.startsWith('url('),frameSrc:frame.src,actualWidth:ar.width,actualHeight:ar.height,expectedWidth:r.width*parseFloat(layer.style.getPropertyValue('--aperture-w'))/100,expectedHeight:r.height*parseFloat(layer.style.getPropertyValue('--aperture-h'))/100,imageSrc:img.getAttribute('src'),defaultKeepsCircle:!layers[1].querySelector('.ps-avatar').classList.contains('is-full-bleed-avatar'),explicitCustom:a.classList.contains('is-custom-avatar'),opaqueFits:a.classList.contains('is-full-bleed-avatar'),outLabel:!!document.querySelector('.ps-seat.is-out>.ps-avatar-out-anchor .ps-eliminated-label'),layerOrder:Number(cs.zIndex)<Number(getComputedStyle(frame).zIndex),customRound:getComputedStyle(img).borderRadius};});
  const s=await check(page);assert.equal(s.masked,3);assert(s.maskImage&&s.frameSrc.startsWith('blob:')&&s.layerOrder&&s.outLabel&&s.defaultKeepsCircle);assert(Math.abs(s.actualWidth-s.expectedWidth)<2&&Math.abs(s.actualHeight-s.expectedHeight)<2,JSON.stringify(s));assert.equal(s.imageSrc,data.avatar);assert.equal(s.customRound,'0px');
  // Real projection mode of the same host entry uses the same stored frame and renderer.
  const screen=await ctx.newPage();screen.on('pageerror',e=>errors.push(e.message));await screen.goto(base+'crossborder-v1/host.html#view=screen&room=123456&t=fixture-screen',{waitUntil:'load'});
  await screen.waitForFunction(()=>document.querySelector('#screen #psPreviewSeats .ps-avatar-aperture.has-aperture .is-full-bleed-avatar'),null,{timeout:22000});
  const live=await check(screen);assert(live.maskImage&&live.layerOrder&&live.outLabel&&live.opaqueFits&&live.defaultKeepsCircle);assert.equal(live.explicitCustom,false,'screen API intentionally redacts customAvatar');assert.equal(live.imageSrc,data.avatar);assert(Math.abs(live.actualWidth-live.expectedWidth)<2&&Math.abs(live.actualHeight-live.expectedHeight)<2,JSON.stringify(live));assert.equal(live.customRound,'0px');
  assert.deepEqual([...new Set(downloads)].sort(),keys.slice().sort());assert.equal(writes.length,0,JSON.stringify(writes));
  assert(!errors.some(x=>/AchoProjectionAperture|syncAvatarAperture|s is not defined|renderAchoHostRoomStatus/.test(x)),JSON.stringify(errors));
  console.log('PROJECTION_REDACTED_AVATAR_PASS '+JSON.stringify({viewport,maskCount:s.masked,customFillsAperture:true,projectionMatches:true,redactedCustomMetadata:true,hostRoomCount:true,hostFooterRemoved:true,sourceAvatarPreserved:true,defaultUnchanged:true,eliminatedLabel:true,presetAssets:keys.length,cloudWrites:writes.length,errors}));
  await ctx.close();
 }
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
