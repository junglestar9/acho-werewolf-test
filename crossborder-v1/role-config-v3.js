/* Host-only role configuration. Keep current server mode and a room-scoped auto draft. */
(()=>{'use strict';
const keys=['wolf','seer','witch','hunter','villager'], $=id=>document.getElementById(id);
const state={room:'',manual:true,status:'waiting',count:0,dirty:false,hydrated:false,switching:false};
const empty=()=>Object.fromEntries(keys.map(k=>[k,0]));
const name={wolf:'夜枭',seer:'言灵师',witch:'掌药者',hunter:'游侠',villager:'平民'};
function suggested(n){n=Math.max(0,Math.min(20,Number(n)||0));const wolf=n?Math.max(1,Math.floor(n/4)):0,seer=n>=4?1:0,witch=n>=4?1:0,hunter=n>=9?1:0;return {wolf,seer,witch,hunter,villager:n-wolf-seer-witch-hunter};}
function read(){const cfg={};for(const k of keys){const v=$(k).value;const n=Number(v);if(v===''||!Number.isInteger(n)||n<0||n>20)throw Error(name[k]+'人数必须为 0 至 20 的整数');cfg[k]=n;}return cfg;}
function total(cfg){return keys.reduce((n,k)=>n+Number(cfg[k]||0),0);}
function validate(cfg,count){if(keys.some(k=>!Number.isInteger(cfg[k])||cfg[k]<0||cfg[k]>20))throw Error('职业人数必须是 0 至 20 的整数');if(total(cfg)!==count)throw Error('职业人数合计 '+total(cfg)+' 人，当前已加入 '+count+' 人，请调整后再开始游戏');if(count<4)throw Error('至少需要 4 名玩家才能开始');if(cfg.wolf<1)throw Error('至少需要配置 1 名夜枭');return cfg;}
function write(cfg,dirty=false){for(const k of keys)$(k).value=Number(cfg[k]??0);state.dirty=dirty;update();}
function manualCounts(players,assignments,status){const cfg=empty();for(const p of players){const actual=(status==='waiting'?assignments?.[String(p.seat)]||'villager':p.role||assignments?.[String(p.seat)]||'villager');cfg[Object.hasOwn(cfg,actual)?actual:'villager']++;}return cfg;}
function update(){let cfg,valid=true;try{cfg=read()}catch(e){valid=false;cfg=empty()}const sum=total(cfg),matching=valid&&sum===state.count;
 $('roleAllocatedCount').textContent=(state.manual?'已分配 ':'已配置 ')+(valid?sum:'—')+' / '+state.count;
 $('roleAllocatedCount').classList.toggle('rc-count-mismatch',!matching);
 const waiting=state.status==='waiting',editable=waiting&&!state.manual&&!state.switching;
 for(const k of keys){const el=$(k);el.disabled=!editable;el.readOnly=!editable;el.setAttribute('aria-readonly',String(!editable));el.title=state.manual?'人数根据玩家职业自动统计':'设置自动分配职业人数';}
 document.querySelectorAll('#autoRoleGrid .rc-adjust').forEach(btn=>{btn.hidden=!editable;const v=Number($(btn.dataset.roleKey).value);btn.disabled=!editable||(Number(btn.dataset.roleDelta)<0?v<=0:v>=20);});
 $('saveRoleConfig').classList.toggle('hidden',state.manual||!waiting);$('saveRoleConfig').disabled=!editable||!matching||cfg.wolf<1;
 $('autoRoles').classList.add('hidden');
 $('autoModeBtn').disabled=!waiting||state.switching;$('autoModeBtn').textContent=state.switching?'正在切换…':state.manual?'自动分配':'手动分配';
 $('roleCurrentMode').textContent='当前：'+(state.manual?'手动分配':'自动分配');
 $('roleConfigV3').dataset.roleMode=state.manual?'manual':'auto';$('roleConfigV3').dataset.roleEditable=String(editable);
 $('roleModeHelp').textContent=!waiting?'本局职业分配已锁定。':state.manual?'请在玩家列表分配职业，人数自动统计；未指定默认为平民。':!matching?'职业人数合计须与当前已加入人数一致。':'设置职业人数后保存，开局时随机分配给玩家。';
}
function render({room,p,h,engine,players}){const manual=!!(engine.manualRoleMode??h.manualRoleMode),changed=!state.hydrated||state.room!==room||state.manual!==manual,previousStatus=state.status;
 if(changed){state.room=room;state.dirty=false;state.hydrated=true;}
 state.manual=manual;state.status=p.status||'waiting';state.count=players.length;
 if(manual||state.status!=='waiting'){write(manualCounts(players,h.manualAssignments||engine.manualAssignments||{},state.status));}
 else if(changed||previousStatus!=='waiting'||!state.dirty){const cfg=h.roleConfig||engine.roleConfig;write(cfg&&keys.every(k=>cfg[k]!==undefined)?cfg:suggested(state.count));}else update();
 $('totalPlayers').disabled=state.status!=='waiting';
}
function markSaved(){state.dirty=false;update()}
function setSwitching(v){state.switching=!!v;update()}
document.querySelectorAll('#autoRoleGrid .rc-adjust').forEach(btn=>btn.addEventListener('click',()=>{if(state.manual||state.status!=='waiting'||state.switching)return;const el=$(btn.dataset.roleKey);el.value=Math.max(0,Math.min(20,(Number(el.value)||0)+Number(btn.dataset.roleDelta)));state.dirty=true;update();}));
keys.forEach(k=>$(k).addEventListener('input',()=>{if(!state.manual&&state.status==='waiting'){state.dirty=true;update();}}));
window.hostRoleConfigV3={render,read,validate,total,suggested,write,markSaved,setSwitching,manualCounts,refreshControls:update,getState:()=>({...state})};
})();