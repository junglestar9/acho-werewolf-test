(function(){
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const roleNames = {villager:"平民",wolf:"夜枭",witch:"掌药者",hunter:"游侠",seer:"言灵师"};
  const skills = [
    {id:"awakening_01",name:"寻香魅影"},
    {id:"awakening_02",name:"万镜"},
    {id:"awakening_03",name:"斩击"},
    {id:"awakening_04",name:"烈焰重生"},
    {id:"awakening_05",name:"守护"},
    {id:"awakening_06",name:"沉默"}
  ];
  let data = {players:[],assignments:[],editable:false};
  let loading = false;

  async function request(action, extra) {
    if (typeof window.__achoAwakeningRequest !== "function") {
      throw new Error("主持端接口尚未就绪，请重新进入主持控制台");
    }
    return window.__achoAwakeningRequest(action, extra || {});
  }
  function setStatus(message, error) {
    const el = $("fixedAwakeningStatus");
    if (el) {
      el.textContent = message;
      el.style.color = error ? "#ff9b9b" : "";
    }
  }
  function render() {
    const box = $("fixedAwakeningRows");
    if (!box) return;
    const assigned = new Map((data.assignments || []).map(x => [x.awakeningId, String(x.playerId)]));
    const occupied = new Set(assigned.values());
    box.innerHTML = skills.map(skill => {
      const selected = assigned.get(skill.id) || "";
      const options = ['<option value="">暂不分配</option>'].concat((data.players || []).map(player => {
        const id = String(player.id);
        const disabled = occupied.has(id) && id !== selected;
        const role = roleNames[player.role] || player.role || "未分配身份";
        return '<option value="' + esc(id) + '"' + (id === selected ? " selected" : "") +
          (disabled ? " disabled" : "") + ">" + esc(player.seat) + "号 · " +
          esc(player.display_name) + " · " + esc(role) + "</option>";
      }));
      return '<div class="grid" style="grid-template-columns:minmax(110px,1fr) minmax(180px,2fr);align-items:center;margin:8px 0;padding:8px;border:1px solid rgba(181,139,69,.35);border-radius:10px">' +
        "<strong>" + esc(skill.name) + "</strong><select data-fixed-awakening=\"" + esc(skill.id) + "\"" +
        (data.editable ? "" : " disabled") + ">" + options.join("") + "</select></div>";
    }).join("");
    const save = $("fixedAwakeningSave");
    if (save) save.disabled = !data.editable || loading;
    setStatus(data.editable
      ? "等待开局，可修改分配。已分配 " + data.assignments.length + " / 6 项。"
      : "游戏已开始，分配已锁定。当前 " + data.assignments.length + " / 6 项。");
  }
  async function refresh() {
    if (loading) return;
    loading = true;
    const refreshButton = $("fixedAwakeningRefresh");
    if (refreshButton) refreshButton.disabled = true;
    try {
      const result = await request("list_fixed_awakenings");
      data = {players:result.players || [],assignments:result.assignments || [],editable:result.editable === true};
      render();
    } catch (error) {
      setStatus("读取固定觉醒分配失败：" + error.message, true);
    } finally {
      loading = false;
      if (refreshButton) refreshButton.disabled = false;
      render();
    }
  }
  async function save() {
    if (!data.editable || loading) return;
    const rows = [...document.querySelectorAll("[data-fixed-awakening]")];
    const assignments = rows.map(select => ({
      awakeningId:select.dataset.fixedAwakening,
      playerId:select.value
    })).filter(item => item.playerId);
    if (new Set(assignments.map(item => item.playerId)).size !== assignments.length) {
      setStatus("同一名玩家不能分配两种觉醒技能。", true);
      return;
    }
    loading = true;
    const button = $("fixedAwakeningSave");
    if (button) button.disabled = true;
    try {
      const result = await request("save_fixed_awakenings", {assignments});
      data.assignments = result.assignments || assignments;
      await refresh();
      setStatus("已保存到服务器。已分配 " + data.assignments.length + " / 6 项。");
    } catch (error) {
      setStatus("保存固定觉醒分配失败：" + error.message, true);
    } finally {
      loading = false;
      render();
    }
  }
  document.addEventListener("click", event => {
    const tab = event.target.closest("[data-host-page]");
    if (tab) {
      const isAwakening = tab.dataset.hostPage === "awakening";
      $("hostPageAwakening")?.classList.toggle("hidden", !isAwakening);
      if (isAwakening) refresh();
    }
    if (event.target.closest("#fixedAwakeningRefresh")) refresh();
    if (event.target.closest("#fixedAwakeningSave")) save();
  });
  $("fixedAwakeningRows")?.addEventListener("change", event => {
    if (!event.target.closest("[data-fixed-awakening]")) return;
    data.assignments = [...document.querySelectorAll("[data-fixed-awakening]")]
      .map(select => ({awakeningId:select.dataset.fixedAwakening,playerId:select.value}))
      .filter(item => item.playerId);
    render();
    setStatus("有未保存的分配修改。");
  });
})();