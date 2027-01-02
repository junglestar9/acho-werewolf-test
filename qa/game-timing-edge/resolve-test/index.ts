import { flameV2,activateFlameGrace,flameTargetBlocked,dueFlamePlayers,endFlameGrace } from "./flame-grace.js";
import { createClient } from "npm:@supabase/supabase-js@2";
import { isWolfFactionMember, evaluateFactionVictory, getFactionAlignment } from "./acho-werewolf-effects/faction-runtime.js";

// Room-scoped action durations in seconds. The current game keeps the saved values.
const TIMING_SPEC:Record<string,[number,number,number]>={"opening":[60,10,600],"wolf":[20,5,180],"wolfRunoff":[10,5,180],"seer":[10,5,180],"witch":[10,5,180],"hunter":[10,5,180],"speech":[20,5,600],"discussion":[300,10,1800],"vote":[20,5,180],"runoff":[10,5,180]};
function timingSeconds(engine:any,key:string):number{const spec=TIMING_SPEC[key];if(!spec)return 0;const n=engine?.timingSettings?.[key];return typeof n==="number"&&Number.isInteger(n)&&n>=spec[1]&&n<=spec[2]?n:spec[0];}
function timingMs(engine:any,key:string):number{return timingSeconds(engine,key)*1000;}
function timingSnapshot(engine:any){return Object.fromEntries(Object.keys(TIMING_SPEC).map(key=>[key,timingSeconds(engine,key)]));}
function nightRoleTimingKey(role:string):string{return role==="hunter_scent"?"hunter":role;}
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
function clearTransientAwakeningSplitCards(e:any, rows:any[], updates:any[], hostState:any=null){
 const rowById=new Map((rows||[]).map((row:any)=>[String(row.id),row]));
 for(const player of (e.players||[])){
  const row=rowById.get(String(player.id));
  const privateState={...(row?.private_state||{}),...(player.privateState||{})};
  const cards=Array.isArray(privateState.effectCards)?privateState.effectCards:[];
  const remaining=cards.filter((card:any)=>!(card?.transientUntilGameEnd===true||card?.splitVariant==="transient"||(String(card?.splitSkillCode||"").toUpperCase()==="AW-003"&&String(card?.id||"").includes("::AW-003::"))));
  if(remaining.length===cards.length)continue;
  privateState.effectCards=remaining;player.privateState=privateState;player.effectCards=remaining;
  const update=updates.find((item:any)=>String(item.player_id)===String(player.id));
  if(update)update.private_state=privateState;else updates.push({player_id:player.id,private_state:privateState});
  if(Array.isArray(hostState?.players))hostState.players=hostState.players.map((item:any)=>String(item.id)===String(player.id)?{...item,effectCards:remaining}:item);
 }
}

