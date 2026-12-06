(function(){
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  let grants = [];
  async function request(action, extra) {
    if (typeof window.__achoAwakeningRequest !== "function") throw new Error("主持端接口尚未就绪，请重新进入主持控制台");
    return await window.__achoAwakeningRequest(action, extra || {});
  }
  function status(message, error) {
    const el = $("awStatus");
    if (el) { el.textContent = message; el.style.color = error ? "#ff9b9b" : ""; }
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
    status("正在读取本局觉醒记录…");
    try {
      await refreshFixedAwakenings();
      const g = await request("list_grants");
      grants = g.grants || [];
      renderGrantHistory();
      status("本局觉醒记录已同步。");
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
})();