import { createClient } from "npm:@supabase/supabase-js@2";
import { isWolfFactionMember, evaluateFactionVictory, getFactionAlignment } from "../acho-werewolf-day/faction-runtime.js";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
const out=(b:unknown,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{...cors,"Content-Type":"application/json"}});
const hash=async(s:string)=>{const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join("")};
const eq=(a:string,b:string)=>a.length===b.length&&[...a].reduce((n,c,i)=>n|(c.charCodeAt(0)^b.charCodeAt(i)),0)===0;
async function authenticateHostSession(roomId:string,credential:string,legacyHash:string){
 const suppliedHash=await hash(credential);
 const {data:session,error}=await db.from("ww_host_sessions").select("id,slot,last_seen_at").eq("room_id",roomId).eq("session_token_hash",suppliedHash).is("released_at",null).maybeSingle();
 if(error)throw error;
 if(session){
  const {data:touched,error:touchError}=await db.from("ww_host_sessions").update({last_seen_at:new Date().toISOString()}).eq("id",session.id).is("released_at",null).select("id").maybeSingle();
  if(touchError)throw touchError;
  if(touched)return {sessionId:session.id,slot:Number(session.slot),legacy:false};
 }
 const {count,error:countError}=await db.from("ww_host_sessions").select("id",{count:"exact",head:true}).eq("room_id",roomId);
 if(countError)throw countError;
 if((count||0)>0)return null;
 if(eq(suppliedHash,legacyHash))return {sessionId:null,slot:1,legacy:true};
 return null;
}
const alive=(p:any)=>p?.alive!==false;
function guardianFor(e:any,target:any){
 return (e.players||[]).filter((p:any)=>alive(p)&&p.id!==target?.id).find((p:any)=>{
  const assigned=(p.awakeningSkills||[]).some((s:any)=>String(s.code||s.skill_code||"").toUpperCase()==="AW-004");
  const choice=p.awakeningSkillChoices?.["AW-004"]||{};
  return assigned&&choice.enabled===true&&choice.targetPlayerId===target.id&&choice.consumed!==true;
 })||null;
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
  const hostAuth=await authenticateHostSession(r.id,token,String(r.host_token_hash||""));if(!hostAuth)return out({error:"invalid_host_token"},403);
  if(r.status!=="in_game"||r.phase!=="night")return out({error:"not_in_night_phase"},409);
  const e=structuredClone(r.engine_state||{});
  if(e.pendingAwakeningGuard)return out({error:"awakening_guard_pending"},409);
  // 主持人可强制结算：保留已写入 actions 的行动，跳过尚未提交行动的当前职业及后续职业。\n  e.nightComplete=true;e.activeRole=null;
  const players=Array.isArray(e.players)?e.players:[];
  const actions=Array.isArray(e.actions)?e.actions:[];
  e.seerHistory=Array.isArray(e.seerHistory)?e.seerHistory:[];
  e.witchHistory=Array.isArray(e.witchHistory)?e.witchHistory:[];
  e.seerHistory.push(...actions.filter((a:any)=>a.type==="seer_check"));
  e.witchHistory.push(...actions.filter((a:any)=>a.type==="witch_save"||a.type==="witch_poison"));
  const wolves=players.filter((p:any)=>alive(p)&&isWolfFactionMember(p)&&p.factionAlias!=="反水者");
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
  const deaths:{id:string;reason:string;source:string}[]=[];
  if(wolfTied)e.publicEvents=[...(e.publicEvents||[]),e.wolfRunoff?"夜枭第二轮袭击仍平票，今晚无人被袭击":"夜枭袭击投票平票，今晚无人被袭击"].slice(-30);
  if(wolfTargetId&&!save)deaths.push({id:wolfTargetId,reason:"昨夜出局",source:"wolf_attack"});
  if(poison?.targetPlayerId&&!deaths.some(d=>d.id===poison.targetPlayerId)&&players.some((p:any)=>p.id===poison.targetPlayerId&&alive(p)))
   deaths.push({id:poison.targetPlayerId,reason:"昨夜中毒出局",source:"witch_poison"});
  const scentDecision=actions.find((a:any)=>a.type==="hunter_scent_shot"||a.type==="hunter_scent_pass");
  const scentHunter=scentDecision?players.find((p:any)=>p.id===scentDecision.playerId&&alive(p)&&p.role==="hunter"&&(p.awakeningSkills||[]).some((s:any)=>String(s.code||s.skill_code||"").toUpperCase()==="AW-002")&&p.awakeningSkillChoices?.["AW-002"]?.enabled===true):null;
  const scentTarget=scentDecision?.type==="hunter_scent_shot"?players.find((p:any)=>p.id===scentDecision.targetPlayerId&&alive(p)):null;
  if(scentHunter&&scentTarget){
   if(!deaths.some(d=>d.id===scentTarget.id))deaths.push({id:scentTarget.id,reason:"被寻香魅影主动狙击",source:"AW-002-target"});
   if(!deaths.some(d=>d.id===scentHunter.id))deaths.push({id:scentHunter.id,reason:"发动寻香魅影主动狙击，游侠牺牲",source:"AW-002-hunter-sacrifice"});
  }
  const pendingHunters=Array.isArray(e.pendingHunters)?e.pendingHunters:[];
  const updates:any[]=[];
  const publicEvents:string[]=[];
  const resolvedDeaths:{id:string;reason:string}[]=[];
  const playerLabel=(id:string)=>{const p=players.find((x:any)=>x.id===id);return p?{playerId:p.id,seat:p.seat,name:p.name}:null;};
  const seerChecks=actions.filter((a:any)=>a.type==="seer_check").flatMap((a:any)=>{const target=players.find((p:any)=>p.id===a.targetPlayerId);const second=players.find((p:any)=>p.id===a.secondTargetPlayerId);const rows:any[]=[{seer:playerLabel(a.playerId),target:playerLabel(a.targetPlayerId),result:target?(getFactionAlignment(target)==="wolf"?"夜枭":"好人"):"目标不存在"}];if(second)rows.push({seer:playerLabel(a.playerId),target:playerLabel(a.secondTargetPlayerId),result:getFactionAlignment(second)==="wolf"?"夜枭":"好人"});return rows;});
  const wolfVoteRows=actions.filter((a:any)=>["wolf_vote","wolf_runoff_vote"].includes(a.type)&&wolves.some((p:any)=>p.id===a.playerId)).map((a:any)=>({roundType:a.type==="wolf_runoff_vote"?"第二轮":"第一轮",voter:playerLabel(a.playerId),target:playerLabel(a.targetPlayerId)}));
  const countRows=Object.entries(counts).map(([id,count])=>({target:playerLabel(id),votes:count}));
  const witchActions=actions.filter((a:any)=>["witch_save","witch_poison"].includes(a.type)).map((a:any)=>({action:a.type==="witch_save"?"解药":"毒药",target:playerLabel(a.targetPlayerId)}));
  const nightHistoryBase={round:e.round||1,at:Date.now(),wolfVotes:wolfVoteRows,wolfCounts:countRows,wolfTied,wolfTieTargets:leaders.map(playerLabel).filter(Boolean),wolfFinalTarget:playerLabel(wolfTargetId),witchActions,seerChecks,hunterScent:scentHunter?{hunter:playerLabel(scentHunter.id),target:scentTarget?playerLabel(scentTarget.id):null,action:scentDecision?.type==="hunter_scent_shot"?"shot":"pass"}:null};
  const applyDeath=(p:any,reason:string,source:string)=>{
   if(!p||!alive(p))return;
   p.alive=false;p.lastWords=null;
   if(p.role==="witch"&&p.awakeningSkillChoices?.["AW-002"]?.enabled===true)p.awakeningScentDeathRound=Number(e.round||1);
   resolvedDeaths.push({id:p.id,reason});updates.push({player_id:p.id,is_alive:false});publicEvents.push(reason);
   const hunterSkill=p.role==="hunter"||p.copiedRole==="hunter";
   const poisonDeath=source==="witch_poison"||reason==="昨夜中毒出局";
   if(hunterSkill&&source!=="AW-002-hunter-sacrifice"&&(!poisonDeath||(e.rules||{}).hunterPoisonShot===true))pendingHunters.push(Number(p.seat));
  };
  for(let i=0;i<deaths.length;i++){
   const d=deaths[i],p=players.find((x:any)=>x.id===d.id);
   if(!p||!alive(p))continue;
   const guardian=d.source==="AW-002-hunter-sacrifice"?null:guardianFor(e,p);
   if(guardian){
    const pending={requestId:crypto.randomUUID(),source:d.source,guardianPlayerId:guardian.id,guardianSeat:guardian.seat,guardianName:guardian.name,targetPlayerId:p.id,targetSeat:p.seat,targetName:p.name,reason:d.reason,queuedAt:new Date().toISOString()};
    e.pendingAwakeningGuard=pending;
    e.pendingDeathQueue=deaths.slice(i+1).map((x:any)=>({playerId:x.id,seat:players.find((p:any)=>p.id===x.id)?.seat,name:players.find((p:any)=>p.id===x.id)?.name,reason:x.reason,source:x.source,queuedAt:new Date().toISOString()}));
    e.pendingResumePhase="night_resolve";
    e.pendingNightResolution={wolfTargetId,witchSave:!!save,poisonTargetId:poison?.targetPlayerId||null,wolfTied,history:nightHistoryBase,resolvedDeaths:[...resolvedDeaths],publicEvents:[...publicEvents]};
    e.nightComplete=true;e.activeRole=null;e.pendingRole=null;
    const hostState={...(r.host_state||{}),pendingAwakeningGuard:pending,activeRole:null,nightComplete:true};
    const publicState={...(r.public_state||{}),status:r.status,phase:r.phase,round:e.round||0};
    const {data:guardVersion,error:guardError}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hostState,p_status:r.status,p_phase:r.phase,p_player_updates:updates,p_events:[{audience:"host",event_type:"awakening_guard_pending",payload:{requestId:pending.requestId,guardianSeat:guardian.seat,targetSeat:p.seat,reason:d.reason,source:d.source}}]});
    if(guardError){if(guardError.code==="40001")return out({error:"state_conflict_retry"},409);throw guardError;}
    return out({ok:true,status:r.status,phase:r.phase,pendingAwakeningGuard:{requestId:pending.requestId,guardianSeat:pending.guardianSeat,targetSeat:pending.targetSeat},pendingDeathCount:e.pendingDeathQueue.length,version:guardVersion});
   }
   applyDeath(p,d.reason,d.source);
  }
  if(!resolvedDeaths.length&&!publicEvents.length)publicEvents.push("昨夜是平安夜");
  e.lastNight={wolfTargetId,witchSave:!!save,poisonTargetId:poison?.targetPlayerId||null,deaths:resolvedDeaths.map(d=>({playerId:d.id,reason:d.reason})),wolfTied,hunterScent:nightHistoryBase.hunterScent};
  e.nightHistory=Array.isArray(e.nightHistory)?e.nightHistory:[];
  e.nightHistory.push({...nightHistoryBase,deathResults:resolvedDeaths.map(d=>({target:playerLabel(d.id),reason:d.reason}))});
  e.actions=[];e.activeRole=null;e.pendingRole=null;e.nightComplete=false;e.pendingHunters=pendingHunters;e.wolfRunoff=false;e.wolfRunoffCandidates=[];e.wolfRunoffDeadline=null;e.wolfTurnDeadline=null;e.wolfVoteFinalType=null;
  e.publicEvents=[...(e.publicEvents||[]),...publicEvents].slice(-30);
  let status="in_game",phase="day",winner=null,winReason=null;
  if(pendingHunters.length){phase="hunter";e.resumePhase="day";}
  else{
   const result=evaluateFactionVictory(players,e.rules);
   if(result){status="ended";phase="ended";winner=result.winner;winReason=result.reason;e.winner=winner;e.winReason=winReason;}
  }
  e.status=status;e.phase=phase;
  const hostPlayers=players.map((p:any)=>({...p,roleName:({villager:"平民",wolf:"夜枭",witch:"掌药者",hunter:"游侠",seer:"言灵师"} as any)[p.role]}));
  const hostState={...(r.host_state||{}),pendingAwakeningGuard:null,screenControlMode:"auto",screenScene:phase==="hunter"?"elimination":"day",screenTitle:phase==="hunter"?"玩家出局":"天亮了",screenMessage:phase==="hunter"?"夜晚结算完成，等待游侠反击":"天亮了，请存活玩家开始发言",room:{...(r.host_state?.room||{}),status,phase,round:e.round},players:hostPlayers,actions:[],activeRole:null,nightComplete:false,pendingHunterSeat:pendingHunters[0]||null,lastNight:e.lastNight,winner,winReason};
  const publicState={...(r.public_state||{}),status,phase,round:e.round,players:players.map((p:any)=>({id:p.id,seat:p.seat,name:p.name,alive:alive(p),online:p.online})),events:[...(r.public_state?.events||[]),"夜间结算完成"].slice(-30),winner,winReason};
  const events=[{audience:"host",event_type:"night_resolved",payload:{phase,status,deaths:resolvedDeaths.map(d=>({playerId:d.id,reason:d.reason})),wolfTargetId,witchSaved:!!save,poisonTargetId:poison?.targetPlayerId||null,hunterScent:scentHunter&&scentTarget?{hunterSeat:scentHunter.seat,targetSeat:scentTarget.seat}:null,pendingHunterSeat:pendingHunters[0]||null,winner,winReason}}];
  const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hostState,p_status:status,p_phase:phase,p_player_updates:updates,p_events:events});
  if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
  return out({ok:true,version:v,status,phase,deathCount:resolvedDeaths.length,pendingHunterSeat:pendingHunters[0]||null,winner,winReason});
  const hostPlayers=players.map((p:any)=>({...p,roleName:({villager:"平民",wolf:"夜枭",witch:"掌药者",hunter:"游侠",seer:"言灵师"} as any)[p.role]}));
  const hostState={...(r.host_state||{}),screenControlMode:"auto",screenScene:phase==="hunter"?"elimination":"day",screenTitle:phase==="hunter"?"玩家出局":"天亮了",screenMessage:phase==="hunter"?"夜晚结算完成，等待游侠反击":"天亮了，请存活玩家开始发言",room:{...(r.host_state?.room||{}),status,phase,round:e.round},screenScene:status==="ended"?"victory":phase==="hunter"?"elimination":"day",screenTitle:status==="ended"?"本局胜利":phase==="hunter"?"玩家出局":"天亮了",screenMessage:status==="ended"?(winReason||((winner||"好人阵营")+"获胜！")):phase==="hunter"?"夜晚结算完成，等待游侠反击":"天亮了，请存活玩家开始发言",players:hostPlayers,actions:[],activeRole:null,nightComplete:false,pendingHunterSeat:pendingHunters[0]||null,lastNight:e.lastNight,winner,winReason};
  const publicState={...(r.public_state||{}),status,phase,round:e.round,players:players.map((p:any)=>({id:p.id,seat:p.seat,name:p.name,alive:alive(p),online:p.online})),events:[...(r.public_state?.events||[]),"夜间结算完成"].slice(-30),winner,winReason};
  const events=[
   {audience:"host",event_type:"night_resolved",payload:{phase,status,deaths:resolvedDeaths.map(d=>({playerId:d.id,reason:d.reason})),wolfTargetId,witchSaved:!!save,poisonTargetId:poison?.targetPlayerId||null,pendingHunterSeat:pendingHunters[0]||null,winner,winReason}},
   ];
  const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hostState,p_status:status,p_phase:phase,p_player_updates:updates,p_events:events});
  if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
  return out({ok:true,version:v,status,phase,deathCount:deaths.length,pendingHunterSeat:pendingHunters[0]||null,winner,winReason});
 }catch(err){console.error("acho-werewolf-resolve-night",err);return out({error:"internal_error"},500);}
});