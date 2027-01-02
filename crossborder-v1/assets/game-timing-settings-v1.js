(()=>{"use strict";
const specs={"opening":[60,10,600],"wolf":[20,5,180],"wolfRunoff":[10,5,180],"seer":[10,5,180],"witch":[10,5,180],"hunter":[10,5,180],"speech":[20,5,600],"discussion":[300,10,1800],"vote":[20,5,180],"runoff":[10,5,180]},keys=Object.keys(specs),$=id=>document.getElementById(id),dialog=$("achoTimingSettingsDialog"),form=$("gameTimingForm");
if(!dialog||!form)return;
let room="",status="",current={},busy=false,openedRoom="";
const defaults=()=>Object.fromEntries(keys.map(k=>[k,specs[k][0]]));
const normalize=v=>Object.fromEntries(keys.map(k=>{const n=v?.[k],s=specs[k];return [k,Number.isInteger(n)&&n>=s[1]&&n<=s[2]?n:s[0]]}));
const editable=()=>room&&["waiting","ended"].includes(status)&&!busy;
function write(values){for(const k of keys)$("timing-"+k).value=values[k]}
function feedback(msg){$("gameTimingFeedback").textContent=msg}
function controls(){const enabled=!!editable();for(const k of keys)$("timing-"+k).disabled=!enabled;$("gameTimingReset").disabled=!enabled;$("gameTimingSave").disabled=!enabled;if(!busy&&dialog.open&&!enabled)feedback("本局正在进行，时间设置仅可在开局前或本局结束后修改。")}
window.AchoGameTiming={sync(code,nextStatus,values){const changed=String(code||"")!==room;room=String(code||"");status=String(nextStatus||"");current=normalize(values);if(changed&&dialog.open){dialog.close();openedRoom=""}controls();},seconds(values,key){return normalize(values?.timingSettings)[key]||0}};
$("gameTimingOpen").addEventListener("click",()=>{if(!room){feedback("正在同步房间，请稍候。");return}openedRoom=room;write(current);feedback("");dialog.showModal();controls()});
$("gameTimingClose").addEventListener("click",()=>dialog.close());
$("gameTimingReset").addEventListener("click",()=>{if(editable()){write(defaults());feedback("已恢复初始值，点击保存设置生效。")}});
form.addEventListener("submit",async ev=>{ev.preventDefault();if(!editable()||room!==openedRoom)return;const values={};for(const k of keys){const x=$("timing-"+k),n=Number(x.value),s=specs[k];if(!x.value||!Number.isInteger(n)||n<s[1]||n>s[2]){feedback("请输入规定范围内的整数秒数。");x.focus();return}values[k]=n}
busy=true;controls();feedback("正在保存…");const savedRoom=room;try{const response=await window.__achoHostAction("set_timing_settings",{timingSettings:values});if(room!==savedRoom||openedRoom!==savedRoom)return;current=normalize(response?.timingSettings||values);write(current);feedback("设置已保存，下局开局生效。")}catch(e){if(room===savedRoom)feedback(e?.message==="timing_settings_game_running"?"本局已开始，不能更改当前倒计时。":"保存失败，请刷新房间后重试。")}finally{busy=false;controls()}});
})();