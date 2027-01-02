/* Private notification for AW-006 v2. Does not reveal the skill on public surfaces. */
(function(){
'use strict';
const $=id=>document.getElementById(id);
function label(r){return '第'+Number(r.expiryRound)+'轮'+(r.expiryPhase==='night'?'夜晚结算':'白天投票结算')+'后';}
function banner(id,root,anchor){let el=$(id);if(!el){el=document.createElement('div');el.id=id;el.className='flame-grace-notice';el.setAttribute('role','status');el.setAttribute('aria-live','polite');el.hidden=true;if(anchor&&anchor.parentElement)anchor.insertAdjacentElement('afterend',el);else root.prepend(el)}return el}
function host(d){const root=$('host');if(!root)return;const el=banner('hostFlameGraceNotice',root,$('gameSessionStatus'));const e=d?.engineState||{},active=Object.values(e.awakeningFlameGrace||{}).filter(r=>r?.active===true),latest=Object.values(e.awakeningFlameGrace||{}).filter(r=>r?.active===false&&Number(r.endedRound)===Number(e.round));if(d?.publicState?.status!=='in_game'||(!active.length&&!latest.length)){el.hidden=true;return}el.textContent=[...active.map(r=>r.playerSeat+'号 '+r.playerName+' · 烈焰重生已自动触发，延寿至'+label(r)+'出局'),...latest.map(r=>r.playerSeat+'号 · '+(r.endKind==='expired'?'烈焰重生延寿期满，已出局':'烈焰重生延寿已结束'))].join('；');el.hidden=false}
function player(d){const root=$('player');if(!root)return;const el=banner('playerFlameGraceNotice',root,root.querySelector('.player-panel-header'));const r=d?.me?.awakeningFlameGrace;if(!r||d?.publicState?.status!=='in_game'){el.hidden=true;return}el.textContent=r.active?'烈焰重生已自动触发 · 延寿至'+label(r)+'，期间不可被狼刀、毒药或投票选中。':r.endKind==='expired'?'烈焰重生延寿期满，已出局。':'烈焰重生延寿已结束。';el.hidden=false}
window.AchoFlameGraceUI={host,player};
})();
