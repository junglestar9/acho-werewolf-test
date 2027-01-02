(function(){
'use strict';
const roles={wolf:'夜枭',seer:'言灵师',witch:'掌药者',hunter:'游侠',villager:'平民'};
const skills={'AW-001':'万镜','AW-002':'寻香魅影','AW-003':'斩击','AW-004':'守护','AW-005':'沉默','AW-006':'烈焰重生'};
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const catalogName=(catalog,id)=>{const row=(catalog||[]).find(x=>[x.id,x.cardCode,x.card_code,x.code,x.skillCode,x.skill_code].some(k=>k!=null&&String(k)===String(id)));return row?.name||row?.title||'';};
const assigned=(map,seat)=>Array.isArray(map?.[seat])?map[seat].map(String):[];
const label=(name,n,detail='',kind='')=>'<span class="hpl-tag '+kind+'">'+esc(name)+(n>1?' <b>×'+n+'</b>':'')+(detail?'<small>'+esc(detail)+'</small>':'')+'</span>';
const grouped=entries=>{const m=new Map();entries.forEach(e=>{const key=JSON.stringify([e.name,e.detail,e.kind]);const prev=m.get(key);if(prev)prev.count++;else m.set(key,{...e,count:1})});return [...m.values()].map(e=>label(e.name,e.count,e.detail,e.kind)).join('')||'<span class="hpl-empty">—</span>';};
function mount(root){
 if(root.dataset.hplReady)return;
 root.dataset.hplReady='1';
 root.addEventListener('toggle',e=>{const d=e.target;if(d.matches?.('.hpl-more')&&d.open)root.querySelectorAll('.hpl-more[open]').forEach(other=>{if(other!==d)other.open=false})},true);
 root.addEventListener('click',e=>{const button=e.target.closest('.hpl-menu button');if(button){const d=button.closest('details');if(d)d.open=false}});
 document.addEventListener('click',e=>{if(!root.contains(e.target)||!e.target.closest('.hpl-more'))root.querySelectorAll('.hpl-more[open]').forEach(d=>d.open=false)});
 root.addEventListener('keydown',e=>{if(e.key==='Escape'){const d=e.target.closest('.hpl-more[open]');if(d){d.open=false;d.querySelector('summary')?.focus()}}});
}
window.renderHostPlayerListV1=function({root,players=[],publicState={},hostState={},engine={},manualRoleMode=false}={}){
 if(!root)return;mount(root);
 const waiting=publicState.status==='waiting',started=publicState.status==='in_game'||publicState.status==='ended';
 const detail={...(engine.effectCardAssignmentDetails||{}),...(hostState.effectCardAssignmentDetails||{})};
 const effectMap=hostState.effectCardAssignments||engine.effectCardAssignments||{},skillMap=hostState.awakeningSkillAssignments||engine.awakeningSkillAssignments||{},splitMap=hostState.awakeningSplitCardAssignments||engine.awakeningSplitCardAssignments||{};
 const effectName=id=>detail[id]?.name||catalogName(window.__effectCardCatalog,id)||'效果卡';
 const skillName=id=>catalogName(window.__awakeningSkillCatalog,id)||skills[id]||String(id);
 const html=players.length?'<div class="hpl-table" role="table" aria-label="玩家列表"><div class="hpl-head" role="row">'+['座位','玩家昵称','状态','职业','觉醒','效果','操作'].map(v=>'<span role="columnheader">'+v+'</span>').join('')+'</div>'+players.map(x=>{
  const seat=String(Number(x.seat)),online=x.is_online===true,dead=started&&x.alive===false;
  const role=waiting?(manualRoleMode?(roles[(hostState.manualAssignments||engine.manualAssignments||{})[seat]||'villager']||'平民'):'开局随机'):(started?(x.roleName||roles[x.role]||'未分配'):'未分配');
  const skillChoices=x.awakeningSkillChoices||{},effectChoices=x.effectCardChoices||{};
  const skillIds=[...new Set([...assigned(skillMap,seat),...Object.keys(skillChoices).filter(id=>skillChoices[id]?.decision)])];
  const effectIds=assigned(effectMap,seat);
  Object.keys(effectChoices).forEach(id=>{if(effectChoices[id]?.decision&&!effectIds.includes(id))effectIds.push(id)});
  const skillEntries=skillIds.map(id=>{const c=skillChoices[id],decision=c?.decision?(c.enabled===true?'启用':'不启用'):'',target=c?.decision&&c.targetSeat?' · 目标 '+Number(c.targetSeat)+'号':'';return {name:skillName(id),detail:decision+target,kind:c?.decision&&c.enabled!==true?'hpl-tag-muted':'hpl-skill'}});
  const effectEntries=effectIds.map(id=>{const c=effectChoices[id];return {name:effectName(id),detail:c?.decision?(c.decision==='use'?'启用':'不启用'):'',kind:c?.decision&&c.decision!=='use'?'hpl-tag-muted':'hpl-effect'}});
  const mother=splitMap[seat];
  if(waiting&&mother&&skillIds.includes('AW-003')&&effectIds.includes(String(mother)))effectEntries.push({name:effectName(String(mother))+'.转瞬',detail:'预选',kind:'hpl-transient'});
  const management=x.isBot?'<button type="button" class="alt" data-remove-bot-seat="'+esc(seat)+'">移除人机</button>':'<button type="button" class="alt" data-kick-seat="'+esc(seat)+'">请离</button>'+(waiting?'<button type="button" class="alt" data-seat-change="'+esc(seat)+'">改号</button>':'');
  return '<div class="seat hpl-row'+(dead?' hpl-dead':'')+'" role="row" data-hpl-seat="'+esc(seat)+'">'+
   '<div class="hpl-seat" role="cell"><span>'+esc(seat.padStart(2,'0'))+'</span></div>'+
   '<div class="hpl-name" role="cell"><strong>'+esc(x.name)+'</strong>'+(x.isBot?'<small>测试人机</small>':'')+'</div>'+
   '<div class="hpl-status" role="cell"><span class="hpl-connection '+(online?'hpl-online':'hpl-offline')+'"><i aria-hidden="true"></i>'+(online?'在线':'掉线')+'</span>'+(started?'<small class="hpl-life">'+(dead?'出局':'存活')+'</small>':'')+'</div>'+
   '<div class="hpl-role" role="cell">'+esc(role)+'</div>'+
   '<div class="hpl-awakening" role="cell"><span class="hpl-mobile-label">觉醒</span><div class="hpl-tags">'+grouped(skillEntries)+'</div></div>'+
   '<div class="hpl-effects" role="cell"><span class="hpl-mobile-label">效果</span><div class="hpl-tags">'+grouped(effectEntries)+'</div></div>'+
   '<div class="hpl-actions" role="cell">'+(waiting?'<button type="button" class="alt hpl-assign" data-assign-player-seat="'+esc(seat)+'" aria-label="'+esc(seat+'号 '+(manualRoleMode?'分配职业、卡牌与觉醒':'分配卡牌与觉醒'))+'">分配</button>':'')+'<details class="hpl-more"><summary aria-label="'+esc(seat+'号 更多操作')+'">⋯</summary><div class="hpl-menu">'+management+'</div></details></div></div>';
 }).join('')+'</div>':'<div class="seat muted hpl-no-players">还没有玩家加入，等待玩家输入房间号</div>';
 if(root.__hplHtml===html)return;
 const openSeat=root.querySelector('.hpl-more[open]')?.closest('[data-hpl-seat]')?.dataset.hplSeat;
 root.innerHTML=html;root.__hplHtml=html;
 if(openSeat){const row=[...root.querySelectorAll('[data-hpl-seat]')].find(el=>el.dataset.hplSeat===openSeat);const d=row?.querySelector('.hpl-more');if(d)d.open=true;}
};
})();