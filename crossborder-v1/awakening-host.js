(function(){
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const roleNames = {villager:"平民",wolf:"狼人",witch:"掌药者",hunter:"猎人",seer:"预言家"};
  const categoryNames = {information:"信息",attack:"攻击",defense:"防御",support:"辅助",control:"控制",special:"特殊"};
  let abilities = [], templates = [], editingAbilityId = null, editingAbilityActive = true, editingTemplateId = null;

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
      '<article class="phase-controls" style="margin:10px 0"><div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><strong>'+esc(t.name)+'</strong><span class="muted">'+(t.is_active ? "启用中" : "已停用")+' · '+((t.items || []).length)+' 项能力</span></div><p class="muted">'+esc(t.description || "暂无说明")+'</p><div class="grid"><button type="button" class="alt" data-aw-template-preview="'+esc(t.id)+'">预览</button><button type="button" class="alt" data-aw-template-edit="'+esc(t.id)+'">编辑</button><button type="button" class="alt" data-aw-template-copy="'+esc(t.id)+'">复制</button><button type="button" class="alt" data-aw-template-export="'+esc(t.id)+'">导出</button>'+(t.is_active?'<button type="button" class="alt" data-aw-template-delete="'+esc(t.id)+'">删除</button>':'<button type="button" class="alt" data-aw-template-activate="'+esc(t.id)+'">恢复</button>')+'</div></article>'
    ).join("") : '<p class="muted">还没有方案模板。选择能力后可以保存成一套方案。</p>';
  }
  async function refreshAll() {
    status("正在读取觉醒能力与方案…");
    try {
      const [a,t] = await Promise.all([request("list_abilities",{includeInactive:true}),request("list_templates")]);
      abilities = a.abilities || [];
      templates = t.templates || [];
      renderAbilities();
      renderTemplates();
      renderTemplateAbilityChoices(new Set());
      status("已同步："+abilities.length+" 项能力，"+templates.length+" 套方案");
      ready = true;
    } catch (e) { status("读取失败："+e.message,true); }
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
      await request("save_ability",{ability, ...(editingAbilityId ? {abilityId:editingAbilityId} : {})});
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
        ...(editingTemplateId ? {templateId:editingTemplateId} : {})
      });
      editingTemplateId = null;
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
      if (isAwakening) refreshAll();
    }
    const edit = event.target.closest("[data-aw-edit]");
    if (edit) { const a=abilities.find(x=>x.id===edit.dataset.awEdit); if(a) editAbility(a); }
    const toggle = event.target.closest("[data-aw-toggle]");
    if (toggle) {
      try { await request("set_ability_active",{abilityId:toggle.dataset.awToggle,active:toggle.dataset.active==="true"}); await refreshAll(); }
      catch(e) { status("更新能力状态失败："+e.message,true); }
    }
    const tEdit = event.target.closest("[data-aw-template-edit]");
    if (tEdit) {
      const t=templates.find(x=>x.id===tEdit.dataset.awTemplateEdit); if(!t)return;
      editingTemplateId=t.id; $("awTemplateName").value=t.name; $("awTemplateDescription").value=t.description||"";
      renderTemplateAbilityChoices(new Set((t.items||[]).map(x=>x.ability_id)));
      $("awTemplateEditorTitle").textContent="编辑方案："+t.name;
      $("awTemplateName").scrollIntoView({behavior:"smooth",block:"center"});
    }
    const copy = event.target.closest("[data-aw-template-copy]");
    if (copy) {
      const t=templates.find(x=>x.id===copy.dataset.awTemplateCopy); if(!t)return;
      try { await request("duplicate_template",{templateId:t.id}); await refreshAll(); status("方案已复制"); }
      catch(e) { status("复制失败："+e.message,true); }
    }
    const preview = event.target.closest("[data-aw-template-preview]");
    if (preview) {
      try {
        const result=await request("preview_template",{templateId:preview.dataset.awTemplatePreview});
        $("awTemplatePreview").textContent=JSON.stringify(result.preview,null,2);
        status("已生成方案预览，没有发放能力。");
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
      try { await request("set_template_active",{templateId:activate.dataset.awTemplateActivate,active:true}); await refreshAll(); status("方案已恢复"); }
      catch(e) { status("恢复方案失败："+e.message,true); }
    }
    const del = event.target.closest("[data-aw-template-delete]");
    if (del) {
      if(!confirm("确定删除这套方案？系统会保留历史记录，只将方案停用。"))return;
      try { await request("delete_template",{templateId:del.dataset.awTemplateDelete}); await refreshAll(); status("方案已删除（历史保留）"); }
      catch(e) { status("删除失败："+e.message,true); }
    }
  });
  $("awNewAbility")?.addEventListener("click",resetAbilityForm);
  $("awAbilityCancel")?.addEventListener("click",()=>$("awAbilityEditor").classList.add("hidden"));
  $("awAbilitySave")?.addEventListener("click",saveAbility);
  $("awRefresh")?.addEventListener("click",refreshAll);
  $("awTemplateSave")?.addEventListener("click",saveTemplate);
  $("awTemplateReset")?.addEventListener("click",()=>{
    editingTemplateId=null;$("awTemplateName").value="";$("awTemplateDescription").value="";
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