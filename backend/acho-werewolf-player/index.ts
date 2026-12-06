import { createClient } from "npm:@supabase/supabase-js@2";
import { submitOpeningChoice, skipOpeningChoice, publicOpeningOperation } from "./opening-operations-runtime.js";
import { isSilencedForNight } from "./awakening-runtime.js";
import { resolveFlameRebirthElimination, recordFragranceRebirthElimination } from "../acho-werewolf-host/runtime.js";
import { resolveHunterSkillSources } from "../acho-werewolf-day/hunter-skill-runtime.js";
import { isWolfFactionMember, getFactionAlignment } from "../acho-werewolf-effects/faction-runtime.js";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
const out=(b:unknown,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
const hash=async(s:string)=>{const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join("")};
const eq=(a:string,b:string)=>a.length===b.length&&[...a].reduce((n,c,i)=>n|(c.charCodeAt(0)^b.charCodeAt(i)),0)===0;
const alive=(p:any)=>p?.alive!==false;
const NAMES:Record<string,string>={villager:"平民",wolf:"夜枭",witch:"掌药者",hunter:"游侠",seer:"言灵师"};
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return out({error:"method_not_allowed"},405);
 try{
  const b=await req.json(),code=String(b.roomCode||"").trim(),token=String(b.playerToken||"");
  if(!/^\d{6}$/.test(code)||!token)return out({error:"invalid_input"},400);
  const {data:r,error:re}=await db.from("ww_rooms").select("*").eq("room_code",code).maybeSingle();
  if(re)throw re;if(!r||(r.status!=="in_game"&&new Date(r.expires_at).getTime()<=Date.now()))return out({error:"room_not_found_or_expired"},404);
  if(r.status==="waiting"){
   const {error:touchError}=await db.from("ww_rooms").update({expires_at:new Date(Date.now()+24*60*60*1000).toISOString(),updated_at:new Date().toISOString()}).eq("id",r.id);
   if(touchError)throw touchError;
  }
  const {data:dbps,error:pe}=await db.from("ww_players").select("id,seat,display_name,role,is_alive,is_online,private_state,token_hash").eq("room_id",r.id);
  if(pe)throw pe;
  const th=await hash(token),actorRow=(dbps||[]).find((p:any)=>eq(p.token_hash,th));
  if(!actorRow)return out({error:"invalid_player_token"},403);
  const action=String(b.action||"");
  // Avatar is a profile setting, not a game action: allow it while paused or after elimination.
  if(action==="update_avatar"){
   const avatar=String(b.avatar||"");
   if(avatar && (!/^data:image\/(jpeg|png|webp);base64,/.test(avatar)||avatar.length>140000))return out({error:"invalid_avatar"},400);
   if(avatar.length>140000)return out({error:"invalid_avatar"},400);
   // Keep avatar updates self-contained: this project may not have the optional
   // ww_update_player_avatar RPC installed. Guard the write with the player's
   // current credential so a stale browser cannot overwrite a replacement session.
   const nextPrivateState={...(actorRow.private_state||{}),avatar:avatar||null};
   const {data:updated,error:ue}=await db.from("ww_players")
    .update({private_state:nextPrivateState,updated_at:new Date().toISOString()})
    .eq("id",actorRow.id).eq("room_id",r.id).eq("token_hash",actorRow.token_hash)
    .select("id").maybeSingle();
   if(ue)throw ue;
   if(!updated)return out({error:"player_session_changed_retry"},409);
   // Read back the committed profile after the atomic credential-guarded write.
   const [{data:currentPlayer,error:currentPlayerError},{data:currentRoom,error:currentRoomError}]=await Promise.all([
    db.from("ww_players").select("id,seat,display_name,is_alive,private_state,token_hash").eq("id",actorRow.id).eq("room_id",r.id).eq("token_hash",actorRow.token_hash).maybeSingle(),
    db.from("ww_rooms").select("version").eq("id",r.id).maybeSingle()
   ]);
   if(currentPlayerError)throw currentPlayerError;
   if(currentRoomError)throw currentRoomError;
   if(!currentPlayer)return out({error:"invalid_player_token"},403);
   return out({ok:true,avatarUpdated:true,version:currentRoom?.version??null,me:{id:currentPlayer.id,seat:currentPlayer.seat,name:currentPlayer.display_name,alive:currentPlayer.is_alive,avatar:currentPlayer.private_state?.avatar||null}});
  }
  const e=structuredClone(r.engine_state||{}),players=Array.isArray(e.players)?e.players:[],actor=players.find((p:any)=>p.id===actorRow.id);
  if(actor){actor.privateState=actor.privateState||actorRow.private_state||{};actor.faction=actor.faction||actor.privateState?.faction||(actor.role==="wolf"?"wolf":actor.role?"good":null);}
  if(!actor)return out({error:"player_state_missing"},409);
  const actorIsWolf=isWolfFactionMember(actor);
  const playerActionScope:Record<string,string|string[]>={wolf_vote:"night_actions",seer_check:"night_actions",witch_save:"night_actions",witch_poison:"night_actions",wolf_turn_timeout:"night_actions",role_turn_timeout:"night_actions",role_intro_timeout:"night_actions"};
  const arbitrationScopesRaw=playerActionScope[action];
  const arbitrationScopes=Array.isArray(arbitrationScopesRaw)?arbitrationScopesRaw:(arbitrationScopesRaw?[arbitrationScopesRaw]:[]);
  if(arbitrationScopes.length){
   const {data:pendingArbitration,error:arbitrationReadError}=await db.from("ww_host_arbitrations").select("event_number").eq("room_id",r.id).in("status",["pending","confirmed"]).overlaps("affected_scopes",arbitrationScopes).order("created_at",{ascending:true}).limit(1).maybeSingle();
   if(arbitrationReadError)throw arbitrationReadError;
   if(pendingArbitration)return out({error:"arbitration_pending",message:"当前事件等待主持人裁定",eventNumber:pendingArbitration.event_number},409);
  }

  if(action==="get_opening_operations"){
   const opening=e.openingOperations;
   const draw=e.randomCardDraw||null;
   const now=Date.now();
   const randomCardReveal=draw&&String(draw.playerId)===String(actor.id)&&draw.granted===true&&now<Number(draw.revealUntil||0)?{cardName:draw.cardName,revealUntil:draw.revealUntil,serverNow:now}:null;
   const canShowResults=r.status==="waiting"&&opening?.status==="resolved";
   if(r.status!=="waiting"||!opening||(!["collecting","awaiting_host_decision"].includes(opening.status)&&!canShowResults&&!randomCardReveal))return out({ok:true,active:false,tasks:[]});
   const tasks=(opening.tasks||[]).filter((task:any)=>String(task.playerId)===String(actor.id)).map((task:any)=>publicOpeningOperation(task,players));
   const decision=opening.hostDecisionRequired&&String(opening.hostDecisionRequired.playerId)===String(actor.id)?{taskId:String(opening.hostDecisionRequired.taskId||""),kind:String(opening.hostDecisionRequired.kind||""),reason:String(opening.hostDecisionRequired.reason||"host_decision_required")}:null;
   return out({ok:true,active:true,status:opening.status,resultsOnly:canShowResults,hostDecisionRequired:decision,startedAt:opening.startedAt,deadline:opening.deadline,serverNow:now,role:actor.role,roleName:NAMES[actor.role]||actor.role,tasks,randomCardReveal});
  }

  if(action==="submit_opening_operation"||action==="skip_opening_operation"){
   const opening=e.openingOperations;
   if(r.status!=="waiting"||!opening||opening.status!=="collecting")return out({error:"opening_operations_not_collecting"},409);
   try{
    e.openingOperations=action==="submit_opening_operation"
      ?submitOpeningChoice(opening,actor.id,String(b.operationId||""),b.choice,Date.now())
      :skipOpeningChoice(opening,actor.id,String(b.operationId||""),Date.now());
   }catch(error:any){return out({error:error?.message||"opening_operation_update_failed"},409);}
   const events=[
    {audience:"host",event_type:"opening_operation_updated",payload:{playerId:actor.id,seat:actor.seat,operationId:String(b.operationId||""),action}},
    {audience:"player_private",recipient_player_id:actor.id,event_type:"opening_operation_updated",payload:{operationId:String(b.operationId||""),action}},
   ];
   const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{
    p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,
    p_public_state:r.public_state||{},p_host_state:r.host_state||{},
    p_status:r.status,p_phase:r.phase,p_player_updates:[],p_events:events,
   });
   if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
   const ownTasks=(e.openingOperations.tasks||[]).filter((task:any)=>String(task.playerId)===String(actor.id)).map((task:any)=>publicOpeningOperation(task,players));
   return out({ok:true,version:v,tasks:ownTasks,deadline:e.openingOperations.deadline});
  }

  if(action==="get_fixed_awakening"){
   if(r.status!=="in_game"&&r.status!=="ended")return out({ok:true,awakening:null});
   const entry=e.fixedAwakeningRuntime?.byPlayer?.[String(actor.id)]||null;
   if(!entry)return out({ok:true,awakening:null});
   // Guardian's one-time use is tracked by its relationship, not entry.used.
   // Reflect consumed/invalidated relationships in the player's live status.
   const guardianRelation=entry.awakeningId==="awakening_05"
    ?(e.guardianRelations||[]).find((relation:any)=>String(relation.guardianId)===String(actor.id))
    :null;
   const guardianConsumed=guardianRelation?.status==="consumed"||guardianRelation?.used===true;
   const guardianInvalidated=guardianRelation?.status==="invalidated";
   const used=entry.used===true||guardianConsumed;
   const disabled=entry.disabled===true||guardianInvalidated;
   const disabledReason=entry.disabledReason||guardianRelation?.invalidReason||null;
   const ownState=entry.state&&typeof entry.state==="object"?entry.state:{};
   const copied=e.fixedAwakeningRuntime?.copiedProfessionSkills?.[String(actor.id)]||null;
   const mirrorResult=e.fixedAwakeningRuntime?.mirrorCopyResults?.[String(actor.id)]||null;
   const silence=e.fixedAwakeningRuntime?.silence||{};
   const silenceTarget=String(silence.currentTargetPlayerId||"");
   const silenceTargetPlayer=silenceTarget?(players||[]).find((p:any)=>String(p.id)===silenceTarget):null;
   let detail="";
   switch(String(entry.awakeningId||"")){
    case "awakening_01":{
     const request=ownState.actionRequest;
     if(used&&ownState.snipeStatus==="settled")detail="本局主动攻击已结算";
     else if(ownState.snipeNeedsReselection===true)detail="原目标已出局，请重新选择目标";
      else if(ownState.snipeTargetPlayerId)detail="已锁定目标，等待统一结算";
     else if(request?.status==="pending")detail="行动已提交，等待主持人结算";
     else if(request?.status==="resolved")detail="行动已结算："+String(request.result||"已完成");
     else if(request?.status==="rejected")detail="行动未通过："+String(request.reason||"主持人已处理");
     else if(entry.branch==="言灵师"||entry.branch==="游侠")detail="对应分支已就绪";
     break;
    }
    case "awakening_02":
     if(copied?.skill)detail="已复制职业技能："+String(copied.skill.skillId||copied.skill.role||"已获得");
     else if(mirrorResult?.success===false)detail="目标没有可复制的职业技能，本次机会已消耗";
     else if(used)detail="已完成选择";
     else detail="等待开局选择复制目标";
     break;
    case "awakening_03":
     detail=ownState.grantConfirmed===true?"效果卡已确认发放："+String(ownState.grantedCardId||"已发放"):"grantPending" in ownState&&ownState.grantPending?"效果卡发放处理中":used?"已发动":"等待选择效果卡";
     break;
    case "awakening_04":
     if(ownState.extraRoundActive===true)detail="额外存活回合进行中（第 "+String(ownState.finalRound??"?")+" 轮结束后结算）";
     else if(ownState.completed===true||ownState.eliminatedDuringExtraRound===true)detail="额外存活回合已结束";
     else if(ownState.expiredAtGameEnd===true)detail="游戏结束，额外存活状态已终止";
     else if(used)detail="已触发，等待额外回合结算";
     else detail="尚未触发";
     break;
    case "awakening_05":
     detail=guardianInvalidated?"守护关系已失效":guardianConsumed?"本局守护次数已消耗":guardianRelation?.status==="active"?"已守护目标，等待拦截结算":"等待建立守护关系";
     break;
    case "awakening_06":{
     const round=Number(silence.currentRound||0);
     const targetSeat=silenceTargetPlayer?.seat;
     detail=ownState.preGameActivated===true?(round>0?"已启用 · 第 "+round+" 轮沉默目标："+(targetSeat?String(targetSeat)+"号玩家":"已记录"):"已启用 · 等待本轮目标选择"):"尚未启用";
     break;
    }
   }
   const snipeTargetId=String(ownState.snipeTargetPlayerId||"");
   const snipeTarget= snipeTargetId?(players||[]).find((p:any)=>String(p.id)===snipeTargetId):null;
   return out({ok:true,activeRole:e.activeRole||null,awakening:{awakeningId:entry.awakeningId,name:entry.name,status:entry.status,branch:entry.branch,used,disabled,disabledReason,detail,snipe:{targetSeat:snipeTarget?.seat??null,targetPlayerId:snipeTargetId||null,needsReselection:ownState.snipeNeedsReselection===true,submitted:ownState.snipeSubmitted===true,status:ownState.snipeStatus||null}}});
  }
  if(action==="submit_fragrance_snipe"){
   if(r.status!=="in_game"||r.phase!=="night"||e.activeRole!=="hunter")return out({error:"snipe_phase_not_available"},409);
   if(!alive(actor)||actor.is_alive===false||actorRow.is_alive===false)return out({error:"player_eliminated"},403);
   if(e.paused)return out({error:"game_paused"},409);
   if(!e.roleTurnDeadline||Date.now()>Number(e.roleTurnDeadline))return out({error:"role_turn_expired"},409);
   const entry=e.fixedAwakeningRuntime?.byPlayer?.[String(actor.id)];
   if(entry?.awakeningId!=="awakening_01"||entry.branch!=="游侠"||entry.disabled===true)return out({error:"fragrance_ranger_branch_not_active"},403);
   if(entry.used===true||entry.state?.snipeStatus==="settled")return out({error:"fragrance_already_used"},409);
   const targetSeat=Number(b.targetSeat);
   if(!Number.isSafeInteger(targetSeat)||targetSeat<1)return out({error:"invalid_snipe_target"},400);
   const target=players.find((p:any)=>alive(p)&&p.is_alive!==false&&Number(p.seat)===targetSeat&&String(p.id)!==String(actor.id));
   if(!target)return out({error:"snipe_target_not_alive"},400);
   entry.used=true;
   entry.state={...(entry.state||{}),snipeTargetPlayerId:null,snipeSubmitted:false,snipeNeedsReselection:false,snipeStatus:"settled",settledTargetPlayerId:String(target.id),settledAt:new Date().toISOString()};
   actor.alive=false;actor.lastWords=null;
   // The active attack eliminates its Ranger holder; it does not trigger that
   // holder's separate passive retaliation. Only an eligible eliminated target
   // is queued for a Hunter action below.
   e.pendingHunters=Array.isArray(e.pendingHunters)?e.pendingHunters:[];
   const targetRebirth=e.fixedAwakeningRuntime
    ?resolveFlameRebirthElimination(e.fixedAwakeningRuntime,String(target.id),Number(e.round||1))
    :{runtime:e.fixedAwakeningRuntime,survives:false,outcome:"eliminated"};
   if(e.fixedAwakeningRuntime)e.fixedAwakeningRuntime=targetRebirth.runtime;
   if(targetRebirth.survives){
    e.publicEvents=[...(e.publicEvents||[]),"寻香魅影游侠主动攻击，游侠出局；目标触发烈焰重生，获得额外一整轮"].slice(-30);
    e.eliminationInterceptions=Array.isArray(e.eliminationInterceptions)?e.eliminationInterceptions:[];
    e.eliminationInterceptions.push({text:"烈焰重生触发，获得额外一整轮",seat:target.seat,name:target.name,playerId:target.id,round:Number(e.round||1),outcome:targetRebirth.outcome});
   }else{
    target.alive=false;target.lastWords=null;
    if(e.fixedAwakeningRuntime)e.fixedAwakeningRuntime=recordFragranceRebirthElimination(e.fixedAwakeningRuntime,String(target.id),Number(e.round||1));
    e.publicEvents=[...(e.publicEvents||[]),"寻香魅影游侠主动攻击，双方出局"].slice(-30);
    e.pendingHunters=Array.isArray(e.pendingHunters)?e.pendingHunters:[];
    const targetHunterSkill=resolveHunterSkillSources(e,target);
    if(targetHunterSkill.hasAnyHunterSkill&&!e.pendingHunters.includes(target.seat))e.pendingHunters.push(target.seat);
   }
   // The Ranger is the final night role. Complete this role immediately so
   // the normal night resolver can continue with the ordinary settlement flow.
   e.nightComplete=true;e.activeRole=null;e.pendingRole=null;e.roleTurnDeadline=null;e.nightStep=Math.max(Number(e.nightStep??-1),Number(e.nightQueue?.length||1)-1);
   const hostPlayers=players.map((p:any)=>({...p,roleName:NAMES[p.role]}));
   const hs={...(r.host_state||{}),players:hostPlayers,activeRole:null,nightComplete:true,nightStep:e.nightStep};
   const publicState={...(r.public_state||{}),players:players.map((p:any)=>({id:p.id,seat:p.seat,name:p.name,alive:alive(p)&&p.is_alive!==false,online:p.online})),events:[...(r.public_state?.events||[]),targetRebirth.survives?"寻香魅影游侠主动攻击，游侠出局；目标触发烈焰重生，获得额外一整轮":"寻香魅影游侠主动攻击，双方出局"].slice(-30)};
   const events=[
    {audience:"host",event_type:"fragrance_snipe_resolved",payload:{playerId:actor.id,seat:actor.seat,targetPlayerId:target.id,targetSeat:target.seat,eliminatedPlayerIds:targetRebirth.survives?[actor.id]:[actor.id,target.id],targetSurvivedByFlameRebirth:targetRebirth.survives,pendingHunterSeat:e.pendingHunters?.[0]||null}},
    {audience:"screen",event_type:"fragrance_snipe_resolved",payload:{seat:actor.seat,targetSeat:target.seat}},
    {audience:"player_private",recipient_player_id:actor.id,event_type:"fragrance_snipe_resolved",payload:{targetSeat:target.seat,status:"settled"}},
   ];
   const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:targetRebirth.survives?[{player_id:actor.id,is_alive:false}]:[{player_id:actor.id,is_alive:false},{player_id:target.id,is_alive:false}],p_events:events});
   if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
   return out({ok:true,settled:true,action,version:v,target:{id:target.id,seat:target.seat,survivedByFlameRebirth:targetRebirth.survives},eliminatedPlayerIds:targetRebirth.survives?[actor.id]:[actor.id,target.id],pendingHunterSeat:e.pendingHunters?.[0]||null});
  }
  if(!alive(actor))return out({error:"player_eliminated"},403);
  if(e.paused)return out({error:"game_paused"},409);
  if(action==="role_intro_timeout"){
   const introCopiedId=e.fixedAwakeningRuntime?.copiedProfessionSkills?.[String(actor.id)]?.skill?.skillId;
   const introCopiedRole=introCopiedId==="seer_check"?"seer":introCopiedId==="witch_potions"?"witch":null;
   const introStolen=e.effectCardRuntime?.stolenProfessionSkills?.[String(actor.id)];
   const introStolenId=introStolen?.skill?.skillId;
   const introStolenRole=introStolen?.status==="active"&&introStolen?.used!==true?(introStolenId==="seer_check"?"seer":introStolenId==="witch_potions"?"witch":null):null;
   if(actor.role!==e.pendingRole&&introCopiedRole!==e.pendingRole&&introStolenRole!==e.pendingRole)return out({error:"role_intro_not_for_player"},403);
   if(r.status!=="in_game"||r.phase!=="night"||!e.pendingRole||!e.roleIntroDeadline)return out({error:"role_intro_not_active"},409);
   if(Date.now()<Number(e.roleIntroDeadline))return out({error:"role_intro_not_expired"},409);
   const role=e.pendingRole;e.activeRole=role;e.pendingRole=null;e.roleIntroDeadline=null;
   e.wolfTurnDeadline=role==="wolf"?Date.now()+20000:null;
   e.roleTurnDeadline=(role==="seer"||role==="witch")?Date.now()+10000:role==="hunter"?Date.now()+20000:null;
   const hs=structuredClone(r.host_state||{}),hostPlayers=(e.players||[]).map((p:any)=>({...p,roleName:NAMES[p.role]}));hs.players=hostPlayers;hs.activeRole=role;hs.nightStep=e.nightStep;hs.nightComplete=false;
   const events=[{audience:"host",event_type:"night_role_activated",payload:{role,roleName:NAMES[role],step:e.nightStep,automatic:true}}];
   const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:[],p_events:events});
   if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
   return out({ok:true,activated:true,activeRole:role,version:v});
  }
  if(action==="wolf_turn_timeout"||action==="role_turn_timeout"){
   if(action==="wolf_turn_timeout"&&!actorIsWolf)return out({error:"not_allowed"},403);
   const timeoutCopiedId=e.fixedAwakeningRuntime?.copiedProfessionSkills?.[String(actor.id)]?.skill?.skillId;
   const timeoutCopiedRole=timeoutCopiedId==="seer_check"?"seer":timeoutCopiedId==="witch_potions"?"witch":null;
   const timeoutStolen=e.effectCardRuntime?.stolenProfessionSkills?.[String(actor.id)];
   const timeoutStolenId=timeoutStolen?.skill?.skillId;
   const timeoutStolenRole=timeoutStolen?.status==="active"&&timeoutStolen?.used!==true?(timeoutStolenId==="seer_check"?"seer":timeoutStolenId==="witch_potions"?"witch":null):null;
   const expectedRole=action==="wolf_turn_timeout"?"wolf":(actor.role===e.activeRole?actor.role:(timeoutCopiedRole===e.activeRole?timeoutCopiedRole:(timeoutStolenRole===e.activeRole?timeoutStolenRole:null)));
   const deadline=action==="wolf_turn_timeout"?e.wolfTurnDeadline:e.roleTurnDeadline;
   if(r.status!=="in_game"||r.phase!=="night"||!["wolf","seer","witch","hunter"].includes(expectedRole)||actor.role!==actorRow.role)return out({error:"not_allowed"},403);
   if(e.activeRole!==expectedRole||!deadline)return out({error:"role_turn_not_active"},409);
   if(e.nightMode==="manual")return out({error:"manual_night_mode"},409);
   if(Date.now()<Number(deadline))return out({error:"role_turn_not_expired"},409);
   if(action==="wolf_turn_timeout"&&!e.wolfRunoff){
    const wolves=players.filter((p:any)=>alive(p)&&isWolfFactionMember(p));
    const votes=(e.actions||[]).filter((a:any)=>a.type==="wolf_vote"&&wolves.some((p:any)=>p.id===a.playerId)&&players.some((p:any)=>p.id===a.targetPlayerId&&alive(p)));
    const counts:Record<string,number>={};for(const v of votes)counts[v.targetPlayerId]=(counts[v.targetPlayerId]||0)+1;
    const values=Object.values(counts),max=values.length?Math.max(...values):0,leaders=Object.keys(counts).filter(k=>counts[k]===max);
    if(max>0&&leaders.length>1){
     e.wolfRunoff=true;e.wolfRunoffCandidates=leaders;e.wolfRunoffDeadline=Date.now()+10000;e.wolfTurnDeadline=e.wolfRunoffDeadline;
     const summary={candidates:leaders.map(id=>{const p=players.find((x:any)=>x.id===id);return p?{seat:p.seat,name:p.name}:null}).filter(Boolean),seconds:10};
     const events=[...wolves.map((p:any)=>({audience:"player_private",recipient_player_id:p.id,event_type:"wolf_runoff_started",payload:summary})),{audience:"host",event_type:"wolf_runoff_started",payload:summary}];
     const hs=structuredClone(r.host_state||{}),hostPlayers=(e.players||[]).map((p:any)=>({...p,roleName:NAMES[p.role]}));hs.players=hostPlayers;hs.activeRole="wolf";hs.nightStep=e.nightStep;hs.nightComplete=false;
     const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:[],p_events:events});
     if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
     return out({ok:true,runoff:true,activeRole:"wolf",wolfRunoffDeadline:e.wolfRunoffDeadline,version:v});
    }
   }
   if(action==="wolf_turn_timeout"&&e.wolfRunoff)e.wolfVoteFinalType="wolf_runoff_vote";
   e.nightStep=Number(e.nightStep??-1)+1;
   if(e.nightStep>=e.nightQueue.length){e.activeRole=null;e.nightComplete=true;}else{e.activeRole=e.nightQueue[e.nightStep];}
   e.wolfRunoff=false;e.wolfRunoffCandidates=[];e.wolfRunoffDeadline=null;
   e.wolfTurnDeadline=e.activeRole==="wolf"?Date.now()+20000:null;e.roleTurnDeadline=(e.activeRole==="seer"||e.activeRole==="witch")?Date.now()+10000:e.activeRole==="hunter"?Date.now()+20000:null;
   const hs=structuredClone(r.host_state||{}),hostPlayers=(e.players||[]).map((p:any)=>({...p,roleName:NAMES[p.role]}));
   hs.players=hostPlayers;hs.activeRole=e.activeRole;hs.nightStep=e.nightStep;hs.nightComplete=e.nightComplete;
   const events=[{audience:"host",event_type:e.nightComplete?"night_roles_complete":"night_role_activated",payload:{role:e.activeRole,roleName:NAMES[e.activeRole]||null,step:e.nightStep,automatic:true}}];
   const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:[],p_events:events});
   if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
   return out({ok:true,automatic:true,activeRole:e.activeRole,nightComplete:e.nightComplete,version:v});
  }
  if(action==="wolf_chat_send"){
   if(r.status!=="in_game")return out({error:"wolf_chat_closed"},409);
   if(!actorIsWolf||actorRow.role!==actor.role)return out({error:"role_not_allowed"},403);
   const message=String(b.message||"").trim();if(!message||[...message].length>300)return out({error:"invalid_message"},400);
   const {data:inserted,error:insertError}=await db.from("ww_wolf_chat").insert({room_id:r.id,player_id:actor.id,seat:actor.seat,sender_name:actorRow.display_name,sender_type:"wolf",message}).select("id,seat,sender_name,sender_type,message,created_at").single();
   if(insertError)throw insertError;return out({ok:true,message:inserted});
  }
  if(r.status!=="in_game"||r.phase!=="night")return out({error:"not_night_phase"},409);
  const targetSeat=Number(b.targetSeat),target=players.find((p:any)=>alive(p)&&p.seat===targetSeat);
  const actions=Array.isArray(e.actions)?e.actions:[];
  const privateState=structuredClone(actorRow.private_state||{});
  const copiedProfession=e.fixedAwakeningRuntime?.copiedProfessionSkills?.[String(actor.id)]||null;
  const copiedSkillId=copiedProfession?.skill?.skillId||null;
  const copiedRole=copiedSkillId==="seer_check"?"seer":copiedSkillId==="witch_potions"?"witch":copiedSkillId==="hunter_shot"?"hunter":null;
  const stolenProfession=e.effectCardRuntime?.stolenProfessionSkills?.[String(actor.id)]||null;
  const stolenSkillId=stolenProfession?.skill?.skillId||null;
  const stolenRole=stolenSkillId==="seer_check"?"seer":stolenSkillId==="witch_potions"?"witch":stolenSkillId==="hunter_shot"?"hunter":null;
  const stolenProfessionActive=stolenProfession?.status==="active"&&stolenProfession?.used!==true;
  const nativeProfessionSkillState=e.professionSkillState?.[String(actor.id)]||{};
  const nativeProfessionSkillDisabled=nativeProfessionSkillState.nativeSkillDisabled===true;
  const nativeProfessionSkillFrozen=nativeProfessionSkillState.frozenUntilRoundEnd===true;
  const requiredRole=actionRole(action);
  const isStolenAction=stolenProfessionActive&&stolenRole===requiredRole&&actor.role!==requiredRole;
  const isCopiedAction=!isStolenAction&&!!copiedRole&&copiedRole===requiredRole&&actor.role!==requiredRole;
  const actingRole=action==="wolf_vote"&&actorIsWolf?"wolf":(actor.role===requiredRole?actor.role:(isStolenAction?stolenRole:(isCopiedAction?copiedRole:actor.role)));
  const isIndependentWitchAction=(isStolenAction&&stolenRole==="witch")||(isCopiedAction&&copiedRole==="witch");
  const isCopiedWitchAction=isIndependentWitchAction;
  const independentSkillRuntime=isStolenAction?stolenProfession:copiedProfession;
  const resourceUsed=isIndependentWitchAction?(independentSkillRuntime.resourceState?.used||{}):(privateState.used||{});
  const used={save:!!resourceUsed.save,poison:!!resourceUsed.poison};
  const events:any[]=[];
  const addPrivate=(type:string,payload:any)=>events.push({audience:"player_private",recipient_player_id:actor.id,event_type:type,payload});
  if(["seer_check","witch_save","witch_poison"].includes(action)&&isSilencedForNight(e.fixedAwakeningRuntime||{},actor.id,Number(e.round||1)))return out({error:"profession_skill_silenced",message:"你本夜不能使用职业技能，但觉醒技能不受影响。"},403);
  if(["seer_check","witch_save","witch_poison"].includes(action)&&actor.role===requiredRole&&nativeProfessionSkillDisabled&&!isCopiedAction)return out({error:"native_profession_skill_disabled",message:"你的原职业技能已因阵营变化失效。"},403);
  if(["seer_check","witch_save","witch_poison"].includes(action)&&actor.role===requiredRole&&nativeProfessionSkillFrozen&&!isCopiedAction)return out({error:"native_profession_skill_frozen",message:"你的原职业技能本轮已被冻结。"},403);
  if(actor.role!==requiredRole&&!isCopiedAction&&!isStolenAction&&!(action==="wolf_vote"&&actorIsWolf))return out({error:"role_not_allowed"},403);
  if(e.activeRole!==actingRole)return out({error:"not_your_action_turn"},409);
  if(actingRole==="seer"||actingRole==="witch"){if(!e.roleTurnDeadline||Date.now()>Number(e.roleTurnDeadline))return out({error:"role_turn_expired"},409);}
  const effectiveAction=action==="wolf_vote"&&e.wolfRunoff?"wolf_runoff_vote":action;
  const priorAction=actions.find((a:any)=>a.playerId===actor.id&&a.type===effectiveAction);
  if(priorAction&&action!=="wolf_vote")return out({error:"action_already_submitted"},409);
  if(action==="wolf_vote"){
   const deadline=e.wolfRunoff?e.wolfRunoffDeadline:e.wolfTurnDeadline;
   if(!deadline||Date.now()>Number(deadline))return out({error:"wolf_turn_expired"},409);
   if(!target)return out({error:"invalid_target"},400);
   if(e.wolfRunoff&&!(e.wolfRunoffCandidates||[]).includes(target.id))return out({error:"target_not_in_runoff"},400);
   if(isWolfFactionMember(target)&&target.id!==actor.id)return out({error:"cannot_attack_teammate"},400);
   if(target.id===actor.id&&(e.rules||{}).wolfSelfAttack===false)return out({error:"wolf_self_attack_disabled"},403);
   if(priorAction){priorAction.targetPlayerId=target.id;priorAction.createdAt=new Date().toISOString();}else{actions.push({type:effectiveAction,playerId:actor.id,targetPlayerId:target.id,createdAt:new Date().toISOString()});}
   // Persist the wolf's choice per night and ballot so history survives nightly action resets.
   e.wolfSelectionHistory=Array.isArray(e.wolfSelectionHistory)?e.wolfSelectionHistory:[];
   const ballot=effectiveAction==="wolf_runoff_vote"?"second":"first";
   const historyRow={round:Number(e.round||1),playerId:actor.id,playerSeat:actor.seat,playerName:actor.name,targetSeat:target.seat,targetName:target.name,ballot,updatedAt:new Date().toISOString()};
   e.wolfSelectionHistory=e.wolfSelectionHistory.filter((x:any)=>!(Number(x.round)===historyRow.round&&x.playerId===actor.id&&x.ballot===ballot));
   e.wolfSelectionHistory.push(historyRow);
   const wolves=players.filter((p:any)=>alive(p)&&isWolfFactionMember(p));
   const voteType=(e.wolfVoteFinalType||(e.wolfRunoff?"wolf_runoff_vote":"wolf_vote"));
   const votes=actions.filter((a:any)=>a.type===voteType&&wolves.some((p:any)=>p.id===a.playerId));
   const counts:Record<string,number>={};for(const v of votes)counts[v.targetPlayerId]=(counts[v.targetPlayerId]||0)+1;
   const max=Object.values(counts).length?Math.max(...Object.values(counts)):0;
   const leaders=Object.keys(counts).filter(k=>counts[k]===max);
   const tied=max>0&&leaders.length>1;
   const summary={submitted:votes.length,total:wolves.length,leader:!tied&&max?leaders[0]:null,tied,runoff:!!e.wolfRunoff};
   for(const p of wolves)events.push({audience:"player_private",recipient_player_id:p.id,event_type:"wolf_vote_progress",payload:summary});
   events.push({audience:"host",event_type:"player_action_submitted",payload:{seat:actor.seat,role:actor.role,action}});
  }else if(action==="seer_check"){
   if(!target||target.id===actor.id)return out({error:"invalid_target"},400);
   const result={targetPlayerId:target.id,seat:target.seat,name:target.name,alignment:getFactionAlignment(target),checkedAt:new Date().toISOString()};
   actor.privateResult=result;
   privateState.privateResult=result;
   addPrivate("seer_result",{...result,alignmentName:result.alignment==="wolf"?"夜枭":"好人"});
   actions.push({type:action,playerId:actor.id,targetPlayerId:target.id,createdAt:new Date().toISOString()});
   if(isStolenAction){stolenProfession.used=true;stolenProfession.status="consumed";stolenProfession.consumedAt=new Date().toISOString();}
   events.push({audience:"host",event_type:"player_action_submitted",payload:{seat:actor.seat,role:actor.role,action,skillSource:isStolenAction?"移花接木":isCopiedAction?"万镜":"native"}});
  }else if(action==="witch_save"){
   if(used.save)return out({error:"witch_save_already_used"},409);
    if(actions.some((a:any)=>a.playerId===actor.id&&(a.type==="witch_save"||a.type==="witch_poison")))return out({error:"witch_action_already_used_this_night"},409);
   const wolfVoteType=(e.wolfVoteFinalType||(e.wolfRunoff?"wolf_runoff_vote":"wolf_vote"));
   const wolfVotes=actions.filter((a:any)=>a.type===wolfVoteType&&players.some((p:any)=>p.id===a.playerId&&alive(p)&&isWolfFactionMember(p)));
   const counts:Record<string,number>={};for(const v of wolfVotes)if(players.some((p:any)=>p.id===v.targetPlayerId&&alive(p)))counts[v.targetPlayerId]=(counts[v.targetPlayerId]||0)+1;
   const vals=Object.values(counts),max=vals.length?Math.max(...vals):0,leaders=Object.keys(counts).filter(k=>counts[k]===max);
   const wolfTarget=!max||leaders.length!==1?null:players.find((p:any)=>p.id===leaders[0]&&alive(p));
   if(!wolfTarget)return out({error:"no_unique_wolf_target"},409);
   if(wolfTarget.id===actor.id&&(e.rules||{}).witchSelfSave!==true)return out({error:"witch_self_save_disabled"},403);
   used.save=true;
   if(isCopiedWitchAction){
    independentSkillRuntime.resourceState={...(independentSkillRuntime.resourceState||{}),used:{...used}};
    if(isStolenAction){stolenProfession.used=true;stolenProfession.status="consumed";stolenProfession.consumedAt=new Date().toISOString();}
   }
   else{privateState.used=used;actor.used={...(actor.used||{}),save:true};}
   actions.push({type:action,playerId:actor.id,targetPlayerId:wolfTarget.id,createdAt:new Date().toISOString()});
   addPrivate("witch_action_ack",{action,used,success:true});
   events.push({audience:"host",event_type:"player_action_submitted",payload:{seat:actor.seat,role:actor.role,action,skillSource:isStolenAction?"移花接木":isCopiedAction?"万镜":"native"}});
  }else if(action==="witch_poison"){
   if(used.poison)return out({error:"witch_poison_already_used"},409);
    if(actions.some((a:any)=>a.playerId===actor.id&&(a.type==="witch_save"||a.type==="witch_poison")))return out({error:"witch_action_already_used_this_night"},409);
   if(!target||target.id===actor.id)return out({error:"invalid_target"},400);
   used.poison=true;
   if(isCopiedWitchAction){
    independentSkillRuntime.resourceState={...(independentSkillRuntime.resourceState||{}),used:{...used}};
    if(isStolenAction){stolenProfession.used=true;stolenProfession.status="consumed";stolenProfession.consumedAt=new Date().toISOString();}
   }else{privateState.used=used;actor.used={...(actor.used||{}),poison:true};}
   actions.push({type:action,playerId:actor.id,targetPlayerId:target.id,createdAt:new Date().toISOString()});
   if(isStolenAction){stolenProfession.used=true;stolenProfession.status="consumed";stolenProfession.consumedAt=new Date().toISOString();}
   addPrivate("witch_action_ack",{action,used,success:true});
   events.push({audience:"host",event_type:"player_action_submitted",payload:{seat:actor.seat,role:actor.role,action,skillSource:isStolenAction?"移花接木":isCopiedAction?"万镜":"native"}});
  }else return out({error:"unsupported_action"},400);
  e.actions=actions;
  const hs={...(r.host_state||{}),activeRole:e.activeRole||null,nightActionCounts:Object.fromEntries((e.nightQueue||[]).map((role:string)=>[role,actions.filter((a:any)=>a.type.startsWith(role==="wolf"?"wolf":role==="seer"?"seer":"witch")).length]))};
  const publicState=r.public_state||{};
  const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:[{player_id:actor.id,private_state:privateState}],p_events:events});
  if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
  return out({ok:true,submitted:true,action,version:v});
 }catch(err){console.error("acho-werewolf-player",err);return out({error:"internal_error"},500);}
});
function actionRole(action:string){return ({wolf_vote:"wolf",seer_check:"seer",witch_save:"witch",witch_poison:"witch"} as Record<string,string>)[action]||"";}
