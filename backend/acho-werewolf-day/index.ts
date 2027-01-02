import { flameV2,activateFlameGrace,flameTargetBlocked,dueFlamePlayers,endFlameGrace } from "./flame-grace.js";
import { createClient } from "npm:@supabase/supabase-js@2";
import { evaluateFactionVictory, isWolfFactionMember } from "./faction-runtime.js";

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

function invalidatePendingLegacy(e:any,p:any){const pending=Array.isArray(e.pendingLegacy)?e.pendingLegacy:[];const invalidated=pending.filter((item:any)=>String(item.targetPlayerId)===String(p?.id));if(!invalidated.length)return; e.pendingLegacy=pending.filter((item:any)=>String(item.targetPlayerId)!==String(p?.id));e.legacyHistory=Array.isArray(e.legacyHistory)?e.legacyHistory:[];for(const item of invalidated)e.legacyHistory.push({...item,status:"invalidated_target_eliminated",invalidatedAt:new Date().toISOString(),invalidatedRound:Number(e.round||1)});}
const roleName:Record<string,string>={villager:"平民",wolf:"夜枭",witch:"掌药者",hunter:"游侠",seer:"言灵师"};
function victory(players:any[],rules:any){
 return evaluateFactionVictory(players,rules);
}
function die(e:any,p:any,reason:string,attackType:string,updates:any[],events:any[],sourcePlayerId:string|null=null,skipAwakeningFlame=false){
 if(!p||!alive(p))return false;
 const defenseState=p.privateState||{},defenseCards=Array.isArray(defenseState.effectCards)?defenseState.effectCards:[];
 const defenseSource=sourcePlayerId?(e.players||[]).find((x:any)=>String(x.id)===String(sourcePlayerId)&&alive(x)):null;
 const firstDefense=Number(defenseState.effectCardsUsed||0)<2?defenseCards.find((c:any)=>{
  const code=String(c.cardCode||"").toUpperCase();
  if((code==="BUXIN"||String(c.name||"")==="不信")&&attackType==="sniper")return true;
  if((code==="FANTAN"||String(c.name||"")==="反弹")&&defenseState.effectCardChoices?.[String(c.id)]?.decision==="use"&&defenseSource)return true;
  return false;
 }):null;
 const firstDefenseCode=String(firstDefense?.cardCode||"").toUpperCase();
 if(attackType==="sniper"&&(firstDefenseCode==="BUXIN"||String(firstDefense?.name||"")==="不信")){
  const privateState=structuredClone(p.privateState||{});
  {
   const cards=Array.isArray(privateState.effectCards)?privateState.effectCards:[];
   const index=cards.findIndex((c:any)=>(String(c.cardCode||"").toUpperCase()==="BUXIN"||String(c.name||"")==="不信"));
   if(index>=0&&Number(privateState.effectCardsUsed||0)<2){
    const [card]=cards.splice(index,1),usedAt=new Date().toISOString(),usageId=crypto.randomUUID();
    const usedCards=Array.isArray(privateState.usedEffectCards)?privateState.usedEffectCards.slice():[];
    usedCards.push({...card,usedCount:1,usedAt,usedUsageId:usageId,triggerType:"sniper"});
    privateState.effectCards=cards;privateState.usedEffectCards=usedCards;privateState.buxinUsed=true;privateState.effectCardsUsed=Number(privateState.effectCardsUsed||0)+1;
    p.privateState=privateState;p.effectCards=cards;
    updates.push({player_id:p.id,private_state:privateState});
    const source=sourcePlayerId?(e.players||[]).find((x:any)=>String(x.id)===String(sourcePlayerId)):null;
    events.push(
     {audience:"host",event_type:"effect_card_used",payload:{usageId,cardId:card.id,cardName:card.name||"不信",cardCode:"BUXIN",playerId:p.id,playerSeat:p.seat,playerName:p.name,effect:"buxin_immunity",triggerType:"sniper",sourcePlayerId:source?.id||null,sourceSeat:source?.seat||null,outcome:"success"}},
     {audience:"player_private",recipient_player_id:p.id,event_type:"effect_card_executed",payload:{usageId,cardId:card.id,cardName:card.name||"不信",effect:"buxin_immunity",triggerType:"sniper",message:"buxin_immunity_used"}}
    );
    return false;
   }
  }
 }
 if(sourcePlayerId&&(firstDefenseCode==="FANTAN"||String(firstDefense?.name||"")==="反弹")){
  const source=(e.players||[]).find((x:any)=>String(x.id)===String(sourcePlayerId)&&alive(x));
  const ps=structuredClone(p.privateState||{}),cards=Array.isArray(ps.effectCards)?ps.effectCards.slice():[];
  const used=Number(ps.effectCardsUsed||0),index=cards.findIndex((c:any)=>(String(c.cardCode||"").toUpperCase()==="FANTAN"||String(c.name||"")==="反弹")&&ps.effectCardChoices?.[String(c.id)]?.decision==="use");
  if(source&&index>=0&&used<2){
   const [card]=cards.splice(index,1),usageId=crypto.randomUUID(),usedAt=new Date().toISOString();
   ps.effectCards=cards;ps.effectCardsUsed=used+1;ps.usedEffectCards=[...(Array.isArray(ps.usedEffectCards)?ps.usedEffectCards:[]),{...card,usedCount:1,usedAt,usedUsageId:usageId,triggerType:attackType,reflectedSourcePlayerId:source.id}];
   p.privateState=ps;p.effectCards=cards;
   const existing=updates.find((u:any)=>String(u.player_id)===String(p.id));if(existing)existing.private_state=ps;else updates.push({player_id:p.id,private_state:ps});
   events.push(
    {audience:"host",event_type:"effect_card_used",payload:{usageId,cardId:card.id,cardName:card.name||"反弹",cardCode:"FANTAN",playerId:p.id,playerSeat:p.seat,playerName:p.name,effect:"rebound",triggerType:attackType,sourcePlayerId:source.id,sourceSeat:source.seat,outcome:"success"}},
    {audience:"player_private",recipient_player_id:p.id,event_type:"effect_card_executed",payload:{usageId,cardId:card.id,cardName:card.name||"反弹",effect:"rebound",triggerType:attackType,message:"rebound_executed",sourceSeat:source.seat}},
    {audience:"screen",event_type:"effect_card_rebound",payload:{fromSeat:p.seat,toSeat:source.seat,attackType}}
   );
   (e.publicEvents??=[]).push("反弹生效，攻击已反向传递");
   die(e,source,"被反弹攻击击中出局",attackType,updates,events,p.id);
   return false; // 原目标已成功反弹，不应被调用方继续标记为出局。
  }
 }
 const prior=(e.awakeningGuardResolutions||{})[p.id];
 const guard=prior?null:(Array.isArray(e.awakeningGuards)?e.awakeningGuards:[]).find((g:any)=>g.targetPlayerId===p.id&&!g.used&&!g.triggered&&(e.players||[]).some((x:any)=>x.id===g.guardianPlayerId&&alive(x)));
 if(guard){
  const pending={requestId:crypto.randomUUID(),guardianPlayerId:guard.guardianPlayerId,guardianSeat:guard.guardianSeat,targetPlayerId:p.id,targetSeat:p.seat,targetName:p.name,guardianName:guard.guardianName,reason,source:"day",createdAt:new Date().toISOString()};
  e.pendingAwakeningGuard=pending;e.pendingDayDeath={targetPlayerId:p.id,reason,source:"day",resumePhase:e.phase==="hunter"?(e.resumePhase||"day"):"day"};
  return false;
 }
 if(prior?.decision==="success"){delete e.awakeningGuardResolutions[p.id];return false;}
 const actual=prior?.decision==="failure"?(e.players||[]).find((x:any)=>x.id===prior.guardianPlayerId):p;
 if(prior)delete e.awakeningGuardResolutions[p.id];
 if(!actual||!alive(actual))return false;
 const actualReason=actual.id===p.id?reason:"守护失败，守护者替目标承受死亡";
 const flameChoice=actual.awakeningSkillChoices?.["AW-006"]||actual.privateState?.awakeningSkillChoices?.["AW-006"]||{};
 if((!skipAwakeningFlame||actual.id!==p.id)&&flameChoice.enabled===true&&e.awakeningFlameUsed?.[String(actual.id)]!==true){
  if(flameV2(e)&&activateFlameGrace(e,actual,"day",actualReason,e.phase,events))return false;
  const pending={requestId:crypto.randomUUID(),playerId:actual.id,seat:actual.seat,name:actual.name,reason:actualReason,source:"day",round:Number(e.round||1),phase:e.phase,createdAt:new Date().toISOString()};
  e.pendingAwakeningFlame=pending;e.pendingDayDeath={targetPlayerId:actual.id,reason:actualReason,source:"day",resumePhase:e.phase==="hunter"?(e.resumePhase||"day"):"day",flameRebirth:true};
  return false;
 }
 endFlameGrace(e,actual,"other_death",events);
 actual.alive=false;actual.eliminatedRound=Number(e.round||1);actual.lastWords=null;invalidatePendingLegacy(e,actual);
 const deathUpdate=updates.find((u:any)=>String(u.player_id)===String(actual.id));if(deathUpdate)deathUpdate.is_alive=false;else updates.push({player_id:actual.id,is_alive:false});
 if(String(actual.awakeningBaseRole||actual.privateState?.awakeningBaseRole||actual.originalRole||actual.role)==="witch"&&(actual.awakeningSkillChoices?.["AW-002"]||actual.privateState?.awakeningSkillChoices?.["AW-002"])?.enabled===true)actual.awakeningScentDeathRound=Number(e.round||1);
 const hunterSkillLocked=actual.privateState?.borrowedSkillLock?.role==="hunter"&&Number(actual.privateState?.borrowedSkillLock?.round)===Number(e.round||1)&&(actual.privateState?.borrowedSkillLock?.source!=="YIHUA"||e.phase==="night");
 if(!hunterSkillLocked&&(actual.copiedRole==="hunter"||actual.stolenRoleSkill==="hunter"||actual.privateState?.stolenRoleSkill==="hunter"||actual.role==="hunter"))e.pendingHunters.push(actual.seat);
 (e.publicEvents??=[]).push({text:actualReason,seat:actual.seat,name:actual.name});
 return true;
}
function hasNightRole(players:any[],role:string){
 return players.some((p:any)=>{
  if(isWolfFactionMember(p))return false;
  const baseRole=String(p.awakeningBaseRole||p.privateState?.awakeningBaseRole||p.originalRole||p.role||"");
  const nativeRole=p.role===role||(role==="seer"&&baseRole==="seer"&&p.awakeningSkillChoices?.["AW-002"]?.enabled===true);
  const stolenRole=p.stolenRoleSkill===role||p.privateState?.stolenRoleSkill===role;
  const copiedRole=p.copiedRole===role&&(role!=="seer"||p.copiedSkillUsed!==true)&&(role!=="witch"||p.stolenPotion?.used!==true);
  return (nativeRole&&!(role==="witch"&&p.awakeningSkillChoices?.["AW-002"]?.enabled===true))||stolenRole||copiedRole;
 });
}
function finishAfterDeaths(e:any,players:any[],resume:string,updates:any[]=[],events:any[]=[]){
 if(e.pendingAwakeningGuard||e.pendingAwakeningFlame||e.pendingDayDeath)return null;
 if(e.pendingHunters.length){e.resumePhase=resume;e.phase="hunter";e.hunterIntroDeadline=Date.now()+3000;e.hunterTurnDeadline=Date.now()+3000+timingMs(e,"hunter");return null;}
 // Expire only after a final daytime ballot and any resulting adjudication/hunter action.
 if(resume==="day"&&flameV2(e)&&Number(e.awakeningFlameDayBoundary||0)>0){
  for(const p of dueFlamePlayers(e,players,"day")){
   endFlameGrace(e,p,"expired",events);p.alive=false;p.is_alive=false;p.eliminatedRound=Number(e.round||1);p.lastWords=null;invalidatePendingLegacy(e,p);
   const existing=updates.find((u:any)=>String(u.player_id)===String(p.id));if(existing)existing.is_alive=false;else updates.push({player_id:p.id,is_alive:false});
   if(String(p.awakeningBaseRole||p.privateState?.awakeningBaseRole||p.originalRole||p.role)==="witch"&&(p.awakeningSkillChoices?.["AW-002"]||p.privateState?.awakeningSkillChoices?.["AW-002"])?.enabled===true)p.awakeningScentDeathRound=Number(e.round||1);
   (e.publicEvents??=[]).push({text:"玩家出局",seat:p.seat,name:p.name});
   events.push({audience:"host",event_type:"player_eliminated",payload:{playerId:p.id,seat:p.seat,name:p.name,reason:"烈焰重生延寿期满",round:Number(e.round||1)}},{audience:"screen",event_type:"player_eliminated",payload:{seat:p.seat,name:p.name,reason:"玩家出局",round:Number(e.round||1)}});
  }
  delete e.awakeningFlameDayBoundary;
 }
 // AW-002「余香归来」必须在胜负判定前结算，避免玩家本应复活却先被判定结束游戏。
 if(resume==="night"){
  e.round=(e.round||1)+1;
  if(Number(e.round)>3){
   const expiredAt=new Date().toISOString(),expired:any[]=[];
   for(const p of players){
    const privateState=structuredClone(p.privateState||{});
    const cards=Array.isArray(privateState.effectCards)?privateState.effectCards:(Array.isArray(p.effectCards)?p.effectCards:[]);
    const abandoned=cards.filter((card:any)=>String(card.cardCode||"").toUpperCase()==="FUHUO"||String(card.name||"")==="复活");
    if(!abandoned.length)continue;
    const remaining=cards.filter((card:any)=>!(String(card.cardCode||"").toUpperCase()==="FUHUO"||String(card.name||"")==="复活"));
    privateState.effectCards=remaining;
    privateState.expiredEffectCards=[...(Array.isArray(privateState.expiredEffectCards)?privateState.expiredEffectCards:[]),...abandoned.map((card:any)=>({...card,expiredAt,expireReason:"revive_window_expired"}))];
    p.privateState=privateState;p.effectCards=remaining;
    expired.push({playerId:p.id,seat:p.seat,cardIds:abandoned.map((card:any)=>String(card.id||""))});
   }
   e.pendingReviveCardExpiryUpdates=[...(e.pendingReviveCardExpiryUpdates||[]),...expired];
  }
  const revived:any[]=[];
  for(const p of players){
   const deathRound=Number(p.awakeningScentDeathRound||0);
   const choice=p.awakeningSkillChoices?.["AW-002"]||p.privateState?.awakeningSkillChoices?.["AW-002"]||{};
   const baseRole=String(p.awakeningBaseRole||p.privateState?.awakeningBaseRole||p.originalRole||p.role||"");
   if(baseRole==="witch"&&choice.enabled===true&&deathRound>0&&e.round>=deathRound+4){
    // 到达原定归来轮次时，无论玩家是否已被复活卡救活，都必须清除旧的死亡轮次记录。
    delete p.awakeningScentDeathRound;
    if(p.alive===false){
     p.alive=true;p.is_alive=true;revived.push(p.id);
     (e.publicEvents??=[]).push({text:"余香归来",seat:p.seat,name:p.name});
    }
   }
  }
  e.pendingScentRevivalUpdates=[...(e.pendingScentRevivalUpdates||[]),...revived];
 }
 const win=victory(players,e.rules);
 if(win){e.status="ended";e.phase="ended";e.winner=win.winner;e.winReason=win.reason;return win;}
 e.phase=resume;
 if(resume==="night"){
  e.nightStep=-1;e.activeRole=null;e.nightComplete=false;e.actions=[];
  e.nightQueue=["wolf","witch","seer"].filter(role=>role==="wolf"?(()=>{const living=players.filter((p:any)=>alive(p)&&isWolfFactionMember(p));return living.length>0&&(living.some((p:any)=>p.factionAlias!=="反水者")||living.length===1);})():hasNightRole(players,role));
  if(players.some((p:any)=>!isWolfFactionMember(p)&&String(p.awakeningBaseRole||p.privateState?.awakeningBaseRole||p.originalRole||p.role)==="hunter"&&p.awakeningSkillChoices?.["AW-002"]?.enabled===true))e.nightQueue.push("hunter_scent");
 }
 return null;
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return out({error:"method_not_allowed"},405);
 try{
  const b=await req.json(),code=String(b.roomCode||""),action=String(b.action||""),token=String(b.token||"");
  if(!/^\d{6}$/.test(code)||!token||!action)return out({error:"invalid_input"},400);
  // Submit ordinary player votes in one database transaction. Authentication, phase,
  // deadline, target and event write are checked together under the room row lock.
  // Special pending effects use the existing complete handler below.
  if(action==="submit_vote"){
   if(b.role==="host")return out({error:"players_only"},403);
   const seat=Number(b.targetSeat),round=Number(b.round);
   const {data:ballot,error:ballotError}=await db.rpc("ww_submit_day_vote_atomic",{
    p_room_code:code,p_token_hash:await hash(token),p_kind:String(b.kind||""),
    p_target_seat:Number.isSafeInteger(seat)&&seat>=-2147483648&&seat<=2147483647?seat:null,
    p_abstain:b.abstain===true,
    p_expected_round:b.round!=null&&Number.isSafeInteger(round)&&round>=0&&round<=2147483647?round:null
   });
   if(ballotError){if(ballotError.code==="40001")return out({error:"state_conflict_retry"},409);throw ballotError;}
   if(!ballot||typeof ballot!=="object")throw Error("invalid_atomic_vote_response");
   if(ballot.fallback!==true){const {httpStatus,...payload}=ballot;return out(payload,Number(httpStatus||200));}
  }
  const {data:r,error:re}=await db.from("ww_rooms").select("*").eq("room_code",code).maybeSingle();
  if(re)throw re;if(!r||(r.status!=="in_game"&&new Date(r.expires_at).getTime()<=Date.now()))return out({error:"room_not_found_or_expired"},404);
  if(r.status==="waiting"){
   const {error:touchError}=await db.from("ww_rooms").update({expires_at:new Date(Date.now()+24*60*60*1000).toISOString(),updated_at:new Date().toISOString()}).eq("id",r.id);
   if(touchError)throw touchError;
  }
  const e=structuredClone(r.engine_state||{}),players=Array.isArray(e.players)?e.players:[];
  const {data:privateStateRows,error:privateStateError}=await db.from("ww_players").select("id,private_state").eq("room_id",r.id);
  if(privateStateError)throw privateStateError;
  const privateStateByPlayer=new Map((privateStateRows||[]).map((row:any)=>[String(row.id),row.private_state||{}]));
  for(const p of players){p.privateState={...(p.privateState||{}),...(privateStateByPlayer.get(String(p.id))||{})};p.effectCards=Array.isArray(p.privateState.effectCards)?p.privateState.effectCards:[];}
  let actor:any=null,host=false;
  if(b.role==="host"){
    const suppliedHash=await hash(token);
    const {data:session,error:sessionError}=await db.from("ww_host_sessions").select("id,last_seen_at").eq("room_id",r.id).eq("session_token_hash",suppliedHash).is("released_at",null).maybeSingle();
    if(sessionError)throw sessionError;
    if(session){
     const lastSeenMs=session.last_seen_at?new Date(session.last_seen_at).getTime():0;
     if(!lastSeenMs||Date.now()-lastSeenMs>=10000){
      const {data:touched,error:touchError}=await db.from("ww_host_sessions").update({last_seen_at:new Date().toISOString()}).eq("id",session.id).is("released_at",null).select("id").maybeSingle();
      if(touchError)throw touchError;
      if(!touched)return out({error:"invalid_host_token"},403);
     }
     host=true;
    }else{
     const {count,error:countError}=await db.from("ww_host_sessions").select("id",{count:"exact",head:true}).eq("room_id",r.id);
     if(countError)throw countError;
     if((count||0)>0||!eq(suppliedHash,String(r.host_token_hash||"")))return out({error:"invalid_host_token"},403);
     host=true;
    }
   }else{
   const {data:dbps,error:pe}=await db.from("ww_players").select("id,token_hash").eq("room_id",r.id);
   if(pe)throw pe;
   const th=await hash(token),record=(dbps||[]).find((p:any)=>eq(p.token_hash,th));
   if(!record)return out({error:"invalid_player_token"},403);
   actor=players.find((p:any)=>p.id===record.id);
   if(!actor)return out({error:"player_state_missing"},409);
  }
  if(e.pendingAwakeningGuard&&action!=="resume_awakening_guard")return out({error:"awakening_guard_pending",message:"守护裁定尚未完成。"},409);
  if(e.pendingAwakeningFlame&&action!=="resume_awakening_flame")return out({error:"awakening_flame_pending",message:"烈焰重生确认尚未完成。"},409);
  if(e.pendingDayDeath&&!["resume_awakening_guard","resume_awakening_flame","resolve_yizhi_legacy_death"].includes(action))return out({error:"awakening_guard_pending",message:"淘汰裁定尚未完成，当前结算已暂停。"},409);
  const updates:any[]=[],events:any[]=[];
  let result:any={ok:true};
  if(action==="resolve_yizhi_legacy_death"){
   const pending=e.pendingYizhiLegacyDeath,requestId=String(b.requestId||"");
   if(!pending||!requestId||requestId!==pending.requestId)return out({error:"yizhi_death_request_mismatch"},409);
   if(!host&&(!actor||String(actor.id)!==String(pending.playerId)))return out({error:"host_or_yizhi_owner_only"},403);
   const victim=players.find((p:any)=>String(p.id)===String(pending.playerId));
   if(!victim||!alive(victim))return out({error:"yizhi_death_target_unavailable"},409);
   const priorGuard=(e.awakeningGuardResolutions||{})[String(victim.id)];
   const expectedDeadId=priorGuard?.decision==="failure"?String(priorGuard.guardianPlayerId):String(victim.id);
   // The legacy effect is already queued. Guard success saves the holder; guard failure transfers the death to the guardian.
   e.pendingDayDeath=null;e.pendingAwakeningGuard=null;
   const died=die(e,victim,String(pending.reason||"使用遗志"),"",updates,events,null,true);
   if(e.pendingAwakeningGuard){
    result={...result,phase:e.phase,guardPending:true,playerSeat:victim.seat};
   }else{
    e.pendingYizhiLegacyDeath=null;
    const dead=players.find((p:any)=>String(p.id)===expectedDeadId&&!alive(p));
    if(dead){
     events.push({audience:"host",event_type:"player_eliminated",payload:{playerId:dead.id,seat:dead.seat,name:dead.name,reason:dead.id===victim.id?String(pending.reason||"使用遗志"):"守护失败，守护者替目标承受死亡",round:Number(pending.round||e.round||1)}});
     events.push({audience:"screen",event_type:"player_eliminated",payload:{seat:dead.seat,name:dead.name,reason:dead.id===victim.id?String(pending.reason||"使用遗志"):"守护失败，守护者替目标承受死亡"}});
    }
    const win=finishAfterDeaths(e,players,"day",updates,events);
    result={...result,phase:e.phase,playerEliminated:!alive(victim),playerSeat:victim.seat,deathProcessed:!!died,winner:win?.winner||null};
   }
  }else if(action==="resume_awakening_guard"){
   if(!host)return out({error:"host_only"},403);
   const pending=e.pendingDayDeath;
   if(!pending||e.pendingAwakeningGuard)return out({error:"no_day_guard_resolution_pending"},409);
   const resolution=(e.awakeningGuardResolutions||{})[pending.targetPlayerId];
   if(!resolution||!["success","failure"].includes(resolution.decision))return out({error:"day_guard_decision_missing"},409);
   const target=players.find((p:any)=>p.id===pending.targetPlayerId);
   if(!target||!alive(target))return out({error:"guard_target_unavailable"},409);
   const guardian=resolution.decision==="failure"?players.find((p:any)=>p.id===resolution.guardianPlayerId):null;
   if(resolution.decision==="failure"&&(!guardian||!alive(guardian)))return out({error:"guardian_unavailable"},409);
   (e.publicEvents??=[]).push({text:resolution.decision==="failure"?"守护失败":"守护成功"});
   // Re-enter the shared death pipeline so the substitute guardian receives AW-006 and AW-002 passives too.
   e.pendingDayDeath=null;
   const died=die(e,target,String(pending.reason||"守护目标遭到淘汰"),"",updates,events,null);
   if(e.pendingAwakeningFlame){
    result={...result,resumed:false,flamePending:true,phase:e.phase,playerSeat:e.pendingAwakeningFlame.seat};
   }else{
    const resume=String(pending.resumePhase||"day");
    let win=null;
    if(e.pendingHunters.length){e.phase="hunter";e.hunterIntroDeadline=Date.now()+3000;e.hunterTurnDeadline=Date.now()+3000+timingMs(e,"hunter");}
    else{delete e.hunterTurnDeadline;delete e.hunterIntroDeadline;win=finishAfterDeaths(e,players,resume,updates,events);}
    events.push({audience:"host",event_type:"awakening_guard_day_resumed",payload:{decision:resolution.decision,phase:e.phase,deathProcessed:!!died}});
    events.push({audience:"screen",event_type:"day_death_resolved",payload:{phase:e.phase}});
    result={...result,resumed:true,phase:e.phase,winner:win?.winner||null,deathProcessed:!!died};
   }
  }else if(action==="resume_awakening_flame"){
   if(!host)return out({error:"host_only"},403);
   const pending=e.pendingDayDeath;
   if(!pending||e.pendingAwakeningFlame)return out({error:"no_day_flame_resolution_pending"},409);
   const resolution=(e.awakeningFlameResolutions||{})[pending.targetPlayerId];
   if(!resolution||resolution.confirmed!==true||resolution.source!=="day")return out({error:"day_flame_decision_missing"},409);
   const appliedAt=new Date().toISOString();
   e.awakeningFlameResolutions={...(e.awakeningFlameResolutions||{}),[String(resolution.playerId)]:{...resolution,applied:true,appliedAt}};
   e.awakeningFlameHistory=(Array.isArray(e.awakeningFlameHistory)?e.awakeningFlameHistory:[]).map((item:any)=>item.requestId===resolution.requestId?{...item,applied:true,appliedAt}:item);
   e.pendingDayDeath=null;
   const resume=String(pending.resumePhase||"day");
   let win=null;
   if(e.pendingHunters.length){e.phase="hunter";e.hunterIntroDeadline=Date.now()+3000;e.hunterTurnDeadline=Date.now()+3000+timingMs(e,"hunter");}
   else{delete e.hunterTurnDeadline;delete e.hunterIntroDeadline;win=finishAfterDeaths(e,players,resume,updates,events);}
   events.push({audience:"host",event_type:"awakening_flame_day_resumed",payload:{playerId:resolution.playerId,playerSeat:resolution.playerSeat,phase:e.phase}});
   result={...result,resumed:true,phase:e.phase,winner:win?.winner||null};
  }else if(action==="activate_test_bot_hunter"){
   if(!host)return out({error:"host_only"},403);
   if(e.testModeEnabled!==true)return out({error:"test_mode_disabled"},409);
   if(e.phase!=="hunter"||!Array.isArray(e.pendingHunters)||!e.pendingHunters.length)return out({error:"no_pending_hunter_action"},409);
   if(Date.now()<Number(e.hunterIntroDeadline||0))return out({error:"hunter_intro_not_expired"},409);
   const hunterSeat=Number(e.pendingHunters[0]);
   const bot=players.find((p:any)=>Number(p.seat)===hunterSeat&&p.isBot===true&&(p.role==="hunter"||p.copiedRole==="hunter"||p.stolenRoleSkill==="hunter"));
   if(!bot)return out({error:"pending_hunter_is_not_test_bot"},409);
   const {data:botRow,error:botError}=await db.from("ww_players").select("private_state").eq("id",bot.id).eq("room_id",r.id).maybeSingle();
   if(botError)throw botError;
   const botToken=String(botRow?.private_state?.testBotToken||"");
   if(!botToken)return out({error:"test_bot_token_missing"},409);
   const choices=players.filter((p:any)=>alive(p)&&p.id!==bot.id);
   if(!choices.length){
    const passResponse=await fetch(String(Deno.env.get("SUPABASE_URL"))+"/functions/v1/acho-werewolf-day",{method:"POST",headers:{"Content-Type":"application/json","apikey":Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,"Authorization":"Bearer "+Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!},body:JSON.stringify({roomCode:code,token:botToken,action:"hunter_pass"})});
    const passPayload=await passResponse.json().catch(()=>({error:"invalid_bot_pass_response"}));
    if(!passResponse.ok)return out({error:passPayload.error||"test_bot_hunter_pass_failed",hunterSeat},passResponse.status);
    return out({ok:true,activated:true,hunterSeat,targetSeat:null,action:"hunter_pass",noLegalTarget:true,version:passPayload.version});
   }
   const target=choices[crypto.getRandomValues(new Uint32Array(1))[0]%choices.length];
   const response=await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/acho-werewolf-day`,{method:"POST",headers:{"Content-Type":"application/json","apikey":Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,"Authorization":`Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!}`},body:JSON.stringify({roomCode:code,token:botToken,action:"hunter_shot",targetSeat:Number(target.seat)})});
   const payload=await response.json().catch(()=>({error:"invalid_bot_response"}));
   if(!response.ok&&payload.error==="hunter_turn_expired"){
    // If the bot request arrives after the shot window closes, pass instead of leaving the hunter queue stuck.
    const passResponse=await fetch(String(Deno.env.get("SUPABASE_URL"))+"/functions/v1/acho-werewolf-day",{method:"POST",headers:{"Content-Type":"application/json","apikey":Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,"Authorization":"Bearer "+Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!},body:JSON.stringify({roomCode:code,token:botToken,action:"hunter_pass"})});
    const passPayload=await passResponse.json().catch(()=>({error:"invalid_bot_pass_response"}));
    if(!passResponse.ok)return out({error:passPayload.error||"test_bot_hunter_pass_failed",hunterSeat},passResponse.status);
    return out({ok:true,activated:true,hunterSeat,targetSeat:null,action:"hunter_pass",timedOut:true,version:passPayload.version});
   }
   if(!response.ok)return out({error:payload.error||"test_bot_hunter_shot_failed",hunterSeat,targetSeat:target.seat},response.status);
   return out({ok:true,activated:true,hunterSeat,targetSeat:target.seat,action:"hunter_shot",version:payload.version});
  }else if(action==="speech_timeout"){
   if(host||!actor)return out({error:"players_only"},403);
   const flow=e.dayFlow;
   if(e.phase!=="day"||!flow||flow.stage!=="speech")return out({error:"speech_not_active"},409);
   if(!alive(actor)||Number(flow.currentSeat)!==Number(actor.seat))return out({error:"not_your_speech_turn"},409);
   if(Date.now()<Number(flow.deadline||0))return out({error:"speech_not_expired"},409);
   const seats=(flow.speakerSeats||[]).filter((seat:number)=>players.some((p:any)=>p.seat===seat&&alive(p)));
   let index=Number(flow.index||0)+1;
   while(index<seats.length&&!players.some((p:any)=>p.seat===seats[index]&&alive(p)))index++;
   flow.speakerSeats=seats;flow.index=index;
   if(index>=seats.length){
    flow.currentSeat=null;flow.stage="speech_complete";flow.deadline=0;
    events.push({audience:"host",event_type:"day_speech_complete",payload:{stage:"speech_complete"}});
    events.push({audience:"screen",event_type:"day_speech_complete",payload:{stage:"speech_complete"}});
   }else{
    flow.currentSeat=seats[index];flow.deadline=Date.now()+timingMs(e,"speech");flow.speakerDuration=timingMs(e,"speech");
    const speaker=players.find((p:any)=>p.seat===flow.currentSeat&&alive(p));
    events.push({audience:"host",event_type:"day_speaker_selected",payload:{seat:speaker?.seat,name:speaker?.name,index,total:seats.length}});
    events.push({audience:"screen",event_type:"day_speaker_selected",payload:{seat:speaker?.seat,name:speaker?.name,index,total:seats.length}});
   }
   result={...result,advanced:true,currentSeat:flow.currentSeat,stage:flow.stage};
  }else if(action==="submit_vote"){
   if(host)return out({error:"players_only"},403);
   const expected=e.phase==="runoff"?"runoff_vote":"vote";
   if(!["voting","runoff"].includes(e.phase)||String(b.kind||"")!==expected)return out({error:"not_voting_phase"},409);
   if(!alive(actor))return out({error:"player_eliminated"},403);
   const abstain=b.abstain===true,targetSeat=Number(b.targetSeat);
   let target=null;
   if(!abstain){
    target=players.find((p:any)=>alive(p)&&p.seat===targetSeat);
    if(!target||target.id===actor.id||flameTargetBlocked(e,target))return out({error:"invalid_vote_target"},400);
    if(e.phase==="runoff"&&!(e.runoffCandidates||[]).includes(targetSeat))return out({error:"target_not_in_runoff"},400);
   }
   const actions=Array.isArray(e.actions)?e.actions:[];
   if(["vote","runoff_vote"].includes(expected)&&e.dayFlow?.stage==="voting"&&Date.now()>=Number(e.dayFlow.deadline||0))return out({error:"voting_closed"},409);
   const previous=actions.find((a:any)=>a.playerId===actor.id&&a.kind===expected);
   e.actions=[...actions.filter((a:any)=>!(a.playerId===actor.id&&a.kind===expected)),{kind:expected,playerId:actor.id,target:abstain?null:targetSeat,abstain,updatedAt:new Date().toISOString()}];
   events.push({audience:"host",event_type:previous?"vote_changed":"vote_submitted",payload:{seat:actor.seat,kind:expected,targetSeat:abstain?null:targetSeat}});
   result={...result,submitted:true,updated:!!previous,abstain,targetSeat:abstain?null:targetSeat};
   const eligible=players.filter(alive).length,submitted=e.actions.filter((a:any)=>a.kind===expected).length;
   if(e.autoVote&&submitted>=eligible)result.allVotesSubmitted=true;
  }else if(action==="start_voting"){
   if(!host)return out({error:"host_only"},403);
   if(!["day","runoff"].includes(e.phase))return out({error:"not_day_or_runoff_phase"},409);
   const isRunoff=e.phase==="runoff";
   if(!isRunoff)e.phase="voting";
   const voteNow=Date.now();e.dayFlow={stage:"voting",deadline:voteNow+timingMs(e,isRunoff?"runoff":"vote"),startedAt:voteNow,runoff:isRunoff};
   e.actions=[];e.lastVoteResults=[];
   events.push({audience:"host",event_type:"voting_started",payload:{round:e.round,phase:e.phase}});
   
   result={...result,phase:"voting"};
  }else if(action==="resolve_vote"){
   if(!host)return out({error:"host_only"},403);
   if(!["voting","runoff"].includes(e.phase))return out({error:"not_voting_phase"},409);
   const phase=e.phase,kind=phase==="runoff"?"runoff_vote":"vote";
   const submissions=(e.actions||[]).filter((a:any)=>a.kind===kind).map((a:any)=>{const t=players.find((p:any)=>Number(p.seat)===Number(a.target));return !a.abstain&&flameTargetBlocked(e,t)?{...a,target:null,abstain:true}:a;});
   const eligible=players.filter(alive);
   const seen=new Set(submissions.map((a:any)=>a.playerId));
   for(const p of eligible)if(!seen.has(p.id))submissions.push({kind,playerId:p.id,target:null,abstain:true});
   const votes=submissions.filter((a:any)=>!a.abstain&&eligible.some((p:any)=>p.seat===Number(a.target)));
   const counts:Record<string,number>={};for(const v of votes)counts[String(v.target)]=(counts[String(v.target)]||0)+1;
   const vals=Object.values(counts),max=vals.length?Math.max(...vals):0;
   const tied=Object.keys(counts).filter(k=>counts[k]===max);
   const reveal=e.rules?.revealVotes===true;
   e.lastVoteResults=reveal?submissions.map((v:any)=>{const voter=players.find((p:any)=>p.id===v.playerId),t=players.find((p:any)=>p.seat===Number(v.target));return{seat:voter?.seat,target:v.abstain?null:Number(v.target),targetName:v.abstain?"弃票":t?.name||"玩家",abstain:!!v.abstain};}):[];
   e.actions=[];e.dayFlow=null;
   let deaths:any[]=[];
   const tieMode=e.rules?.tieMode||"runoff";
   if(flameV2(e)&&(!votes.length||tied.length===1||(tied.length>1&&(tieMode==="random"||tieMode==="no_kill"||phase==="runoff"))))e.awakeningFlameDayBoundary=Number(e.round||1);
   if(!votes.length){
    e.publicEvents=[...(e.publicEvents||[]),submissions.length?"本轮所有投票均为弃票，无人出局":"本轮无人投票，无人出局"];
    e.runoffCandidates=[];
    const win=finishAfterDeaths(e,players,"day",updates,events);
    result={...result,phase:e.phase,winner:win?.winner||null};
   }else if(tied.length>1){
    const mode=e.rules?.tieMode||"runoff";
    if(mode==="random"){
     const seat=Number(tied[crypto.getRandomValues(new Uint32Array(1))[0]%tied.length]);
     const p=players.find((x:any)=>x.seat===seat);if(p){const before=flameV2(e)?new Set(players.filter(alive).map((x:any)=>String(x.id))):null;const died=die(e,p,"平票后随机抽选放逐","",updates,events);if(before)deaths.push(...players.filter((x:any)=>before.has(String(x.id))&&!alive(x)));else if(died)deaths.push(p);}
     e.runoffCandidates=[];
     const win=finishAfterDeaths(e,players,"day",updates,events);
     result={...result,phase:e.phase,eliminatedSeat:flameV2(e)?(deaths[0]?.seat??null):seat,winner:win?.winner||null};
    }else if(mode==="no_kill"||phase==="runoff"){
     e.publicEvents=[...(e.publicEvents||[]),phase==="runoff"?"二次投票仍然平票，本轮无人出局":"投票平票，本轮无人出局"];
     e.runoffCandidates=[];
     const win=finishAfterDeaths(e,players,"day",updates,events);
     result={...result,phase:e.phase,winner:win?.winner||null};
    }else{
     e.runoffCandidates=tied.map(Number);e.phase="runoff";const runoffNow=Date.now();e.dayFlow={stage:"voting",deadline:runoffNow+timingMs(e,"runoff"),startedAt:runoffNow,runoff:true};
     e.publicEvents=[...(e.publicEvents||[]),`出现平票，进入二次投票：${e.runoffCandidates.map((x:number)=>x+"号").join("、")}`];
     result={...result,phase:"runoff",runoffCandidates:e.runoffCandidates};
    }
   }else{
    const seat=Number(tied[0]),p=players.find((x:any)=>x.seat===seat);
    if(p){const before=flameV2(e)?new Set(players.filter(alive).map((x:any)=>String(x.id))):null;const died=die(e,p,"被投票放逐","",updates,events);if(before)deaths.push(...players.filter((x:any)=>before.has(String(x.id))&&!alive(x)));else if(died)deaths.push(p);}
    e.runoffCandidates=[];
    const win=finishAfterDeaths(e,players,"day",updates,events);
    result={...result,phase:e.phase,eliminatedSeat:flameV2(e)?(deaths[0]?.seat??null):seat,winner:win?.winner||null};
   }
   

   e.dayVoteHistory=Array.isArray(e.dayVoteHistory)?e.dayVoteHistory:[];
   const voterLabel=(id:string)=>{const p=players.find((x:any)=>x.id===id);return p?{playerId:p.id,seat:p.seat,name:p.name}:null;};
   const ballotRows=submissions.map((v:any)=>({voter:voterLabel(v.playerId),abstain:!!v.abstain,target:v.abstain?null:(()=>{const p=players.find((x:any)=>x.seat===Number(v.target));return p?{seat:p.seat,name:p.name}:null;})()}));
   const countRows=Object.entries(counts).map(([seat,count])=>{const p=players.find((x:any)=>x.seat===Number(seat));return{target:p?{seat:p.seat,name:p.name}:{seat:Number(seat),name:"未知玩家"},votes:count};});
   e.dayVoteHistory.push({round:e.round||1,ballot:phase==="runoff"?"第二轮复投":"第一轮投票",at:Date.now(),votes:ballotRows,counts:countRows,abstentions:ballotRows.filter((v:any)=>v.abstain).map((v:any)=>v.voter),tiedSeats:tied.length>1?tied.map(Number):[],resultPhase:e.phase,runoffStarted:e.phase==="runoff",eliminated:deaths.map((p:any)=>({seat:p.seat,name:p.name})),outcome:String(result.phase||e.phase),eliminatedSeat:result.eliminatedSeat??null});
   const eliminatedPlayers=deaths.map((p:any)=>({seat:Number(p.seat),name:p.name}));
   events.push({audience:"host",event_type:"vote_resolved",payload:{phase:e.phase,result,eliminated:eliminatedPlayers,voteReveal:e.lastVoteResults}});
   // 投票放逐结果必须同步给投屏端；仅更新房间玩家状态不足以触发投屏的出局展示。
   for(const dead of deaths){
    events.push({audience:"screen",event_type:"player_eliminated",payload:{seat:Number(dead.seat),name:dead.name,reason:"被投票放逐",round:Number(e.round||1),source:"day_vote"}});
   }
   events.push({audience:"screen",event_type:"vote_resolved",payload:{phase:e.phase,eliminated:eliminatedPlayers,round:Number(e.round||1)}});
  }else if(action==="start_next_night"){
   if(!host)return out({error:"host_only"},403);
   if(e.phase!=="day")return out({error:"not_day_phase"},409);
   e.pendingHunters=Array.isArray(e.pendingHunters)?e.pendingHunters:[];
   if(e.pendingHunters.length)return out({error:"hunter_action_pending"},409);
   const latest=e.dayVoteHistory?.[e.dayVoteHistory.length-1];
   if(!latest||Number(latest.round)!==Number(e.round||1))return out({error:"day_vote_not_resolved"},409);
   finishAfterDeaths(e,players,"night",updates,events);
   if(e.phase==="night"&&Array.isArray(e.pendingLegacy)&&e.pendingLegacy.length){
    const pending=e.pendingLegacy.slice(),remaining:any[]=[];let legacyApplied=false;
    for(const item of pending){
     const target=players.find((p:any)=>String(p.id)===String(item.targetPlayerId));
     const inheritedRole=String(item.sourceRole||"");
     const inheritedFaction=String(item.sourceFaction||(inheritedRole==="wolf"?"wolf":"good"));
     const inheritedFactionAlias=String(item.sourceFactionAlias||"");
     if(!target){remaining.push(item);continue;}if(!alive(target)){e.legacyHistory=Array.isArray(e.legacyHistory)?e.legacyHistory:[];e.legacyHistory.push({...item,status:"invalidated_target_eliminated",invalidatedAt:new Date().toISOString(),invalidatedRound:Number(e.round||1)});continue;}if(!["villager","wolf","witch","hunter","seer"].includes(inheritedRole)){remaining.push(item);continue;}
     const ps=structuredClone(target.privateState||{});
     target.role=inheritedRole;target.faction=inheritedFaction;target.factionAlias=inheritedFactionAlias||null;
     for(const key of ["nativeRoleSkill","roleSkill","stolenRoleSkill","copiedRoleSkill","copiedRole","stolenPotion","copiedSkillUsed","stolenRoleSkillUsed","borrowedSkill","borrowedSkillLock"])delete target[key];
     ps.role=inheritedRole;ps.originalRole=inheritedRole;ps.faction=inheritedFaction;ps.factionAlias=inheritedFactionAlias||null;
     for(const key of ["nativeRoleSkill","roleSkill","stolenRoleSkill","copiedRoleSkill","stolenPotion","copiedSkillUsed","stolenRoleSkillUsed","witchHistory","seerHistory","lastVoyeurResult"])delete ps[key];
     target.privateState=ps;legacyApplied=true;
     updates.push({player_id:target.id,role:inheritedRole,private_state:ps});
     events.push({audience:"host",event_type:"legacy_inheritance_applied",payload:{playerId:target.id,seat:target.seat,name:target.name,role:inheritedRole,roleName:roleName[inheritedRole],faction:inheritedFaction,factionAlias:inheritedFactionAlias||null,fromPlayerId:item.sourcePlayerId,fromSeat:item.sourceSeat,fromName:item.sourceName,round:e.round}});
     events.push({audience:"player_private",recipient_player_id:target.id,event_type:"legacy_inheritance_applied",payload:{role:inheritedRole,roleName:roleName[inheritedRole],faction:inheritedFaction,factionAlias:inheritedFactionAlias||null,round:e.round,message:"legacy_inheritance_applied"}});
     events.push({audience:"screen",event_type:"legacy_inheritance_applied",payload:{seat:target.seat,name:target.name,roleName:roleName[inheritedRole],round:e.round}});
    }
    e.pendingLegacy=remaining;
    if(legacyApplied){const inheritanceWin=victory(players,e.rules);if(inheritanceWin){e.status="ended";e.phase="ended";e.winner=inheritanceWin.winner;e.winReason=inheritanceWin.reason;}}
   }
   e.dayFlow=null;
   if(e.status==="ended"){
    events.push({audience:"host",event_type:"game_victory",payload:{winner:e.winner,reason:e.winReason,round:e.round}});
    events.push({audience:"screen",event_type:"game_victory",payload:{winner:e.winner,reason:e.winReason}});
    result={...result,phase:e.phase,winner:e.winner,winReason:e.winReason};
   }else{
    events.push({audience:"host",event_type:"next_night_started",payload:{round:e.round,nightQueue:e.nightQueue}});
    events.push({audience:"screen",event_type:"night_started",payload:{round:e.round}});
    result={...result,phase:e.phase,round:e.round,nightQueue:e.nightQueue||[],winner:e.winner||null};
   }
  }else if(action==="force_skip_hunters"){
   if(!host)return out({error:"host_only"},403);
   if(e.phase!=="hunter"||!Array.isArray(e.pendingHunters)||!e.pendingHunters.length)return out({error:"no_pending_hunter_action"},409);
   const skipped=[...e.pendingHunters];
   e.hunterHistory=Array.isArray(e.hunterHistory)?e.hunterHistory:[];
   for(const hunterSeat of skipped)e.hunterHistory.push({round:e.round,hunterSeat,targetSeat:null,action:"forced_skip"});
   e.pendingHunters=[];
   delete e.hunterTurnDeadline;delete e.hunterIntroDeadline;
   const resume=e.resumePhase||"day",win=finishAfterDeaths(e,players,resume,updates,events);
   events.push({audience:"host",event_type:"hunter_forced_skipped",payload:{hunterSeats:skipped,phase:e.phase,winner:win?.winner||null}});
   events.push({audience:"screen",event_type:"hunter_phase_skipped",payload:{phase:e.phase}});
   result={...result,phase:e.phase,skippedHunterSeats:skipped,winner:win?.winner||null};
  }else if(action==="hunter_shot"||action==="hunter_pass"){
   if(host||!actor)return out({error:"players_only"},403);
   if(e.phase!=="hunter"||e.pendingHunters?.[0]!==actor.seat||(actor.role!=="hunter"&&actor.copiedRole!=="hunter"&&actor.stolenRoleSkill!=="hunter"&&actor.privateState?.stolenRoleSkill!=="hunter")||alive(actor))return out({error:"not_your_hunter_turn"},409);
   const actorIsSilenced=e.openingOperationsCompleted===true&&[...(Array.isArray(e.awakeningSilences)?e.awakeningSilences:[]),...(e.awakeningSilence?.enabled?[e.awakeningSilence]:[])].some((item:any)=>item?.enabled&&String(item.targetPlayerId)===String(actor.id));
   const awakeningBaseRole=String(actor.awakeningBaseRole||actor.privateState?.awakeningBaseRole||actor.originalRole||actor.role||"");
   const hasIndependentHunterSkill=actor.copiedRole==="hunter"||actor.stolenRoleSkill==="hunter"||actor.privateState?.stolenRoleSkill==="hunter";
   // 沉默只封锁原职业游侠反击；万镜复制或移花接木取得的游侠技能不受影响。
   // 原职业游侠被沉默时，无论客户端提交开枪还是弃权，都自动记录跳过并推进队列。
   const silenceBlocksNativeHunter=actorIsSilenced&&actor.role==="hunter"&&awakeningBaseRole==="hunter"&&!hasIndependentHunterSkill;
   if(Date.now()<Number(e.hunterIntroDeadline||0))return out({error:"hunter_intro_not_expired"},409);
   if(Date.now()>=Number(e.hunterTurnDeadline||0)&&action==="hunter_shot"&&!silenceBlocksNativeHunter)return out({error:"hunter_turn_expired"},409);
   let target=null;
   if(silenceBlocksNativeHunter){
    e.hunterHistory=Array.isArray(e.hunterHistory)?e.hunterHistory:[];e.hunterHistory.push({round:e.round,hunterSeat:actor.seat,targetSeat:null,action:"silenced_skip"});
    events.push({audience:"host",event_type:"hunter_silenced_skipped",payload:{hunterSeat:actor.seat,playerId:actor.id,reason:"原职业游侠被沉默，反击自动跳过"}});
    events.push({audience:"player_private",recipient_player_id:actor.id,event_type:"hunter_action_skipped",payload:{reason:"awakening_silenced",message:"你已被沉默，原职业游侠反击自动跳过。"}});
   }else if(action==="hunter_shot"){
    const seat=Number(b.targetSeat);target=players.find((p:any)=>alive(p)&&p.seat===seat);
    if(!target||target.id===actor.id)return out({error:"invalid_hunter_target"},400);
    die(e,target,"被游侠开枪带走","sniper",updates,events,actor.id);
    e.hunterHistory=Array.isArray(e.hunterHistory)?e.hunterHistory:[];e.hunterHistory.push({round:e.round,hunterSeat:actor.seat,targetSeat:target.seat,action:"shot"});
    events.push({audience:"host",event_type:"hunter_shot",payload:{hunterSeat:actor.seat,targetSeat:target.seat}});
   }else{
    e.hunterHistory=Array.isArray(e.hunterHistory)?e.hunterHistory:[];e.hunterHistory.push({round:e.round,hunterSeat:actor.seat,targetSeat:null,action:"pass"});
    events.push({audience:"host",event_type:"hunter_passed",payload:{hunterSeat:actor.seat}});
   }
   // 万镜复制的反击是本局一次机会；行动结束时保留技能并标记已使用。
   if(!silenceBlocksNativeHunter&&(actor.copiedRole==="hunter"||actor.privateState?.copiedRole==="hunter")){
    actor.copiedSkillUsed=true;
    actor.privateState={...(actor.privateState||{}),copiedSkillUsed:true};
    const existing=updates.find((u:any)=>String(u.player_id)===String(actor.id));
    if(existing)existing.private_state={...(existing.private_state||{}),...actor.privateState};
    else updates.push({player_id:actor.id,private_state:actor.privateState});
   }
   // 本次开枪已经消耗当前游侠行动；若目标触发守护，先停在待裁定状态，不推进下一位游侠。
   e.pendingHunters.shift();
   let win=null;
   if(e.pendingDayDeath){
    result={...result,phase:e.phase,targetSeat:target?.seat||null,guardPending:true};
   }else{
    if(e.pendingHunters.length){e.phase="hunter";e.hunterIntroDeadline=Date.now()+3000;e.hunterTurnDeadline=Date.now()+3000+timingMs(e,"hunter");}
    else{delete e.hunterTurnDeadline;delete e.hunterIntroDeadline;win=finishAfterDeaths(e,players,e.resumePhase||"day",updates,events);}
    result={...result,phase:e.phase,targetSeat:target?.seat||null,winner:win?.winner||null};
   }
   
  }else if(action==="submit_last_words"){
   if(host||!actor)return out({error:"players_only"},403);
   return out({error:"last_words_disabled"},403);
   if(alive(actor)||actor.lastWords||actor.privateState?.lastWords)return out({error:"last_words_not_allowed"},409);
   const text=String(b.text||"").trim();
   if(!text||[...text].length>240)return out({error:"invalid_last_words"},400);
   actor.lastWords=text;
   updates.push({player_id:actor.id,private_state:{...(actor.private_state||{}),lastWords:text}});
   events.push({audience:"host",event_type:"last_words_submitted",payload:{seat:actor.seat,name:actor.name,text}});
   events.push({audience:"screen",event_type:"last_words_notice",payload:{seat:actor.seat,name:actor.name}});
   result={...result,submitted:true};
  }else return out({error:"unsupported_action"},400);

  for(const item of (e.pendingReviveCardExpiryUpdates||[])){
   const player=players.find((p:any)=>String(p.id)===String(item.playerId));
   if(!player)continue;
   const existing=updates.find((u:any)=>String(u.player_id)===String(player.id));
   if(existing)existing.private_state=player.privateState||{};
   else updates.push({player_id:player.id,private_state:player.privateState||{}});
   events.push(
    {audience:"host",event_type:"effect_card_expired",payload:{playerId:player.id,seat:player.seat,cardIds:item.cardIds,cardName:"复活",reason:"第三天入夜前未使用，自动放弃"}},
    {audience:"player_private",recipient_player_id:player.id,event_type:"effect_card_expired",payload:{cardIds:item.cardIds,cardName:"复活",reason:"第三天入夜前未使用，自动放弃"}}
   );
  }
  e.pendingReviveCardExpiryUpdates=[];
  for(const id of (e.pendingScentRevivalUpdates||[])){if(!updates.some((u:any)=>String(u.player_id)===String(id)))updates.push({player_id:id,is_alive:true});}e.pendingScentRevivalUpdates=[];
  e.status=e.status||r.status;
  const status=e.status,phase=e.phase;
  if(status==="ended")clearTransientAwakeningSplitCards(e,privateStateRows,updates);
  const publicPlayers=players.map((p:any)=>({id:p.id,seat:p.seat,name:p.name,alive:alive(p),online:p.online}));
  const publicState={...(r.public_state||{}),status,phase,round:e.round,dayFlow:e.dayFlow||null,dayReactions:(e.dayReactions||[]).slice(-60),players:publicPlayers,events:(e.publicEvents||[]).slice(-8),winner:status==="ended"?e.winner:null,winReason:status==="ended"?e.winReason:null,runoffCandidates:phase==="runoff"?(e.runoffCandidates||[]):[]};
  const hostState={...(r.host_state||{}),room:{...(r.host_state?.room||{}),status,phase,round:e.round},screenScene:status==="ended"?"victory":(r.host_state||{}).screenScene,screenTitle:status==="ended"?"本局胜利":(r.host_state||{}).screenTitle,screenMessage:status==="ended"?(e.winReason||((e.winner||"光明阵营")+"获胜！")):(r.host_state||{}).screenMessage,players:players.map((p:any)=>({...p,roleName:roleName[p.role]})),actions:e.actions||[],pendingHunterSeat:e.pendingHunters?.[0]||null,pendingAwakeningGuard:e.pendingAwakeningGuard||null,pendingAwakeningFlame:e.pendingAwakeningFlame||null,runoffCandidates:e.runoffCandidates||[],lastVoteResults:e.lastVoteResults||[],winner:e.winner||null,winReason:e.winReason||null};
  const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hostState,p_status:status,p_phase:phase,p_player_updates:updates,p_events:events});
  if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
  let testBotVotes:any[]=[];
  if(action==="start_voting"&&e.testModeEnabled===true){
   const {data:botRows,error:botRowsError}=await db.from("ww_players").select("id,seat,private_state").eq("room_id",r.id);
   if(botRowsError)throw botRowsError;
   const botUrl=`${Deno.env.get("SUPABASE_URL")}/functions/v1/acho-werewolf-day`;
   const kind=e.phase==="runoff"?"runoff_vote":"vote";
   const eligible=players.filter((p:any)=>alive(p));
   const candidates=eligible.filter((p:any)=>p.id!==null&&(e.phase!=="runoff"||(e.runoffCandidates||[]).includes(Number(p.seat))));
   for(const bot of eligible.filter((p:any)=>p.isBot)){
    const row=(botRows||[]).find((x:any)=>x.id===bot.id),botToken=row?.private_state?.testBotToken;
    if(!botToken)continue;
    const choices=candidates.filter((p:any)=>p.id!==bot.id);
    const target=choices.length?choices[crypto.getRandomValues(new Uint32Array(1))[0]%choices.length]:null;
    const response=await fetch(botUrl,{method:"POST",headers:{"Content-Type":"application/json","apikey":Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,"Authorization":`Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!}`},body:JSON.stringify({roomCode:code,token:botToken,action:"submit_vote",kind,...(target?{targetSeat:Number(target.seat)}:{abstain:true})})});
    const payload=await response.json().catch(()=>({error:"invalid_bot_response"}));
    testBotVotes.push({seat:bot.seat,targetSeat:target?.seat||null,abstain:!target,ok:response.ok,...(!response.ok?{error:payload.error||"bot_vote_failed"}:{})});
   }
   if(testBotVotes.length){
    const {data:latestRoom,error:latestError}=await db.from("ww_rooms").select("version").eq("id",r.id).single();
    if(latestError)throw latestError;
    return out({...result,version:latestRoom.version,testBotVotes});
   }
  }
  return out({...result,version:v,...(testBotVotes.length?{testBotVotes}:{})});
 }catch(err){console.error("acho-werewolf-day",err);return out({error:"internal_error"},500);}
});