(function(){
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const roleNames = {villager:"平民",wolf:"夜枭",witch:"掌药者",hunter:"游侠",seer:"言灵师"};
  const categoryNames = {information:"信息",attack:"攻击",defense:"防御",support:"辅助",control:"控制",special:"特殊"};
  let abilities = [], templates = [], matchPlayers = [], grants = [], currentMatch = null, editingAbilityId = null, editingAbilityVersion = null, editingAbilityActive = true, editingTemplateId = null, editingTemplateVersion = null;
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
  function resetAbilityForm() {
    editingAbilityId = null;
    editingAbilityVersion = null;
    editingAbilityActive = true;
    $("awAbilityName").value = "";
    $("awAbilityCategory").value = "information";
    $("awAbilityDescription").value = "";
    document.querySelectorAll("[data-aw-role]").forEach(x => x.checked = false);
    $("awAbilityUses").value = "1";
    $("awAbilityExecution").value = "player";
    $("awAbilityEffectType").value = "custom";
    $("awAbilityEffectConfig").value = "{}";
    $("awAbilityDuplicate").checked = true;
    $("awAbilityStacking").value = "host_decides";
    $("awAbilityVisibility").value = "private";
    $("awAbilityEditorTitle").textContent = "新增能力";
    $("awAbilityEditor").classList.remove("hidden");
  }
  function editAbility(a) {
    editingAbilityId = a.id;
    editingAbilityVersion = Number(a.version || 1);
    editingAbilityActive = a.is_active !== false;
    $("awAbilityName").value = a.name || "";
    $("awAbilityCategory").value = a.category || "special";
    $("awAbilityDescription").value = a.description || "";
    document.querySelectorAll("[data-aw-role]").forEach(x => x.checked = (a.allowed_roles || []).includes(x.value));
    $("awAbilityUses").value = a.uses_per_grant ?? "";
    $("awAbilityExecution").value = a.execution_mode || "player";
    $("awAbilityEffectType").value = a.effect_type || "custom";
    $("awAbilityEffectConfig").value = JSON.stringify(a.effect_config || {}, null, 2);
    $("awAbilityDuplicate").checked = a.allow_duplicate !== false;
    $("awAbilityStacking").value = a.stacking_policy || "host_decides";
    $("awAbilityVisibility").value = a.default_visibility || "private";
    $("awAbilityEditorTitle").textContent = "编辑能力";
    $("awAbilityEditor").classList.remove("hidden");
    $("awAbilityEditor").scrollIntoView({behavior:"smooth",block:"nearest"});
  }
  function renderAbilities() {
    const list = $("awAbilityList");
    if (!list) return;
    list.innerHTML = abilities.length ? abilities.map(a => {
      const roles = (a.allowed_roles || []).map(r => roleNames[r] || r).join("、") || "不限身份";
      return '<article class="phase-controls" style="margin:10px 0"><div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><strong>'+esc(a.name)+'</strong><span class="muted">'+esc(categoryNames[a.category] || a.category)+' · '+(a.is_active ? "启用中" : "已停用")+'</span></div><p class="muted">'+esc(a.description || "暂无说明")+'</p><p class="muted">适用：'+esc(roles)+' · 次数：'+esc(a.uses_per_grant ?? "不限")+' · 重复获得：'+(a.allow_duplicate ? "允许" : "禁止")+'</p><div class="grid"><button type="button" class="alt" data-aw-edit="'+esc(a.id)+'">编辑</button><button type="button" class="alt" data-aw-toggle="'+esc(a.id)+'" data-active="'+(!a.is_active)+'">'+(a.is_active ? "停用" : "启用")+'</button></div></article>';
    }).join("") : '<p class="muted">还没有能力。点击「新增能力」建立第一项。</p>';
  }
  function renderTemplateAbilityChoices(selected) {
    const box = $("awTemplateAbilities");
    if (!box) return;
    box.innerHTML = abilities.length ? abilities.map(a =>
      '<label style="display:flex;gap:8px;align-items:center;padding:7px 0"><input type="checkbox" data-aw-template-ability value="'+esc(a.id)+'" '+(selected.has(a.id)?"checked":"")+' '+(a.is_active || selected.has(a.id) ? "" : "disabled")+'><span>'+esc(a.name)+' <small class="muted">· '+esc(categoryNames[a.category] || a.category)+(a.is_active ? "" : " · 已停用")+'</small></span></label>'
    ).join("") : '<p class="muted">请先建立能力。</p>';
  }
  function renderTemplates() {
    const list = $("awTemplateList");
    if (!list) return;
    list.innerHTML = templates.length ? templates.map(t =>
      '<article class="phase-controls" style="margin:10px 0"><div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><strong>'+esc(t.name)+'</strong><span class="muted">'+(t.is_active ? "启用中" : "已停用")+' · '+((t.items || []).length)+' 项能力</span></div><p class="muted">'+esc(t.description || "暂无说明")+'</p><div class="grid"><button type="button" class="alt" data-aw-template-preview="'+esc(t.id)+'">预览</button><button type="button" class="alt" data-aw-template-edit="'+esc(t.id)+'">编辑</button><button type="button" class="alt" data-aw-template-copy="'+esc(t.id)+'" data-version="'+esc(t.version||1)+'">复制</button><button type="button" class="alt" data-aw-template-export="'+esc(t.id)+'">导出</button>'+(t.is_active?'<button type="button" class="alt" data-aw-template-delete="'+esc(t.id)+'" data-version="'+esc(t.version||1)+'">删除</button>':'<button type="button" class="alt" data-aw-template-activate="'+esc(t.id)+'" data-version="'+esc(t.version||1)+'">恢复</button>')+'</div></article>'
    ).join("") : '<p class="muted">还没有方案模板。选择能力后可以保存成一套方案。</p>';
  }
  function renderGrantPanel() {
    const playerSelect = $("awGrantPlayer"), abilitySelect = $("awGrantAbility"), button = $("awGrantButton");
    if (!playerSelect || !abilitySelect || !button) return;
    playerSelect.innerHTML = matchPlayers.length ? matchPlayers.map(p =>
      '<option value="'+esc(p.id)+'">'+esc(p.seat)+'号 '+esc(p.display_name)+' · '+esc(roleNames[p.role] || p.role || "身份未分配")+(p.is_alive === false ? " · 已出局" : "")+'</option>'
    ).join("") : '<option value="">暂无玩家</option>';
    const activeAbilities = abilities.filter(a => a.is_active === true);
    abilitySelect.innerHTML = activeAbilities.length ? activeAbilities.map(a =>
      '<option value="'+esc(a.id)+'">'+esc(a.name)+' · '+esc(categoryNames[a.category] || a.category)+'</option>'
    ).join("") : '<option value="">暂无启用能力</option>';
    const canGrant = !!currentMatch?.id && activeAbilities.length > 0 && matchPlayers.length > 0;
    button.disabled = !canGrant;
    const info = $("awMatchInfo");
    if (info) info.textContent = currentMatch
      ? "当前第 "+currentMatch.match_number+" 局 · 进行中 · "+matchPlayers.length+" 名玩家"
      : "当前没有进行中的对局。请先在「本局管理」开始游戏，再发放觉醒。";
    const selected = activeAbilities.find(a => a.id === abilitySelect.value) || activeAbilities[0];
    if (selected) {
      $("awGrantVisibility").value = selected.default_visibility || "private";
      $("awGrantUses").value = "";
      $("awGrantStacking").value = selected.stacking_policy && selected.stacking_policy !== "host_decides" ? selected.stacking_policy : "independent";
    }
    const list = $("awGrantList");
    if (!list) return;
    const stateName = {active:"生效中",depleted:"次数用尽",revoked:"已撤销",expired:"已过期",pending:"待生效"};
    list.innerHTML = grants.length ? grants.map(g => {
      const snap = g.ability_snapshot || {};
      const uses = g.remaining_uses === null ? "不限" : String(g.remaining_uses)+"/"+String(g.granted_uses);
      const when = g.granted_at ? new Date(g.granted_at).toLocaleString() : "";
      return '<article class="phase-controls" style="margin:9px 0"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><strong>'+esc(g.player_seat_snapshot)+'号 '+esc(g.player_name_snapshot)+' · '+esc(snap.name || "觉醒能力")+'</strong><span class="muted">'+esc(stateName[g.status] || g.status)+'</span></div><p class="muted">次数：'+esc(uses)+' · '+(g.visibility === "public_event" ? "公开" : "私人")+' · '+esc(g.stacking_decision || "独立")+' · '+esc(when)+'</p>'+(g.status === "active" ? '<button type="button" class="alt" data-aw-revoke="'+esc(g.id)+'">撤销此觉醒</button>' : '')+'</article>';
    }).join("") : '<p class="muted">本局尚未发放觉醒能力。</p>';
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

  async function refreshAll() {
    status("正在读取觉醒能力、方案与本局记录…");
    try {
      await refreshFixedAwakenings();
      const [a,t] = await Promise.all([request("list_abilities",{includeInactive:true}),request("list_templates")]);
      abilities = a.abilities || [];
      templates = t.templates || [];
      await request("sync_match");
      const g = await request("list_grants");
      currentMatch = g.match || null;
      matchPlayers = g.players || [];
      grants = g.grants || [];
      renderAbilities();
      renderTemplates();
      renderTemplateAbilityChoices(new Set());
      renderGrantPanel();
      await refreshUseRequests();
      status("已同步："+abilities.length+" 项能力，"+templates.length+" 套方案 · "+(currentMatch ? "第 "+currentMatch.match_number+" 局" : "当前无进行中对局"));
    } catch (e) { status("读取失败："+e.message,true); }
  }
  let grantRefreshBusy = false;
  async function refreshGrantRecords() {
    if (grantRefreshBusy || document.hidden || $("hostPageAwakening")?.classList.contains("hidden")) return;
    grantRefreshBusy = true;
    try {
      const g = await request("list_grants");
      currentMatch = g.match || null;
      matchPlayers = g.players || [];
      grants = g.grants || [];
      renderGrantPanel();
    } catch (e) {
      // Keep the last confirmed list visible; the manual refresh reports errors.
    } finally {
      grantRefreshBusy = false;
    }
  }
  let useRequests = [], useRequestRefreshBusy = false;
  const useRequestActionBusy = new Set();
  function renderUseRequests() {
    const box=$("awUseRequestList"); if(!box)return;
    const labels={pending:"待主持裁定",approved:"已批准，等待效果结算",rejected:"已驳回",applied:"已结算",cancelled:"已取消"};
    box.innerHTML=useRequests.length?useRequests.map(r=>{
      const p=r.player||{}, snap=r.ability_snapshot||{}, payload=r.request_payload||{};
      const target=payload.targetName||payload.target||payload.description||payload.choice||"未填写目标/说明";
      const time=r.created_at?new Date(r.created_at).toLocaleString():"";
      const pending=r.status==="pending", approved=r.status==="approved";
      const capability=r.effectCapability||{registered:false,executable:false};
      const capabilityText=capability.registered?(capability.executable?"已注册自动执行器":"已注册，仅支持主持裁定"):"未注册执行器，禁止自动执行";
      return '<article class="phase-controls" style="margin:9px 0"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><strong>'+esc(p.seat??"?")+'号 '+esc(p.display_name||"玩家")+' · '+esc(snap.name||"觉醒能力")+'</strong><span class="muted">'+esc(labels[r.status]||r.status)+'</span></div><p class="muted">阶段：'+esc(r.game_phase||"未知")+' · 申请时间：'+esc(time)+'</p><p>申请内容：'+esc(typeof target==="string"?target:JSON.stringify(target))+'</p><p class="muted">效果执行状态：'+esc(capabilityText)+'</p>'+(pending?'<div class="grid"><button type="button" data-aw-use-approve="'+esc(r.id)+'" '+(useRequestActionBusy.has(r.id)?"disabled":"")+'>批准申请（等待效果结算）</button><button type="button" class="alt" data-aw-use-reject="'+esc(r.id)+'" '+(useRequestActionBusy.has(r.id)?"disabled":"")+'>驳回申请</button></div>':approved?'<button type="button" data-aw-use-settle="'+esc(r.id)+'" '+(useRequestActionBusy.has(r.id)?"disabled":"")+'>确认已处理效果并结算次数</button>':'')+(r.host_decision?.note?'<p class="muted">主持备注：'+esc(r.host_decision.note)+'</p>':'')+(r.decided_at?'<p class="muted">裁定记录：'+esc(r.decided_by||r.host_decision?.hostLabel||"主持人")+' · '+esc(new Date(r.decided_at).toLocaleString())+' · 申请编号 '+esc(String(r.request_id||"").slice(0,8))+'</p>':'<p class="muted">申请编号：'+esc(String(r.request_id||"").slice(0,8))+'</p>')+'</article>';
    }).join(""):'<p class="muted">目前没有待处理的自定义觉醒申请。</p>';
  }
  async function refreshUseRequests() {
    if(useRequestRefreshBusy||document.hidden||$("hostPageAwakening")?.classList.contains("hidden"))return;
    useRequestRefreshBusy=true;
    try{const result=await request("list_use_requests",{statuses:["pending","approved","rejected","applied"]});useRequests=result.requests||[];renderUseRequests();}
    catch(e){/* retain last confirmed queue */}
    finally{useRequestRefreshBusy=false;}
  }
  async function saveAbility() {
    let effectConfig;
    try { effectConfig = JSON.parse($("awAbilityEffectConfig").value || "{}"); }
    catch (_) { status("效果配置不是有效 JSON，请检查括号和引号",true); return; }
    if (!effectConfig || typeof effectConfig !== "object" || Array.isArray(effectConfig)) { status("效果配置必须是 JSON 对象",true); return; }
    const ability = {
      name:$("awAbilityName").value.trim(),
      category:$("awAbilityCategory").value,
      description:$("awAbilityDescription").value.trim(),
      allowed_roles:[...document.querySelectorAll("[data-aw-role]:checked")].map(x=>x.value),
      uses_per_grant:$("awAbilityUses").value === "" ? null : Number($("awAbilityUses").value),
      execution_mode:$("awAbilityExecution").value,
      effect_type:$("awAbilityEffectType").value.trim() || "custom",
      effect_config:effectConfig,
      allow_duplicate:$("awAbilityDuplicate").checked,
      stacking_policy:$("awAbilityStacking").value,
      default_visibility:$("awAbilityVisibility").value,
      is_active:editingAbilityActive
    };
    if (!ability.name) { status("请填写能力名称",true); return; }
    try {
      await request("save_ability",{ability, ...(editingAbilityId ? {abilityId:editingAbilityId,expectedVersion:editingAbilityVersion} : {})});
      $("awAbilityEditor").classList.add("hidden");
      await refreshAll();
      status(editingAbilityId ? "能力已更新" : "能力已创建");
    } catch(e) { status("保存失败："+e.message,true); }
  }
  async function saveTemplate() {
    const selected = [...document.querySelectorAll("[data-aw-template-ability]:checked")].map(x=>x.value);
    if (!$("awTemplateName").value.trim()) { status("请填写方案名称",true); return; }
    try {
      await request("save_template",{
        name:$("awTemplateName").value.trim(),
        description:$("awTemplateDescription").value.trim(),
        items:selected.map((id,position)=>({ability_id:id,position,config_overrides:{}})),
        ...(editingTemplateId ? {templateId:editingTemplateId,expectedVersion:editingTemplateVersion} : {})
      });
      editingTemplateId = null;
      editingTemplateVersion = null;
      $("awTemplateName").value = "";
      $("awTemplateDescription").value = "";
      renderTemplateAbilityChoices(new Set());
      await refreshAll();
      status("方案模板已保存。保存模板不会发放觉醒能力。");
    } catch(e) { status("保存方案失败："+e.message,true); }
  }
  function downloadJson(name, value) {
    const blob = new Blob([JSON.stringify(value,null,2)],{type:"application/json"});
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href=url; a.download=name.replace(/[^\w\u4e00-\u9fff-]/g,"_")+".json";
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  }
  document.addEventListener("click", async event => {
    const tab = event.target.closest("[data-host-page]");
    if (tab) {
      const isAwakening = tab.dataset.hostPage === "awakening";
      $("hostPageAwakening")?.classList.toggle("hidden",!isAwakening);
      if (isAwakening) { refreshAll(); refreshUseRequests(); }
    }
    const edit = event.target.closest("[data-aw-edit]");
    if (edit) { const a=abilities.find(x=>x.id===edit.dataset.awEdit); if(a) editAbility(a); }
    const toggle = event.target.closest("[data-aw-toggle]");
    if (toggle) {
      const targetAbility=abilities.find(x=>x.id===toggle.dataset.awToggle);if(!targetAbility)return;
      toggle.disabled=true;
      try { await request("set_ability_active",{abilityId:targetAbility.id,expectedVersion:Number(targetAbility.version||1),active:toggle.dataset.active==="true"}); await refreshAll(); }
      catch(e) { status("更新能力状态失败："+e.message,true); }
      finally { toggle.disabled=false; }
    }
    const tEdit = event.target.closest("[data-aw-template-edit]");
    if (tEdit) {
      const t=templates.find(x=>x.id===tEdit.dataset.awTemplateEdit); if(!t)return;
      editingTemplateId=t.id; editingTemplateVersion=Number(t.version||1); $("awTemplateName").value=t.name; $("awTemplateDescription").value=t.description||"";
      renderTemplateAbilityChoices(new Set((t.items||[]).map(x=>x.ability_id)));
      $("awTemplateEditorTitle").textContent="编辑方案："+t.name;
      $("awTemplateName").scrollIntoView({behavior:"smooth",block:"center"});
    }
    const copy = event.target.closest("[data-aw-template-copy]");
    if (copy) {
      const t=templates.find(x=>x.id===copy.dataset.awTemplateCopy); if(!t)return;
      try { await request("duplicate_template",{templateId:t.id,expectedVersion:Number(t.version||1)}); await refreshAll(); status("方案已复制"); }
      catch(e) { status("复制失败："+e.message,true); }
    }
    const preview = event.target.closest("[data-aw-template-preview]");
    if (preview) {
      try {
        const result=await request("preview_template",{templateId:preview.dataset.awTemplatePreview,expectedVersion:Number(preview.dataset.version||1)});
        $("awTemplatePreview").textContent=JSON.stringify(result.preview,null,2);
        status(result.readyToApply?"方案快照有效，所有能力均可用。预览不会发放觉醒。":"方案已预览，但含停用/缺失能力或方案已停用，不能应用。预览不会发放觉醒。",!result.readyToApply);
      } catch(e) { status("预览失败："+e.message,true); }
    }
    const exportButton = event.target.closest("[data-aw-template-export]");
    if (exportButton) {
      try {
        const result=await request("export_template",{templateId:exportButton.dataset.awTemplateExport});
        downloadJson("Acho-觉醒方案-"+(templates.find(x=>x.id===exportButton.dataset.awTemplateExport)?.name||"模板"),result.export);
        status("方案已导出");
      } catch(e) { status("导出失败："+e.message,true); }
    }
    const activate = event.target.closest("[data-aw-template-activate]");
    if (activate) {
      try { await request("set_template_active",{templateId:activate.dataset.awTemplateActivate,expectedVersion:Number(activate.dataset.version||1),active:true}); await refreshAll(); status("方案已恢复"); }
      catch(e) { status("恢复方案失败："+e.message,true); }
    }
    const revoke = event.target.closest("[data-aw-revoke]");
    if (revoke) {
      const grant = grants.find(x => x.id === revoke.dataset.awRevoke);
      if (!grant || !confirm("确定撤销 "+grant.player_seat_snapshot+"号玩家的「"+(grant.ability_snapshot?.name || "觉醒能力")+"」？撤销后剩余次数归零，历史记录会保留。")) return;
      try {
        await request("revoke_awakening",{awakeningId:grant.id,reason:"主持人手动撤销"});
        await refreshAll();
        status("觉醒已撤销，历史记录已保留。");
      } catch(e) { status("撤销失败："+e.message,true); }
    }
    const settleUse=event.target.closest("[data-aw-use-settle]");
    if(settleUse){
      const requestId=settleUse.dataset.awUseSettle;
      if(useRequestActionBusy.has(requestId))return;
      const selectedRequest=useRequests.find(x=>x.id===requestId);
      const abilityName=selectedRequest?.ability_snapshot?.name||"觉醒能力";
      if(!confirm("请确认你已按规则手动处理「"+abilityName+"」的效果。确认后系统会将申请标记为已结算，并扣除一次使用次数。此操作不可重复扣次。"))return;
      useRequestActionBusy.add(requestId);renderUseRequests();
      try{
        const result=await request("settle_use_request",{requestRecordId:requestId,note:"主持人确认手动效果已处理"});
        await refreshUseRequests();await refreshAll();
        status(result.duplicateSettlement?"该申请此前已结算，已同步最新状态，未重复扣次。":"觉醒申请已结算，使用次数已更新。");
      }catch(e){
        await refreshUseRequests();
        status("结算结果未确认，已重新读取申请状态："+e.message,true);
      }finally{useRequestActionBusy.delete(requestId);renderUseRequests();}
    }
    const approveUse=event.target.closest("[data-aw-use-approve]");
    const rejectUse=event.target.closest("[data-aw-use-reject]");
    if(approveUse||rejectUse){
      const button=approveUse||rejectUse, decision=approveUse?"approve":"reject";
      const requestId=button.dataset.awUseApprove||button.dataset.awUseReject;
      if(useRequestActionBusy.has(requestId))return;
      const note=decision==="reject"?"主持人驳回申请":"主持人批准申请，等待后续效果结算";
      const selectedRequest=useRequests.find(x=>x.id===requestId);
      if(!selectedRequest||selectedRequest.status!=="pending"){await refreshUseRequests();status("申请状态已变化，已重新同步列表。",true);return;}
      const capability=selectedRequest?.effectCapability||{registered:false};
      if(decision==="reject"&&!confirm("确定驳回这项自定义觉醒申请？不会扣除使用次数。"))return;
      if(decision==="approve"&&!capability.registered&&!confirm("该觉醒效果尚未注册执行器。批准只代表主持认可申请进入后续处理，不会执行效果，也不会扣除次数。仍要批准吗？"))return;
      useRequestActionBusy.add(requestId);renderUseRequests();
      try{
        const result=await request("decide_use_request",{requestRecordId:requestId,decision,note});
        await refreshUseRequests();
        status(result.duplicateDecision?"该申请此前已完成裁定，已同步最新状态。":(decision==="approve"?"申请已批准，但尚未执行效果或扣除次数。":"申请已驳回，未扣除使用次数。"));
      }catch(e){
        await refreshUseRequests();
        status("裁定结果未确认，已重新读取申请状态："+e.message,true);
      }finally{useRequestActionBusy.delete(requestId);renderUseRequests();}
    }
    const del = event.target.closest("[data-aw-template-delete]");
    if (del) {
      if(!confirm("确定删除这套方案？系统会保留历史记录，只将方案停用。"))return;
      try { await request("delete_template",{templateId:del.dataset.awTemplateDelete,expectedVersion:Number(del.dataset.version||1)}); await refreshAll(); status("方案已删除（历史保留）"); }
      catch(e) { status("删除失败："+e.message,true); }
    }
  });
  $("awGrantAbility")?.addEventListener("change",()=>{
    const ability=abilities.find(a=>a.id===$("awGrantAbility").value);
    if(!ability)return;
    $("awGrantVisibility").value=ability.default_visibility||"private";
    $("awGrantUses").value="";
    $("awGrantStacking").value=ability.stacking_policy&&ability.stacking_policy!=="host_decides"?ability.stacking_policy:"independent";
  });
  let pendingAwakeningGrant=null;
  $("awGrantButton")?.addEventListener("click",async()=>{
    const playerId=$("awGrantPlayer").value,abilityId=$("awGrantAbility").value;
    if(!currentMatch?.id||!playerId||!abilityId){status("请先开始游戏，并选择玩家与能力。",true);return;}
    const rawUses=$("awGrantUses").value.trim();
    const requestPayload={
      matchId:currentMatch.id,playerId,abilityId,
      visibility:$("awGrantVisibility").value,
      presentationMode:$("awGrantPresentation").value,
      stackingDecision:$("awGrantStacking").value,
      ...(rawUses?{uses:Number(rawUses)}:{})
    };
    const fingerprint=JSON.stringify(requestPayload);
    if(!pendingAwakeningGrant||pendingAwakeningGrant.fingerprint!==fingerprint){
      pendingAwakeningGrant={fingerprint,requestId:crypto.randomUUID()};
    }
    const payload={...requestPayload,grantRequestId:pendingAwakeningGrant.requestId};
    const button=$("awGrantButton");if(button.disabled)return;button.disabled=true;
    try{
      const result=await request("grant_awakening",payload);
      pendingAwakeningGrant=null;
      await refreshAll();
      status("觉醒已发放给指定玩家。"+(result.replacedCount?"已替换 "+result.replacedCount+" 个旧实例。":""));
    }catch(e){status("发放失败："+e.message+"。若服务器已收到请求，再次重试会沿用同一请求编号。",true);}
    finally{button.disabled=false;renderGrantPanel();}
  });
  $("awNewAbility")?.addEventListener("click",resetAbilityForm);
  $("awAbilityCancel")?.addEventListener("click",()=>$("awAbilityEditor").classList.add("hidden"));
  $("awAbilitySave")?.addEventListener("click",saveAbility);
  $("awRefresh")?.addEventListener("click",refreshAll);
  const grantRefreshTimer = setInterval(refreshGrantRecords, 8000);
  const useRequestRefreshTimer = setInterval(refreshUseRequests, 8000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !$("hostPageAwakening")?.classList.contains("hidden")) { refreshGrantRecords(); refreshUseRequests(); }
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
  $("awTemplateSave")?.addEventListener("click",saveTemplate);
  $("awTemplateReset")?.addEventListener("click",()=>{
    editingTemplateId=null;editingTemplateVersion=null;$("awTemplateName").value="";$("awTemplateDescription").value="";
    $("awTemplateEditorTitle").textContent="创建方案模板";renderTemplateAbilityChoices(new Set());
  });
  $("awImportButton")?.addEventListener("click",()=>$("awImportFile")?.click());
  $("awImportFile")?.addEventListener("change",async e=>{
    const file=e.target.files?.[0]; if(!file)return;
    try {
      const pack=JSON.parse(await file.text());
      await request("import_template",{import:pack});
      await refreshAll();status("方案导入成功");
    } catch(err) { status("导入失败："+err.message,true); }
    finally { e.target.value=""; }
  });
})();