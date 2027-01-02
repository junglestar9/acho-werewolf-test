/* Local-only aperture mask for live projection. The uploaded plaque is never modified. */
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.AchoProjectionAperture=factory();
})(typeof window!=='undefined'?window:globalThis,function(){
 'use strict';
 const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
 // Search only the expected avatar area. Reject exterior transparency, tiny decoration holes,
 // opaque JPEGs and ambiguous masks. No photo or frame data leaves the browser.
 function analyzeAlpha(rgba,w,h,seedX=50,seedY=50){
  if(!rgba||w<12||h<12||rgba.length!==w*h*4)return null;
  const n=w*h,blocked=new Uint8Array(n),seen=new Uint8Array(n),queue=new Int32Array(n);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const p=y*w+x,alpha=rgba[p*4+3];
   // A one-pixel safety barrier closes antialiased pinholes in the decorative rim.
   blocked[p]=alpha>48||x>0&&rgba[(p-1)*4+3]>80||x+1<w&&rgba[(p+1)*4+3]>80||y>0&&rgba[(p-w)*4+3]>80||y+1<h&&rgba[(p+w)*4+3]>80?1:0;
  }
  const cx=clamp(Math.round((Number(seedX)||50)*(w-1)/100),1,w-2),cy=clamp(Math.round((Number(seedY)||50)*(h-1)/100),1,h-2);
  let seed=cy*w+cx;
  if(blocked[seed]){
   let best=Infinity,found=-1,r=Math.max(3,Math.round(Math.min(w,h)*.075));
   for(let y=Math.max(1,cy-r);y<=Math.min(h-2,cy+r);y++)for(let x=Math.max(1,cx-r);x<=Math.min(w-2,cx+r);x++){
    const i=y*w+x,dist=(x-cx)**2+(y-cy)**2;if(!blocked[i]&&dist<best){best=dist;found=i}
   }
   if(found<0)return null;seed=found;
  }
  let tail=1,pos=0,minX=w,maxX=0,minY=h,maxY=0;
  queue[0]=seed;seen[seed]=1;
  while(pos<tail){
   const i=queue[pos++],x=i%w,y=(i/w)|0;
   if(x===0||y===0||x===w-1||y===h-1)return null;
   minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
   for(const j of [i-1,i+1,i-w,i+w])if(!blocked[j]&&!seen[j]){seen[j]=1;queue[tail++]=j}
  }
  const bw=maxX-minX+1,bh=maxY-minY+1;
  if(tail<n*.025||tail>n*.78||bw<w*.15||bh<h*.15||bw/bh<.35||bw/bh>3.0||tail/(bw*bh)<.42)return null;
  // Extend the matte beneath the opaque rim by two sampled pixels, preventing a visible halo.
  const mask=new Uint8Array(n);
  for(let q=0;q<tail;q++){
   const i=queue[q],x=i%w,y=(i/w)|0;
   for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
    if(dx*dx+dy*dy>4)continue;
    const px=x+dx,py=y+dy;
    if(px>=0&&px<w&&py>=0&&py<h)mask[py*w+px]=255;
   }
  }
  const left=Math.max(0,minX-2),right=Math.min(w,maxX+3),top=Math.max(0,minY-2),bottom=Math.min(h,maxY+3);
  return {mask,bounds:{x:(left+right)/2/w*100,y:(top+bottom)/2/h*100,w:(right-left)/w*100,h:(bottom-top)/h*100},width:w,height:h};
 }
 async function fromFrame(url,x,y){
  if(!url)return null;
  const image=new Image();image.decoding='async';
  if(/^https?:/i.test(url))image.crossOrigin='anonymous';
  image.src=url;await image.decode();
  const scale=Math.min(1,512/Math.max(image.naturalWidth,image.naturalHeight));
  const w=Math.max(1,Math.round(image.naturalWidth*scale)),h=Math.max(1,Math.round(image.naturalHeight*scale));
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0,w,h);
  const aperture=analyzeAlpha(ctx.getImageData(0,0,w,h).data,w,h,x,y);if(!aperture)return null;
  const matte=ctx.createImageData(w,h);
  for(let i=0;i<w*h;i++){matte.data[i*4]=255;matte.data[i*4+1]=255;matte.data[i*4+2]=255;matte.data[i*4+3]=aperture.mask[i]}
  ctx.putImageData(matte,0,0);
  return {url:canvas.toDataURL('image/png'),bounds:aperture.bounds};
 }
 // The screen API intentionally redacts customAvatar. Classify the *displayed*
 // image locally instead: opaque, full-bleed photos need the aperture fit; alpha
 // cutout art keeps its configured diameter. No additional network requests.
 const opacityCache=new Map();
 function classifyImage(image){
  const source=image?.currentSrc||image?.getAttribute('src')||'';if(!source)return Promise.resolve(false);
  if(opacityCache.has(source))return opacityCache.get(source);
  const task=(async()=>{
   try{
    await image.decode();if(!image.naturalWidth||!image.naturalHeight)return false;
    const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0,32,32);
    const pixels=ctx.getImageData(0,0,32,32).data;let edge=0,edgeOpaque=0,totalOpaque=0;
    for(let y=0;y<32;y++)for(let x=0;x<32;x++){const opaque=pixels[(y*32+x)*4+3]>=230;if(opaque)totalOpaque++;if(x<2||x>=30||y<2||y>=30){edge++;if(opaque)edgeOpaque++}}
    return edgeOpaque/edge>=.90&&totalOpaque/1024>=.90;
   }catch{return false}
  })();
  opacityCache.set(source,task);if(opacityCache.size>48)opacityCache.delete(opacityCache.keys().next().value);
  return task;
 }
 function apply(root,value){
  if(!root)return;
  for(const layer of root.querySelectorAll('.ps-avatar-aperture')){
   layer.classList.toggle('has-aperture',!!value);
   const image=layer.querySelector('.ps-avatar img'),avatar=image?.closest('.ps-avatar');
   if(image&&avatar&&value){const source=image.currentSrc||image.getAttribute('src');classifyImage(image).then(full=>{if(avatar.isConnected&&source===(image.currentSrc||image.getAttribute('src')))avatar.classList.toggle('is-full-bleed-avatar',full)})}
   if(value){
    layer.style.setProperty('--avatar-aperture','url("'+value.url+'")');
    for(const [key,number] of Object.entries(value.bounds))layer.style.setProperty('--aperture-'+key,number.toFixed(4)+'%');
   }else{
    layer.style.removeProperty('--avatar-aperture');
    for(const key of ['x','y','w','h'])layer.style.removeProperty('--aperture-'+key);
   }
  }
 }
 return {analyzeAlpha,fromFrame,apply};
});
