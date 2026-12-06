(function(){
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const roleNames = {villager:"平民",wolf:"夜枭",witch:"掌药者",hunter:"游侠",seer:"言灵师"};
  let grants = [];
  let fixedAwakeningData = { players: [], assignments: [], editable: false };
  const fixedAwakeningSkills = [
    {id:"awakening_01",name:"寻香魅影"},{id:"awakening_02",name:"万镜"},{id:"awakening_03",name:"斩击"},
    {id:"awakening_04",name:"烈焰重生"},{id:"awakening_05",name:"守护"},{id:"awakening_06",name:"沉默"}
  ];

  async function request(action, extra) {
    if (typeof window.__achoAwakeningRequest !== "function") throw new Error("主持端接口尚未就绪，请重新进入主持控制台");
    return await window.__achoAwakeningRequest(action, extra || {});
  }
  function status(message, error) {
    const el = $("awStatus");
    if (el) { el.textContent = message; el.style.color = error ? "#ff9b9b" : ""; }
  }
  function renderFixedAwakenings() {
    const box = $("fixedAwakeningRows");
    if (!box) return;
    const assigned = new Map((fixedAwakeningData.assignments || []).map(x => [x.awakeningId, x.playerId]));
    const usedPlayers = new Set((fixedAwakeningData.assignments || []).map(x => x.playerId));
    const players = fixedAwakeningData.players || [];
    const editable = fixedAwakeningData.editable === true;
    box.innerHTML = fixedAwakeningSkills.map(skill => {
      const selected = assigned.get(skill.id) || "";
      const options = ['<option value="">暂不分配</option>'].concat(players.map(p => {
        const id = String(p.id);
        const occupied = usedPlayers.has(id) && id !== selected;
        const role = roleNames[p.role] || p.role || "未分配身份";
        return '<option value="'+esc(id)+'" '+(id===selected?'selected':'')+' '+(occupied?'disabled':'')+'>'+esc(p.seat)+'号 · '+esc(p.display_name)+' · '+esc(role)+'</option>';
      }));
      return '<div class="grid" style="grid-template-columns:minmax(110px,1fr) minmax(180px,2fr);align-items:center;margin:8px 0;padding:8px;border:1px solid rgba(181,139,69,.35);border-radius:10px"><strong>'+esc(skill.name)+'</strong><select data-fixed-awakening="'+esc(skill.id)+'" '+(editable?'':'disabled')+'>'+options.join('')+'</select></div>';
    }).join("");
    const save = $("fixedAwakeningSave");
    if (save) save.disabled = !editable;
    const statusEl = $("fixedAwakeningStatus");
    if (statusEl) statusEl.textContent = editable
      ? '等待开局，可修改分配。已分配 '+(fixedAwakeningData.assignments || []).length+' / 6 项。'
      : '游戏已开始，分配已锁定。当前 '+(fixedAwakeningData.assignments || []).length+' / 6 项。';
  }

  async function refreshFixedAwakenings() {
    const data = await request("list_fixed_awakenings");
    fixedAwakeningData = { players:data.players||[], assignments:data.assignments||[], editable:data.editable===true };
    renderFixedAwakenings();
  }

  async function saveFixedAwakenings() {
    const rows = [...document.querySelectorAll("[data-fixed-awakening]")];
    const assignments = rows.map(select => ({ awakeningId:select.dataset.fixedAwakening, playerId:select.value })).filter(x=>x.playerId);
    if (new Set(assignments.map(x=>x.playerId)).size !== assignments.length) {
      const el=$("fixedAwakeningStatus"); if(el)el.textContent="同一名玩家不能分配两种觉醒技能。";
      return;
    }
    const button=$("fixedAwakeningSave"); if(button)button.disabled=true;
    try {
      const result=await request("save_fixed_awakenings",{assignments});
      fixedAwakeningData.assignments=result.assignments||assignments;
      await refreshFixedAwakenings();
      const el=$("fixedAwakeningStatus"); if(el)el.textContent="已保存到服务器。已分配 "+fixedAwakeningData.assignments.length+" / 6 项。";
    } catch(error) {
      const el=$("fixedAwakeningStatus"); if(el)el.textContent="保存失败："+error.message;
    } finally { if(button)button.disabled=!fixedAwakeningData.editable; }
  }

  function renderGrantHistory() {
    const list = $("awGrantList");
    if (!list) return;
    const stateName = {active:"生效中",depleted:"次数用尽",revoked:"已撤销",expired:"已过期",pending:"待生效"};
    list.innerHTML = grants.length ? grants.map(g => {
      const snap = g.ability_snapshot || {};
      const uses = g.remaining_uses === null ? "不限" : String(g.remaining_uses)+"/"+String(g.granted_uses);
      const when = g.granted_at ? new Date(g.granted_at).toLocaleString() : "";
      return '<article class="phase-controls" style="margin:9px 0"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><strong>'+esc(g.player_seat_snapshot)+'号 '+esc(g.player_name_snapshot)+' · '+esc(snap.name || "觉醒记录")+'</strong><span class="muted">'+esc(stateName[g.status] || g.status)+'</span></div><p class="muted">次数：'+esc(uses)+' · '+(g.visibility === "public_event" ? "公开" : "私人")+' · '+esc(g.stacking_decision || "独立")+' · '+esc(when)+'</p></article>';
    }).join("") : '<p class="muted">暂无历史觉醒记录。</p>';
  }

  async function refreshAll() {
    status("正在读取固定觉醒分配与本局记录…");
    try {
      await refreshFixedAwakenings();
      const g = await request("list_grants");
      grants = g.grants || [];
      renderGrantHistory();
      status("固定觉醒分配与本局记录已同步。");
    } catch (e) { status("读取失败："+e.message,true); }
  }
  let grantRefreshBusy = false;
  async function refreshGrantRecords() {
    if (grantRefreshBusy || document.hidden || $("hostPageAwakening")?.classList.contains("hidden")) return;
    grantRefreshBusy = true;
    try {
      const g = await request("list_grants");
      grants = g.grants || [];
      renderGrantHistory();
    } catch (e) {
      // Keep the last confirmed list visible; the manual refresh reports errors.
    } finally {
      grantRefreshBusy = false;
    }
  }
  document.addEventListener("click", async event => {
    const tab = event.target.closest("[data-host-page]");
    if (tab) {
      const isAwakening = tab.dataset.hostPage === "awakening";
      $("hostPageAwakening")?.classList.toggle("hidden",!isAwakening);
      if (isAwakening) { refreshAll(); }
    }
  });
  $("fixedAwakeningRefresh")?.addEventListener("click",async()=>{try{await refreshFixedAwakenings()}catch(e){const el=$("fixedAwakeningStatus");if(el)el.textContent="读取失败："+e.message;}});
  $("fixedAwakeningRows")?.addEventListener("change",event=>{
    const select=event.target.closest("[data-fixed-awakening]");
    if(!select)return;
    fixedAwakeningData.assignments=[...document.querySelectorAll("[data-fixed-awakening]")]
      .map(x=>({awakeningId:x.dataset.fixedAwakening,playerId:x.value})).filter(x=>x.playerId);
    renderFixedAwakenings();
    const el=$("fixedAwakeningStatus");if(el)el.textContent="有未保存的分配修改。";
  });
  $("fixedAwakeningSave")?.addEventListener("click",saveFixedAwakenings);
})();