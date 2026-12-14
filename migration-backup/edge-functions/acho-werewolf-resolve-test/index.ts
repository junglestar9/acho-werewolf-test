import { createClient } from "npm:@supabase/supabase-js@2";
import { isWolfFactionMember, evaluateFactionVictory, getFactionAlignment } from "./acho-werewolf-effects/faction-runtime.js";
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
  // 主持人可强制结算：保留已写入 actions 的行动，跳过尚未提交行动的当前职业及后续职业。\n  e.nightComplete=true;e.activeRole=null;
  const players=Array.isArray(e.players)?e.players:[];
  const {data:privateStateRows,error:privateStateError}=await db.from("ww_players").select("id,private_state").eq("room_id",r.id);
  if(privateStateError)throw privateStateError;
  const privateStateByPlayer=new Map((privateStateRows||[]).map((row:any)=>[String(row.id),row.private_state||{}]));
  for(const p of players){p.privateState={...(p.privateState||{}),...(privateStateByPlayer.get(String(p.id))||{})};p.effectCards=Array.isArray(p.privateState.effectCards)?p.privateState.effectCards:[];}
  const {data:globalConflictRules,error:conflictRulesError}=await db.from("acho_conflict_rules")
   .select("conflict_type,item_a,item_b,resolution,priority_note").eq("enabled",true);
  if(conflictRulesError)throw conflictRulesError;
  const normalizeConflictName=(value:string)=>String(value||"").trim().toLowerCase()
   .replace(/\s+/g,"").replace("buxin","不信").replace("fantan","反弹");
  const findConflictRule=(type:string,aName:string,bName:string)=>{
   const aa=normalizeConflictName(aName),bb=normalizeConflictName(bName);
   return (globalConflictRules||[]).find((rule:any)=>{
    if(rule.conflict_type!==type)return false;
    const x=normalizeConflictName(rule.item_a),y=normalizeConflictName(rule.item_b);
    return (x===aa&&y===bb)||(x===bb&&y===aa);
   })||null;
  };

  const actions=Array.isArray(e.actions)?e.actions:[];
  e.seerHistory=Array.isArray(e.seerHistory)?e.seerHistory:[];
  e.witchHistory=Array.isArray(e.witchHistory)?e.witchHistory:[];
  e.seerHistory.push(...actions.filter((a:any)=>a.type==="seer_check"));
  e.witchHistory.push(...actions.filter((a:any)=>a.type==="witch_save"||a.type==="witch_poison"));
  const livingWolfFaction=players.filter((p:any)=>alive(p)&&isWolfFactionMember(p));
  const wolves=livingWolfFaction.length===1?livingWolfFaction:livingWolfFaction.filter((p:any)=>p.factionAlias!=="反水者");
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
  const updates:any[]=[];
  const publicEvents:string[]=[];
  const resolvedDeaths:{id:string;reason:string}[]=[];
  const effectEvents:any[]=[];
  const isCardArmed=(p:any,card:any)=>!!card&&p?.privateState?.effectCardChoices?.[String(card.id)]?.decision==="use"&&!!armedAt(p,card);
  const getAttackCardConflict=(target:any)=>{
   const cards=Array.isArray(target?.privateState?.effectCards)?target.privateState.effectCards:[];
   const buxin=cards.find((c:any)=>String(c.cardCode||"").toUpperCase()==="BUXIN"||String(c.name||"")==="不信");
   const fantan=cards.find((c:any)=>String(c.cardCode||"").toUpperCase()==="FANTAN"||String(c.name||"")==="反弹");
   if(!isCardArmed(target,buxin)||!isCardArmed(target,fantan))return null;
   return {buxin,fantan,rule:findConflictRule("card_card","不信","反弹")};
  };
  const armedAt=(p:any,card:any)=>{
   const armed=p?.privateState?.effectCardArmed?.[String(card?.id)];
   return armed?.status==="armed"?String(armed.armedAt||""):null;
  };
  const tryBuxin=(target:any,attackType:string,sourcePlayerId:string|null=null)=>{
   if(!target||!alive(target))return false;
   const privateState=structuredClone(target.privateState||{});
   if(privateState.buxinUsed===true)return false;
   const cards=Array.isArray(privateState.effectCards)?privateState.effectCards:[];
   const index=cards.findIndex((c:any)=>String(c.cardCode||"").toUpperCase()==="BUXIN"||String(c.name||"")==="不信");
   if(index<0)return false;
   const card=cards[index];
   if(privateState.effectCardChoices?.[String(card.id)]?.decision!=="use"||!armedAt({privateState},card))return false;
   const usageCount=Number(privateState.effectCardsUsed||0);
   if(usageCount>=2)return false;
   const [usedCard]=cards.splice(index,1),usedAt=new Date().toISOString(),usageId=crypto.randomUUID();
   const usedCards=Array.isArray(privateState.usedEffectCards)?privateState.usedEffectCards.slice():[];
   usedCards.push({...usedCard,usedCount:1,usedAt,usedUsageId:usageId,triggerType:attackType});
   const armed={...(privateState.effectCardArmed||{})};delete armed[String(usedCard.id)];
   privateState.effectCardArmed=armed;privateState.effectCards=cards;privateState.usedEffectCards=usedCards;privateState.buxinUsed=true;privateState.effectCardsUsed=usageCount+1;
   target.privateState=privateState;target.effectCards=cards;
   updates.push({player_id:target.id,private_state:privateState});
   const source=sourcePlayerId?players.find((p:any)=>String(p.id)===String(sourcePlayerId)):null;
   effectEvents.push(
    {audience:"host",event_type:"effect_card_used",payload:{usageId,cardId:usedCard.id,cardName:usedCard.name||"不信",cardCode:"BUXIN",playerId:target.id,playerSeat:target.seat,playerName:target.name,effect:"buxin_immunity",triggerType:attackType,sourcePlayerId:source?.id||null,sourceSeat:source?.seat||null,outcome:"success"}},
    {audience:"player_private",recipient_player_id:target.id,event_type:"effect_card_executed",payload:{usageId,cardId:usedCard.id,cardName:usedCard.name||"不信",effect:"buxin_immunity",triggerType:attackType,message:"buxin_immunity_used"}}
   );
   return true;
  };
  const tryReflect=(target:any,attackType:string,sourcePlayerId:string|null)=>{
   if(!target||!alive(target)||!sourcePlayerId)return false;
   const source=players.find((p:any)=>String(p.id)===String(sourcePlayerId)&&alive(p));
   if(!source)return false;
   const privateState=structuredClone(target.privateState||{});
   const cards=Array.isArray(privateState.effectCards)?privateState.effectCards:[];
   const index=cards.findIndex((c:any)=>String(c.cardCode||"").toUpperCase()==="FANTAN"||String(c.name||"")==="反弹");
   if(index<0)return false;
   const card=cards[index];
   if(privateState.effectCardChoices?.[String(card.id)]?.decision!=="use"||!armedAt({privateState},card))return false;
   if(!["knife","poison","sniper","reflect"].includes(attackType))return false;
   const usageCount=Number(privateState.effectCardsUsed||0);
   if(usageCount>=2)return false;
   const [usedCard]=cards.splice(index,1),usedAt=new Date().toISOString(),usageId=crypto.randomUUID();
   const usedCards=Array.isArray(privateState.usedEffectCards)?privateState.usedEffectCards.slice():[];
   usedCards.push({...usedCard,usedCount:1,usedAt,usedUsageId:usageId,triggerType:attackType});
   const armed={...(privateState.effectCardArmed||{})};delete armed[String(usedCard.id)];
   privateState.effectCardArmed=armed;privateState.effectCards=cards;privateState.usedEffectCards=usedCards;privateState.effectCardsUsed=usageCount+1;
   target.privateState=privateState;target.effectCards=cards;
   updates.push({player_id:target.id,private_state:privateState});
   effectEvents.push(
    {audience:"host",event_type:"effect_card_used",payload:{usageId,cardId:usedCard.id,cardName:usedCard.name||"反弹",cardCode:"FANTAN",playerId:target.id,playerSeat:target.seat,playerName:target.name,effect:"attack_reflected",triggerType:attackType,sourcePlayerId:source.id,sourceSeat:source.seat,outcome:"success",reflectionTargetPlayerId:source.id,reflectionTargetSeat:source.seat}},
    {audience:"player_private",recipient_player_id:target.id,event_type:"effect_card_executed",payload:{usageId,cardId:usedCard.id,cardName:usedCard.name||"反弹",effect:"attack_reflected",triggerType:attackType,reflectionTargetSeat:source.seat,message:"attack_reflected"}}
   );
   return true;
  };
  const addAttack:any=(targetId:string,reason:string,attackType:string,sourcePlayerId:string|null=null,depth=0)=>{
   const target=players.find((p:any)=>String(p.id)===String(targetId)&&alive(p));
   if(!target||deaths.some(d=>d.id===target.id)||depth>players.length)return;
   const privateState=target.privateState||{};
   const cards=Array.isArray(privateState.effectCards)?privateState.effectCards:[];
   const buxin=cards.find((c:any)=>String(c.cardCode||"").toUpperCase()==="BUXIN"||String(c.name||"")==="不信");
   const fantan=cards.find((c:any)=>String(c.cardCode||"").toUpperCase()==="FANTAN"||String(c.name||"")==="反弹");
   const buxinAt=buxin&&privateState.effectCardChoices?.[String(buxin.id)]?.decision==="use"?armedAt(target,buxin):null;
   const fantanAt=fantan&&privateState.effectCardChoices?.[String(fantan.id)]?.decision==="use"?armedAt(target,fantan):null;
   // 已确认规则：不信与反弹同时具备触发条件时，按主持人派发顺序优先。
   // effectCards 保留主持人分配数组的顺序；不使用玩家启用时间决定优先级。
   const buxinOrder=buxin?cards.findIndex((c:any)=>String(c.id)===String(buxin.id)):-1;
   const fantanOrder=fantan?cards.findIndex((c:any)=>String(c.id)===String(fantan.id)):-1;
   const pairRule=findConflictRule("card_card","不信","反弹");
   let buxinFirst=!!buxinAt&&(!fantanAt||buxinOrder<=fantanOrder);
   if(buxinAt&&fantanAt&&pairRule){
    if(pairRule.resolution==="item_a"||pairRule.resolution==="item_b"){
     const preferred=normalizeConflictName(pairRule.resolution==="item_a"?pairRule.item_a:pairRule.item_b);
     buxinFirst=preferred==="不信";
    }else if(pairRule.resolution==="both_cancel"){
     deaths.push({id:target.id,reason});
     return;
    }
    // first_distributed / both_apply：以派发顺序作为确定性执行顺序。
   }
   if(buxinFirst){
    if(tryBuxin(target,attackType,sourcePlayerId))return;
    if(fantanAt&&tryReflect(target,attackType,sourcePlayerId)){
     addAttack(sourcePlayerId,"被反弹出局","reflect",target.id,depth+1);
     return;
    }
   }else{
    if(fantanAt&&tryReflect(target,attackType,sourcePlayerId)){
     addAttack(sourcePlayerId,"被反弹出局","reflect",target.id,depth+1);
     return;
    }
    if(buxinAt&&tryBuxin(target,attackType,sourcePlayerId))return;
   }
   deaths.push({id:target.id,reason});
  };
  // 在任何玩家状态变更前，先检查本次夜间结算是否出现尚未登记的卡牌冲突。
  const scentShots=actions.filter((a:any)=>a.type==="hunter_scent_shot");
  const potentialAttacks:any[]=[];
  if(wolfTargetId&&!save)potentialAttacks.push({targetId:wolfTargetId,attackType:"knife",sourcePlayerId:finalWolfAttackerId||null});
  if(poison?.targetPlayerId)potentialAttacks.push({targetId:poison.targetPlayerId,attackType:"poison",sourcePlayerId:poison.playerId||null});
  for(const shot of scentShots)if(shot.targetPlayerId)potentialAttacks.push({targetId:shot.targetPlayerId,attackType:"sniper",sourcePlayerId:shot.playerId||null});
  for(const incoming of potentialAttacks){
   const target=players.find((p:any)=>String(p.id)===String(incoming.targetId)&&alive(p));
   const conflict=target?getAttackCardConflict(target):null;
   if(!conflict)continue;
   if(!conflict.rule){
    const pending={requestId:crypto.randomUUID(),conflictType:"card_card",itemA:"不信",itemB:"反弹",targetPlayerId:target.id,targetSeat:target.seat,targetName:target.name,attackType:incoming.attackType,sourcePlayerId:incoming.sourcePlayerId,createdAt:new Date().toISOString()};
    e.pendingConflictDecision=pending;
    const hostState={...(r.host_state||{}),pendingConflictDecision:pending};
    const publicState={...(r.public_state||{}),status:r.status,phase:r.phase,round:e.round||1};
    const {data:pendingVersion,error:pendingError}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hostState,p_status:r.status,p_phase:r.phase,p_player_updates:[],p_events:[{audience:"host",event_type:"conflict_decision_pending",payload:{requestId:pending.requestId,conflictType:pending.conflictType,itemA:pending.itemA,itemB:pending.itemB,targetSeat:pending.targetSeat,targetName:pending.targetName,attackType:pending.attackType}}]});
    if(pendingError){if(pendingError.code==="40001")return out({error:"state_conflict_retry"},409);throw pendingError;}
    return out({ok:true,pendingConflict:true,conflict:pending,status:r.status,phase:r.phase,version:pendingVersion});
   }
   effectEvents.push({audience:"host",event_type:"conflict_rule_applied",payload:{conflictType:"card_card",itemA:"不信",itemB:"反弹",resolution:conflict.rule.resolution,priorityNote:conflict.rule.priority_note||"",targetPlayerId:target.id,targetSeat:target.seat,targetName:target.name,attackType:incoming.attackType,appliedAt:new Date().toISOString()}});
  }
  if(wolfTied)e.publicEvents=[...(e.publicEvents||[]),e.wolfRunoff?"夜枭第二轮袭击仍平票，今晚无人被袭击":"夜枭袭击投票平票，今晚无人被袭击"].slice(-30);
  const finalWolfAttackerId=wolfTargetId?wolfVotes
   .map((vote:any,index:number)=>({vote,index}))
   .filter((item:any)=>String(item.vote.targetPlayerId)===String(wolfTargetId))
   .sort((a:any,b:any)=>{
    const ta=Date.parse(a.vote.createdAt||"")||0,tb=Date.parse(b.vote.createdAt||"")||0;
    return tb-ta||b.index-a.index;
   })[0]?.vote?.playerId||null:null;
  if(wolfTargetId&&!save)addAttack(wolfTargetId,"昨夜出局","knife",finalWolfAttackerId);
  if(poison?.targetPlayerId)addAttack(poison.targetPlayerId,"昨夜中毒出局","poison",poison.playerId||null);
  for(const shot of scentShots){
   const shooter=players.find((p:any)=>p.id===shot.playerId&&alive(p));
   const target=players.find((p:any)=>p.id===shot.targetPlayerId&&alive(p));
   if(shooter&&!deaths.some(d=>d.id===shooter.id))deaths.push({id:shooter.id,reason:"发动寻香魅影狙击后殉身"});
   if(target)addAttack(target.id,"被寻香魅影狙击出局","sniper",shot.playerId||null);
  }
  const scentShooterIds=new Set(scentShots.map((a:any)=>a.playerId));
  deaths.sort((a:any,b:any)=>Number(scentShooterIds.has(b.id))-Number(scentShooterIds.has(a.id)));
  const pendingHunters=Array.isArray(e.pendingHunters)?e.pendingHunters:[];
  for(const d of deaths){
   const p=players.find((x:any)=>x.id===d.id);
   if(!p||!alive(p))continue;
   const guard=(Array.isArray(e.awakeningGuards)?e.awakeningGuards:[]).find((g:any)=>g.targetPlayerId===p.id&&!g.used&&!g.triggered&&players.some((x:any)=>x.id===g.guardianPlayerId&&alive(x)));
   if(guard){
    const pending={requestId:crypto.randomUUID(),guardianPlayerId:guard.guardianPlayerId,guardianSeat:guard.guardianSeat,targetPlayerId:p.id,targetSeat:p.seat,targetName:p.name,guardianName:guard.guardianName,reason:d.reason,source:"night",createdAt:new Date().toISOString()};
    e.pendingAwakeningGuard=pending;
    const hostState={...(r.host_state||{}),pendingAwakeningGuard:pending};
    const publicState={...(r.public_state||{}),status:r.status,phase:r.phase,round:e.round||0};
    const {data:guardVersion,error:guardError}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hostState,p_status:r.status,p_phase:r.phase,p_player_updates:updates,p_events:[{audience:"host",event_type:"awakening_guard_pending",payload:{requestId:pending.requestId,guardianSeat:guard.guardianSeat,targetSeat:p.seat,reason:d.reason}}]});
    if(guardError){if(guardError.code==="40001")return out({error:"state_conflict_retry"},409);throw guardError;}
    return out({ok:true,status:r.status,phase:r.phase,pendingAwakeningGuard:{requestId:pending.requestId,guardianSeat:pending.guardianSeat,targetSeat:pending.targetSeat},version:guardVersion});
   }
   const prior=(e.awakeningGuardResolutions||{})[p.id];
   if(prior?.decision==="success")continue;
   const actualDeath=prior?.decision==="failure"?players.find((x:any)=>x.id===prior.guardianPlayerId):p;
   if(!actualDeath||!alive(actualDeath))continue;
   actualDeath.alive=false;actualDeath.eliminatedRound=Number(e.round||1);invalidatePendingLegacy(e,actualDeath);
   if(actualDeath.role==="witch"&&actualDeath.awakeningSkillChoices?.["AW-002"]?.enabled===true)actualDeath.awakeningScentDeathRound=Number(e.round||1);
   if(actualDeath.id!==p.id){d.id=actualDeath.id;d.reason="守护失败，守护者替目标承受死亡";}
   resolvedDeaths.push(d);
   const existingPlayerUpdate=updates.find((u:any)=>String(u.player_id)===String(actualDeath.id));if(existingPlayerUpdate)existingPlayerUpdate.is_alive=false;else updates.push({player_id:actualDeath.id,is_alive:false});
   publicEvents.push(d.reason);
   const hasHunterSkill=(actualDeath.role==="hunter"||actualDeath.copiedRole==="hunter"||actualDeath.privateState?.borrowedSkill?.role==="hunter")&&!(actualDeath.privateState?.borrowedSkillLock?.role==="hunter"&&Number(actualDeath.privateState?.borrowedSkillLock?.round)===Number(e.round||1));
   if(hasHunterSkill&&(d.reason!=="昨夜中毒出局"||(e.rules||{}).hunterPoisonShot===true))pendingHunters.push(actualDeath.seat);
  }
  if(!resolvedDeaths.length&&!publicEvents.length)publicEvents.push("昨夜是平安夜");
  e.lastNight={wolfTargetId,witchSave:!!save,poisonTargetId:poison?.targetPlayerId||null,deaths:resolvedDeaths.map(d=>({playerId:d.id,reason:d.reason})),wolfTied};
  const playerLabel=(id:string)=>{const p=players.find((x:any)=>x.id===id);return p?{playerId:p.id,seat:p.seat,name:p.name}:null;};
  const seerChecks=actions.filter((a:any)=>a.type==="seer_check").flatMap((a:any)=>{const target=players.find((p:any)=>p.id===a.targetPlayerId);const second=players.find((p:any)=>p.id===a.secondTargetPlayerId);const rows:any[]=[{seer:playerLabel(a.playerId),target:playerLabel(a.targetPlayerId),targetRole:a.targetRole||null,targetRoleName:a.targetRoleName||"职业资料不可用",targetAlignment:a.targetAlignment||null,result:a.targetAlignmentName||(a.targetAlignment==="wolf"?"夜枭":a.targetAlignment==="good"?"好人":target?(getFactionAlignment(target)==="wolf"?"夜枭":"好人"):"目标不存在"),doubleCheck:!!second,which:"first"}];if(second)rows.push({seer:playerLabel(a.playerId),target:playerLabel(a.secondTargetPlayerId),result:getFactionAlignment(second)==="wolf"?"夜枭":"好人",doubleCheck:true,which:"second"});return rows;});
  const wolfVoteRows=actions.filter((a:any)=>["wolf_vote","wolf_runoff_vote"].includes(a.type)&&wolves.some((p:any)=>p.id===a.playerId)).map((a:any)=>({roundType:a.type==="wolf_runoff_vote"?"第二轮":"第一轮",voter:playerLabel(a.playerId),target:playerLabel(a.targetPlayerId)}));
  const countRows=Object.entries(counts).map(([id,count])=>({target:playerLabel(id),votes:count}));
  const witchActions=actions.filter((a:any)=>["witch_save","witch_poison"].includes(a.type)).map((a:any)=>({action:a.type==="witch_save"?"解药":"毒药",target:playerLabel(a.targetPlayerId)}));
  e.nightHistory=Array.isArray(e.nightHistory)?e.nightHistory:[];
  e.nightHistory.push({round:e.round||1,at:Date.now(),wolfVotes:wolfVoteRows,wolfCounts:countRows,wolfTied,wolfTieTargets:leaders.map(playerLabel).filter(Boolean),wolfFinalTarget:playerLabel(wolfTargetId),witchActions,seerChecks,scentShots:scentShots.map(a=>({hunter:playerLabel(a.playerId),target:playerLabel(a.targetPlayerId)})),deathResults:resolvedDeaths.map(d=>({target:playerLabel(d.id),reason:d.reason}))});

  delete e.pendingConflictDecision;
  e.actions=[];e.activeRole=null;e.nightComplete=false;e.pendingHunters=pendingHunters;e.wolfRunoff=false;e.wolfRunoffCandidates=[];e.wolfRunoffDeadline=null;e.wolfTurnDeadline=null;e.wolfVoteFinalType=null;
  e.publicEvents=[...(e.publicEvents||[]),...publicEvents].slice(-30);
  const pendingRevives=Array.isArray(e.pendingRevives)?e.pendingRevives:[];
  const revivedForPublic:any[]=[];
  for(const item of pendingRevives){const target=players.find((p:any)=>p.id===item.targetPlayerId);if(!target||target.alive!==false)continue;target.alive=true;if(item.role)target.role=item.role;pendingHunters.splice(0,pendingHunters.length,...pendingHunters.filter((seat:number)=>Number(seat)!==Number(target.seat)));updates.push({player_id:target.id,is_alive:true,role:target.role});const reviveEvent={text:"玩家复活",seat:target.seat,name:target.name};(e.publicEvents??=[]).push(reviveEvent);revivedForPublic.push(reviveEvent);}
  e.pendingRevives=[];
  let status="in_game",phase="day",winner=null,winReason=null;
  if(pendingHunters.length){phase="hunter";e.resumePhase="day";}
  else{
   const result=evaluateFactionVictory(players,e.rules);
   if(result){status="ended";phase="ended";winner=result.winner;winReason=result.reason;e.winner=winner;e.winReason=winReason;}
  }
  e.status=status;e.phase=phase;
  const hostPlayers=players.map((p:any)=>({...p,roleName:({villager:"平民",wolf:"夜枭",witch:"掌药者",hunter:"游侠",seer:"言灵师"} as any)[p.role]}));
  const hostState={...(r.host_state||{}),screenControlMode:"auto",screenScene:phase==="hunter"?"elimination":"day",screenTitle:phase==="hunter"?"玩家出局":"天亮了",screenMessage:phase==="hunter"?"夜晚结算完成，等待游侠反击":"天亮了，请存活玩家开始发言",room:{...(r.host_state?.room||{}),status,phase,round:e.round},screenScene:status==="ended"?"victory":phase==="hunter"?"elimination":"day",screenTitle:status==="ended"?"本局胜利":phase==="hunter"?"玩家出局":"天亮了",screenMessage:status==="ended"?(winReason||((winner||"好人阵营")+"获胜！")):phase==="hunter"?"夜晚结算完成，等待游侠反击":"天亮了，请存活玩家开始发言",players:hostPlayers,actions:[],activeRole:null,nightComplete:false,pendingHunterSeat:pendingHunters[0]||null,lastNight:e.lastNight,winner,winReason};
  const publicState={...(r.public_state||{}),status,phase,round:e.round,players:players.map((p:any)=>({id:p.id,seat:p.seat,name:p.name,alive:alive(p),online:p.online})),events:[...(r.public_state?.events||[]),"夜间结算完成",...revivedForPublic].slice(-30),winner,winReason};
  const events=[...effectEvents,
   {audience:"host",event_type:"night_resolved",payload:{phase,status,deaths:resolvedDeaths.map(d=>({playerId:d.id,reason:d.reason})),wolfTargetId,witchSaved:!!save,poisonTargetId:poison?.targetPlayerId||null,pendingHunterSeat:pendingHunters[0]||null,winner,winReason}},
   ];
  const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hostState,p_status:status,p_phase:phase,p_player_updates:updates,p_events:events});
  if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
  return out({ok:true,version:v,status,phase,deathCount:deaths.length,pendingHunterSeat:pendingHunters[0]||null,winner,winReason});
 }catch(err){console.error("acho-werewolf-resolve-night",err);return out({error:"internal_error"},500);}
});