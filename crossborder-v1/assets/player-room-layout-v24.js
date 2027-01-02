/* UI-only adapter. Existing game renderers, data, requests and permission checks remain the authority. */
(() => {
 'use strict';
 const timingInitial={"opening":60,"wolf":20,"wolfRunoff":10,"seer":10,"witch":10,"hunter":10,"speech":20,"discussion":300,"vote":20,"runoff":10};const durationFor=(settings,key)=>{const n=Number(settings?.[key]);return Number.isInteger(n)&&n>0?n:timingInitial[key]||0;};

 const $=id=>document.getElementById(id),root=$('player');
 if(!root)return;
 const section=root.querySelector('.player-action-section'),identity=root.querySelector('.player-identity-section'),head=root.querySelector('.player-panel-header'),info=$('playerInfo'),side=root.querySelector('.player-profile-side');
 if(!section||!identity||!head||!info||!side)return;
 root.classList.add('player-layout-v24');
 const logo=document.createElement('img');logo.src='assets/entry-gothic/fast/lobby-title-v1.webp';logo.onerror=()=>{logo.onerror=null;logo.src='assets/entry-gothic/lobby-title.png'};logo.decoding='async';logo.alt='狼声夜宴';logo.className='player-room-brand';logo.width=1910;logo.height=823;head.querySelector('h2').replaceWith(logo);head.insertBefore(info,$('playerExit'));
 root.insertBefore(section,identity);
 const current=document.createElement('div');current.className='player-live-task';current.innerHTML='<div class="task-eyebrow">当前任务</div><h2 id="playerTaskActualTitle">正在同步房间</h2><div id="playerTaskActualNote" hidden></div><div id="playerTaskActualClock" hidden>剩余 <b></b> <span>秒</span></div><button type="button" id="playerTaskLaunch" hidden>开始操作</button><div id="playerTaskActualResult" hidden></div>';
 section.prepend(current);
 const profile=document.createElement('div');profile.className='player-compact-profile';profile.innerHTML='<div class="player-actual-avatar"><img alt="当前头像" hidden><span>玩家</span></div><div class="player-profile-text"><strong id="playerDisplayName">玩家</strong><button id="playerAvatarToggle" type="button" class="alt" aria-expanded="false" aria-controls="playerAvatarBox">更换头像</button></div>';
 side.prepend(profile);$('playerAvatarBox').classList.add('player-avatar-collapsed');
 $('playerAvatarToggle').addEventListener('click',()=>{const picker=$('playerAvatarBox'),collapsed=picker.classList.toggle('player-avatar-collapsed');$('playerAvatarToggle').setAttribute('aria-expanded',String(!collapsed));if(!collapsed)window.__achoRefreshPlayerAvatarPicker?.();});
 const dialog=document.createElement('dialog');dialog.id='playerLiveTaskDialog';dialog.setAttribute('aria-labelledby','playerLiveTaskTitle');
 dialog.innerHTML='<div class="player-modal-handle"></div><button type="button" class="player-modal-x" aria-label="关闭操作">×</button><h2 id="playerLiveTaskTitle">当前操作</h2><div id="playerLiveTaskRing" class="player-live-ring" hidden><b></b><small>秒</small></div><div id="playerLiveTaskControls"></div><button type="button" id="playerLiveTaskClose" class="alt">关闭</button>';
 root.append(dialog);
 const mount=$('playerLiveTaskControls'),launch=$('playerTaskLaunch'),modalTitle=$('playerLiveTaskTitle'),ring=$('playerLiveTaskRing'),clock=$('playerTaskActualClock'),result=$('playerTaskActualResult');
 let moved=[],pending=[],currentKey='',openedKey='',clockTimer=null,state=null,previousVote=null,previousPhase='',lastContext='';
 const restore=()=>{for(const {node,marker} of moved){if(marker.parentNode){marker.replaceWith(node)}node.classList.remove('player-task-in-modal')}moved=[];root.querySelectorAll('.player-task-parked').forEach(n=>n.classList.remove('player-task-parked'))};
 const park=()=>{for(const item of pending){if(item.node.isConnected&&!item.profile)item.node.classList.add('player-task-parked')}};
 const remount=()=>{restore();for(const item of pending){const node=item.node;if(!node.isConnected)continue;const marker=document.createComment('player-task-position');node.before(marker);node.classList.add('player-task-in-modal');mount.append(node);moved.push({node,marker})}if(pending.some(x=>x.profile)){const node=$('playerCardRuleModal');if(node){const marker=document.createComment('player-card-rule-position');node.before(marker);dialog.append(node);moved.push({node,marker})}}};
 const close=()=>{if(dialog.open)dialog.close();else{restore();park()}};
 const open=()=>{if(!currentKey||!pending.length||root.classList.contains('hidden')||document.querySelector('#identityRevealModal:not(.hidden)'))return;remount();if(!dialog.open)dialog.showModal();openedKey=currentKey};
 launch.addEventListener('click',open);dialog.querySelector('.player-modal-x').addEventListener('click',close);$('playerLiveTaskClose').addEventListener('click',close);
 dialog.addEventListener('close',()=>{if(dialog.open)return;restore();park()});
 dialog.addEventListener('cancel',e=>{e.preventDefault();close()});
 document.addEventListener('click',e=>{if(e.target.closest?.('#identityRevealConfirm'))queueMicrotask(()=>{if(currentKey&&openedKey!==currentKey)open()})});
 const clockText=(n,minutes)=>minutes?Math.floor(n/60)+':'+String(n%60).padStart(2,'0'):String(n);
 const tick=()=>{if(!state||root.classList.contains('hidden')){clock.hidden=true;ring.hidden=true;if(dialog.open)close();return}const n=state.deadline?Math.max(0,Math.ceil((state.deadline-(state.paused?state.sample:Date.now()+state.offset))/1000)):0;clock.hidden=!state.deadline;clock.querySelector('b').textContent=clockText(n,state.minutes);clock.querySelector('span').hidden=state.minutes;ring.hidden=!state.deadline;ring.querySelector('b').textContent=clockText(n,false);ring.classList.toggle('preparing',state.preparing);ring.style.setProperty('--progress',Math.min(100,100*n/Math.max(1,state.duration))+'%');clock.classList.toggle('preparing',state.preparing);};
 function renderProfile(m={}){
  $('playerDisplayName').textContent=m.name||'玩家';
  const av=profile.querySelector('img'),fallback=profile.querySelector('.player-actual-avatar span'),src=typeof m.avatar==='string'&&/^(data:image\/(?:webp|png|jpe?g|gif|avif);base64,|https:\/\/)/i.test(m.avatar)?m.avatar:'';
  if(src){if(av.getAttribute('src')!==src)av.src=src;av.hidden=false;fallback.hidden=true}else{av.removeAttribute('src');av.hidden=true;fallback.hidden=false;fallback.textContent=(m.name||'玩家').slice(0,1)}

 }
 function hydrateSession(m={},roomCode){
  if(!roomCode||!m)return;
  renderProfile(m);
  const context=String(roomCode)+'|'+String(m.id||m.seat||'');
  if(!state||lastContext!==context){
   info.textContent='房间 '+roomCode+(m.seat?' · '+m.seat+' 号':'')+' · 正在同步';
   $('playerTaskActualTitle').textContent='正在同步房间';
   launch.hidden=true;
  }
 }
 const beforeActions=()=>{restore()};
 function afterState(d,now,roomCode){
  const p=d.publicState||{},m=d.me||{},phase=p.phase||'waiting',context=String(roomCode||'')+'|'+String(m.id||m.seat||'');
  if(context!==lastContext||p.status==='waiting'){previousVote=null;previousPhase='';openedKey='';lastContext=context;result.hidden=true}
  renderProfile(m);
  // Use the existing room status text; move the nickname into the dedicated profile only.
  if(p.status!=='ended'){const stage=p.status==='waiting'?'等待中':d.paused?'已暂停':phase==='opening'?'开局操作':phase==='night'?'第 '+(p.round||1)+' 夜':phase==='hunter'?'游侠反击':phase==='runoff'?'第 '+(p.round||1)+' 天 · 加投':phase==='voting'?'第 '+(p.round||1)+' 天 · 投票':'第 '+(p.round||1)+' 天 · 白天';info.textContent='房间 '+roomCode+' · '+m.seat+' 号 · '+stage}
  const nodes=[],add=(node,profile=false)=>{if(node&&!nodes.some(x=>x.node===node))nodes.push({node,profile})};
  const seconds=key=>durationFor(p.timingSettings,key);let title='等待主持人',label='开始操作',note='',deadline=0,duration=seconds('seer'),preparing=false,minutes=false,kind='';
  const nowMs=Number(now)||Date.now(),alive=m.alive!==false,round=Number(p.round||1),flow=p.dayFlow||{};
  const opening=$('playerOpeningTimer'),ownIntro=phase==='night'&&d.pendingRole&&Number(d.roleIntroDeadline)>nowMs&&[d.role,d.copiedRole,d.stolenRoleSkill].includes(d.pendingRole);
  const role=$('roleActionPopup'),wolf=$('wolfActionPopup'),hunter=$('hunterCountdown'),scent=$('scentHunterActionPopup');
  if(p.status==='ended'){title='本局结束'}
  else if(p.status==='waiting'||phase==='waiting'){title='等待开局'}
  else if(d.paused){title='游戏已暂停'}
  else if(phase==='opening'){
    title='开局操作';kind='opening';label='打开开局操作';deadline=Number(window.__playerOpeningDeadline||0);duration=seconds('opening');
    if(opening&&!opening.hidden)add(opening);if(opening&&!opening.hidden&&$('playerInventory'))add($('playerInventory'),true);
    for(const id of ['playerYihuaTargetArea']){const n=$(id);if(n?.children.length)add(n)}
  }
  else if(ownIntro){title='即将行动';kind='intro';preparing=true;deadline=Number(d.roleIntroDeadline);duration=3;add($('roleIntroCountdown'))}
  else if(phase==='night'&&alive&&wolf){title='夜枭行动';kind='wolf';label='开始袭击';deadline=Number(d.wolfTurnDeadline);duration=seconds(d.wolfRunoff?'wolfRunoff':'wolf');add($('wolfCountdown'));add(wolf)}
  else if(phase==='night'&&alive&&role){title=role.firstElementChild?.textContent||'职业行动';kind='role';label=title.includes('查验')?'开始查验':'开始行动';deadline=Number(d.roleTurnDeadline);duration=seconds(title.includes('查验')?'seer':'witch');add(role)}
  else if(phase==='night'&&alive&&scent){title='寻香魅影 · 游侠狙击';kind='scentHunter';label='开始狙击';deadline=Number(d.hunterScentDeadline);duration=seconds('hunter');if(Number(d.roleIntroDeadline)>nowMs){deadline=Number(d.roleIntroDeadline);duration=3;preparing=true}add(scent)}
  else if(phase==='hunter'&&hunter&&d.canHunterShot){title='游侠反击';kind='hunter';label='开始反击';deadline=Number(d.hunterTurnDeadline);duration=seconds('hunter');if(Number(d.hunterIntroDeadline)>nowMs){deadline=Number(d.hunterIntroDeadline);duration=3;preparing=true}add(hunter.parentElement)}
  else if(phase==='voting'||phase==='runoff'){
    title=phase==='runoff'?'二次投票':'白天投票';kind='vote';label='打开投票';deadline=Number(flow.deadline||0);duration=seconds(phase==='runoff'?'runoff':'vote');
    if(alive){add($('dayVoteSeats')?.closest('.day-flow-card'));add($('dayAbstain'))}
    previousVote={round,target:Number(d.myVoteTargetSeat||0),submitted:!!d.submittedVote,eliminated:new Set((p.players||[]).filter(x=>x.alive===false).map(x=>Number(x.seat)))};
  }
  else if(phase==='day'){if(flow.stage==='speech'){title=Number(flow.currentSeat)===Number(m.seat)?'轮到你发言':'个人发言';const speaker=(p.players||[]).find(x=>Number(x.seat)===Number(flow.currentSeat));note=String(flow.currentSeat||'')+' 号 · '+(speaker?.name||'玩家')+' 正在发言';deadline=Number(flow.deadline||0);duration=seconds('speech')}else if(flow.stage==='discussion'){title='公讨时间';deadline=Number(flow.deadline||0);duration=seconds('discussion');minutes=true}else if(flow.stage==='speech_complete'){title='发言结束'}else title='白天阶段'}
  else if(phase==='night'){title=alive?'今夜无需行动':'已出局'}
  else if(phase==='hunter'){title='等待游侠行动'}
  // Only show elimination confirmed by the public state after the preceding observed ballot.
  if(previousVote&&['voting','runoff'].includes(previousPhase)&&!['voting','runoff'].includes(phase)&&p.status!=='waiting'){
    const eliminated=(p.players||[]).filter(x=>x.alive===false&&!previousVote.eliminated.has(Number(x.seat)));
    if(eliminated.length){result.replaceChildren();const strong=document.createElement('strong'),small=document.createElement('span');strong.textContent=eliminated.map(x=>x.seat+' 号 · '+(x.name||'玩家')).join('、')+' 出局';small.textContent='我的投票：'+(previousVote.submitted?(previousVote.target?previousVote.target+' 号':'弃票'):'未选择');result.append(strong,small);result.hidden=false}
    previousVote=null;
  }else if(kind==='vote'||p.status==='waiting'){result.hidden=true}
  if(kind&&kind!=='vote'&&kind!=='intro')result.hidden=true;
  if(!result.hidden&&!kind&&phase==='night')title='投票结算';
  previousPhase=phase;
  // Preserve all independently authorized effect controls (revive, divine punishment, voyeur, legacy).
  // They remain rendered by their existing handlers, even when no profession action is required.
  if(p.status==='in_game'&&!d.paused){
     for(const id of ['playerYihuaTargetArea','playerReviveControls','playerShenfaControls','playerVoyeurControls','playerLegacyControls']){const node=$(id);if(node&&!node.hidden&&node.children.length)add(node)}
     if(!kind&&nodes.length){kind='effect';title='效果卡操作';label='打开效果卡操作'}
  }
  root.querySelectorAll('#playerInventory .text-player-card>small').forEach(el=>{const t=el.textContent;el.dataset.tone=/失败|失效|未成功/.test(t)?'failure':/等待|待决定|尚未|持有中/.test(t)?'waiting':/成功|已触发|已交换|已使用|已启用/.test(t)?'success':'neutral'});
  const actionBox=$('actions');if(actionBox){actionBox.classList.toggle('player-actions-empty',!actionBox.children.length);actionBox.classList.toggle('player-day-summary-only',phase==='day'&&['speech','discussion'].includes(flow.stage));}
  const taskNote=$('playerTaskActualNote');taskNote.textContent=note;taskNote.hidden=!note;
  const key=nodes.length?context+'|'+round+'|'+kind+'|'+deadline:'';
  if(currentKey!==key&&dialog.open)dialog.close();
  currentKey=key;pending=nodes;modalTitle.textContent=title;$('playerTaskActualTitle').textContent=title;launch.textContent=label;launch.hidden=!key;
  state={deadline,duration,preparing,minutes,paused:!!d.paused,offset:nowMs-Date.now(),sample:nowMs};tick();
  if(!clockTimer)clockTimer=setInterval(tick,150);
  if(key){if(document.querySelector('#identityRevealModal:not(.hidden)'))park();else if(dialog.open||openedKey!==key)open();else park()}
  else{restore();if(dialog.open)dialog.close()}
 }
 // The existing player renderer calls these hooks; no API calls or game-state mutations occur here.
 window.AchoPlayerRoomLayout={beforeActions,afterState,hydrateSession,updateAvatar:renderProfile};
})();
