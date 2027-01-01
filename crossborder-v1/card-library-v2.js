/* Visual card library only. The original list handlers perform all edits, status changes and deletions. */
(()=>{
 'use strict';
 const icon={
 HUANSHUAI:'M4 9l5 6 7-11 7 11 5-6-3 15H7L4 9Z M8 27h16 M4 9h.1 M16 4h.1 M28 9h.1',
 FANSHUI:'M5 12a11 11 0 0 1 19-6l4 6 M28 4v8h-8 M27 20a11 11 0 0 1-19 6l-4-6 M4 28v-8h8',
 FUHUO:'M16 25C9 13 4 9 2 4c10 4 13 8 14 18C17 12 20 8 30 4c-2 5-7 9-14 21Z M5 11l8 8 M9 21l5 5 M27 11l-8 8 M23 21l-5 5 M16 25v4',
 YIZHI:'M7 4h18l-4 4v18H7l-3 2V7l3-3Z M9 10h10 M9 14h8 M9 18h6 M15 26l14-18 M21 16l8-8-4 10-5 3Z',
 SHIJIAN:'M2 16Q16 1 30 16Q16 31 2 16Z M16 10a6 6 0 1 0 0 12 6 6 0 1 0 0-12 M16 14a2 2 0 1 0 0 4 2 2 0 1 0 0-4',
 DIANSHICHENGSHA:'M4 13l4-8 9-3 10 5 3 10-7 11H12L3 21Z M17 2l-2 10 5 4-4 6 7 6 M15 12l-8 3-4 6 M20 16l10 1',
 YIHUAJEMU:'M16 17C6 18 3 11 7 7c4-4 8 0 9 6 2-9 7-12 10-6 3 5-2 9-7 10 10-1 14 5 9 9-5 3-9-2-12-7 1 9-5 13-9 8-4-4 1-9 7-10Z M16 15a2 2 0 1 0 0 4 2 2 0 1 0 0-4',
 SHENFA:'M16 2l3 10 10 4-10 3-3 11-3-11-10-3 10-4Z M8 8l3 3 M24 8l-3 3 M8 24l3-3 M24 24l-3-3',
 FANTAN:'M16 3l12 5v8c0 6-5 11-12 15C9 27 4 22 4 16V8Z M10 11h10l-4-4 M20 21H10l4 4',
 BUXIN:'M13 19l-3 3a5 5 0 0 1-7-7l5-5a5 5 0 0 1 7 0 M19 13l3-3a5 5 0 1 1 7 7l-5 5a5 5 0 0 1-7 0 M12 20l3-4 M17 16l3-4 M12 12l-4-4 M24 24l-4-4',
 'AW-001':'M16 3l3 3 4-1 1 4 4 3-2 4 2 4-4 3-1 4-4-1-3 3-3-3-4 1-1-4-4-3 2-4-2-4 4-3 1-4 4 1Z M16 7a9 9 0 1 0 0 18 9 9 0 1 0 0-18 M10 15l7-7',
 'AW-002':'M16 26c-9-4-14-11-11-18 2-6 8-6 11-3 3-3 9-3 11 3 3 7-2 14-11 18Z M16 19c-7-1-9-7-4-11 7-4 12 5 4 7-4-1 0-5 3-3 M16 26v5 M16 28l-8-3 M16 28l8-3',
 'AW-003':'M25 3l4 4-17 18-6-6L25 3Z M6 18l8 8 M8 24l-5 5 M5 27l3 3 M20 9l4 4',
 'AW-004':'M16 3l12 5v8c0 6-5 11-12 15C9 27 4 22 4 16V8Z M16 10v13 M10 16h12',
 'AW-005':'M3 15Q9 7 16 12Q23 7 29 15Q23 23 16 23Q9 23 3 15Z M7 15h18 M21 21l9 9 M30 21l-9 9',
 'AW-006':'M16 3C8 9 12 14 16 16c1-5 6-7 5-12 7 5 9 12 4 17l-9 9-9-9C1 16 5 10 7 7c-1 6 2 9 4 11 M16 17l-5 8 M16 17l5 8 M16 20v10'
 };
 const labels={activation:'启用条件',copy:'复制规则',seer:'言灵师效果',witch:'掌药者效果',wolf:'夜枭效果',hunter:'游侠效果',villager:'平民效果',privacy:'信息公开与保密',invalidTargets:'无效目标处理',usage:'使用次数',split:'分裂规则',expiry:'失效时间',limits:'使用限制',failedUse:'发动失败处理',distribution:'分配规则'};
 const $=id=>document.getElementById(id),el=(t,c,txt)=>{const v=document.createElement(t);if(c)v.className=c;if(txt!==undefined)v.textContent=String(txt);return v};
 const kindInfo=kind=>kind==='effect'?{root:'effectCardList',code:'card_code',prefix:'effect',page:'hostPageEffectCards'}:{root:'awakeningSkillList',code:'skill_code',prefix:'awakening',page:'hostPageAwakeningSkills'};
 const svg=code=>{const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('viewBox','0 0 32 32');s.setAttribute('aria-hidden','true');s.setAttribute('class','cl-symbol');const p=document.createElementNS('http://www.w3.org/2000/svg','path');p.setAttribute('d',icon[code]||'M16 2l4 10 10 4-10 4-4 10-4-10-10-4 10-4Z');s.append(p);return s};
 function art(item,code){const a=el('div','cl-art');if(item.image_url){const im=el('img');im.src=item.image_url;im.alt='';im.addEventListener('error',()=>a.replaceChildren(svg(code)));a.append(im);}else a.append(svg(code));return a;}
 function face(item,kind,detail=false){const cfg=kindInfo(kind),code=String(item[cfg.code]||'').toUpperCase(),enabled=item.enabled!==false;const b=el(detail?'div':'button','cl-face cl-'+kind+(enabled?'':' cl-disabled'));if(!detail){b.type='button';b.setAttribute('aria-label',item.name+'，'+(enabled?'已启用':'已停用')+'，查看规则与管理');}b.append(el('span','cl-diamond','◇'),art(item,code),el('span','cl-name',item.name||code||'未命名'),el('span','cl-lamp'+(enabled?'':' cl-lamp-off')));return b;}
 let modal;
 function getModal(){if(modal)return modal;modal=el('dialog','cl-detail');modal.id='cardLibraryDetailV2';modal.setAttribute('aria-labelledby','clDetailTitle');document.body.append(modal);modal.addEventListener('click',e=>{if(e.target===modal){const box=modal.getBoundingClientRect();if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)modal.close()}});return modal;}
 function formatValue(value){if(Array.isArray(value))return value.map(formatValue).join('\n');if(value&&typeof value==='object')return Object.entries(value).map(([k,v])=>(labels[k]||k)+'：'+formatValue(v)).join('\n');return String(value??'');}
 function line(panel,label,value){if(value===undefined||value===null||value==='')return;const row=el('div','cl-rule');row.append(el('strong','',label),el('div','cl-text',formatValue(value)));panel.append(row);}
 function findControl(kind,id,action){const cfg=kindInfo(kind),root=$(cfg.root),attr='data-'+cfg.prefix+'-'+action;if(!root)return null;return Array.from(root.querySelectorAll('['+attr+']')).find(b=>String(b.getAttribute(attr))===String(id));}
 function open(item,kind){const cfg=kindInfo(kind),d=getModal();d.replaceChildren();const heading=el('div','cl-dialog-header');const title=el('h2','',item.name||'卡片详情');title.id='clDetailTitle';const close=el('button','alt cl-close','关闭');close.type='button';close.onclick=()=>d.close();heading.append(title,close);const body=el('div','cl-detail-contents'),visual=el('div','cl-detail-visual'),desc=el('div','cl-details');visual.append(face(item,kind,true));line(desc,'编号',item[cfg.code]);line(desc,'状态',item.enabled!==false?'已启用':'已停用');if(kind==='effect'){line(desc,'效果说明',item.effect_text||'尚未填写');line(desc,'使用条件',item.usage_condition||'尚未填写');line(desc,'重复获得',item.allow_duplicate?'允许':'不允许');}else{line(desc,'技能说明',item.description||'尚未填写');let rules=item.rules_json;if(typeof rules==='string')try{rules=JSON.parse(rules)}catch{}if(rules&&typeof rules==='object'&&!Array.isArray(rules)){for(const [k,v] of Object.entries(rules))line(desc,labels[k]||k,v);}else if(rules)line(desc,'完整规则',rules);}body.append(visual,desc);const footer=el('div','cl-detail-footer');for(const [action,label] of [['edit','编辑资料'],['toggle',item.enabled!==false?'停用':'启用'],['delete','删除']]){const btn=el('button','cl-detail-btn'+(action==='delete'?' cl-danger':''),label);btn.type='button';btn.disabled=!findControl(kind,item.id,action);btn.onclick=()=>{const original=findControl(kind,item.id,action);if(!original)return;d.close();original.click()};footer.append(btn);}d.append(heading,body,footer);if(!d.open)d.showModal();}
 for(const kind of ['effect','awakening']){const cfg=kindInfo(kind);$(cfg.page)?.classList.add('cl-page');$(cfg.root)?.classList.add('cl-grid');}
 window.renderCardLibraryV2=(items,kind)=>{try{const cfg=kindInfo(kind),root=$(cfg.root),page=$(cfg.page);if(!root||!page||!Array.isArray(items))return;page.classList.add('cl-page');root.classList.add('cl-grid');const tiles=Array.from(root.querySelectorAll(':scope>.effect-card-tile'));if(tiles.length!==items.length)return;tiles.forEach((tile,i)=>{const item=items[i];if(tile.querySelector(':scope>.cl-face'))return;tile.classList.add('cl-tile');const old=el('div','cl-original-controls');old.hidden=true;while(tile.firstChild)old.append(tile.firstChild);tile.append(old);const b=face(item,kind);b.onclick=()=>open(item,kind);tile.append(b);});}catch(err){console.warn('[card library presentation]',err)}};
})();
