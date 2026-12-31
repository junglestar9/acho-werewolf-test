const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),args:['--no-sandbox']});
 let failed=0;
 const modes=[{w:320,h:568,mobile:true},{w:360,h:740,mobile:true},{w:390,h:844,mobile:true},{w:430,h:932,mobile:true},{w:980,h:1818,mobile:false,widePhone:true},{w:1366,h:936,mobile:false}];
 fs.mkdirSync('/tmp/host-viewport-screenshots',{recursive:true});
 for(const v of modes){
  const page=await browser.newPage({viewport:{width:v.w,height:v.h},deviceScaleFactor:1,isMobile:v.mobile,hasTouch:v.mobile||!!v.widePhone});
  await page.route('**/*',async route=>{const url=route.request().url();if(url.startsWith('http://127.0.0.1:8765/')||url.startsWith('data:'))await route.continue();else await route.abort()});
  await page.goto('http://127.0.0.1:8765/crossborder-v1/host.html?entry=host',{waitUntil:'load'});
  await page.locator('#hostEntryPanel').waitFor({state:'visible'});
  await page.evaluate(()=>Promise.all([...document.querySelectorAll('#hostEntryPanel img')].map(x=>x.decode().catch(()=>{}))));
  const d=await page.evaluate(()=>{
   const q=s=>{const e=document.querySelector(s),r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,b:r.bottom,r:r.right,display:getComputedStyle(e).display}};
   return {vw:innerWidth,vh:innerHeight,scrollW:document.documentElement.scrollWidth,scrollH:document.documentElement.scrollHeight,
    back:q('#backFromHostEntry'),admin:q('#openCredentialManager'),title:q('.host-entry-title'),create:q('.host-create-tile'),recover:q('.host-recover-tile'),open:q('#create'),code:q('#hostRestoreCode'),token:q('#hostRestoreToken'),restore:q('#restoreHost'),status:q('#status'),images:[...document.querySelectorAll('#hostEntryPanel img')].every(x=>x.naturalWidth>0),font:parseFloat(getComputedStyle(document.getElementById('hostRestoreCode')).fontSize)};
  });
  console.log('LAYOUT',JSON.stringify(v),JSON.stringify(d));
  await page.screenshot({path:'/tmp/host-viewport-screenshots/'+v.w+'x'+v.h+'.png'});
  try{
   assert(d.images,'missing image');
   if(v.mobile||v.widePhone){
    assert(d.recover.y>=d.create.b-1,'panels not stacked');
    assert(d.back.y<d.vh*.12&&d.admin.y<d.vh*.12,'nav not at top');
    assert(d.title.y>=d.back.b-2,'title overlaps nav');
    assert(d.code.y>=d.recover.y&&d.restore.b<=d.recover.b+1,'restore controls outside recovery panel');
    assert(d.code.b<=d.token.y+1&&d.token.b<=d.restore.y+1,'restore controls overlap');
    assert(d.code.h>=38&&d.font>=16,'input too small');
    for(const k of ['back','admin','title','create','recover','open','code','token','restore','status']){
     const r=d[k];assert(r.w>0&&r.h>0&&r.x>=-1&&r.r<=d.vw+1&&r.y>=-1&&r.b<=d.vh+2,k+' outside viewport');
    }
    assert(d.scrollW<=d.vw+2&&d.scrollH<=d.vh+2,'page requires scrolling');
   }else{
    assert(Math.abs(d.create.y-d.recover.y)<26&&d.recover.x>d.create.x+d.create.w-12,'desktop panels no longer side-by-side');
   }
   console.log('PASS',v.w,v.h);
  }catch(e){failed++;console.error('FAIL',v.w,v.h,e.message)}
  await page.close();
 }
 await browser.close();if(failed)process.exit(1);
})().catch(e=>{console.error(e);process.exit(1)});
