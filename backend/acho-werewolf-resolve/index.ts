import { createClient } from "npm:@supabase/supabase-js@2";
import { clearNightSilence } from "../acho-werewolf-player/awakening-runtime.js";
import { resolveFlameRebirthElimination, expireFlameRebirthAtGameEnd, prepareGuardianInterception, createGuardianContinuationSnapshot, recordFragranceRebirthElimination } from "../acho-werewolf-host/runtime.js";
import { resolveHunterSkillSources } from "../acho-werewolf-day/hunter-skill-runtime.js";
import { resolveFragranceSnipe } from "../acho-werewolf-awakening/runtime.js";
import { buildFragranceSnipeArbitrationCase } from "../acho-werewolf-awakening/fragrance-snipe-arbitration-runtime.js";
import { buildArbitrationEventSnapshot } from "../acho-werewolf-effects/arbitration-snapshot.js";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
const out=(b:unknown,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{...cors,"Content-Type":"application/json"}});
const hash=async(s:string)=>{const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join("")};
const eq=(a:string,b:string)=>a.length===b.length&&[...a].reduce((n,c,i)=>n|(c.charCodeAt(0)^b.charCodeAt(i)),0)===0;
const alive=(p:any)=>p?.alive!==false;
function victory(players:any[],rules:any){
 const living=players.filter(alive),wolves=living.filter(p=>p.role==="wolf").length,good=living.length-wolves;
 const villagers=living.filter(p=>p.role==="villager").length,gods=living.filter(p=>["seer","witch","hunter"].includes(p.role)).length;
 const mode=rules?.victoryMode||"parity";
 if(!wolves)return {winner:"好人阵营",reason:"所有夜枭已出局，好人阵营获胜！"};
 if(mode==="parity"&&wolves>=good)return {winner:"狼人阵营",reason:"夜枭数量达到或超过好人，夜枭阵营获胜！"};
 if(mode==="city"&&good===0)return {winner:"狼人阵营",reason:"所有好人均已出局，夜枭阵营获胜！"};
 if(mode==="edge"&&villagers===0)return {winner:"狼人阵营",reason:"所有平民均已出局，夜枭屠边获胜！"};
 if(mode==="edge"&&gods===0)return {winner:"狼人阵营",reason:"所有神职均已出局，夜枭屠边获胜！"};
 return null;
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return out({error:"method_not_allowed"},405);
 try{
  const b=await req.json(),code=String(b.roomCode||""),token=String(b.hostToken||"");
  if(!/^\d{6}$/.test(code)||!token)return out({error:"missing_credentials"},400);
  const {data:r,error:re}=await db.from("ww_rooms").select("*").eq("room_code",code).maybeSingle();
  if(re)throw re;if(!r||(r.status!=="in_game"&&new Date(r.expires_at).getTime()<=Date.now()))return out({error:"room_not_found_or_expired"},404);
  if(r.status==="waiting"){
   const {error:touchError}=await db.from("ww_rooms").update({expires_at:new Date(Date.now()+24*60*60*1000).toISOString(),updated_at:new Date().toISOString()}).eq("id",r.id);
   if(touchError)throw touchError;
  }
  if(!eq(await hash(token),r.host_token_hash))return out({error:"invalid_host_token"},403);
  const arbitrationScopesRaw=["night_resolution","victory_checks"];
  const arbitrationScopes=Array.isArray(arbitrationScopesRaw)?arbitrationScopesRaw:(arbitrationScopesRaw?[arbitrationScopesRaw]:[]);
  if(arbitrationScopes.length){
   const {data:pendingArbitration,error:arbitrationReadError}=await db.from("ww_host_arbitrations").select("event_number").eq("room_id",r.id).in("status",["pending","confirmed"]).overlaps("affected_scopes",arbitrationScopes).order("created_at",{ascending:true}).limit(1).maybeSingle();
   if(arbitrationReadError)throw arbitrationReadError;
   if(pendingArbitration)return out({error:"arbitration_pending",message:"当前事件等待主持人裁定",eventNumber:pendingArbitration.event_number},409);
  }

  if(action==="resume_guardian_night"){
   if(r.status!=="in_game"||r.phase!=="night")return out({error:"not_in_night_phase"},409);
   const e=structuredClone(r.engine_state||{}),snapshot=e.guardianContinuation;
   if(!snapshot||snapshot.source!=="night_resolve"||snapshot.status!=="ready_to_resume"||!snapshot.continuation?.context)return out({error:"guardian_night_not_ready_to_resume"},409);
   const state=snapshot.engineState||{};
   const players=Array.isArray(state.players)?state.players:[];
   e.players=players;e.guardianRelations=state.guardianRelations;e.fixedAwakeningRuntime=state.fixedAwakeningRuntime;
   e.actions=Array.isArray(state.actions)?state.actions:[];
   const applied=Array.isArray(snapshot.appliedEliminations)?snapshot.appliedEliminations:[];
   const triggers=Array.isArray(snapshot.awakeningTriggers)?snapshot.awakeningTriggers:[];
   const pendingHunters=Array.isArray(e.pendingHunters)?e.pendingHunters:[];
   const updates=applied.map((item:any)=>({player_id:item.id,is_alive:false}));
   const settledDeaths=applied.map((item:any)=>({id:item.id,reason:item.reason}));
   for(const item of applied){
    const player=players.find((p:any)=>String(p.id)===String(item.id));
    if(!player)continue;
    player.alive=false;player.lastWords=null;
    const hasHunterSkill=resolveHunterSkillSources(e,player).hasAnyHunterSkill;
    const rangerSelfSacrifice=item.reason==="寻香魅影游侠主动攻击，双方出局";
    if(!rangerSelfSacrifice&&hasHunterSkill&&!pendingHunters.includes(player.seat))pendingHunters.push(player.seat);
   }
   const context=snapshot.continuation.context;
   const wolfTargetId=context.wolfTargetId||null,save=context.witchSaved?{type:"witch_save"}:null,poisonTargetId=context.poisonTargetId||null,wolfTied=!!context.wolfTied;
   const publicEvents=triggers.map((item:any)=>item.text||"烈焰重生触发，获得额外一整轮");
   if(!settledDeaths.length&&!triggers.length)publicEvents.push("昨夜是平安夜");
   e.lastNight={wolfTargetId,witchSave:!!save,poisonTargetId,deaths:settledDeaths.map(d=>({playerId:d.id,reason:d.reason})),wolfTied};
   const playerLabel=(id:string)=>{const p=players.find((x:any)=>String(x.id)===String(id));return p?{playerId:p.id,seat:p.seat,name:p.name}:null;};
   const actions=e.actions;
   const wolves=players.filter((p:any)=>alive(p)&&p.role==="wolf");
   const seerChecks=actions.filter((a:any)=>a.type==="seer_check").map((a:any)=>{const target=players.find((p:any)=>p.id===a.targetPlayerId);return{seer:playerLabel(a.playerId),target:playerLabel(a.targetPlayerId),result:target?(target.role==="wolf"?"夜枭":"好人"):"目标不存在"};});
   const wolfVoteRows=actions.filter((a:any)=>["wolf_vote","wolf_runoff_vote"].includes(a.type)&&wolves.some((p:any)=>p.id===a.playerId)).map((a:any)=>({roundType:a.type==="wolf_runoff_vote"?"第二轮":"第一轮",voter:playerLabel(a.playerId),target:playerLabel(a.targetPlayerId)}));
   const countRows=Object.entries(context.counts||{}).map(([id,count])=>({target:playerLabel(id),votes:count}));
   const witchActions=actions.filter((a:any)=>["witch_save","witch_poison"].includes(a.type)).map((a:any)=>({action:a.type==="witch_save"?"解药":"毒药",target:playerLabel(a.targetPlayerId)}));
   e.nightHistory=Array.isArray(e.nightHistory)?e.nightHistory:[];
   e.nightHistory.push({round:e.round||1,at:Date.now(),wolfVotes:wolfVoteRows,wolfCounts:countRows,wolfTied,wolfTieTargets:(context.leaders||[]).map(playerLabel).filter(Boolean),wolfFinalTarget:playerLabel(wolfTargetId),witchActions,seerChecks,deathResults:settledDeaths.map(d=>({target:playerLabel(d.id),reason:d.reason})),awakeningTriggers:triggers});
   e.actions=[];e.activeRole=null;e.nightComplete=false;e.pendingHunters=pendingHunters;e.wolfRunoff=false;e.wolfRunoffCandidates=[];e.wolfRunoffDeadline=null;e.wolfTurnDeadline=null;e.wolfVoteFinalType=null;
   e.publicEvents=[...(e.publicEvents||[]),...publicEvents].slice(-30);
   let status="in_game",phase="day",winner=null,winReason=null;
   if(pendingHunters.length){phase="hunter";e.resumePhase="day";}
   else{
    if(e.fixedAwakeningRuntime)e.fixedAwakeningRuntime=clearNightSilence(e.fixedAwakeningRuntime,Number(e.round||1));
    const result=victory(players,e.rules);
    if(result){
     if(e.fixedAwakeningRuntime?.byPlayer)for(const playerId of Object.keys(e.fixedAwakeningRuntime.byPlayer))e.fixedAwakeningRuntime=expireFlameRebirthAtGameEnd(e.fixedAwakeningRuntime,playerId);
     status="ended";phase="ended";winner=result.winner;winReason=result.reason;e.winner=winner;e.winReason=winReason;
    }
   }
   e.status=status;e.phase=phase;snapshot.status="completed";snapshot.completedAt=new Date().toISOString();
   const hostPlayers=players.map((p:any)=>({...p,roleName:({villager:"平民",wolf:"夜枭",witch:"掌药者",hunter:"游侠",seer:"言灵师"} as any)[p.role]}));
   const hostState={...(r.host_state||{}),screenControlMode:"auto",screenScene:status==="ended"?"victory":phase==="hunter"?"elimination":"day",screenTitle:status==="ended"?"本局胜利":phase==="hunter"?"玩家出局":"天亮了",screenMessage:status==="ended"?(winReason||((winner||"好人阵营")+"获胜！")):phase==="hunter"?"夜晚结算完成，等待游侠反击":"天亮了，请存活玩家开始发言",room:{...(r.host_state?.room||{}),status,phase,round:e.round},players:hostPlayers,actions:[],activeRole:null,nightComplete:false,pendingHunterSeat:pendingHunters[0]||null,lastNight:e.lastNight,winner,winReason,guardianInterception:null};
   const publicState={...(r.public_state||{}),status,phase,round:e.round,players:players.map((p:any)=>({id:p.id,seat:p.seat,name:p.name,alive:alive(p),online:p.online})),events:[...(r.public_state?.events||[]),"夜间结算完成"].slice(-30),winner,winReason};
   const events=[{audience:"host",event_type:"night_resolved",payload:{phase,status,deaths:settledDeaths.map(d=>({playerId:d.id,reason:d.reason})),awakeningTriggers:triggers,wolfTargetId,witchSaved:!!save,poisonTargetId,pendingHunterSeat:pendingHunters[0]||null,winner,winReason}},{audience:"screen",event_type:"night_resolved",payload:{phase,status,deaths:settledDeaths.map(d=>({playerId:d.id,reason:d.reason})),awakeningTriggers}}];
   const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hostState,p_status:status,p_phase:phase,p_player_updates:updates,p_events:events});
   if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
   return out({ok:true,version:v,status,phase,deathCount:settledDeaths.length,pendingHunterSeat:pendingHunters[0]||null,winner,winReason});
  }
  if(r.status!=="in_game"||r.phase!=="night")return out({error:"not_in_night_phase"},409);
  const e=structuredClone(r.engine_state||{});
  const action=String(b.action||"resolve_night");
  if(e.guardianContinuation?.status==="awaiting_host_rolls")return out({error:"guardian_interception_pending",message:"守护骰点尚未完成，暂时不能结算夜晚。"},409);
  if(e.guardianContinuation?.status==="ready_to_resume"&&action!=="resume_guardian_night")return out({error:"guardian_resume_required",message:"守护骰点已完成，请先恢复夜间结算。"},409);
  // 主持人可强制结算：保留已写入 actions 的行动，跳过尚未提交行动的当前职业及后续职业。\n  e.nightComplete=true;e.activeRole=null;
  const players=Array.isArray(e.players)?e.players:[];
  const actions=Array.isArray(e.actions)?e.actions:[];
  e.seerHistory=Array.isArray(e.seerHistory)?e.seerHistory:[];
  e.witchHistory=Array.isArray(e.witchHistory)?e.witchHistory:[];
  e.seerHistory.push(...actions.filter((a:any)=>a.type==="seer_check"));
  e.witchHistory.push(...actions.filter((a:any)=>a.type==="witch_save"||a.type==="witch_poison"));
  const wolves=players.filter((p:any)=>alive(p)&&p.role==="wolf");
  const voteType=e.wolfVoteFinalType||(e.wolfRunoff?"wolf_runoff_vote":"wolf_vote");
  const wolfVotes=actions.filter((a:any)=>a.type===voteType&&wolves.some((p:any)=>p.id===a.playerId)&&players.some((p:any)=>p.id===a.targetPlayerId&&alive(p)));
  const counts:Record<string,number>={};
  for(const a of wolfVotes)counts[a.targetPlayerId]=(counts[a.targetPlayerId]||0)+1;
  const values=Object.values(counts),max=values.length?Math.max(...values):0;
  const leaders=Object.keys(counts).filter(id=>counts[id]===max);
  const wolfTied=max>0&&leaders.length>1;
  const wolfTargetId=!wolfTied&&max>0?leaders[0]:null;
  const save=actions.find((a:any)=>a.type==="witch_save");
  const poison=actions.find((a:any)=>a.type==="witch_poison");
  const deaths:{id:string;reason:string}[]=[];
  if(wolfTied)e.publicEvents=[...(e.publicEvents||[]),e.wolfRunoff?"夜枭第二轮袭击仍平票，今晚无人被袭击":"夜枭袭击投票平票，今晚无人被袭击"].slice(-30);
  if(wolfTargetId&&!save)deaths.push({id:wolfTargetId,reason:"昨夜出局"});
  if(poison?.targetPlayerId&&!deaths.some(d=>d.id===poison.targetPlayerId)&&players.some((p:any)=>p.id===poison.targetPlayerId&&alive(p)))
    deaths.push({id:poison.targetPlayerId,reason:"昨夜中毒出局"});
  // Resolve only shots explicitly submitted during this night. A target already
  // eliminated by the ordinary night batch is invalidated without consuming
  // the Ranger's once-per-match chance, allowing a later reselection.
  // A Ranger eliminated before unified settlement cannot carry a pending
  // shot into a later round. Clear that stale submission without consuming it.
  for(const [playerId,entry] of Object.entries(e.fixedAwakeningRuntime?.byPlayer||{}) as any){
    if(entry?.awakeningId!=="awakening_01"||entry?.branch!=="游侠"||entry?.state?.snipeSubmitted!==true||entry?.state?.snipeSubmittedPhase!=="night")continue;
    const holder=players.find((player:any)=>String(player.id)===String(playerId));
    const holderAlreadyEliminated=deaths.some((item:any)=>String(item.id)===String(playerId));
    if(!holder||!alive(holder)||holder.is_alive===false||holderAlreadyEliminated){
      e.fixedAwakeningRuntime.byPlayer[String(playerId)]={
        ...entry,
        state:{...(entry.state||{}),snipeTargetPlayerId:null,snipeSubmitted:false,snipeNeedsReselection:false,snipeStatus:"holder_eliminated"},
      };
    }
  }
  const pendingRanger=Object.entries(e.fixedAwakeningRuntime?.byPlayer||{}).find(([playerId,entry]:any)=>{
    const holder=players.find((player:any)=>String(player.id)===String(playerId));
    const holderAlreadyEliminated=deaths.some((item:any)=>String(item.id)===String(playerId));
    return !!holder&&!holderAlreadyEliminated&&alive(holder)&&holder.is_alive!==false&&entry?.awakeningId==="awakening_01"&&entry?.branch==="游侠"&&entry?.state?.snipeSubmitted===true&&entry?.state?.snipeSubmittedPhase==="night";
  });
  if(pendingRanger){
    const holderId=String(pendingRanger[0]);
    const selectedTargetId=String((pendingRanger[1] as any)?.state?.snipeTargetPlayerId||"");
    const targetAlreadyDying=deaths.some((item:any)=>String(item.id)===selectedTargetId);
    const settlementPlayers=targetAlreadyDying
      ?players.map((player:any)=>String(player.id)===selectedTargetId?{...player,alive:false}:player)
      :players;
    const snipe=resolveFragranceSnipe(e.fixedAwakeningRuntime,holderId,settlementPlayers);
    e.fixedAwakeningRuntime=snipe.runtime;
    if(snipe.settled){
      if(!deaths.some((item:any)=>String(item.id)===holderId)){
        deaths.push({id:holderId,reason:"寻香魅影游侠主动攻击，双方出局"});
      }
      if(!deaths.some((item:any)=>String(item.id)===String(snipe.targetPlayerId))){
        deaths.push({id:snipe.targetPlayerId,reason:"被寻香魅影游侠攻击带走"});
      }
    }
  }
  // Pause before any partial elimination commit when Fragrance Snipe
  // collides with an interception on either member of its death pair.
  if(pendingRanger && Array.isArray(e.guardianRelations) && e.fixedAwakeningRuntime){
   const holderId=String(pendingRanger[0]);
   const selectedTargetId=String((pendingRanger[1] as any)?.state?.snipeTargetPlayerId||"");
   const holder=players.find((player:any)=>String(player.id)===holderId);
   const target=players.find((player:any)=>String(player.id)===selectedTargetId);
   if(holder&&target){
    const snipePairDeaths=[
     ...deaths.filter((item:any)=>String(item.id)!==holderId&&String(item.id)!==selectedTargetId),
     {id:holderId,reason:"寻香魅影游侠主动攻击，双方出局"},
     {id:selectedTargetId,reason:"被寻香魅影游侠攻击带走"},
    ];
    const targetDying=snipePairDeaths.some((item:any)=>String(item.id)===selectedTargetId);
    const snipePlayers=targetDying?players.map((player:any)=>String(player.id)===selectedTargetId?{...player,alive:false}:player):players;
    const snipe=resolveFragranceSnipe(e.fixedAwakeningRuntime,holderId,snipePlayers);
    if(snipe.settled){
     for(const death of snipePairDeaths){
      const candidate=players.find((player:any)=>String(player.id)===String(death.id));
      if(!candidate||!alive(candidate))continue;
      const prepared=prepareGuardianInterception(e.guardianRelations,candidate,death.reason,Number(e.round||1));
      if(!prepared.required)continue;
      const arbitrationCase=buildFragranceSnipeArbitrationCase({
       round:Number(e.round||1),snipeHolder:holder,snipeTarget:target,deaths:snipePairDeaths,
       interception:{required:true,source:"night_resolve",pending:prepared.pending},players,
      });
      if(arbitrationCase.required){
       const event=arbitrationCase.event;
       const eventSnapshot=buildArbitrationEventSnapshot({
        room:r,status:r.status,phase:r.phase,engineState:e,hostState:r.host_state||{},
        publicState:r.public_state||{},event,
       });
       const {data:opened,error:openError}=await db.rpc("ww_open_host_arbitration",{
        p_room_id:r.id,p_event_key:event.eventKey,p_phase:event.phase,
        p_trigger_reason:event.triggerReason,p_issue:event.issue,
        p_affected_scopes:event.affectedScopes,p_involved_player_ids:event.involvedPlayerIds,
        p_event_snapshot:eventSnapshot,p_candidate_results:[],
       });
       if(openError)throw openError;
       const row=Array.isArray(opened)?opened[0]:opened;
       if(!row?.arbitration_id)return out({error:"fragrance_snipe_arbitration_create_failed"},500);
       return out({ok:true,fragranceSnipeArbitrationPending:true,
        arbitrationId:String(row.arbitration_id),eventNumber:row.event_number,
        existing:!!row.existing,gameStateUnchanged:true,
        message:"寻香魅影与拦截效果发生冲突，夜间结算已暂停，等待主持人裁定。"});
      }
     }
    }
   }
  }
  if(Array.isArray(e.guardianRelations)&&e.fixedAwakeningRuntime){
   let firstGuardianIndex=-1,firstGuardianPending:any=null;
   for(let i=0;i<deaths.length;i++){
    const candidate=players.find((p:any)=>String(p.id)===String(deaths[i].id));
    if(!candidate||!alive(candidate))continue;
    const prepared=prepareGuardianInterception(e.guardianRelations,candidate,deaths[i].reason,Number(e.round||1));
    if(prepared.required){firstGuardianIndex=i;firstGuardianPending=prepared.pending;break;}
   }
   if(firstGuardianIndex>=0){
    const priorEliminations:any[]=[],priorTriggers:any[]=[];
    const pendingHunters=Array.isArray(e.pendingHunters)?e.pendingHunters:[];
    for(const item of deaths.slice(0,firstGuardianIndex)){
     const player=players.find((p:any)=>String(p.id)===String(item.id));
     if(!player||!alive(player))continue;
     const rebirth=resolveFlameRebirthElimination(e.fixedAwakeningRuntime,String(player.id),Number(e.round||1));
     e.fixedAwakeningRuntime=rebirth.runtime;
     if(rebirth.survives){priorTriggers.push({playerId:player.id,seat:player.seat,name:player.name,round:Number(e.round||1),outcome:rebirth.outcome,text:"烈焰重生触发，获得额外一整轮"});continue;}
     player.alive=false;player.lastWords=null;
     e.fixedAwakeningRuntime=recordFragranceRebirthElimination(e.fixedAwakeningRuntime,String(player.id),Number(e.round||1));
     priorEliminations.push({id:String(player.id),reason:item.reason});
     const hasHunterSkill=resolveHunterSkillSources(e,player).hasAnyHunterSkill;
     const rangerSelfSacrifice=item.reason==="寻香魅影游侠主动攻击，双方出局";
     if(!rangerSelfSacrifice&&hasHunterSkill&&true&&!pendingHunters.includes(player.seat))pendingHunters.push(player.seat);
    }
    e.pendingHunters=pendingHunters;
    e.publicEvents=[...(e.publicEvents||[]),...priorTriggers.map((x:any)=>x.text),...priorEliminations.map((x:any)=>x.reason)].slice(-30);
    const remaining=deaths.slice(firstGuardianIndex).map((item:any)=>({player:structuredClone(players.find((p:any)=>String(p.id)===String(item.id))),reason:item.reason}));
    const snapshot=createGuardianContinuationSnapshot({
     source:"night_resolve",round:Number(e.round||1),phase:"night",
     engineState:e,playerUpdates:priorEliminations.map((x:any)=>({player_id:x.id,is_alive:false})),events:[],
     eliminations:remaining,pending:firstGuardianPending,
    });
    snapshot.appliedEliminations=priorEliminations;
    snapshot.awakeningTriggers=priorTriggers;
    snapshot.continuation={kind:"night_resolve",context:{wolfTargetId,witchSaved:!!save,poisonTargetId:poison?.targetPlayerId||null,wolfTied,counts,leaders}};
    e.guardianContinuation=snapshot;
    const hostPlayers=players.map((p:any)=>({...p,roleName:({villager:"平民",wolf:"夜枭",witch:"掌药者",hunter:"游侠",seer:"言灵师"} as any)[p.role]}));
    const hostState={...(r.host_state||{}),room:{...(r.host_state?.room||{}),status:r.status,phase:"night",round:e.round},players:hostPlayers,guardianInterception:{status:"awaiting_host_rolls",source:"night_resolve",round:e.round,pending:firstGuardianPending},pendingHunterSeat:pendingHunters[0]||null};
    const publicState={...(r.public_state||{}),status:r.status,phase:"night",round:e.round,players:players.map((p:any)=>({id:p.id,seat:p.seat,name:p.name,alive:alive(p),online:p.online}))};
    const priorUpdates=priorEliminations.map((x:any)=>({player_id:x.id,is_alive:false}));
    const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hostState,p_status:r.status,p_phase:"night",p_player_updates:priorUpdates,p_events:[{audience:"host",event_type:"guardian_interception_required",payload:{source:"night_resolve",guardianId:firstGuardianPending.guardianId,targetId:firstGuardianPending.targetId,reason:firstGuardianPending.reason} }]});
    if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
    return out({ok:true,guardianInterceptionPending:true,source:"night_resolve",version:v,phase:"night",pending:firstGuardianPending});
   }
  }
  const pendingHunters=Array.isArray(e.pendingHunters)?e.pendingHunters:[];
  const updates:any[]=[];
  const publicEvents:string[]=[];
  const awakeningTriggers:any[]=[];
  const settledDeaths:{id:string;reason:string}[]=[];
  for(const d of deaths){
   const p=players.find((x:any)=>x.id===d.id);
   if(!p||!alive(p))continue;
   if(e.fixedAwakeningRuntime){const rebirth=resolveFlameRebirthElimination(e.fixedAwakeningRuntime,String(p.id),Number(e.round||1));e.fixedAwakeningRuntime=rebirth.runtime;if(rebirth.survives){const event={playerId:p.id,seat:p.seat,name:p.name,round:Number(e.round||1),outcome:rebirth.outcome,text:"烈焰重生触发，获得额外一整轮"};awakeningTriggers.push(event);publicEvents.push(event.text);continue;}}
   p.alive=false;if(e.fixedAwakeningRuntime)e.fixedAwakeningRuntime=recordFragranceRebirthElimination(e.fixedAwakeningRuntime,String(p.id),Number(e.round||1));settledDeaths.push(d);
   const dbp={player_id:p.id,is_alive:false};
   updates.push(dbp);publicEvents.push(d.reason);
   const hasHunterSkill=resolveHunterSkillSources(e,p).hasAnyHunterSkill;
   const rangerSelfSacrifice=d.reason==="寻香魅影游侠主动攻击，双方出局";
   if(!rangerSelfSacrifice&&hasHunterSkill&&true&&!pendingHunters.includes(p.seat))pendingHunters.push(p.seat);
  }
  deaths.splice(0,deaths.length,...settledDeaths);
  if(!deaths.length&&!awakeningTriggers.length)publicEvents.push("昨夜是平安夜");
  if(awakeningTriggers.length){e.eliminationInterceptions=Array.isArray(e.eliminationInterceptions)?e.eliminationInterceptions:[];e.eliminationInterceptions.push(...awakeningTriggers);}
  e.lastNight={wolfTargetId,witchSave:!!save,poisonTargetId:poison?.targetPlayerId||null,deaths:deaths.map(d=>({playerId:d.id,reason:d.reason})),wolfTied};
  const playerLabel=(id:string)=>{const p=players.find((x:any)=>x.id===id);return p?{playerId:p.id,seat:p.seat,name:p.name}:null;};
  const seerChecks=actions.filter((a:any)=>a.type==="seer_check").map((a:any)=>{const target=players.find((p:any)=>p.id===a.targetPlayerId);return{seer:playerLabel(a.playerId),target:playerLabel(a.targetPlayerId),result:target?(target.role==="wolf"?"夜枭":"好人"):"目标不存在"};});
  const wolfVoteRows=actions.filter((a:any)=>["wolf_vote","wolf_runoff_vote"].includes(a.type)&&wolves.some((p:any)=>p.id===a.playerId)).map((a:any)=>({roundType:a.type==="wolf_runoff_vote"?"第二轮":"第一轮",voter:playerLabel(a.playerId),target:playerLabel(a.targetPlayerId)}));
  const countRows=Object.entries(counts).map(([id,count])=>({target:playerLabel(id),votes:count}));
  const witchActions=actions.filter((a:any)=>["witch_save","witch_poison"].includes(a.type)).map((a:any)=>({action:a.type==="witch_save"?"解药":"毒药",target:playerLabel(a.targetPlayerId)}));
  e.nightHistory=Array.isArray(e.nightHistory)?e.nightHistory:[];
  e.nightHistory.push({round:e.round||1,at:Date.now(),wolfVotes:wolfVoteRows,wolfCounts:countRows,wolfTied,wolfTieTargets:leaders.map(playerLabel).filter(Boolean),wolfFinalTarget:playerLabel(wolfTargetId),witchActions,seerChecks,deathResults:deaths.map(d=>({target:playerLabel(d.id),reason:d.reason})),awakeningTriggers});

  e.actions=[];e.activeRole=null;e.nightComplete=false;e.pendingHunters=pendingHunters;e.wolfRunoff=false;e.wolfRunoffCandidates=[];e.wolfRunoffDeadline=null;e.wolfTurnDeadline=null;e.wolfVoteFinalType=null;
  e.publicEvents=[...(e.publicEvents||[]),...publicEvents].slice(-30);
  let status="in_game",phase="day",winner=null,winReason=null;
  if(pendingHunters.length){phase="hunter";e.resumePhase="day";}
  else{
   if(e.fixedAwakeningRuntime)e.fixedAwakeningRuntime=clearNightSilence(e.fixedAwakeningRuntime,Number(e.round||1));
   const result=victory(players,e.rules);
   if(result){
     if(e.fixedAwakeningRuntime?.byPlayer)for(const playerId of Object.keys(e.fixedAwakeningRuntime.byPlayer))e.fixedAwakeningRuntime=expireFlameRebirthAtGameEnd(e.fixedAwakeningRuntime,playerId);
     status="ended";phase="ended";winner=result.winner;winReason=result.reason;e.winner=winner;e.winReason=winReason;
    }
  }
  e.status=status;e.phase=phase;
  const hostPlayers=players.map((p:any)=>({...p,roleName:({villager:"平民",wolf:"夜枭",witch:"掌药者",hunter:"游侠",seer:"言灵师"} as any)[p.role]}));
  const hostState={...(r.host_state||{}),screenControlMode:"auto",screenScene:phase==="hunter"?"elimination":"day",screenTitle:phase==="hunter"?"玩家出局":"天亮了",screenMessage:phase==="hunter"?"夜晚结算完成，等待游侠反击":"天亮了，请存活玩家开始发言",room:{...(r.host_state?.room||{}),status,phase,round:e.round},screenScene:status==="ended"?"victory":phase==="hunter"?"elimination":"day",screenTitle:status==="ended"?"本局胜利":phase==="hunter"?"玩家出局":"天亮了",screenMessage:status==="ended"?(winReason||((winner||"好人阵营")+"获胜！")):phase==="hunter"?"夜晚结算完成，等待游侠反击":"天亮了，请存活玩家开始发言",players:hostPlayers,actions:[],activeRole:null,nightComplete:false,pendingHunterSeat:pendingHunters[0]||null,lastNight:e.lastNight,winner,winReason};
  const publicState={...(r.public_state||{}),status,phase,round:e.round,players:players.map((p:any)=>({id:p.id,seat:p.seat,name:p.name,alive:alive(p),online:p.online})),events:[...(r.public_state?.events||[]),"夜间结算完成"].slice(-30),winner,winReason};
  const events=[
   {audience:"host",event_type:"night_resolved",payload:{phase,status,deaths:deaths.map(d=>({playerId:d.id,reason:d.reason})),awakeningTriggers,wolfTargetId,witchSaved:!!save,poisonTargetId:poison?.targetPlayerId||null,pendingHunterSeat:pendingHunters[0]||null,winner,winReason}},
   ];
  const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hostState,p_status:status,p_phase:phase,p_player_updates:updates,p_events:events});
  if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
  return out({ok:true,version:v,status,phase,deathCount:deaths.length,pendingHunterSeat:pendingHunters[0]||null,winner,winReason});
 }catch(err){console.error("acho-werewolf-resolve-night",err);return out({error:"internal_error"},500);}
});