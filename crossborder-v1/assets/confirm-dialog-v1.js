/* Shared confirmation/notice modal, styled exactly like the existing leave-room dialog. */
(()=>{'use strict';
 let active=null,dialog=null;
 function ensureDialog(){
  if(dialog)return dialog;
  dialog=document.createElement('dialog');dialog.id='achoUniversalConfirmDialog';dialog.className='acho-leave-confirm';dialog.setAttribute('aria-labelledby','achoUniversalConfirmTitle');dialog.setAttribute('aria-describedby','achoUniversalConfirmMessage');
  dialog.innerHTML='<div class="acho-leave-confirm__ornament" aria-hidden="true">✦</div><h2 id="achoUniversalConfirmTitle"></h2><p id="achoUniversalConfirmMessage"></p><p class="acho-leave-confirm__note" id="achoUniversalConfirmNote" hidden></p><div class="acho-leave-confirm__actions"><button id="achoUniversalConfirmCancel" type="button" class="alt">取消</button><button id="achoUniversalConfirmAccept" type="button">确认</button></div>';
  document.body.appendChild(dialog);
  dialog.querySelector('#achoUniversalConfirmCancel').addEventListener('click',()=>settle(false));
  dialog.querySelector('#achoUniversalConfirmAccept').addEventListener('click',()=>settle(true));
  dialog.addEventListener('cancel',e=>{e.preventDefault();settle(false)});
  dialog.addEventListener('close',()=>{if(active&&!dialog.open)settle(false)});
  dialog.addEventListener('click',e=>{if(e.target!==dialog)return;const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)settle(false)});
  return dialog;
 }
 function settle(value){
  if(!active)return;const request=active;active=null;if(request.timer)clearTimeout(request.timer);
  try{if(dialog.open&&typeof dialog.close==='function')dialog.close();else{dialog.removeAttribute('open');dialog.classList.remove('acho-confirm-fallback-open')}}catch(_){}
  request.resolve(value);try{if(request.focus?.isConnected)request.focus.focus({preventScroll:true})}catch(_){}
 }
 function ask(options={}){
  if(active)return Promise.resolve(false);
  const now=typeof options.clockNow==='function'?options.clockNow:Date.now,deadline=Number(options.deadline||0);if(deadline&&deadline<=now())return Promise.resolve(false);
  const d=ensureDialog(),title=d.querySelector('#achoUniversalConfirmTitle'),message=d.querySelector('#achoUniversalConfirmMessage'),note=d.querySelector('#achoUniversalConfirmNote'),cancel=d.querySelector('#achoUniversalConfirmCancel'),accept=d.querySelector('#achoUniversalConfirmAccept');
  title.textContent=String(options.title||'确认操作');message.textContent=String(options.message||'');note.textContent=String(options.note||'');note.hidden=!note.textContent;cancel.textContent=String(options.cancelLabel||'取消');cancel.hidden=options.notice===true;accept.textContent=String(options.confirmLabel||(options.notice?'确定':'确认'));
  return new Promise(resolve=>{active={resolve,focus:document.activeElement,timer:null};try{if(typeof d.showModal==='function')d.showModal();else{d.setAttribute('open','');d.classList.add('acho-confirm-fallback-open')}}catch(_){d.setAttribute('open','');d.classList.add('acho-confirm-fallback-open')}
   if(deadline)active.timer=setTimeout(()=>settle(false),Math.max(0,deadline-now()));
   try{(cancel.hidden?accept:cancel).focus({preventScroll:true})}catch(_){}
  });
 }
 window.AchoConfirm=ask;window.AchoNotice=options=>ask({...options,notice:true});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&active&&dialog?.classList.contains('acho-confirm-fallback-open')){e.preventDefault();settle(false)}});
})();
