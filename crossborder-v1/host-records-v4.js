/* Presentation only. Uses the response already received by the host; no API calls or mutations. */
(function(){
'use strict';
const $=id=>document.getElementById(id);
const esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const arr=v=>Array.isArray(v)?v:[];
const roleNames={hunter:'游侠',seer:'言灵师',witch:'掌药者',wolf:'夜枭',villager:'平民'};
const skillNames={'AW-001':'万镜','AW-002':'寻香魅影','AW-003':'斩击','AW-004':'守护','AW-005':'沉默','AW-006':'烈焰重生'};
const who=(seat,name)=>seat!=null&&seat!==''?String(seat)+' 号'+(name?' · '+name:''):(name||'—');
const phaseLabel=q=>{const raw=q.phase||q.source||q.stage||'';const lookup={opening:'开局',opening_action:'开局',night:'夜晚',day:'白天',voting:'投票',runoff:'二次投票',hunter:'游侠反击'};const label=lookup[raw]||raw;return (q.round!=null?'第'+q.round+'轮 ':'')+label||'—'};
const time=x=>x.created_at?new Date(x.created_at).toLocaleString():'';
const empty=msg=>'<div class="record-empty">'+esc(msg)+'</div>';
const badge=(label,kind)=>'<span class="record-badge '+kind+'">'+esc(label)+'</span>';
function renderUsage(rows,kind){
 const el=$(kind==='awakening'?'hostAwakeningUsageRecords':'hostEffectUsageRecords');if(!el)return;
 rows=arr(rows);
 if(!rows.length){el.innerHTML=empty(kind==='awakening'?'暂无觉醒技能使用记录':'暂无效果卡使用记录');return}
 const columns=['玩家',kind==='awakening'?'觉醒技能':'效果卡','目标','结果','阶段'];
 const original=[...el.querySelectorAll('.phase-controls')];
 const html=rows.map((x,i)=>{
  const q=x.payload||{},event=x.event_type||'', isAw=kind==='awakening';
  let name=isAw?(skillNames[q.skillCode]||q.skillCode||({awakening_flame_rebirth_confirmed:'烈焰重生',awakening_guard_decision_saved:'守护',awakening_split_card_created:'斩击',awakening_mirror_resolved:'万镜'}[event])||event.replace(/^awakening_/,'')||'觉醒记录'):(q.cardName||'效果卡');
  let actor=who(q.playerSeat??q.guardianSeat,q.playerName||q.guardianName),target=who(q.targetSeat,q.targetName),label='已记录',state='neutral',detail='';
  const sourceRole=q.targetRoleName||roleNames[q.targetRole]||q.targetRole||'';
  if(event==='effect_card_used'){
   label=q.outcome==='success'?'使用成功':q.outcome==='failed'?'使用失败':'已使用';state=q.outcome==='success'?'success':q.outcome==='failed'?'failure':'neutral';
   if(q.cardCode==='YIHUA'||q.usageType==='opening_yihua'){if(sourceRole)detail='偷取：'+({hunter:'游侠反击资格',seer:'言灵师查验权',witch:'一瓶药剂'}[q.targetRole]||'职业技能')}
  }else if(event==='awakening_mirror_resolved'){
   label=q.outcome==='success'?'复制成功':q.outcome==='failed'?'复制失败':'已结算';state=q.outcome==='success'?'success':q.outcome==='failed'?'failure':'neutral';if(sourceRole&&q.outcome==='success')detail='获得'+sourceRole+'.万镜';
  }else if(event==='awakening_guard_decision_saved'){
   label=q.decision==='success'?'守护成功':q.decision==='failure'||q.decision==='failed'?'守护失败':'已裁定';state=q.decision==='success'?'success':q.decision==='failure'||q.decision==='failed'?'failure':'neutral';
  }else if(event==='awakening_flame_rebirth_confirmed'){
   label=q.automatic?'自动延寿生效':'已确认免除淘汰';state='success';detail=q.expiryRound?'延寿至第'+q.expiryRound+'轮'+(q.expiryPhase==='night'?'夜晚':'白天投票')+'结算；原因：'+(q.reason||'淘汰'):'原因：'+(q.reason||'淘汰');if(target==='—')target='自己';
  }else if(event==='awakening_flame_expired'){
   name='烈焰重生';label='延寿期满';state='neutral';detail='已自动出局';if(target==='—')target='自己';
  }else if(event==='awakening_flame_grace_ended'){
   name='烈焰重生';label='延寿结束';state='neutral';detail=q.reason||'已出局';if(target==='—')target='自己';
  }else if(event==='awakening_skill_activation_changed'){
   label=q.enabled?'已启用':'未启用';state=q.enabled?'pending':'neutral';
  }else if(event==='awakening_split_card_created'){
   label='生成成功';state='success';detail='生成：'+(q.copyName||'转瞬副本');
  }else if(q.outcome==='success'||q.outcome==='failed'){
   label=q.outcome==='success'?'使用成功':'使用失败';state=q.outcome==='success'?'success':'failure';
  }
  if(q.reason&&event!=='awakening_flame_rebirth_confirmed')detail+=(detail?' · ':'')+String(q.reason);
  // Keep the full original server-derived detail, including unrecognized event types.
  const known=['effect_card_used','awakening_mirror_resolved','awakening_guard_decision_saved','awakening_flame_rebirth_confirmed','awakening_flame_expired','awakening_flame_grace_ended','awakening_skill_activation_changed','awakening_split_card_created'].includes(event);const legacy=known?'':(original[i]?.querySelector('div')?.textContent||'');
  const vals=['<strong>'+esc(actor)+'</strong>','<strong>'+esc(name)+'</strong>',esc(target)+(sourceRole?'<span class="record-detail">原职业：'+esc(sourceRole)+'</span>':''),badge(label,state)+(detail?'<span class="record-detail">'+esc(detail)+'</span>':'')+(legacy?'<span class="record-detail">'+esc(legacy)+'</span>':''),esc(phaseLabel(q))+(time(x)?'<span class="record-detail">'+esc(time(x))+'</span>':'')];
  return '<div class="record-table-row">'+vals.map((v,j)=>'<div><span class="record-caption">'+columns[j]+'</span>'+v+'</div>').join('')+'</div>';
 }).join('');
 el.innerHTML='<div class="record-table"><div class="record-table-head">'+columns.map(x=>'<span>'+x+'</span>').join('')+'</div>'+html+'</div>';
}
let lastHistoryKey='',lastMatchKey='';
function syncHistory(nights,days,matchKey){
 const container=$('hostRecordRounds'),legacy=$('hostRecordLegacy'),ns=$('nightHistorySummary'),ds=$('dayVoteSummary');if(!container||!legacy||!ns||!ds)return;
 nights=arr(nights).slice().sort((a,b)=>Number(b.round||0)-Number(a.round||0));days=arr(days).slice().reverse();
 const nightCards=[...ns.querySelectorAll('.night-record-card')],dayCards=[...ds.querySelectorAll('.day-vote-card')];
 if(nightCards.length!==nights.length||dayCards.length!==days.length){legacy.hidden=false;container.hidden=true;lastHistoryKey='';return}
 const key=JSON.stringify([matchKey,nights,days,nightCards.map(x=>x.innerHTML),dayCards.map(x=>x.innerHTML.replace(/<details([^>]*?) open=""/g,'<details$1'))]);
 if(key===lastHistoryKey){legacy.hidden=true;container.hidden=false;return}
 const sameMatch=lastMatchKey===matchKey;lastMatchKey=matchKey;const previous=new Map(sameMatch?[...container.querySelectorAll('.record-round')].map(x=>[x.dataset.round,x.open]):[]);
 const previousVotes=new Set(sameMatch?[...container.querySelectorAll('.record-stage [data-vote-key] .day-vote-details[open]')].map(x=>x.closest('[data-vote-key]').dataset.voteKey):[]);
 const groups=new Map();const g=r=>{if(!groups.has(r))groups.set(r,{night:[],day:[]});return groups.get(r)};
 nights.forEach((n,i)=>g(Number(n.round||0)).night.push({item:n,card:nightCards[i]}));
 days.forEach((d,i)=>g(Math.max(0,Number(d.round||1)-1)).day.push({item:d,card:dayCards[i],i}));
 const ordered=[...groups.entries()].sort((a,b)=>a[0]-b[0]);const fragment=document.createDocumentFragment();
 for(let j=0;j<ordered.length;j++){
   const [round,group]=ordered[j],box=document.createElement('details');box.className='record-round';box.dataset.round=String(round);
   box.open=previous.has(String(round))?previous.get(String(round)):j===ordered.length-1;
   const label=round===0?'第1天':'第 '+round+' 轮';
   const summary=document.createElement('summary');summary.textContent=label;box.append(summary);
   const sub=document.createElement('div');sub.className='record-round-body';box.append(sub);
   const stage=(title)=>{const e=document.createElement('div');e.className='record-stage';const h=document.createElement('h4');h.textContent=title;e.append(h);sub.append(e);return e};
   if(round!==0){
    const night=stage('第'+round+'夜 · 夜晚行动');
    if(group.night.length)for(const {card} of group.night)night.append(card.cloneNode(true));else night.insertAdjacentHTML('beforeend',empty('暂无夜晚行动记录'));
   }
   const dayNum=group.day[0]?.item.round??(round+1),day=stage('第'+dayNum+'天 · 白天投票');
   if(!group.day.length)day.insertAdjacentHTML('beforeend',empty('暂无投票记录'));
   for(const {item,card,i} of group.day.slice().reverse()){
     const copy=card.cloneNode(true);copy.dataset.voteKey=String(item.round||'')+':'+String(item.ballot||'')+':'+i;const detail=copy.querySelector('.day-vote-details');if(detail)detail.open=previousVotes.has(copy.dataset.voteKey);
     const votes=arr(item.votes),counts=arr(item.counts),num=Array.isArray(item.abstentions)?item.abstentions.length:votes.filter(v=>v.abstain).length,total=Math.max(1,votes.length,counts.reduce((n,v)=>n+Number(v.votes||0),0)+num);
     const bars=counts.map(v=>({name:who(v.target?.seat,v.target?.name),n:Number(v.votes||0)}));if(num)bars.push({name:'弃票',n:num});
     if(bars.length){const list=document.createElement('div');for(const v of bars){const row=document.createElement('div');row.className='record-vote-bar';row.innerHTML='<b>'+esc(v.name)+'</b><div class="record-vote-track"><span style="width:'+Math.max(0,Math.min(100,100*v.n/total))+'%"></span></div><small>'+esc(v.n)+' 票</small>';list.append(row)}copy.insertBefore(list,detail||null)}
     day.append(copy);
   }
   fragment.append(box);
 }
 if(!ordered.length)container.innerHTML=empty('暂无游戏历史记录');else container.replaceChildren(fragment);
 const sel=$('hostRecordRoundSelect');if(sel){const value=sel.value;sel.replaceChildren(new Option('全部轮次','all'),...ordered.map(([r])=>new Option(r?'第 '+r+' 轮':'第1天',String(r))));sel.value=[...sel.options].some(x=>x.value===value)?value:'all';filterRounds()}
 lastHistoryKey=key;legacy.hidden=true;container.hidden=false;
}
function filterRounds(){const sel=$('hostRecordRoundSelect');if(!sel)return;for(const box of document.querySelectorAll('#hostRecordRounds .record-round')){box.hidden=sel.value!=='all'&&sel.value!==box.dataset.round;if(!box.hidden&&sel.value!=='all')box.open=true}}
function init(){const sel=$('hostRecordRoundSelect'),btn=$('hostRecordExpandAll');if(sel)sel.addEventListener('change',filterRounds);if(btn)btn.addEventListener('click',()=>{const shown=[...document.querySelectorAll('#hostRecordRounds .record-round:not([hidden])')],open=shown.some(x=>!x.open);shown.forEach(x=>x.open=open);btn.textContent=open?'全部收起':'全部展开'})}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
window.AchoHostRecordsV4={renderUsage,syncHistory};
})();
