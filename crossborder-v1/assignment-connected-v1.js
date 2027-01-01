/* Draw a joined, curved outer contour behind the existing assignment tabs.
   Geometry tracks the actual active tab, panel and viewport; no game state writes. */
(()=>{'use strict';
 const modal=document.getElementById('playerAssignModal');
 const layout=modal?.querySelector('.assignment-layout'),content=layout?.querySelector('.assignment-content'),sidebar=layout?.querySelector('.assignment-sidebar');
 if(!layout||!content||!sidebar)return;
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
 svg.setAttribute('class','assignment-connected-outline');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');svg.appendChild(path);layout.prepend(svg);
 let pending=0;
 function render(){
  pending=0;const active=sidebar.querySelector('.assignment-tab.active:not([hidden])');if(!active)return;
  const a=layout.getBoundingClientRect(),c=content.getBoundingClientRect(),t=active.getBoundingClientRect();
  if(a.width<10||a.height<10||t.height<10)return;
  const w=a.width,h=c.bottom-a.top, x=c.left-a.left, left=Math.max(1,t.left-a.left+1), top=Math.max(1,t.top-a.top+1),bottom=Math.min(h-1,t.bottom-a.top-1),right=w-1,low=h-1,up=1;
  const r=Math.min(11,(bottom-top)/3,x-left-2),cr=Math.min(12,r+1),F=n=>Number(n.toFixed(2)),p=(x,y)=>F(x)+' '+F(y),first=top<=up+r+cr+2;
  const arr=[];
  if(first){arr.push('M',p(left+r,up),'H',F(right-r));}
  else{arr.push('M',p(x+r,up),'H',F(right-r));}
  arr.push('Q',p(right,up),p(right,up+r),'V',F(low-r),'Q',p(right,low),p(right-r,low),'H',F(x+r),'Q',p(x,low),p(x,low-r));
  arr.push('V',F(bottom+cr),'Q',p(x,bottom),p(x-cr,bottom),'H',F(left+r),'Q',p(left,bottom),p(left,bottom-r),'V',F((first?up:top)+r));
  if(first){arr.push('Q',p(left,up),p(left+r,up),'Z');}
  else{arr.push('Q',p(left,top),p(left+r,top),'H',F(x-cr),'Q',p(x,top),p(x,top-cr),'V',F(up+r),'Q',p(x,up),p(x+r,up),'Z');}
  svg.setAttribute('viewBox','0 0 '+F(w)+' '+F(a.height));path.setAttribute('d',arr.join(' '));svg.dataset.activeTab=active.dataset.assignmentTab||'';
 }
 function queue(){if(!pending)pending=requestAnimationFrame(render);}
 new MutationObserver(queue).observe(sidebar,{subtree:true,attributes:true,attributeFilter:['class','hidden','aria-selected']});
 new MutationObserver(queue).observe(modal,{attributes:true,attributeFilter:['class','style']});
 if(typeof ResizeObserver==='function'){const ro=new ResizeObserver(queue);ro.observe(layout);ro.observe(content);ro.observe(sidebar);}
 window.addEventListener('resize',queue);queue();
})();