function invalidatePendingLegacy(e:any,p:any){const pending=Array.isArray(e.pendingLegacy)?e.pendingLegacy:[];const invalidated=pending.filter((item:any)=>String(item.targetPlayerId)===String(p?.id));if(!invalidated.length)return;e.pendingLegacy=pending.filter((item:any)=>String(item.targetPlayerId)!==String(p?.id));e.legacyHistory=Array.isArray(e.legacyHistory)?e.legacyHistory:[];for(const item of invalidated)e.legacyHistory.push({...item,status:"invalidated_target_eliminated",invalidatedAt:new Date().toISOString(),invalidatedRound:Number(e.round||1)});}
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
  if(e.pendingAwakeningGuard)return out({ok:true,pendingAwakeningGuard:e.pendingAwakeningGuard,status:r.status,phase:r.phase});
  if(e.pendingAwakeningFlame)return out({ok:true,pendingAwakeningFlame:e.pendingAwakeningFlame,status:r.status,phase:r.phase});
  // 主持人可强制结算：保留已写入 actions 的行动，跳过尚未提交行动的当前职业及后续职业。\n  e.nightComplete=true;e.activeRole=null;
  const players=Array.isArray(e.players)?e.players:[];
  const {data:privateStateRows,error:privateStateError}=await db.from("ww_players").select("id,private_state").eq("room_id",r.id);
  if(privateStateError)throw privateStateError;
  const privateStateByPlayer=new Map((privateStateRows||[]).map((row:any)=>[String(row.id),row.private_state||{}]));
  for(const p of players){p.privateState={...(p.privateState||{}),...(privateStateByPlayer.get(String(p.id))||{})};p.effectCards=Array.isArray(p.privateState.effectCards)?p.privateState.effectCards:[];}
  const actions=Array.isArray(e.actions)?e.actions:[];
  e.seerHistory=Array.isArray(e.seerHistory)?e.seerHistory:[];
  e.witchHistory=Array.isArray(e.witchHistory)?e.witchHistory:[];
  e.seerHistory.push(...actions.filter((a:any)=>a.type==="seer_check"));
  e.witchHistory.push(...actions.filter((a:any)=>a.type==="witch_save"||a.type==="witch_poison"));
  const livingWolfFaction=players.filter((p:any)=>alive(p)&&isWolfFactionMember(p));
  const wolves=livingWolfFaction.length===1?livingWolfFaction:livingWolfFaction.filter((p:any)=>p.factionAlias!=="反水者");
  const voteType=e.wolfVoteFinalType||(e.wolfRunoff?"wolf_runoff_vote":"wolf_vote");
  const wolfVotes=actions.filter((a:any)=>a.type===voteType&&wolves.some((p:any)=>p.id===a.playerId)&&players.some((p:any)=>p.id===a.targetPlayerId&&alive(p)&&!flameTargetBlocked(e,p)));
  const counts:Record<string,number>={};
  for(const a of wolfVotes)counts[a.targetPlayerId]=(counts[a.targetPlayerId]||0)+1;
  const values=Object.values(counts),max=values.length?Math.max(...values):0;
  const leaders=Object.keys(counts).filter(id=>counts[id]===max);
  const wolfTied=max>0&&leaders.length>1;
  const wolfTargetId=!wolfTied&&max>0?leaders[0]:null;
  // 集体袭击被反弹时，从实际投票给该目标的夜枭中随机选一人承担反弹。
  const wolfAttackVoters=wolfTargetId?wolfVotes.filter((a:any)=>String(a.targetPlayerId)===String(wolfTargetId)).map((a:any)=>String(a.playerId)):[];
  const wolfAttackSourceId=wolfAttackVoters.length?wolfAttackVoters[Math.floor(Math.random()*wolfAttackVoters.length)]:null;
  const save=actions.find((a:any)=>a.type==="witch_save");
  const poison=actions.find((a:any)=>a.type==="witch_poison"&&!flameTargetBlocked(e,players.find((p:any)=>p.id===a.targetPlayerId)));
  const deaths:{id:string;reason:string}[]=[];
  const updates:any[]=[];
  const publicEvents:string[]=[];
  const resolvedDeaths:{id:string;reason:string}[]=[];
  const effectEvents:any[]=[];
  const conflictPairKey=(a:string,b:string)=>[String(a||"").trim().toLowerCase(),String(b||"").trim().toLowerCase()].sort().join("::");
  const reboundFlamePairKey=conflictPairKey("反弹","烈焰重生");
  const {data:enabledConflictRules,error:conflictRulesError}=await db.from("acho_conflict_rules").select("*").eq("enabled",true);
  if(conflictRulesError)throw conflictRulesError;
  const reboundFlameRule=(enabledConflictRules||[]).find((rule:any)=>rule.conflict_type==="card_skill"&&conflictPairKey(rule.item_a,rule.item_b)===reboundFlamePairKey)||null;
  const conflictScopeMatches=(reboundOwner:any,flameOwner:any)=>{
   if(!reboundFlameRule?.holder_scope)return true; // 旧规则保持原有不限制持有者的行为
   const same=String(reboundOwner?.id||"")===String(flameOwner?.id||"");
   return reboundFlameRule.holder_scope==="same_player"?same:reboundFlameRule.holder_scope==="different_players"?!same:false;
  };
  const hasEnabledRebound=(player:any)=>{
   const ps=player?.privateState||{},cards=Array.isArray(ps.effectCards)?ps.effectCards:[];
   return Number(ps.effectCardsUsed||0)<2&&cards.some((card:any)=>(String(card.cardCode||"").toUpperCase()==="FANTAN"||String(card.name||"")==="反弹")&&ps.effectCardChoices?.[String(card.id)]?.decision==="use");
  };
  const hasAvailableFlame=(player:any)=>{
   const choice=player?.awakeningSkillChoices?.["AW-006"]||player?.privateState?.awakeningSkillChoices?.["AW-006"]||{};
   return choice.enabled===true&&e.awakeningFlameUsed?.[String(player.id)]!==true;
  };
  if(e.pendingConflictDecision&&(!reboundFlameRule||reboundFlameRule.resolution==="host_choice")){
   return out({ok:true,pendingConflict:true,pendingConflictDecision:e.pendingConflictDecision,status:r.status,phase:r.phase});
  }
  if(e.pendingConflictDecision&&reboundFlameRule&&reboundFlameRule.resolution!=="host_choice")delete e.pendingConflictDecision;
  const plannedConflictAttacks:any[]=[];
  if(wolfTargetId&&!save)plannedConflictAttacks.push({targetId:wolfTargetId,sourceId:wolfAttackSourceId,attackType:"knife"});
  if(poison?.targetPlayerId)plannedConflictAttacks.push({targetId:poison.targetPlayerId,sourceId:poison.playerId||null,attackType:"poison"});
  const scentShots=actions.filter((a:any)=>a.type==="hunter_scent_shot");
  for(const shot of scentShots)plannedConflictAttacks.push({targetId:shot.targetPlayerId,sourceId:shot.playerId||null,attackType:"sniper"});
  if(!reboundFlameRule||reboundFlameRule.resolution==="host_choice"){
   for(const attack of plannedConflictAttacks){
    const target=players.find((p:any)=>String(p.id)===String(attack.targetId)&&alive(p));
    const sourcePlayer=attack.sourceId?players.find((p:any)=>String(p.id)===String(attack.sourceId)&&alive(p)):null;
    if(target&&sourcePlayer&&hasEnabledRebound(target)&&hasAvailableFlame(sourcePlayer)&&conflictScopeMatches(target,sourcePlayer)){
     const pending={requestId:crypto.randomUUID(),conflictType:"card_skill",itemA:"反弹",itemB:"烈焰重生",holderScope:reboundFlameRule.holder_scope||"legacy_all",targetSeat:sourcePlayer.seat,targetName:sourcePlayer.name,attackType:attack.attackType,reboundOwnerId:target.id,reboundOwnerSeat:target.seat,reboundOwnerName:target.name,flameOwnerId:sourcePlayer.id,flameOwnerSeat:sourcePlayer.seat,flameOwnerName:sourcePlayer.name,createdAt:new Date().toISOString()};
     e.pendingConflictDecision=pending;
     const hostState={...(r.host_state||{}),pendingConflictDecision:pending};
     const publicState={...(r.public_state||{}),status:r.status,phase:r.phase,round:e.round||0};
     const {data:conflictVersion,error:conflictError}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hostState,p_status:r.status,p_phase:r.phase,p_player_updates:[],p_events:[{audience:"host",event_type:"conflict_decision_pending",payload:pending}]});
     if(conflictError){if(conflictError.code==="40001")return out({error:"state_conflict_retry"},409);throw conflictError;}
     return out({ok:true,pendingConflict:true,pendingConflictDecision:pending,version:conflictVersion,status:r.status,phase:r.phase});
    }
   }
  }
  const tryBuxin=(target:any,attackType:string,sourcePlayerId:string|null=null)=>{
   if(!target||!alive(target))return false;
   const privateState=structuredClone(target.privateState||{});
   const cards=Array.isArray(privateState.effectCards)?privateState.effectCards:[];
   const index=cards.findIndex((c:any)=>(String(c.cardCode||"").toUpperCase()==="BUXIN"||String(c.name||"")==="不信"));
   if(index<0)return false;
   const usageCount=Number(privateState.effectCardsUsed||0);
   if(usageCount>=2)return false;
   const [card]=cards.splice(index,1),usedAt=new Date().toISOString(),usageId=crypto.randomUUID();
   const usedCards=Array.isArray(privateState.usedEffectCards)?privateState.usedEffectCards.slice():[];
   usedCards.push({...card,usedCount:1,usedAt,usedUsageId:usageId,triggerType:attackType});
   privateState.effectCards=cards;privateState.usedEffectCards=usedCards;privateState.buxinUsed=true;privateState.effectCardsUsed=usageCount+1;
   target.privateState=privateState;target.effectCards=cards;
   updates.push({player_id:target.id,private_state:privateState});
   const source=sourcePlayerId?players.find((p:any)=>String(p.id)===String(sourcePlayerId)):null;
   effectEvents.push(
    {audience:"host",event_type:"effect_card_used",payload:{usageId,cardId:card.id,cardName:card.name||"不信",cardCode:"BUXIN",playerId:target.id,playerSeat:target.seat,playerName:target.name,effect:"buxin_immunity",triggerType:attackType,sourcePlayerId:source?.id||null,sourceSeat:source?.seat||null,outcome:"success"}},
    {audience:"player_private",recipient_player_id:target.id,event_type:"effect_card_executed",payload:{usageId,cardId:card.id,cardName:card.name||"不信",effect:"buxin_immunity",triggerType:attackType,message:"buxin_immunity_used"}}
   );
   return true;
  };
  const consumeRebound=(owner:any,attackType:string,source:any)=>{
   if(!owner||!source||!alive(owner)||!alive(source))return false;
   const ps=structuredClone(owner.privateState||{}),cards=Array.isArray(ps.effectCards)?ps.effectCards.slice():[];
   const used=Number(ps.effectCardsUsed||0);if(used>=2)return false;
   const index=cards.findIndex((c:any)=> (String(c.cardCode||"").toUpperCase()==="FANTAN"||String(c.name||"")==="反弹")&&ps.effectCardChoices?.[String(c.id)]?.decision==="use");
   if(index<0)return false;
   const [card]=cards.splice(index,1),usageId=crypto.randomUUID(),usedAt=new Date().toISOString();
   ps.effectCards=cards;ps.effectCardsUsed=used+1;ps.usedEffectCards=[...(Array.isArray(ps.usedEffectCards)?ps.usedEffectCards:[]),{...card,usedCount:1,usedAt,usedUsageId:usageId,triggerType:attackType,reflectedSourcePlayerId:source.id}];
   owner.privateState=ps;owner.effectCards=cards;
   const existing=updates.find((u:any)=>String(u.player_id)===String(owner.id));
   if(existing)existing.private_state=ps;else updates.push({player_id:owner.id,private_state:ps});
   effectEvents.push(
    {audience:"host",event_type:"effect_card_used",payload:{usageId,cardId:card.id,cardName:card.name||"反弹",cardCode:"FANTAN",playerId:owner.id,playerSeat:owner.seat,playerName:owner.name,effect:"rebound",triggerType:attackType,sourcePlayerId:source.id,sourceSeat:source.seat,outcome:"success"}},
    {audience:"player_private",recipient_player_id:owner.id,event_type:"effect_card_executed",payload:{usageId,cardId:card.id,cardName:card.name||"反弹",effect:"rebound",triggerType:attackType,message:"rebound_executed",sourceSeat:source.seat}}
   );
   return true;
  };
  const applyFirstAssignedDefense=(target:any,attackType:string,source:any)=>{
   const ps=target?.privateState||{},cards=Array.isArray(ps.effectCards)?ps.effectCards:[];
   if(Number(ps.effectCardsUsed||0)>=2)return "none";
   const first=cards.find((card:any)=>{
    const code=String(card.cardCode||"").toUpperCase();
    if(code==="BUXIN"||String(card.name||"")==="不信")return ["knife","poison","sniper"].includes(attackType);
    if(code==="FANTAN"||String(card.name||"")==="反弹")return ps.effectCardChoices?.[String(card.id)]?.decision==="use"&&!!source&&alive(source)&&(!deaths.some((x:any)=>String(x.id)===String(source.id))||deaths.some((x:any)=>String(x.id)===String(source.id)&&x.attackType==="scent_shooter_sacrifice"));
    return false;
   });
   if(!first)return "none";
   const code=String(first.cardCode||"").toUpperCase();
   if(code==="BUXIN"||String(first.name||"")==="不信")return tryBuxin(target,attackType,source?.id||null)?"immune":"none";
   if(code==="FANTAN"||String(first.name||"")==="反弹")return consumeRebound(target,attackType,source)?"rebound":"none";
   return "none";
  };
  const addAttack=(targetId:string,reason:string,attackType:string,sourcePlayerId:string|null=null)=>{
   let target=players.find((p:any)=>String(p.id)===String(targetId)&&alive(p));
   let source=sourcePlayerId?players.find((p:any)=>String(p.id)===String(sourcePlayerId)&&alive(p)):null;
   if(!target||deaths.some(d=>d.id===target.id)||(["knife","poison"].includes(attackType)&&flameTargetBlocked(e,target)))return;
   // 同时持有不信并启用反弹时，按发牌顺序优先处理第一张符合本次攻击条件的卡。
   const reboundFlameInteraction=!!(reboundFlameRule&&hasEnabledRebound(target)&&hasAvailableFlame(source)&&conflictScopeMatches(target,source));
   if(reboundFlameInteraction){
    effectEvents.push({audience:"host",event_type:"conflict_rule_applied",payload:{conflictType:"card_skill",itemA:"反弹",itemB:"烈焰重生",resolution:reboundFlameRule.resolution,holderScope:reboundFlameRule.holder_scope||"legacy_all",targetSeat:source.seat,targetName:source.name,reboundOwnerSeat:target.seat,reboundOwnerName:target.name,attackType,createdAt:new Date().toISOString()}});
   }
   const firstDefense=reboundFlameInteraction&&reboundFlameRule.resolution==="both_cancel"?"none":applyFirstAssignedDefense(target,attackType,source);
   if(firstDefense==="immune")return;
   // 寻香狙击者必定殉身；若目标反弹，狙击者原本的殉身不重复结算。
   if(source&&deaths.some(x=>String(x.id)===String(source.id)&&x.attackType==="scent_shooter_sacrifice")){
    if(firstDefense==="rebound"){
     effectEvents.push({audience:"screen",event_type:"effect_card_rebound",payload:{fromSeat:target.seat,toSeat:source.seat,attackType}});
     publicEvents.push("反弹生效，攻击已反向传递");
     return;
    }
   }
   let currentReason=reason;
   if(firstDefense==="rebound"){
    effectEvents.push({audience:"screen",event_type:"effect_card_rebound",payload:{fromSeat:target.seat,toSeat:source.seat,attackType}});
    publicEvents.push("反弹生效，攻击已反向传递");
    const previous=target;target=source;source=previous;
    if(deaths.some(x=>x.id===target.id)||(["knife","poison"].includes(attackType)&&flameTargetBlocked(e,target)))return;
    currentReason="被反弹攻击击中出局";
    while(source&&alive(source)&&!deaths.some(x=>String(x.id)===String(source.id))){
     const defense=applyFirstAssignedDefense(target,attackType,source);
     if(defense==="immune")return;
     if(defense!=="rebound")break;
     effectEvents.push({audience:"screen",event_type:"effect_card_rebound",payload:{fromSeat:target.seat,toSeat:source.seat,attackType}});
     publicEvents.push("反弹生效，攻击已反向传递");
     const previousTarget=target;target=source;source=previousTarget;
     if(deaths.some(x=>x.id===target.id)||(["knife","poison"].includes(attackType)&&flameTargetBlocked(e,target)))return;
     currentReason="被反弹攻击击中出局";
    }
   }
   deaths.push({id:target.id,reason:currentReason,sourcePlayerId:source?.id||null,attackType});
  };
  if(wolfTied)e.publicEvents=[...(e.publicEvents||[]),e.wolfRunoff?"夜枭第二轮袭击仍平票，今晚无人被袭击":"夜枭袭击投票平票，今晚无人被袭击"].slice(-30);
  if(wolfTargetId&&!save)addAttack(wolfTargetId,"昨夜出局","knife",wolfAttackSourceId);
  if(poison?.targetPlayerId)addAttack(poison.targetPlayerId,"昨夜中毒出局","poison",poison.playerId||null);
  
  for(const shot of scentShots){
   const shooter=players.find((p:any)=>p.id===shot.playerId&&alive(p));
   const target=players.find((p:any)=>p.id===shot.targetPlayerId&&alive(p));
   if(shooter&&!deaths.some(d=>d.id===shooter.id))deaths.push({id:shooter.id,reason:"发动寻香魅影狙击后殉身",attackType:"scent_shooter_sacrifice"});
   // 狙击目标按正常死亡流程结算：触发「不信」「反弹」、守护及烈焰重生；狙击者自身另列必定殉身，不受守护或烈焰保护。
   if(target&&!deaths.some(d=>d.id===target.id))addAttack(target.id,"被寻香魅影狙击出局","sniper",shot.playerId||null);
  }
  const scentShooterIds=new Set(scentShots.map((a:any)=>a.playerId));
  deaths.sort((a:any,b:any)=>Number(scentShooterIds.has(b.id))-Number(scentShooterIds.has(a.id)));
  const pendingHunters=Array.isArray(e.pendingHunters)?e.pendingHunters:[];
  if(Array.isArray(e.pendingNightResolvedDeaths))resolvedDeaths.push(...e.pendingNightResolvedDeaths);
  if(Array.isArray(e.pendingNightPublicEvents))publicEvents.push(...e.pendingNightPublicEvents);
  delete e.pendingNightResolvedDeaths;delete e.pendingNightPublicEvents;if(Array.isArray(e.pendingNightDeaths)){deaths.splice(0,deaths.length,...e.pendingNightDeaths);delete e.pendingNightDeaths;}if(Array.isArray(e.pendingNightEffectEvents)){effectEvents.splice(0,effectEvents.length,...e.pendingNightEffectEvents);delete e.pendingNightEffectEvents;}
  for(const d of deaths){
   const p=players.find((x:any)=>x.id===d.id);
   if(!p||!alive(p)||(e.pendingNightFlameProtectedTargets||[]).includes(String(p.id))||(["knife","poison"].includes(d.attackType)&&flameTargetBlocked(e,p)))continue;
   const prior=(e.awakeningGuardResolutions||{})[p.id];
   const scentShooterSacrifice=d.attackType==="scent_shooter_sacrifice";
   const guard=scentShooterSacrifice||prior?null:(Array.isArray(e.awakeningGuards)?e.awakeningGuards:[]).find((g:any)=>g.targetPlayerId===p.id&&!g.used&&!g.triggered&&players.some((x:any)=>x.id===g.guardianPlayerId&&alive(x)));
   if(guard){
    const pending={requestId:crypto.randomUUID(),guardianPlayerId:guard.guardianPlayerId,guardianSeat:guard.guardianSeat,targetPlayerId:p.id,targetSeat:p.seat,targetName:p.name,guardianName:guard.guardianName,reason:d.reason,source:"night",createdAt:new Date().toISOString()};
    e.pendingAwakeningGuard=pending;e.pendingHunters=pendingHunters;e.pendingNightResolvedDeaths=resolvedDeaths;e.pendingNightPublicEvents=publicEvents;e.pendingNightDeaths=deaths.map((d:any)=>({...d}));e.pendingNightEffectEvents=effectEvents.map((x:any)=>({...x}));
    const hostState={...(r.host_state||{}),pendingAwakeningGuard:pending};
    const publicState={...(r.public_state||{}),status:r.status,phase:r.phase,round:e.round||0};
    const {data:guardVersion,error:guardError}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hostState,p_status:r.status,p_phase:r.phase,p_player_updates:updates,p_events:[{audience:"host",event_type:"awakening_guard_pending",payload:{requestId:pending.requestId,guardianSeat:guard.guardianSeat,targetSeat:p.seat,reason:d.reason}}]});
    if(guardError){if(guardError.code==="40001")return out({error:"state_conflict_retry"},409);throw guardError;}
    return out({ok:true,status:r.status,phase:r.phase,pendingAwakeningGuard:{requestId:pending.requestId,guardianSeat:pending.guardianSeat,targetSeat:pending.targetSeat},version:guardVersion});
   }
   if(prior?.decision==="success"){delete e.awakeningGuardResolutions[p.id];publicEvents.push("守护成功");continue;}
   const actualDeath=prior?.decision==="failure"?players.find((x:any)=>x.id===prior.guardianPlayerId):p;
   if(!actualDeath||!alive(actualDeath))continue;
   const actualReason=actualDeath.id!==p.id?"守护失败，守护者替目标承受死亡":d.reason;
   const flameResolution=(e.awakeningFlameResolutions||{})[String(actualDeath.id)];
   if(!scentShooterSacrifice&&flameResolution?.source==="night"&&flameResolution.confirmed===true&&flameResolution.applied!==true&&Number(flameResolution.round)===Number(e.round||1)&&String(flameResolution.reason||"")===actualReason){
    e.awakeningFlameResolutions[String(actualDeath.id)]={...flameResolution,applied:true,appliedAt:new Date().toISOString()};
    if(prior)delete e.awakeningGuardResolutions[p.id];
    continue;
   }
   const flameChoice=actualDeath.awakeningSkillChoices?.["AW-006"]||actualDeath.privateState?.awakeningSkillChoices?.["AW-006"]||{};
   if(!scentShooterSacrifice&&flameChoice.enabled===true&&e.awakeningFlameUsed?.[String(actualDeath.id)]!==true){
    if(flameV2(e)&&activateFlameGrace(e,actualDeath,"night",actualReason,"night",effectEvents)){
     e.pendingNightFlameProtectedTargets=[...new Set([...(e.pendingNightFlameProtectedTargets||[]),String(p.id)])];
     if(prior)delete e.awakeningGuardResolutions[p.id];
     continue;
    }
    const pending={requestId:crypto.randomUUID(),playerId:actualDeath.id,seat:actualDeath.seat,name:actualDeath.name,reason:actualReason,source:"night",round:Number(e.round||1),phase:"night",createdAt:new Date().toISOString()};
    e.pendingAwakeningFlame=pending;e.pendingHunters=pendingHunters;e.pendingNightResolvedDeaths=resolvedDeaths;e.pendingNightPublicEvents=publicEvents;e.pendingNightDeaths=deaths.map((d:any)=>({...d}));e.pendingNightEffectEvents=effectEvents.map((x:any)=>({...x}));
    const hostState={...(r.host_state||{}),pendingAwakeningFlame:pending};
    const publicState={...(r.public_state||{}),status:r.status,phase:r.phase,round:e.round||0};
    const {data:flameVersion,error:flameError}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hostState,p_status:r.status,p_phase:r.phase,p_player_updates:updates,p_events:[{audience:"host",event_type:"awakening_flame_rebirth_pending",payload:{requestId:pending.requestId,playerId:actualDeath.id,playerSeat:actualDeath.seat,playerName:actualDeath.name,reason:actualReason,source:"night",round:pending.round}}]});
    if(flameError){if(flameError.code==="40001")return out({error:"state_conflict_retry"},409);throw flameError;}
    return out({ok:true,status:r.status,phase:r.phase,pendingAwakeningFlame:{requestId:pending.requestId,playerSeat:pending.seat,reason:pending.reason},version:flameVersion});
   }
   if(prior)delete e.awakeningGuardResolutions[p.id];
   endFlameGrace(e,actualDeath,"other_death",effectEvents);
   actualDeath.alive=false;actualDeath.eliminatedRound=Number(e.round||1);invalidatePendingLegacy(e,actualDeath);
   if(String(actualDeath.awakeningBaseRole||actualDeath.privateState?.awakeningBaseRole||actualDeath.originalRole||actualDeath.role)==="witch"&&(actualDeath.awakeningSkillChoices?.["AW-002"]||actualDeath.privateState?.awakeningSkillChoices?.["AW-002"])?.enabled===true)actualDeath.awakeningScentDeathRound=Number(e.round||1);
   if(actualDeath.id!==p.id){d.id=actualDeath.id;d.reason=actualReason;}
   resolvedDeaths.push(d);
   const existingPlayerUpdate=updates.find((u:any)=>String(u.player_id)===String(actualDeath.id));if(existingPlayerUpdate)existingPlayerUpdate.is_alive=false;else updates.push({player_id:actualDeath.id,is_alive:false});
   publicEvents.push(prior?.decision==="failure"?"守护失败":d.reason);
   const hasHunterSkill=(actualDeath.role==="hunter"||actualDeath.copiedRole==="hunter"||actualDeath.stolenRoleSkill==="hunter"||actualDeath.privateState?.stolenRoleSkill==="hunter"||actualDeath.privateState?.borrowedSkill?.role==="hunter")&&!(actualDeath.privateState?.borrowedSkillLock?.role==="hunter"&&Number(actualDeath.privateState?.borrowedSkillLock?.round)===Number(e.round||1)&&(actualDeath.privateState?.borrowedSkillLock?.source!=="YIHUA"||r.phase==="night"));
   if(hasHunterSkill&&(d.reason!=="昨夜中毒出局"||(e.rules||{}).hunterPoisonShot===true))pendingHunters.push(actualDeath.seat);
  }
  delete e.pendingNightResolvedDeaths;delete e.pendingNightPublicEvents;delete e.pendingNightFlameProtectedTargets;
  // Complete the extra night first, then force the scheduled expiry before victory is evaluated.
  for(const p of dueFlamePlayers(e,players,"night")){
   endFlameGrace(e,p,"expired",effectEvents);p.alive=false;p.is_alive=false;p.eliminatedRound=Number(e.round||1);invalidatePendingLegacy(e,p);
   if(String(p.awakeningBaseRole||p.privateState?.awakeningBaseRole||p.originalRole||p.role)==="witch"&&(p.awakeningSkillChoices?.["AW-002"]||p.privateState?.awakeningSkillChoices?.["AW-002"])?.enabled===true)p.awakeningScentDeathRound=Number(e.round||1);
   const existing=updates.find((u:any)=>String(u.player_id)===String(p.id));if(existing)existing.is_alive=false;else updates.push({player_id:p.id,is_alive:false});
   resolvedDeaths.push({id:p.id,reason:"烈焰重生延寿期满"});publicEvents.push("玩家出局");
   effectEvents.push({audience:"host",event_type:"player_eliminated",payload:{playerId:p.id,seat:p.seat,name:p.name,reason:"烈焰重生延寿期满",round:Number(e.round||1)}},{audience:"screen",event_type:"player_eliminated",payload:{seat:p.seat,name:p.name,reason:"玩家出局",round:Number(e.round||1)}});
  }
  if(!resolvedDeaths.length&&!publicEvents.length)publicEvents.push("昨夜是平安夜");
  e.lastNight={wolfTargetId,witchSave:!!save,poisonTargetId:poison?.targetPlayerId||null,deaths:resolvedDeaths.map(d=>({playerId:d.id,reason:d.reason})),wolfTied};
  const playerLabel=(id:string)=>{const p=players.find((x:any)=>x.id===id);return p?{playerId:p.id,seat:p.seat,name:p.name}:null;};
  const seerChecks=actions.filter((a:any)=>a.type==="seer_check").flatMap((a:any)=>{const target=players.find((p:any)=>p.id===a.targetPlayerId);const second=players.find((p:any)=>p.id===a.secondTargetPlayerId);const rows:any[]=[{seer:playerLabel(a.playerId),target:playerLabel(a.targetPlayerId),result:target?(getFactionAlignment(target)==="wolf"?"夜枭":"好人"):"目标不存在",doubleCheck:!!second,which:"first"}];if(second)rows.push({seer:playerLabel(a.playerId),target:playerLabel(a.secondTargetPlayerId),result:getFactionAlignment(second)==="wolf"?"夜枭":"好人",doubleCheck:true,which:"second"});return rows;});
  const wolfVoteRows=actions.filter((a:any)=>["wolf_vote","wolf_runoff_vote"].includes(a.type)&&wolves.some((p:any)=>p.id===a.playerId)).map((a:any)=>({roundType:a.type==="wolf_runoff_vote"?"第二轮":"第一轮",voter:playerLabel(a.playerId),target:playerLabel(a.targetPlayerId)}));
  const countRows=Object.entries(counts).map(([id,count])=>({target:playerLabel(id),votes:count}));
  const witchActions=actions.filter((a:any)=>["witch_save","witch_poison"].includes(a.type)).map((a:any)=>({action:a.type==="witch_save"?"解药":"毒药",target:playerLabel(a.targetPlayerId)}));
  e.nightHistory=Array.isArray(e.nightHistory)?e.nightHistory:[];
  e.nightHistory.push({round:e.round||1,at:Date.now(),wolfVotes:wolfVoteRows,wolfCounts:countRows,wolfTied,wolfTieTargets:leaders.map(playerLabel).filter(Boolean),wolfFinalTarget:playerLabel(wolfTargetId),witchActions,seerChecks,scentShots:scentShots.map(a=>({hunter:playerLabel(a.playerId),target:playerLabel(a.targetPlayerId)})),deathResults:resolvedDeaths.map(d=>({target:playerLabel(d.id),reason:d.reason}))});

  e.actions=[];e.activeRole=null;e.nightComplete=false;e.pendingHunters=pendingHunters;e.wolfRunoff=false;e.wolfRunoffCandidates=[];e.wolfRunoffDeadline=null;e.wolfTurnDeadline=null;e.wolfVoteFinalType=null;
  e.publicEvents=[...(e.publicEvents||[]),...publicEvents].slice(-30);
  const pendingRevives=Array.isArray(e.pendingRevives)?e.pendingRevives:[];
  const revivedForPublic:any[]=[];
  for(const item of pendingRevives){const target=players.find((p:any)=>p.id===item.targetPlayerId);if(!target||target.alive!==false)continue;target.alive=true;if(item.role)target.role=item.role;pendingHunters.splice(0,pendingHunters.length,...pendingHunters.filter((seat:number)=>Number(seat)!==Number(target.seat)));updates.push({player_id:target.id,is_alive:true,role:target.role});const reviveEvent={text:"玩家复活",seat:target.seat,name:target.name};(e.publicEvents??=[]).push(reviveEvent);revivedForPublic.push(reviveEvent);}
  e.pendingRevives=[];
  let status="in_game",phase="day",winner=null,winReason=null;
  if(pendingHunters.length){
   phase="hunter";e.resumePhase="day";
   // Match the existing daytime hunter flow: 3s intro, then 10s to act.
   const hunterStart=Date.now();e.hunterIntroDeadline=hunterStart+3000;e.hunterTurnDeadline=hunterStart+3000+timingMs(e,"hunter");
  }
  else{
   delete e.hunterIntroDeadline;delete e.hunterTurnDeadline;
   const result=evaluateFactionVictory(players,e.rules);
   if(result){status="ended";phase="ended";winner=result.winner;winReason=result.reason;e.winner=winner;e.winReason=winReason;}
  }
  e.status=status;e.phase=phase;
  if(status==="ended")clearTransientAwakeningSplitCards(e,privateStateRows,updates);
  const hostPlayers=players.map((p:any)=>({...p,roleName:({villager:"平民",wolf:"夜枭",witch:"掌药者",hunter:"游侠",seer:"言灵师"} as any)[p.role]}));
  const hostState={...(r.host_state||{}),screenControlMode:"auto",screenScene:phase==="hunter"?"elimination":"day",screenTitle:phase==="hunter"?"玩家出局":"天亮了",screenMessage:phase==="hunter"?"夜晚结算完成，等待游侠反击":"天亮了，请存活玩家开始发言",room:{...(r.host_state?.room||{}),status,phase,round:e.round},screenScene:status==="ended"?"victory":phase==="hunter"?"elimination":"day",screenTitle:status==="ended"?"本局胜利":phase==="hunter"?"玩家出局":"天亮了",screenMessage:status==="ended"?(winReason||((winner||"光明阵营")+"获胜！")):phase==="hunter"?"夜晚结算完成，等待游侠反击":"天亮了，请存活玩家开始发言",players:hostPlayers,actions:[],activeRole:null,nightComplete:false,pendingHunterSeat:pendingHunters[0]||null,pendingAwakeningGuard:e.pendingAwakeningGuard||null,pendingAwakeningFlame:e.pendingAwakeningFlame||null,lastNight:e.lastNight,winner,winReason};
  const publicState={...(r.public_state||{}),status,phase,round:e.round,players:players.map((p:any)=>({id:p.id,seat:p.seat,name:p.name,alive:alive(p),online:p.online})),events:[...(r.public_state?.events||[]),...publicEvents,"夜间结算完成",...revivedForPublic].slice(-30),winner,winReason};
  const events=[...effectEvents,
   {audience:"host",event_type:"night_resolved",payload:{phase,status,deaths:resolvedDeaths.map(d=>({playerId:d.id,reason:d.reason})),wolfTargetId,witchSaved:!!save,poisonTargetId:poison?.targetPlayerId||null,pendingHunterSeat:pendingHunters[0]||null,winner,winReason}},
   ];
  const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hostState,p_status:status,p_phase:phase,p_player_updates:updates,p_events:events});
  if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
  return out({ok:true,version:v,status,phase,deathCount:deaths.length,pendingHunterSeat:pendingHunters[0]||null,winner,winReason});
 }catch(err){console.error("acho-werewolf-resolve-night",err);return out({error:"internal_error"},500);}
});