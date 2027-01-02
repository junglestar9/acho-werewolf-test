import { flameTargetBlocked,endFlameGrace } from "./flame-grace.js";
import { createClient } from "npm:@supabase/supabase-js@2";
import { isWolfFactionMember, getFactionAlignment, evaluateFactionVictory } from "./acho-werewolf-effects/faction-runtime.js";

// Room-scoped action durations in seconds. The current game keeps the saved values.
const TIMING_SPEC:Record<string,[number,number,number]>={"opening":[60,10,600],"wolf":[20,5,180],"wolfRunoff":[10,5,180],"seer":[10,5,180],"witch":[10,5,180],"hunter":[10,5,180],"speech":[20,5,600],"discussion":[300,10,1800],"vote":[20,5,180],"runoff":[10,5,180]};
function timingSeconds(engine:any,key:string):number{const spec=TIMING_SPEC[key];if(!spec)return 0;const n=engine?.timingSettings?.[key];return typeof n==="number"&&Number.isInteger(n)&&n>=spec[1]&&n<=spec[2]?n:spec[0];}
function timingMs(engine:any,key:string):number{return timingSeconds(engine,key)*1000;}
function timingSnapshot(engine:any){return Object.fromEntries(Object.keys(TIMING_SPEC).map(key=>[key,timingSeconds(engine,key)]));}
function nightRoleTimingKey(role:string):string{return role==="hunter_scent"?"hunter":role;}
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
const out=(b:unknown,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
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

const NAMES:Record<string,string>={villager:"平民",wolf:"夜枭",witch:"掌药者",hunter:"游侠",seer:"言灵师",hunter_scent:"寻香魅影狙击"};
// 换帅只交换原职业技能状态。新增原职业技能字段时在此登记；觉醒、效果卡及其他独立能力不得加入。
const ROLE_SKILL_SWAP_KEYS=["nativeRoleSkill","roleSkill","lastRoleAction","roleActionSkill","witchActionSkill","hunterActionSkill","seerActionSkill"];
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return out({error:"method_not_allowed"},405);
 try{
  let dbps:any[]=[];
  const b=await req.json(),code=String(b.roomCode||"").trim(),token=String(b.playerToken||"");let action=String(b.action||"");
  const serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const internalForce=action==="finish_opening_operations"&&b.force===true&&req.headers.get("authorization")===`Bearer ${serviceKey}`;
  if(!/^\d{6}$/.test(code)||(!token&&!internalForce))return out({error:"invalid_input"},400);
  // Avatar changes are independent of the game engine and do not need other players' private state.
  if(action==="update_avatar"){
   const {data:avatarRoom,error:roomError}=await db.from("ww_rooms").select("id,status,expires_at").eq("room_code",code).is("deleted_at",null).maybeSingle();
   if(roomError)throw roomError;if(!avatarRoom||(avatarRoom.status!=="in_game"&&new Date(avatarRoom.expires_at).getTime()<=Date.now()))return out({error:"room_not_found_or_expired"},404);
   const tokenHash=await hash(token);
   const {data:avatarActor,error:actorError}=await db.from("ww_players").select("id,token_hash,customAvatar:private_state->>customAvatar").eq("room_id",avatarRoom.id).eq("token_hash",tokenHash).maybeSingle();
   if(actorError)throw actorError;if(!avatarActor||!eq(avatarActor.token_hash,tokenHash))return out({error:"invalid_player_token"},403);
   const avatar=String(b.avatar||"");
   const customAvatar=b.clearCustomAvatar===true?"":(b.saveCustomAvatar===true?avatar:String(b.customAvatar||avatarActor.customAvatar||""));
   if(avatar&&(!/^data:image\/(jpeg|png|webp);base64,/.test(avatar)||avatar.length>140000))return out({error:"invalid_avatar"},400);
   if(customAvatar&&(!/^data:image\/(jpeg|png|webp);base64,/.test(customAvatar)||customAvatar.length>140000))return out({error:"invalid_avatar"},400);
   const {data:updated,error:ue}=await db.rpc("ww_update_player_avatar",{p_room_id:avatarRoom.id,p_player_id:avatarActor.id,p_expected_token_hash:avatarActor.token_hash,p_avatar:avatar||null,p_custom_avatar:customAvatar});
   if(ue)throw ue;if(!updated)return out({error:"player_session_changed_retry"},409);
   const [{data:currentPlayer,error:currentPlayerError},{data:currentRoom,error:currentRoomError}]=await Promise.all([
    db.from("ww_players").select("id,seat,display_name,is_alive,avatar:private_state->>avatar,customAvatar:private_state->>customAvatar").eq("id",avatarActor.id).eq("room_id",avatarRoom.id).eq("token_hash",avatarActor.token_hash).maybeSingle(),
    db.from("ww_rooms").select("version").eq("id",avatarRoom.id).maybeSingle()
   ]);
   if(currentPlayerError)throw currentPlayerError;if(currentRoomError)throw currentRoomError;if(!currentPlayer)return out({error:"invalid_player_token"},403);
   // Broadcast only a refresh hint after the database commit; never send an image, player ID or credential on a room-wide channel.
   let avatarSyncNotified=false;try{
    const response=await fetch(Deno.env.get("SUPABASE_URL")+"/realtime/v1/api/broadcast",{method:"POST",headers:{"Content-Type":"application/json","apikey":serviceKey,"Authorization":"Bearer "+serviceKey},body:JSON.stringify({messages:[{topic:"acho-room-"+code,event:"room_wakeup",payload:{reason:"players_changed",avatarChanged:true,version:currentRoom?.version??null}}]}),signal:AbortSignal.timeout(1500)});
    avatarSyncNotified=response.ok;if(!response.ok)console.warn("avatar refresh broadcast unavailable",response.status);
   }catch(error){console.warn("avatar refresh broadcast unavailable");}
   return out({ok:true,avatarUpdated:true,avatarSyncNotified,version:currentRoom?.version??null,me:{id:currentPlayer.id,seat:currentPlayer.seat,name:currentPlayer.display_name,alive:currentPlayer.is_alive,avatar:currentPlayer.avatar||null,customAvatar:currentPlayer.customAvatar||null}});
  }
  const {data:r,error:re}=await db.from("ww_rooms").select("*").eq("room_code",code).maybeSingle();
  if(re)throw re;if(!r||(r.status!=="in_game"&&new Date(r.expires_at).getTime()<=Date.now()))return out({error:"room_not_found_or_expired"},404);
  if(r.status==="waiting"){
   const {error:touchError}=await db.from("ww_rooms").update({expires_at:new Date(Date.now()+24*60*60*1000).toISOString(),updated_at:new Date().toISOString()}).eq("id",r.id);
   if(touchError)throw touchError;
  }
  const {data:loadedPlayers,error:pe}=await db.from("ww_players").select("id,seat,display_name,role,is_alive,is_online,private_state,token_hash").eq("room_id",r.id);
  if(pe)throw pe;
  dbps=loadedPlayers||[];
  const th=token?await hash(token):"",actorRow=(dbps||[]).find((p:any)=>token&&eq(p.token_hash,th));
  if(!actorRow&&!internalForce)return out({error:"invalid_player_token"},403);
  const e=structuredClone(r.engine_state||{}),players=Array.isArray(e.players)?e.players:[],actor=internalForce?null:players.find((p:any)=>p.id===actorRow.id);
  if(actor){actor.privateState=actor.privateState||actorRow.private_state||{};actor.faction=actor.faction||actor.privateState?.faction||(actor.role==="wolf"?"wolf":actor.role?"good":null);actor.factionAlias=actor.factionAlias||actor.privateState?.factionAlias||null;}
  if(!actor&&!internalForce)return out({error:"player_state_missing"},409);
  if(e.pendingAwakeningGuard||e.pendingAwakeningFlame||e.pendingDayDeath)return out({error:"awakening_resolution_pending"},409);
  if(action==="get_opening_operations"){
   const deadline=Number(e.openingOperationsDeadline||0),serverNow=Date.now();
   const active=r.status==="in_game"&&r.phase==="opening"&&deadline>0&&serverNow<deadline;
   const skills=Array.isArray(actorRow.private_state?.awakeningSkills)?actorRow.private_state.awakeningSkills:[];
   const choices=actorRow.private_state?.awakeningSkillChoices||{};
   const slashUsedByOther=(e.awakeningSlashUsed===true&&choices["AW-003"]?.enabled!==true)||players.some((p:any)=>String(p.id)!==String(actor.id)&&(p.awakeningSkillChoices?.["AW-003"]?.enabled===true||p.privateState?.awakeningSkillChoices?.["AW-003"]?.enabled===true));
   const legalTargets=players.filter((p:any)=>alive(p)&&p.id!==actor.id).map((p:any)=>({id:String(p.seat),seat:p.seat,name:p.name}));
   const tasks:any[]=[];
   for(const item of skills){
    const code=String(item.code||item.skill_code||"").toUpperCase();
    if(!["AW-001","AW-002","AW-003","AW-004","AW-005","AW-006"].includes(code))continue;
    const saved=choices[code]||{},enabled=saved.enabled===true;
    const common={id:code,choice:["AW-001","AW-004"].includes(code)?(saved.targetSeat==null?null:String(saved.targetSeat)):null,status:enabled?"selected":"undecided",skipped:saved.enabled===false};
    if(code==="AW-001")tasks.push({...common,kind:"mirror_target",legalChoices:legalTargets});
     if(code==="AW-002")tasks.push({...common,kind:"scent_activation",choice:enabled?"启用":null,legalChoices:[{id:"启用",seat:"启用",name:"寻香魅影"}]});
    if(code==="AW-004")tasks.push({...common,kind:"guardian_target",legalChoices:legalTargets});
    if(code==="AW-003"){
     const splitId=String(actorRow.private_state?.awakeningSplitCardId||"");
     let splitCard:any=null;
     if(splitId){
      const {data:card,error:cardError}=await db.from("acho_effect_cards").select("id,name,enabled").eq("id",splitId).eq("enabled",true).maybeSingle();
      if(cardError)throw cardError;
      splitCard=card;
     }
     const choiceId=splitId||"";
     const choiceName=splitCard?"启用斩击，生成「"+String(splitCard.name||"效果卡")+".转瞬」":"主持人尚未预设转瞬卡";
     const unavailable=slashUsedByOther||!splitCard;
     tasks.push({...common,status:unavailable?"locked":common.status,unavailable,kind:"slash_card",choice:enabled&&splitCard?choiceId:null,legalChoices:unavailable?[]:[{id:choiceId,name:choiceName}]});
    }
    if(code==="AW-005")tasks.push({...common,kind:"silence_activation",choice:enabled?"启用":null,legalChoices:[{id:"启用",name:"启用沉默"}]});
    if(code==="AW-006")tasks.push({...common,kind:"flame_activation",choice:enabled?"启用":null,legalChoices:[{id:"启用",name:"启用烈焰重生"}]});
   }
   return out({ok:true,active,paused:!!e.paused,deadline,serverNow,tasks});
  }
  if(action==="submit_opening_operation"||action==="skip_opening_operation"){
   if(r.status!=="in_game"||r.phase!=="opening"||e.paused||Date.now()>=Number(e.openingOperationsDeadline||0))return out({error:"opening_operations_expired"},409);
   if(!actorRow.is_alive)return out({error:"player_eliminated"},403);
   const skillCode=String(b.operationId||"").trim().toUpperCase(),enabled=action==="submit_opening_operation",choice=String(b.choice||"");
   if(!["AW-001","AW-002","AW-003","AW-004","AW-005","AW-006"].includes(skillCode))return out({error:"invalid_opening_operation"},400);
   if(enabled&&["AW-001","AW-004"].includes(skillCode))b.targetSeat=Number(choice);
   if(enabled&&skillCode==="AW-003"){
     const splitId=String(actorRow.private_state?.awakeningSplitCardId||"");
     if(!splitId)return out({error:"斩击尚未预设转瞬卡，不能启用。"},409);
     const {data:splitCard,error:splitCardError}=await db.from("acho_effect_cards").select("id,enabled").eq("id",splitId).eq("enabled",true).maybeSingle();
     if(splitCardError)throw splitCardError;
     if(!splitCard)return out({error:"斩击预设卡已失效，不能启用。"},409);
     if(choice!==splitId)return out({error:"opening_split_card_mismatch"},409);
    }
   if(enabled&&skillCode==="AW-005"&&choice!=="启用")return out({error:"invalid_opening_choice"},400);
   if(enabled&&skillCode==="AW-006"&&choice!=="启用")return out({error:"invalid_opening_choice"},400);
   b.skillCode=skillCode;b.enabled=enabled;action="set_awakening_activation";
  }
  if(action==="set_effect_card_decision"){
   if(r.status!=="in_game"||r.phase!=="opening"||e.paused||Date.now()>=Number(e.openingOperationsDeadline||0))return out({error:"opening_operations_closed"},409);
   if(!actorRow.is_alive)return out({error:"player_eliminated"},403);
   const cardId=String(b.cardId||"");
   if(typeof b.use!=="boolean"||!cardId)return out({error:"invalid_effect_card_decision"},400);
   const privateState=structuredClone(actorRow.private_state||{});
   const cards=Array.isArray(privateState.effectCards)?privateState.effectCards:[];
   const ownedCard=cards.find((card:any)=>String(card.id)===cardId);
   if(!ownedCard)return out({error:"effect_card_not_owned"},403);
   const choices={...(privateState.effectCardChoices||{})};
   const decision=b.use?"use":"skip";
   const targetSeat=Number(b.targetSeat||0);
   const isYihua=String(ownedCard.cardCode||"").toUpperCase().includes("YIHUA")||String(ownedCard.name||"").includes("移花接木");
   const isDianshi=String(ownedCard.cardCode||"").toUpperCase().includes("DIANSHI")||String(ownedCard.cardCode||"").toUpperCase().includes("STONE")||String(ownedCard.name||"").includes("点石成渣");
   const isSwap=String(ownedCard.cardCode||"").toUpperCase()==="HUANSHUAI"||String(ownedCard.name||"").includes("换帅");
   let targetPlayer:any=null;
   if(b.use&&(isYihua||isDianshi||isSwap)&&targetSeat){
    targetPlayer=players.find((p:any)=>alive(p)&&Number(p.seat)===targetSeat&&p.id!==actor.id);
    if(!targetPlayer)return out(isDianshi?"点石成渣只能选择其他存活玩家":isSwap?"换帅只能选择其他存活玩家":"移花接木请先选择一名其他存活玩家",400);
   }
   if(b.use&&(isYihua||isDianshi||isSwap)&&!targetPlayer)return out(isYihua?"移花接木请先选择一名其他存活玩家":isDianshi?"点石成渣请先选择一名其他存活玩家":"换帅请先选择一名其他存活玩家",400);
   if(Object.prototype.hasOwnProperty.call(choices,cardId)&&choices[cardId]?.decision===decision&&(!(isYihua||isDianshi||isSwap)||!b.use||Number(choices[cardId]?.targetSeat)===targetSeat))return out({ok:true,cardId,decision,alreadySet:true,version:r.version});
   const decidedAt=new Date().toISOString();
   choices[cardId]={cardId,decision,use:b.use,decidedAt,...(b.use&&(isYihua||isDianshi||isSwap)&&targetPlayer?{targetSeat:targetPlayer.seat,targetPlayerId:targetPlayer.id,targetName:targetPlayer.name}:{})};
   const armed={...(privateState.effectCardArmed||{})};
   if(b.use&&String(ownedCard.cardCode||"").toUpperCase()!=="FANSHUI")armed[cardId]={cardId,armedAt:decidedAt,status:"armed"};
   else delete armed[cardId];
   privateState.effectCardArmed=armed;
   privateState.effectCardChoices=choices;
   actor.privateState=privateState;
   const hs=structuredClone(r.host_state||{});
   hs.players=(e.players||[]).map((p:any)=>({...p,roleName:NAMES[p.role]}));
   const events=[
    {audience:"host",event_type:"effect_card_decision_changed",payload:{cardId,playerId:actor.id,playerSeat:actor.seat,playerName:actor.name,decision}},
    {audience:"player_private",recipient_player_id:actor.id,event_type:"effect_card_decision_saved",payload:{cardId,decision}}
   ];
   const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:[{player_id:actorRow.id,private_state:privateState}],p_events:events});
   if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
   return out({ok:true,cardId,decision,version:v});
  }
  if(action==="set_awakening_activation"){
   if(r.status!=="in_game"||r.phase!=="opening"||e.paused||Date.now()>=Number(e.openingOperationsDeadline||0))return out({error:"opening_operations_closed"},409);
   if(!actorRow.is_alive)return out({error:"player_eliminated"},403);
   const skillCode=String(b.skillCode||"").trim().toUpperCase();
   if(!/^AW-[0-9]{3}$/.test(skillCode)||typeof b.enabled!=="boolean")return out({error:"invalid_awakening_activation"},400);
   const privateState=structuredClone(actorRow.private_state||{});
   const assigned=Array.isArray(privateState.awakeningSkills)?privateState.awakeningSkills:[];
   const skill=assigned.find((x:any)=>String(x.code||x.skill_code||"").toUpperCase()===skillCode);
   if(!skill)return out({error:"awakening_skill_not_assigned"},403);
   const choices={...(privateState.awakeningSkillChoices||{})};
   const previousChoice=choices[skillCode]||null;
   // AW-005 is a one-time 60-second opening decision: activation randomly selects and locks another living player; an explicit skip forfeits it for the game.
   if(skillCode==="AW-005"&&previousChoice?.decision==="skip")return out({error:"awakening_silence_forfeited",message:"沉默已放弃，本局不能重新启用。"},409);
   if(skillCode==="AW-005"&&previousChoice?.enabled===true)return out({error:"awakening_silence_locked",message:"沉默一旦启用，本局不可撤销或更改。"},409);
   
   if(skillCode==="AW-001"){
    if(b.enabled){
     const targetSeat=Number(b.targetSeat);
     const target=players.find((p:any)=>alive(p)&&Number(p.seat)===targetSeat&&p.id!==actor.id);
     if(!target)return out({error:"invalid_awakening_target"},400);
     // 第一夜开始前只记录目标，不判断目标职业，也不锁定失败状态；允许玩家在准备阶段更换目标。
     choices[skillCode]={enabled:true,decision:"pending",skillCode,targetPlayerId:target.id,targetSeat:target.seat,targetName:target.name,selectedAt:new Date().toISOString()};
     delete privateState.copiedRole;delete privateState.stolenPotion;privateState.copiedSkillUsed=false;
    }else{
     
     choices[skillCode]={enabled:false,decision:"skip",skillCode,decidedAt:new Date().toISOString(),targetPlayerId:null,targetSeat:null,targetName:null};
     delete privateState.copiedRole;delete privateState.stolenPotion;privateState.copiedSkillUsed=false;
    }
    privateState.awakeningSkillChoices=choices;actor.awakeningSkillChoices=choices;actor.privateState=privateState;
    const savedChoice=choices[skillCode]||null;
    const savedDecision=savedChoice?.decision||"undecided";
    const hs=structuredClone(r.host_state||{});hs.players=(e.players||[]).map((p:any)=>({...p,roleName:NAMES[p.role]}));
    const events=[
     {audience:"host",event_type:"awakening_skill_activation_changed",payload:{skillCode,playerId:actor.id,playerSeat:actor.seat,playerName:actor.name,enabled:!!savedChoice?.enabled,decision:savedDecision,targetSeat:savedChoice?.targetSeat||null,targetName:savedChoice?.targetName||null}},
     {audience:"player_private",recipient_player_id:actor.id,event_type:"awakening_skill_activation_saved",payload:{skillCode,enabled:!!savedChoice?.enabled,decision:savedDecision,targetSeat:savedChoice?.targetSeat||null,targetName:savedChoice?.targetName||null}}
    ];
    const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:[{player_id:actor.id,private_state:privateState}],p_events:events});
    if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
    return out({ok:true,skillCode,enabled:!!savedChoice?.enabled,decision:savedDecision,targetSeat:savedChoice?.targetSeat||null,version:v});
   }
   if(skillCode==="AW-003"){
    const splitCardId=String(privateState.awakeningSplitCardId||"");
    if(b.enabled){
     if(!splitCardId)return out({error:"斩击尚未预设转瞬卡，不能启用。"},409);
     const {data:availableSplitCard,error:availableSplitError}=await db.from("acho_effect_cards").select("id").eq("id",splitCardId).eq("enabled",true).maybeSingle();
     if(availableSplitError)throw availableSplitError;
     if(!availableSplitCard)return out({error:"斩击预设卡已失效，不能启用。"},409);
    }
    const cards=Array.isArray(privateState.effectCards)?privateState.effectCards:[];
    const previousSplit=previousChoice||{};
    const slashUsedByOther=(e.awakeningSlashUsed===true&&previousSplit.enabled!==true)||players.some((p:any)=>String(p.id)!==String(actor.id)&&(p.awakeningSkillChoices?.["AW-003"]?.enabled===true||p.privateState?.awakeningSkillChoices?.["AW-003"]?.enabled===true));
    if(slashUsedByOther)return out({error:"斩击本局已由其他玩家发动，每局只能发动一次。"},409);
    if(b.enabled){
     e.awakeningSlashUsed=true;
     if(!splitCardId){
      choices[skillCode]={enabled:true,decision:"activated",skillCode,activatedAt:new Date().toISOString(),splitProcessed:true,splitApplied:false,splitReason:"no_host_selected_card"};
     }else{
      const {data:catalogCard,error:catalogError}=await db.from("acho_effect_cards").select("id,card_code,name,image_url,effect_text,usage_condition,usage_limit,enabled").eq("id",splitCardId).eq("enabled",true).maybeSingle();
      if(catalogError)throw catalogError;
      if(!catalogCard){
       choices[skillCode]={enabled:true,decision:"activated",skillCode,activatedAt:new Date().toISOString(),splitProcessed:true,splitApplied:false,splitCardId,splitReason:"selected_card_missing_or_disabled"};
      }else{
       const copyId=splitCardId+"::AW-003::"+actor.id;
       const groupId="AW-003:"+actor.id+":"+splitCardId;
       const existingCopy=cards.find((c:any)=>String(c.id)===copyId);
       const nextCards=cards.slice();
       if(!existingCopy)nextCards.push({id:copyId,sourceCardId:splitCardId,cardCode:catalogCard.card_code,name:String(catalogCard.name||"效果卡")+".转瞬",imageUrl:catalogCard.image_url||null,effectText:catalogCard.effect_text||"",usageCondition:catalogCard.usage_condition||"",usageLimit:Number(catalogCard.usage_limit||1),splitSkillCode:"AW-003",splitGroupId:groupId,splitVariant:"transient",transientUntilGameEnd:true});
       privateState.effectCards=nextCards;
       choices[skillCode]={enabled:true,decision:"activated",skillCode,activatedAt:new Date().toISOString(),splitProcessed:true,splitApplied:true,splitCardId,splitCopyId:copyId,splitCardName:catalogCard.name||"效果卡",splitCopyName:String(catalogCard.name||"效果卡")+".转瞬"};
      }
     }
    }else{
     if(previousSplit.enabled===true||previousSplit.decision==="activated")return out({error:"斩击启用后不能撤销"},409);
     choices[skillCode]={enabled:false,decision:"skip",skillCode,decidedAt:new Date().toISOString(),splitProcessed:false,splitApplied:false};
    }
    privateState.awakeningSkillChoices=choices;actor.awakeningSkillChoices=choices;actor.privateState=privateState;actor.effectCards=privateState.effectCards||[];
    const savedChoice=choices[skillCode]||{};
    const hs=structuredClone(r.host_state||{});hs.players=(e.players||[]).map((p:any)=>({...p,roleName:NAMES[p.role]}));
    const splitCopyId=String(savedChoice.splitCopyId||"");
    const splitCard=privateState.effectCards?.find((c:any)=>String(c.id)===splitCopyId)||null;
    const events=[
     {audience:"host",event_type:"awakening_skill_activation_changed",payload:{skillCode,playerId:actor.id,playerSeat:actor.seat,playerName:actor.name,enabled:!!b.enabled,decision:savedChoice.decision,cardId:b.enabled?splitCardId:null,generatedCardId:b.enabled&&savedChoice.splitApplied?splitCopyId:null,cardName:b.enabled?(savedChoice.splitCardName||null):null,copyName:b.enabled?(splitCard?.name||savedChoice.splitCopyName||null):null,splitApplied:savedChoice.splitApplied===true,splitReason:savedChoice.splitReason||null}},
     {audience:"player_private",recipient_player_id:actor.id,event_type:b.enabled&&savedChoice.splitApplied?"awakening_split_card_created":b.enabled?"awakening_skill_activation_saved":"awakening_split_card_removed",payload:{skillCode,enabled:!!b.enabled,cardId:b.enabled?splitCardId:null,generatedCardId:b.enabled&&savedChoice.splitApplied?splitCopyId:null,cardName:b.enabled?(savedChoice.splitCardName||null):null,copyName:b.enabled?(splitCard?.name||savedChoice.splitCopyName||null):null,splitApplied:savedChoice.splitApplied===true,splitReason:savedChoice.splitReason||null}}
    ];
    const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:[{player_id:actor.id,private_state:privateState}],p_events:events});
    if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
    return out({ok:true,skillCode,enabled:!!b.enabled,splitApplied:!!savedChoice.splitApplied,cardId:savedChoice.splitCardId||null,copyId:savedChoice.splitCopyId||null,version:v});
   }
   let target:any=null;
   let targetPrivateUpdate:any=null;
   let copiedRole:string|null=null;
   let targetRole:string|null=null;
   let stolenPotionType:string|null=null;
   if(b.enabled&&(skillCode==="AW-001"||skillCode==="AW-004")){
    const targetSeat=Number(b.targetSeat);
    target=players.find((p:any)=>alive(p)&&Number(p.seat)===targetSeat&&p.id!==actor.id);
    if(!target)return out({error:"invalid_awakening_target"},400);
    if(skillCode==="AW-001"){
     targetRole=(isWolfFactionMember(target)||target.privateState?.faction==="wolf"||target.factionAlias==="反水者")?"wolf":String(target.awakeningBaseRole||target.privateState?.awakeningBaseRole||target.originalRole||target.privateState?.originalRole||target.role||"");
     copiedRole=["seer","witch","hunter"].includes(targetRole)?targetRole:null;
     // 万镜复制掌药者只取得行动资格，不在开局选择药剂或提前占用原掌药者药剂。
    }
   }else if(b.enabled&&skillCode==="AW-005"){
    const candidates=players.filter((p:any)=>alive(p)&&p.id!==actor.id);
    if(!candidates.length)return out({error:"no_valid_awakening_target",message:"没有可被随机沉默的其他存活玩家。"},409);
    target=candidates[Math.floor(Math.random()*candidates.length)];
   }
   if(!b.enabled){
    if(skillCode==="AW-001"&&previousChoice?.enabled){
     targetRole=previousChoice.targetRole||null;
     copiedRole=previousChoice.copiedRole||null;
     stolenPotionType=previousChoice.stolenPotionType||null;
     target=players.find((p:any)=>p.id===previousChoice.targetPlayerId)||null;
     // 不再于开局阶段转移药剂，因此取消启用万镜无需返还药剂。
    }
    if(skillCode==="AW-001"){delete privateState.copiedRole;delete privateState.stolenPotion;privateState.copiedSkillUsed=false;}
    choices[skillCode]={enabled:false,skillCode,...(skillCode==="AW-005"?{decision:"skip"}:{}),decidedAt:new Date().toISOString(),targetPlayerId:previousChoice?.targetPlayerId||null,targetSeat:previousChoice?.targetSeat||null,targetName:previousChoice?.targetName||null,...(skillCode==="AW-001"?{targetRole,copiedRole,copyFailed:!!previousChoice?.copyFailed,stolenPotionType}:{})};
    if(skillCode==="AW-005"){const silences=Array.isArray(e.awakeningSilences)?e.awakeningSilences.slice():(e.awakeningSilence?.enabled?[e.awakeningSilence]:[]);e.awakeningSilences=silences.filter((item:any)=>String(item.sourcePlayerId)!==String(actor.id));delete e.awakeningSilence;}
   }else{
    const activatedAt=new Date().toISOString();
    choices[skillCode]={enabled:true,skillCode,activatedAt,targetPlayerId:target?.id||null,targetSeat:target?.seat||null,targetName:target?.name||null,...(skillCode==="AW-001"?{targetRole,copiedRole,copyFailed:!copiedRole}:{ } ),...(skillCode==="AW-005"?{duration:"until_game_end"}:{}),...(skillCode==="AW-006"?{duration:"until_first_elimination",used:false}:{})};
    if(skillCode==="AW-001"){
     privateState.copiedRole=copiedRole;
     privateState.copiedSkillUsed=false;
     delete privateState.stolenPotion;
    }
    if(skillCode==="AW-005"&&target){const silences=Array.isArray(e.awakeningSilences)?e.awakeningSilences.slice():(e.awakeningSilence?.enabled?[e.awakeningSilence]:[]);e.awakeningSilences=[...silences.filter((item:any)=>String(item.sourcePlayerId)!==String(actor.id)),{enabled:true,skillCode,sourcePlayerId:actor.id,sourceSeat:actor.seat,targetPlayerId:target.id,targetSeat:target.seat,startedAt:activatedAt,expiresWhen:"game_ended"}];delete e.awakeningSilence;}
   }
   if(skillCode==="AW-004"){
    const guards=Array.isArray(e.awakeningGuards)?e.awakeningGuards.filter((g:any)=>String(g.guardianPlayerId)!==String(actor.id)):[];
    if(b.enabled&&target)guards.push({guardianPlayerId:actor.id,guardianSeat:actor.seat,guardianName:actor.name,targetPlayerId:target.id,targetSeat:target.seat,targetName:target.name,used:false,triggered:false,activatedAt:new Date().toISOString()});
    e.awakeningGuards=guards;
   }
   privateState.awakeningSkillChoices=choices;
   actor.awakeningSkillChoices=choices;
   actor.privateState=privateState;
   if(skillCode==="AW-001"){
    actor.copiedRole=b.enabled?copiedRole:null;
    actor.stolenPotion=b.enabled&&stolenPotionType?privateState.stolenPotion:null;
   }
   const hs=structuredClone(r.host_state||{});
   const hostPlayers=(e.players||[]).map((p:any)=>({...p,roleName:NAMES[p.role]}));
   hs.players=hostPlayers;
   const events=[
    {audience:"host",event_type:"awakening_skill_activation_changed",payload:{skillCode,playerId:actor.id,playerSeat:actor.seat,playerName:actor.name,enabled:!!b.enabled,targetPlayerId:target?.id||null,targetSeat:target?.seat||null,targetName:target?.name||null}},
    {audience:"player_private",recipient_player_id:actor.id,event_type:"awakening_skill_activation_saved",payload:{skillCode,enabled:!!b.enabled,targetSeat:target?.seat||null,targetName:target?.name||null,duration:skillCode==="AW-005"&&b.enabled?"until_game_end":null}},
    ...(skillCode==="AW-005"&&b.enabled&&target?[{audience:"player_private",recipient_player_id:target.id,event_type:"awakening_silenced",payload:{duration:"until_game_end",message:"你已被指定为沉默目标；沉默效果将在首夜开始后生效，本局结束前不能使用原职业神职技能，但仍可使用效果卡和其他觉醒技能。"}}]:[]),
 
 
   ];
   const playerUpdates=[{player_id:actor.id,private_state:privateState},...(targetPrivateUpdate?[targetPrivateUpdate]:[])];
   const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:playerUpdates,p_events:events});
   if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
   return out({ok:true,skillCode,enabled:!!b.enabled,targetSeat:target?.seat||null,version:v});
  }
  if(action==="finish_opening_operations"){
   if(r.status!=="in_game"||r.phase!=="opening")return out({ok:true,alreadyFinished:true,phase:r.phase});
   if(e.paused)return out({error:"game_paused"},409);
   if(Date.now()<Number(e.openingOperationsDeadline||0)&&!internalForce)return out({error:"opening_operations_not_expired"},409);
   // Resolve queued FANSHUI only after the 60-second opening window closes.
   let openingExpectedVersion=Number(r.version||0);
   const openingFactionEvents:any[]=[];
   const openingHostState=structuredClone(r.host_state||{});
   for(const row of (dbps||[])){
    if(row.is_alive===false)continue;
    const sourceState=structuredClone(row.private_state||{});
    const pending={...(sourceState.pendingOpeningEffectCards||{})};
    for(const [pendingCardId,pendingItem] of Object.entries(pending)){
     const item:any=pendingItem;if(item?.status!=="pending")continue;
     const cardList=Array.isArray(sourceState.effectCards)?sourceState.effectCards:[];
     const owned=cardList.find((c:any)=>String(c.id)===String(pendingCardId)&&String(c.cardCode||"").toUpperCase()==="FANSHUI");
     if(!owned){pending[pendingCardId]={...item,status:"failed",reason:"card_not_owned",resolvedAt:new Date().toISOString()};sourceState.pendingOpeningEffectCards=pending;continue;}
     const currentUsed=Number(sourceState.effectCardsUsed||0);
     if(currentUsed>=2){pending[pendingCardId]={...item,status:"failed",reason:"effect_card_game_limit_reached",resolvedAt:new Date().toISOString()};sourceState.pendingOpeningEffectCards=pending;continue;}
     const enginePlayer=(e.players||[]).find((p:any)=>p.id===row.id);if(!enginePlayer)continue;
     const priorRole=String(enginePlayer.role||"villager"),fromFaction=getFactionAlignment(enginePlayer),toFaction=fromFaction==="wolf"?"good":"wolf",nextRole=toFaction==="wolf"?"wolf":"villager";
     sourceState.effectCards=cardList.filter((c:any)=>String(c.id)!==String(pendingCardId));
     sourceState.faction=toFaction;sourceState.factionAlias=toFaction==="wolf"?"反水者":null;sourceState.originalRole=sourceState.originalRole||priorRole;sourceState.role=nextRole;enginePlayer.role=nextRole;enginePlayer.originalRole=sourceState.originalRole;
     // 反水只清除原职业技能；觉醒技能及其复制能力、移花接木等独立取得的技能/药剂继续归原持有人。
     for(const key of ["nativeRoleSkill","roleSkill","roleActionSkill","witchActionSkill","hunterActionSkill","seerActionSkill","lastRoleAction"]){delete sourceState[key];delete enginePlayer[key];}
     pending[pendingCardId]={...item,status:"executed",fromFaction,toFaction,resolvedAt:new Date().toISOString()};
     sourceState.pendingOpeningEffectCards=pending;
     enginePlayer.privateState=sourceState;enginePlayer.faction=toFaction;enginePlayer.factionAlias=sourceState.factionAlias;enginePlayer.effectCards=sourceState.effectCards;
     openingHostState.players=(openingHostState.players||[]).map((p:any)=>String(p.id)===String(row.id)?{...p,role:nextRole,roleName:NAMES[nextRole],originalRole:sourceState.originalRole,originalRoleName:NAMES[sourceState.originalRole]||sourceState.originalRole,faction:toFaction,factionAlias:sourceState.factionAlias}:p);
     const usageId=String(item.usageId||("FANSHUI:"+row.id+":"+pendingCardId));
     const settleEvents=[
      {audience:"host",event_type:"effect_card_executed",payload:{usageId,cardId:String(pendingCardId),cardName:item.cardName||owned.name,playerId:row.id,playerSeat:row.seat,playerName:row.display_name,fromFaction,toFaction,trigger:"opening_operations_ended"}},
      {audience:"player_private",recipient_player_id:row.id,event_type:"effect_card_executed",payload:{usageId,cardId:String(pendingCardId),cardName:item.cardName||owned.name,effect:"faction_switched",faction:toFaction}}
     ];
     const {data:settlement,error:settlementError}=await db.rpc("ww_commit_effect_card_settlement_atomic",{
      p_room_id:r.id,p_expected_version:openingExpectedVersion,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:openingHostState,p_status:r.status,p_phase:"opening",
      p_player_updates:[{player_id:row.id,role:nextRole,private_state:sourceState}],p_events:settleEvents,p_usage_player_id:row.id,p_usage_id:usageId,p_usage_kind:"active",p_count_usage:true
     });
     if(settlementError){
      if(settlementError.code==="40001")return out({error:"state_conflict_retry",stage:"opening_faction_settlement"},409);
      if(String(settlementError.message||"").includes("EFFECT_CARD_GAME_LIMIT_REACHED")){pending[pendingCardId]={...item,status:"failed",reason:"effect_card_game_limit_reached",resolvedAt:new Date().toISOString()};sourceState.pendingOpeningEffectCards=pending;continue;}
      throw settlementError;
     }
     openingExpectedVersion=Number(settlement?.version||openingExpectedVersion+1);
     sourceState.effectCardsUsed=Number(settlement?.usageCount??currentUsed+1);
     openingFactionEvents.push(...settleEvents);
    }
    Object.assign(row,{private_state:sourceState});
   }
   const {data:latestRoom,error:latestRoomError}=await db.from("ww_rooms").select("version").eq("id",r.id).maybeSingle();
   if(latestRoomError)throw latestRoomError;
   openingExpectedVersion=Number(latestRoom?.version||openingExpectedVersion);
   const factionVictory=evaluateFactionVictory(e.players||[],e.rules||{});
   if(factionVictory){e.status="ended";e.phase="ended";e.winner=factionVictory.winner;e.winReason=factionVictory.reason;}else{e.phase="night";}
   e.openingOperationsCompleted=true;e.openingOperationsDeadline=null;
   const openingPlayerUpdates:any[]=[];
   const copiedRoles:string[]=[];
   const revealEvents:any[]=[];
   // Persist failed opening-card outcomes as well as successful atomic settlements.
   for(const row of (dbps||[])){
    const ps=row.private_state||{};
    const pending=ps.pendingOpeningEffectCards||{};
    if(!Object.values(pending).some((item:any)=>item?.status==="failed"))continue;
    const existing=openingPlayerUpdates.findIndex((x:any)=>x.player_id===row.id);
    if(existing>=0)openingPlayerUpdates[existing].private_state={...openingPlayerUpdates[existing].private_state,pendingOpeningEffectCards:pending};
    else upsertOpeningPlayerUpdate({player_id:row.id,private_state:ps});
   }
   const saveOpeningPrivateState=(playerId:string,privateState:any)=>{
    const existing=openingPlayerUpdates.findIndex((x:any)=>x.player_id===playerId);
    if(existing>=0)openingPlayerUpdates[existing].private_state=privateState;
    else openingPlayerUpdates.push({player_id:playerId,private_state:privateState});
   };
   for(const row of (dbps||[])){
    if(row.is_alive===false)continue;
    const mirrorOwnerState=(e.players||[]).find((p:any)=>String(p.id)===String(row.id));
    const ps=structuredClone(mirrorOwnerState?.privateState||row.private_state||{});
    const choices={...(ps.awakeningSkillChoices||{})};
    const assigned=Array.isArray(ps.awakeningSkills)?ps.awakeningSkills:[];
    const hasMirror=assigned.some((x:any)=>String(x.code||x.skill_code||"").toUpperCase()==="AW-001");
    if(!hasMirror)continue;
    const choice=choices["AW-001"]||null;
    if(!choice){
     choices["AW-001"]={enabled:false,decision:"skip",skillCode:"AW-001",decidedAt:new Date().toISOString(),autoSkipped:true,targetPlayerId:null,targetSeat:null,targetName:null};
     ps.awakeningSkillChoices=choices;saveOpeningPrivateState(row.id,ps);
    }else if(choice.enabled===true&&choice.decision==="pending"){
     const target=(e.players||[]).find((p:any)=>String(p.id)===String(choice.targetPlayerId)&&alive(p)&&String(p.id)!==String(row.id));
     const targetRole=String(target?.awakeningBaseRole||target?.privateState?.awakeningBaseRole||target?.originalRole||target?.privateState?.originalRole||target?.role||"");
     const mirrorOwner=(e.players||[]).find((p:any)=>String(p.id)===String(row.id));
     const ownerConvertedToWolf=isWolfFactionMember(mirrorOwner)||isWolfFactionMember({...ps,role:mirrorOwner?.role||row.role});
     // 万镜按目标开局原职业判定；换帅等当前职业变化不改变复制对象。夜枭/平民目标无效。
     // 若持有者在同一开局阶段已反水成为夜枭，职业技能已被清除，不得在本轮结算中重新授予。
     const copiedRole=!ownerConvertedToWolf&&["seer","witch","hunter"].includes(targetRole)?targetRole:null;
     const failedReason=ownerConvertedToWolf?"owner_converted_to_wolf":!target?"target_unavailable":!copiedRole?"unsupported_target_role":null;
     choices["AW-001"]={...choice,decision:"revealed",targetRole:targetRole||null,targetRoleName:NAMES[targetRole]||targetRole||null,copiedRole,copyFailed:!copiedRole,failedReason,revealedAt:new Date().toISOString()};
     ps.awakeningSkillChoices=choices;
     if(copiedRole)ps.copiedRole=copiedRole;else delete ps.copiedRole;
     delete ps.stolenPotion;
     ps.copiedSkillUsed=false;saveOpeningPrivateState(row.id,ps);
     if(copiedRole)copiedRoles.push(copiedRole);
     e.players=(e.players||[]).map((p:any)=>p.id===row.id?{...p,privateState:ps,copiedRole:copiedRole||null}:p);
     const mirrorPayload={targetSeat:choice.targetSeat,targetName:choice.targetName,targetRole:targetRole||null,targetRoleName:NAMES[targetRole]||targetRole||null,copiedRole,copyFailed:!copiedRole,failedReason};
     revealEvents.push({audience:"player_private",recipient_player_id:row.id,event_type:"mirror_role_revealed",payload:{...mirrorPayload,message:copiedRole?"万镜复制成功，已获得对应职业技能。":"万镜复制失效："+(NAMES[targetRole]||"目标不可用")+"，未获得职业技能。"}});
     revealEvents.push({audience:"host",event_type:"mirror_role_revealed",payload:{playerId:row.id,playerSeat:row.seat,playerName:row.display_name,...mirrorPayload}});
     revealEvents.push({audience:"host",event_type:"awakening_mirror_resolved",payload:{skillCode:"AW-001",playerId:row.id,playerSeat:row.seat,playerName:row.display_name,...mirrorPayload,outcome:copiedRole?"success":"failed"}});
    }else if(choice.enabled===true&&choice.copiedRole){const mirrorOwner=(e.players||[]).find((p:any)=>String(p.id)===String(row.id));if(!isWolfFactionMember(mirrorOwner))copiedRoles.push(String(choice.copiedRole));}
   }
   // AW-002 / AW-004 / AW-006：开局 60 秒内未作决定，统一记录自动放弃，不触发技能。
   for(const row of (dbps||[])){
    if(row.is_alive===false)continue;
    const openingEnginePlayer=(e.players||[]).find((p:any)=>String(p.id)===String(row.id));
    const ps=structuredClone(openingEnginePlayer?.privateState||row.private_state||{});
    const assigned=Array.isArray(ps.awakeningSkills)?ps.awakeningSkills:[];
    const choices={...(ps.awakeningSkillChoices||{})};
    let changed=false;
    for(const skillCode of ["AW-002","AW-004","AW-006"]){
     if(!assigned.some((x:any)=>String(x.code||x.skill_code||"").toUpperCase()===skillCode))continue;
     if(choices[skillCode])continue;
     choices[skillCode]={enabled:false,decision:"skip",skillCode,decidedAt:new Date().toISOString(),autoSkipped:true,targetPlayerId:null,targetSeat:null,targetName:null};
     changed=true;
    }
    if(changed){
     ps.awakeningSkillChoices=choices;
     saveOpeningPrivateState(row.id,ps);
    }
   }
   // AW-005 沉默：60 秒内未点击启用，默认放弃；只有主动启用时才随机指定目标。
   for(const row of (dbps||[])){
    if(row.is_alive===false)continue;
    const openingEnginePlayer=(e.players||[]).find((p:any)=>String(p.id)===String(row.id));
    const ps=structuredClone(openingEnginePlayer?.privateState||row.private_state||{});
    const assigned=Array.isArray(ps.awakeningSkills)?ps.awakeningSkills:[];
    if(!assigned.some((x:any)=>String(x.code||x.skill_code||"").toUpperCase()==="AW-005"))continue;
    const choices={...(ps.awakeningSkillChoices||{})};
    if(!choices["AW-005"]){
     choices["AW-005"]={enabled:false,decision:"skip",skillCode:"AW-005",decidedAt:new Date().toISOString(),autoSkipped:true,targetPlayerId:null,targetSeat:null,targetName:null};
     ps.awakeningSkillChoices=choices;saveOpeningPrivateState(row.id,ps);
    }
   }
   // 移花接木：开局60秒结束后才揭示目标职业；夜枭与平民判定失效，成功者保留原职业并额外取得技能。
   for(const row of (dbps||[])){
    if(row.is_alive===false)continue;
    const ownerExistingUpdate=openingPlayerUpdates.find((item:any)=>item.player_id===row.id);
    const ownerEngineState=(e.players||[]).find((p:any)=>String(p.id)===String(row.id));
    const ps=structuredClone(ownerExistingUpdate?.private_state||ownerEngineState?.privateState||row.private_state||{});
    const cards=Array.isArray(ps.effectCards)?ps.effectCards:[];
    const choices={...(ps.effectCardChoices||{})};
    const yihua=cards.find((c:any)=>String(c.cardCode||"").toUpperCase().includes("YIHUA")||String(c.name||"").includes("移花接木"));
    if(!yihua)continue;
    const choice=choices[String(yihua.id)]||{};
    if(choice.decision!=="use"||choice.yihuaResolved===true)continue;
    const target=(e.players||[]).find((p:any)=>p.id===choice.targetPlayerId&&alive(p));
    const targetRole=String(target?.role||"");
    const alreadyUsed=Number(ps.effectCardsUsed||0);
    const stolenRoleSkill=alreadyUsed<2&&["seer","witch","hunter"].includes(targetRole)?targetRole:null;
    choices[String(yihua.id)]={...choice,yihuaResolved:true,targetRole:targetRole||null,stolenRoleSkill,copyFailed:!stolenRoleSkill,failedReason:alreadyUsed>=2?"effect_card_game_limit_reached":!target?"target_unavailable":null,resolvedAt:new Date().toISOString()};
    ps.effectCardChoices=choices;
    if(stolenRoleSkill)ps.stolenRoleSkill=stolenRoleSkill;else delete ps.stolenRoleSkill;
    // 移花接木选中游侠时，偷取者与原游侠双方都保留反击权，不给原游侠写入技能锁。
    ps.effectCards=cards.filter((c:any)=>String(c.id)!==String(yihua.id));
    const usedCards=Array.isArray(ps.usedEffectCards)?ps.usedEffectCards.slice():[];
    usedCards.push({...yihua,usedCount:1,usedAt:new Date().toISOString(),openingResolved:true});
    ps.usedEffectCards=usedCards;
    ps.effectCardsUsed=alreadyUsed<2?alreadyUsed+1:alreadyUsed;
    const enginePlayer=(e.players||[]).find((p:any)=>p.id===row.id);
    if(enginePlayer){enginePlayer.stolenRoleSkill=stolenRoleSkill;enginePlayer.privateState={...(enginePlayer.privateState||{}),stolenRoleSkill};}
    saveOpeningPrivateState(row.id,ps);
    e.players=(e.players||[]).map((p:any)=>p.id===row.id?{...p,stolenRoleSkill,privateState:{...(p.privateState||{}),stolenRoleSkill}}:p);
    const payload={playerId:row.id,playerSeat:row.seat,playerName:row.display_name,targetSeat:choice.targetSeat||null,targetName:choice.targetName||target?.name||null,targetRole:targetRole||null,stolenRoleSkill,copyFailed:!stolenRoleSkill};
    revealEvents.push({audience:"player_private",recipient_player_id:row.id,event_type:"yihua_role_revealed",payload:{...payload,playerId:undefined,playerName:undefined}});
    revealEvents.push({audience:"host",event_type:"yihua_role_revealed",payload});
    revealEvents.push({audience:"host",event_type:"effect_card_used",payload:{cardId:yihua.id,cardName:yihua.name||"移花接木",cardCode:yihua.cardCode||"YIHUA",playerId:row.id,playerSeat:row.seat,playerName:row.display_name,targetSeat:choice.targetSeat||null,targetName:choice.targetName||target?.name||null,targetRole:targetRole||null,outcome:stolenRoleSkill?"success":"failed",usageType:"opening_yihua",usedAt:new Date().toISOString()}});
   }
   // 点石成渣：开局60秒内选定其他存活玩家，倒数结束时将目标永久降级为平民。
   const upsertOpeningPlayerUpdate=(update:any)=>{const index=openingPlayerUpdates.findIndex((item:any)=>item.player_id===update.player_id);if(index>=0)openingPlayerUpdates[index]={...openingPlayerUpdates[index],...update};else openingPlayerUpdates.push(update);};
   // 换帅：独立于反水结算，在开局60秒结束时统一交换职业身份及职业技能。
   const swapSkillKeys=ROLE_SKILL_SWAP_KEYS;
   for(const row of (dbps||[])){
    if(row.is_alive===false)continue;
    const ownerExistingUpdate=openingPlayerUpdates.find((item:any)=>item.player_id===row.id);
    const ownerPs=structuredClone(ownerExistingUpdate?.private_state||row.private_state||{});
    const cards=Array.isArray(ownerPs.effectCards)?ownerPs.effectCards:[];
    const swapCard=cards.find((card:any)=>String(card.cardCode||"").toUpperCase()==="HUANSHUAI"||String(card.name||"").includes("换帅"));
    if(!swapCard)continue;
    const choices={...(ownerPs.effectCardChoices||{})};
    const choice=choices[String(swapCard.id)]||{};
    if(choice.decision!=="use"||choice.swapResolved===true)continue;
    const ownerEngine=(e.players||[]).find((p:any)=>String(p.id)===String(row.id));
    const targetEngine=(e.players||[]).find((p:any)=>String(p.id)===String(choice.targetPlayerId)&&alive(p)&&String(p.id)!==String(row.id));
    const targetRow=(dbps||[]).find((p:any)=>String(p.id)===String(choice.targetPlayerId));
    const targetExistingUpdate=openingPlayerUpdates.find((item:any)=>item.player_id===choice.targetPlayerId);
    const targetPs=structuredClone(targetExistingUpdate?.private_state||targetRow?.private_state||targetEngine?.privateState||{});
    const currentUsed=Number(ownerPs.effectCardsUsed||0);
    const success=!!ownerEngine&&!!targetEngine&&!!targetRow&&currentUsed<2;
    const usedAt=new Date().toISOString();
    choices[String(swapCard.id)]={...choice,swapResolved:true,swapFailed:!success,fromRole:ownerEngine?.role||null,toRole:targetEngine?.role||null,resolvedAt:usedAt,failedReason:!targetEngine?"target_unavailable":currentUsed>=2?"effect_card_game_limit_reached":null};
    ownerPs.effectCardChoices=choices;
    ownerPs.effectCards=cards.filter((card:any)=>String(card.id)!==String(swapCard.id));
    ownerPs.usedEffectCards=[...(Array.isArray(ownerPs.usedEffectCards)?ownerPs.usedEffectCards:[]),{...swapCard,usedCount:1,usedAt,openingResolved:true,targetSeat:choice.targetSeat||null,targetName:choice.targetName||targetEngine?.name||null,outcome:success?"success":"failed"}];
    ownerPs.effectCardsUsed=currentUsed<2?currentUsed+1:currentUsed;
    if(success){
     const ownerRole=String(ownerEngine.role||"");
     const targetRole=String(targetEngine.role||"");
     for(const key of ["role","originalRole","faction","factionAlias",...swapSkillKeys]){
      const ownerHas=Object.prototype.hasOwnProperty.call(ownerPs,key),targetHas=Object.prototype.hasOwnProperty.call(targetPs,key);
      const ownerValue=ownerPs[key],targetValue=targetPs[key];
      if(targetHas)ownerPs[key]=targetValue;else delete ownerPs[key];
      if(ownerHas)targetPs[key]=ownerValue;else delete targetPs[key];
     }
     const ownerFaction=ownerEngine.faction??(ownerRole==="wolf"?"wolf":"good");
     const targetFaction=targetEngine.faction??(targetRole==="wolf"?"wolf":"good");
     const ownerFactionAlias=ownerEngine.factionAlias??null,targetFactionAlias=targetEngine.factionAlias??null;
     ownerEngine.role=targetRole;ownerEngine.originalRole=String(ownerPs.originalRole||targetRole);ownerEngine.faction=targetFaction;ownerEngine.factionAlias=targetFactionAlias;
     targetEngine.role=ownerRole;targetEngine.originalRole=String(targetPs.originalRole||ownerRole);targetEngine.faction=ownerFaction;targetEngine.factionAlias=ownerFactionAlias;
     const ownerEngineSkills:any={},targetEngineSkills:any={};
     for(const key of swapSkillKeys){if(Object.prototype.hasOwnProperty.call(ownerEngine,key))ownerEngineSkills[key]=ownerEngine[key];if(Object.prototype.hasOwnProperty.call(targetEngine,key))targetEngineSkills[key]=targetEngine[key];}
     for(const key of swapSkillKeys){if(Object.prototype.hasOwnProperty.call(targetEngineSkills,key))ownerEngine[key]=targetEngineSkills[key];else delete ownerEngine[key];if(Object.prototype.hasOwnProperty.call(ownerEngineSkills,key))targetEngine[key]=ownerEngineSkills[key];else delete targetEngine[key];}
     ownerEngine.privateState=ownerPs;ownerEngine.effectCards=ownerPs.effectCards||[];
     targetEngine.privateState=targetPs;targetEngine.effectCards=targetPs.effectCards||[];
     upsertOpeningPlayerUpdate({player_id:targetEngine.id,role:ownerRole,private_state:targetPs});
     revealEvents.push({audience:"host",event_type:"player_role_swapped",payload:{cardName:"换帅",playerId:row.id,playerSeat:row.seat,playerName:row.display_name,targetPlayerId:targetEngine.id,targetSeat:targetEngine.seat,targetName:targetEngine.name,playerNewRole:targetRole,targetNewRole:ownerRole}});
     revealEvents.push({audience:"player_private",recipient_player_id:row.id,event_type:"player_role_swapped",payload:{newRole:targetRole,message:"换帅成功，你已与目标玩家交换职业身份。"}});
     revealEvents.push({audience:"player_private",recipient_player_id:targetEngine.id,event_type:"player_role_swapped",payload:{newRole:ownerRole,message:"你已与换帅持有者交换职业身份。"}});
    }else{
     ownerEngine&&(ownerEngine.privateState=ownerPs,ownerEngine.effectCards=ownerPs.effectCards||[]);
    }
    upsertOpeningPlayerUpdate({player_id:row.id,...(success?{role:ownerEngine.role}:{}),private_state:ownerPs});
    const usagePayload={cardName:swapCard.name||"换帅",cardCode:"HUANSHUAI",playerId:row.id,playerSeat:row.seat,playerName:row.display_name,targetPlayerId:targetEngine?.id||choice.targetPlayerId||null,targetSeat:choice.targetSeat||null,targetName:choice.targetName||targetEngine?.name||null,outcome:success?"success":"failed",usageType:"opening_swap",usedAt};
    revealEvents.push({audience:"host",event_type:"effect_card_used",payload:usagePayload});
    revealEvents.push({audience:"host",event_type:"effect_card_executed",payload:usagePayload});
    revealEvents.push({audience:"player_private",recipient_player_id:row.id,event_type:"effect_card_executed",payload:{...usagePayload,playerId:undefined,playerName:undefined,message:success?"换帅成功":"换帅未生效"}});
   }
   openingHostState.players=(e.players||[]).map((p:any)=>({...p,roleName:NAMES[p.role]}));

   for(const row of (dbps||[])){
    if(row.is_alive===false)continue;
    const ownerExistingUpdate=openingPlayerUpdates.find((item:any)=>item.player_id===row.id);
    const ownerEngineState=(e.players||[]).find((p:any)=>String(p.id)===String(row.id));
    const ps=structuredClone(ownerExistingUpdate?.private_state||ownerEngineState?.privateState||row.private_state||{});
    const cards=Array.isArray(ps.effectCards)?ps.effectCards:[];
    const choices={...(ps.effectCardChoices||{})};
    const stone=cards.find((card:any)=>String(card.cardCode||"").toUpperCase().includes("DIANSHI")||String(card.cardCode||"").toUpperCase().includes("STONE")||String(card.name||"").includes("点石成渣"));
    if(!stone)continue;
    const choice=choices[String(stone.id)]||{};
    if(choice.decision!=="use"||choice.stoneResolved===true)continue;
    const target=(e.players||[]).find((p:any)=>String(p.id)===String(choice.targetPlayerId)&&alive(p)&&String(p.id)!==String(row.id));
    const targetRole=String(target?.role||"");
    const currentUsed=Number(ps.effectCardsUsed||0);
    const success=!!target&&targetRole!=="villager"&&currentUsed<2;
    const usedAt=new Date().toISOString();
    choices[String(stone.id)]={...choice,stoneResolved:true,success,targetRole:targetRole||null,targetRoleName:NAMES[targetRole]||targetRole||null,resolvedAt:usedAt,failedReason:!target?"target_unavailable":currentUsed>=2?"effect_card_game_limit_reached":!success?"target_already_villager":null};
    ps.effectCardChoices=choices;
    ps.effectCards=cards.filter((card:any)=>String(card.id)!==String(stone.id));
    const usedCards=Array.isArray(ps.usedEffectCards)?ps.usedEffectCards.slice():[];
    usedCards.push({...stone,usedCount:1,usedAt,openingResolved:true,targetSeat:choice.targetSeat||null,targetName:choice.targetName||target?.name||null,outcome:success?"success":"failed"});
    ps.usedEffectCards=usedCards;
    ps.effectCardsUsed=currentUsed<2?currentUsed+1:currentUsed;
    const ownerEngine=(e.players||[]).find((p:any)=>String(p.id)===String(row.id));
    if(ownerEngine){ownerEngine.privateState=ps;ownerEngine.effectCards=ps.effectCards||[];}
    upsertOpeningPlayerUpdate({player_id:row.id,private_state:ps});
    const payload={usageId:"DIANSHI:"+row.id+":"+stone.id,cardId:stone.id,cardName:stone.name||"点石成渣",cardCode:stone.cardCode||"DIANSHI",playerId:row.id,playerSeat:row.seat,playerName:row.display_name,targetPlayerId:target?.id||choice.targetPlayerId||null,targetSeat:choice.targetSeat||null,targetName:choice.targetName||target?.name||null,targetRole:targetRole||null,targetRoleName:NAMES[targetRole]||targetRole||null,outcome:success?"success":"failed",effect:success?"downgrade_to_villager":"no_effect"};
    revealEvents.push({audience:"host",event_type:"effect_card_used",payload});
    revealEvents.push({audience:"host",event_type:"effect_card_executed",payload});
    revealEvents.push({audience:"player_private",recipient_player_id:row.id,event_type:"effect_card_executed",payload:{...payload,playerId:undefined,playerName:undefined,message:success?"dianshi_success":"dianshi_failed"}});
    if(!success)continue;
    const targetRow=(dbps||[]).find((p:any)=>String(p.id)===String(target.id));
    const targetExistingUpdate=openingPlayerUpdates.find((item:any)=>item.player_id===target.id);
    const targetPs=structuredClone(targetExistingUpdate?.private_state||targetRow?.private_state||target.privateState||{});
    // 保留觉醒技能、效果卡及万镜授予的独立复制技能/药剂；只清除目标原职业与移花接木等职业来源能力。
    for(const key of ["nativeRoleSkill","roleSkill","stolenRoleSkill","lastRoleAction","roleActionSkill","witchActionSkill","hunterActionSkill","seerActionSkill"])delete targetPs[key];
    targetPs.role="villager";
    targetPs.originalRole="villager";
    targetPs.faction="good";
    targetPs.factionAlias=null;
    target.role="villager";
    target.originalRole="villager";
    target.faction="good";
    target.factionAlias=null;
    for(const key of ["nativeRoleSkill","roleSkill","stolenRoleSkill","lastRoleAction","roleActionSkill","witchActionSkill","hunterActionSkill","seerActionSkill","stolenRoleSkillUsed","borrowedSkill","borrowedSkillLock"])delete target[key];
    target.privateState=targetPs;
    upsertOpeningPlayerUpdate({player_id:target.id,role:"villager",private_state:targetPs});
    const targetPayload={playerId:target.id,playerSeat:target.seat,playerName:target.name,fromRole:targetRole,fromRoleName:NAMES[targetRole]||targetRole,toRole:"villager",toRoleName:"平民",faction:"good",awakeningSkillsPreserved:true,effectCardsPreserved:true};
    revealEvents.push({audience:"host",event_type:"player_role_downgraded",payload:targetPayload});
    revealEvents.push({audience:"player_private",recipient_player_id:target.id,event_type:"player_role_downgraded",payload:{toRole:"villager",toRoleName:"平民",faction:"good",message:"你已被点石成渣，职业身份变为平民；觉醒技能、效果卡及万镜复制的职业技能与药剂保留。"}});
   }
   openingHostState.players=(e.players||[]).map((p:any)=>({...p,roleName:NAMES[p.role]}));
   // AW-003：仅在持有者于开局60秒内启用后，生成主持人预设的独立「转瞬」效果卡。
   for(const row of (dbps||[])){
    if(row.is_alive===false)continue;
    const openingEnginePlayer=(e.players||[]).find((p:any)=>String(p.id)===String(row.id));
    const ps=structuredClone(openingEnginePlayer?.privateState||row.private_state||{});
    const assigned=Array.isArray(ps.awakeningSkills)?ps.awakeningSkills:[];
    if(!assigned.some((x:any)=>String(x.code||x.skill_code||"").toUpperCase()==="AW-003"))continue;
    const choices={...(ps.awakeningSkillChoices||{})};
    const choice=choices["AW-003"]||null;
    if(!choice){
     choices["AW-003"]={enabled:false,decision:"skip",skillCode:"AW-003",decidedAt:new Date().toISOString(),autoSkipped:true,splitApplied:false};
     ps.awakeningSkillChoices=choices;
     saveOpeningPrivateState(row.id,ps);
     continue;
    }
    if(choice.enabled!==true||choice.decision==="skip"||choice.splitProcessed===true)continue;
    const splitCardId=String(ps.awakeningSplitCardId||"");
    if(!splitCardId){
     choices["AW-003"]={...choice,decision:"activated",splitProcessed:true,splitApplied:false,splitReason:"no_host_selected_card",resolvedAt:new Date().toISOString()};
     ps.awakeningSkillChoices=choices;saveOpeningPrivateState(row.id,ps);
     continue;
    }
    const cards=Array.isArray(ps.effectCards)?ps.effectCards:[];
    const {data:catalogCard,error:catalogError}=await db.from("acho_effect_cards").select("id,card_code,name,image_url,effect_text,usage_condition,usage_limit,enabled").eq("id",splitCardId).eq("enabled",true).maybeSingle();
    if(catalogError)throw catalogError;
    if(!catalogCard){
     choices["AW-003"]={...choice,decision:"activated",splitProcessed:true,splitApplied:false,splitCardId,splitReason:"selected_card_missing_or_disabled",resolvedAt:new Date().toISOString()};
     ps.awakeningSkillChoices=choices;saveOpeningPrivateState(row.id,ps);
     revealEvents.push({audience:"host",event_type:"awakening_split_card_unavailable",payload:{playerId:row.id,playerSeat:row.seat,playerName:row.display_name,cardId:splitCardId,reason:"selected_card_missing_or_disabled"}});
     continue;
    }
    const copyId=splitCardId+"::AW-003::"+row.id;
    const alreadyCopied=cards.some((c:any)=>String(c.id)===copyId);
    const groupId="AW-003:"+row.id+":"+splitCardId;
    const nextCards=cards.slice();
    if(!alreadyCopied)nextCards.push({id:copyId,sourceCardId:splitCardId,cardCode:catalogCard.card_code,name:String(catalogCard.name||"效果卡")+".转瞬",imageUrl:catalogCard.image_url||null,effectText:catalogCard.effect_text||"",usageCondition:catalogCard.usage_condition||"",usageLimit:Number(catalogCard.usage_limit||1),splitSkillCode:"AW-003",splitGroupId:groupId,splitVariant:"transient",transientUntilGameEnd:true});
    ps.effectCards=nextCards;
    choices["AW-003"]={...choice,decision:"activated",splitProcessed:true,splitApplied:true,splitCardId,splitCopyId:copyId,splitCardName:catalogCard.name||"效果卡",splitCopyName:String(catalogCard.name||"效果卡")+".转瞬",resolvedAt:new Date().toISOString()};
    ps.awakeningSkillChoices=choices;
    saveOpeningPrivateState(row.id,ps);
    revealEvents.push({audience:"host",event_type:"awakening_split_card_created",payload:{playerId:row.id,playerSeat:row.seat,playerName:row.display_name,cardId:splitCardId,cardName:catalogCard.name||"效果卡",copyName:String(catalogCard.name||"效果卡")+".转瞬"}});
    revealEvents.push({audience:"player_private",recipient_player_id:row.id,event_type:"awakening_split_card_created",payload:{cardId:splitCardId,cardName:catalogCard.name||"效果卡",copyName:String(catalogCard.name||"效果卡")+".转瞬"}});
   }
   const openingPrivateStateByPlayer=new Map(openingPlayerUpdates.map((x:any)=>[x.player_id,x.private_state]));
   e.players=(e.players||[]).map((p:any)=>{const row=(dbps||[]).find((x:any)=>x.id===p.id);const ps=structuredClone(openingPrivateStateByPlayer.get(p.id)||row?.private_state||p.privateState||{});return {...p,privateState:ps,copiedRole:ps.copiedRole||p.copiedRole||null};});
   if(factionVictory)clearTransientAwakeningSplitCards(e,dbps,openingPlayerUpdates,openingHostState);
   const scentHunter=(e.players||[]).some((p:any)=>alive(p)&&!isWolfFactionMember(p)&&String(p.awakeningBaseRole||p.privateState?.awakeningBaseRole||p.originalRole||p.role)==="hunter"&&(p.awakeningSkills||[]).some((x:any)=>String(x.code||x.skill_code||"").toUpperCase()==="AW-002")&&p.awakeningSkillChoices?.["AW-002"]?.enabled===true);
   const livingWolvesForQueue=(e.players||[]).filter((p:any)=>alive(p)&&isWolfFactionMember(p));
   e.nightQueue=["wolf","witch","seer"].filter((role:string)=>role==="wolf"?livingWolvesForQueue.length>0&&(livingWolvesForQueue.length===1||livingWolvesForQueue.some((p:any)=>p.factionAlias!=="反水者")):(e.players||[]).some((p:any)=>alive(p)&&((!isWolfFactionMember(p)&&(p.role===role||(role==="seer"&&String(p.awakeningBaseRole||p.privateState?.awakeningBaseRole||p.originalRole||p.role)==="seer"&&(p.awakeningSkills||[]).some((x:any)=>String(x.code||x.skill_code||"").toUpperCase()==="AW-002")&&p.awakeningSkillChoices?.["AW-002"]?.enabled===true))&&(role!=="witch"||p.awakeningSkillChoices?.["AW-002"]?.enabled!==true))||p.stolenRoleSkill===role||p.privateState?.stolenRoleSkill===role))||copiedRoles.includes(role));
   if(scentHunter)e.nightQueue.push("hunter_scent");
   const expiredApprovals=Array.isArray(e.pendingEffectCardApprovals)?e.pendingEffectCardApprovals:[];
   e.pendingEffectCardApprovals=[];
   const approvalUpdates:any[]=[],approvalEvents:any[]=[];
   const expiredByPlayer=new Map<string,any>();
   for(const request of expiredApprovals){
    const source=(dbps||[]).find((p:any)=>p.id===request.playerId);
    if(source){const ps=expiredByPlayer.get(request.playerId)||structuredClone(source.private_state||{}),history=Array.isArray(ps.effectCardApprovalResults)?ps.effectCardApprovalResults:[];ps.effectCardApprovalResults=history.concat([{requestId:request.requestId,cardId:request.cardId,triggerKey:request.triggerKey,expired:true,decidedAt:new Date().toISOString()}]).slice(-20);expiredByPlayer.set(request.playerId,ps);}
    approvalEvents.push({audience:"player_private",recipient_player_id:request.playerId,event_type:"effect_card_approval_expired",payload:{requestId:request.requestId,cardId:request.cardId,cardName:request.cardName}});
   }
   for(const [playerId,privateState] of expiredByPlayer)approvalUpdates.push({player_id:playerId,private_state:privateState});
   const finalPhase=factionVictory?"ended":"night";
   const publicState={...(r.public_state||{}),status:factionVictory?"ended":r.status,phase:finalPhase,openingOperationsDeadline:null,screenScene:factionVictory?"victory":"night",screenTitle:factionVictory?"本局胜利":"天黑请闭眼",screenMessage:factionVictory?factionVictory.reason:"第一夜降临，请所有玩家闭眼，等待主持人引导。"};
   const hs=structuredClone(openingHostState);hs.room=publicState;hs.screenScene=publicState.screenScene;hs.screenTitle=publicState.screenTitle;hs.screenMessage=publicState.screenMessage;
   if(factionVictory){hs.winner=factionVictory.winner;hs.winReason=factionVictory.reason;}
   const events=[{audience:"host",event_type:"opening_operations_ended",payload:{phase:finalPhase,round:e.round||1}},{audience:"screen",event_type:"opening_operations_ended",payload:{phase:finalPhase}}];
   if(factionVictory)events.push({audience:"host",event_type:"game_ended",payload:{winner:factionVictory.winner,reason:factionVictory.reason,trigger:"opening_faction_switch"}},{audience:"screen",event_type:"game_ended",payload:{winner:factionVictory.winner,reason:factionVictory.reason}});
   const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:openingExpectedVersion,p_engine_state:e,p_public_state:publicState,p_host_state:hs,p_status:factionVictory?"ended":r.status,p_phase:finalPhase,p_player_updates:openingPlayerUpdates.concat(approvalUpdates),p_events:events.concat(revealEvents,approvalEvents)});
   if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
   return out({ok:true,openingOperationsEnded:true,phase:finalPhase,version:v,factionSwitches:openingFactionEvents.length/2,gameEnded:!!factionVictory});
  }
  if(action==="use_effect_card"){
   if(r.status!=="in_game")return out({error:"game_not_running"},409);
   if(!actorRow.is_alive)return out({error:"player_eliminated"},403);
   const cardId=String(b.cardId||"");
   const privateState=structuredClone(actorRow.private_state||{});
   const cards=Array.isArray(privateState.effectCards)?privateState.effectCards:[];
   const card=cards.find((c:any)=>String(c.id)===cardId);
   if(!card)return out({error:"effect_card_not_owned"},403);
   const cardCode=String(card.cardCode||"").toUpperCase();
   const used=Number(privateState.effectCardsUsed||0);
   const usageId=String(b.usageId||crypto.randomUUID());
   // YIZHI: the holder is eliminated immediately; the selected living player inherits the role at the next night.
   if(cardCode==="YIZHI"||cardCode==="YIZHI_LEGACY"||String(card.name||"")==="遗志"){
    if(e.paused)return out({error:"game_paused"},409);
    const targetSeat=Number(b.targetSeat||0);
    if(!Number.isInteger(targetSeat)||targetSeat<=0)return out({error:"legacy_target_required"},400);
    const target=players.find((p:any)=>Number(p.seat)===targetSeat);
    if(!target)return out({error:"legacy_target_not_found"},404);
    if(String(target.id)===String(actor.id))return out({error:"legacy_self_not_allowed"},409);
    if(!alive(target))return out({error:"legacy_target_not_alive"},409);
    const flameChoice=privateState.awakeningSkillChoices?.["AW-006"]||{};
    if(flameChoice.enabled===true&&e.awakeningFlameUsed?.[actor.id]!==true){
     if(e.pendingAwakeningFlame)return out({error:"awakening_flame_pending"},409);
     const sourceRole=String(actor.role||privateState.role||"");
    const sourceFaction=isWolfFactionMember(actor)?"wolf":"good";
    const sourceFactionAlias=String(actor.factionAlias||privateState.factionAlias||"");
     if(!["villager","wolf","witch","hunter","seer"].includes(sourceRole))return out({error:"legacy_source_role_invalid"},409);
     const pendingLegacy=Array.isArray(e.pendingLegacy)?e.pendingLegacy.slice():[];
     if(pendingLegacy.some((item:any)=>String(item.sourcePlayerId)===String(actor.id)||String(item.targetPlayerId)===String(target.id)))return out({error:"legacy_already_pending"},409);
     const pending={requestId:crypto.randomUUID(),adjudicationType:"yizhi_flame",playerId:actor.id,seat:actor.seat,name:actor.name,reason:"使用遗志",source:"effect_card",round:Number(e.round||1),phase:r.phase,cardId,cardName:card.name||"遗志",usageId,sourceFaction,sourceFactionAlias,targetPlayerId:target.id,targetSeat:target.seat,targetName:target.name,sourceRole,createdAt:new Date().toISOString()};
     e.pendingAwakeningFlame=pending;
     const hs=structuredClone(r.host_state||{});hs.players=(players||[]).map((p:any)=>({...p,roleName:NAMES[p.role]}));hs.pendingAwakeningFlame=pending;
     const {data:flameVersion,error:flameError}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:[],p_events:[{audience:"host",event_type:"awakening_flame_rebirth_pending",payload:{requestId:pending.requestId,playerId:actor.id,playerSeat:actor.seat,playerName:actor.name,reason:pending.reason,source:pending.source,round:pending.round,cardName:pending.cardName}}]});
     if(flameError){if(flameError.code==="40001")return out({error:"state_conflict_retry"},409);throw flameError;}
     return out({ok:true,pendingAwakeningFlame:true,version:flameVersion});
    }
    if(used>=2)return out({error:"effect_card_game_limit_reached",used,limit:2},409);
    const sourceRole=String(actor.role||privateState.role||"");
    const sourceFaction=isWolfFactionMember(actor)?"wolf":"good";
    const sourceFactionAlias=String(actor.factionAlias||privateState.factionAlias||"");
    if(!["villager","wolf","witch","hunter","seer"].includes(sourceRole))return out({error:"legacy_source_role_invalid"},409);
    const pendingLegacy=Array.isArray(e.pendingLegacy)?e.pendingLegacy.slice():[];
    if(pendingLegacy.some((item:any)=>String(item.sourcePlayerId)===String(actor.id)||String(item.targetPlayerId)===String(target.id)))return out({error:"legacy_already_pending"},409);
    const nextCards=cards.filter((c:any)=>String(c.id)!==cardId);
    const usedCards=Array.isArray(privateState.usedEffectCards)?privateState.usedEffectCards.slice():[];
    usedCards.push({...card,usedCount:1,usedAt:new Date().toISOString(),usedUsageId:usageId,targetSeat:target.seat,targetName:target.name});
    privateState.effectCards=nextCards;
    privateState.usedEffectCards=usedCards;
    actor.privateState=privateState;actor.effectCards=nextCards;
    e.pendingLegacy=[...pendingLegacy,{sourcePlayerId:actor.id,sourceSeat:actor.seat,sourceName:actor.name,sourceRole,sourceFaction,sourceFactionAlias,targetPlayerId:target.id,targetSeat:target.seat,targetName:target.name,createdRound:Number(e.round||1),createdAt:new Date().toISOString(),status:"pending_next_night"}];
    const deathRequestId=crypto.randomUUID();
    e.pendingYizhiLegacyDeath={requestId:deathRequestId,playerId:actor.id,reason:"使用遗志",round:Number(e.round||1),createdAt:new Date().toISOString()};
    const hs=structuredClone(r.host_state||{});
    hs.players=(players||[]).map((p:any)=>({...p,alive:alive(p),roleName:NAMES[p.role]}));
    const publicState={...(r.public_state||{}),players:(players||[]).map((p:any)=>({id:p.id,seat:p.seat,name:p.name,alive:alive(p),online:p.online}))};
    const events=[
     {audience:"host",event_type:"effect_card_used",payload:{usageId,cardId,cardName:card.name||"遗志",cardCode:"YIZHI",playerId:actor.id,playerSeat:actor.seat,playerName:actor.name,effect:"legacy_pending",targetPlayerId:target.id,targetSeat:target.seat,targetName:target.name,sourceRole,sourceRoleName:NAMES[sourceRole],outcome:"success",activation:"next_night"}},
     {audience:"player_private",recipient_player_id:actor.id,event_type:"effect_card_executed",payload:{usageId,cardId,cardName:card.name||"遗志",effect:"legacy_pending",targetSeat:target.seat,targetName:target.name,sourceRole,activation:"next_night",message:"legacy_queued"}}
    ];
    const {data:settlement,error:settlementError}=await db.rpc("ww_commit_effect_card_settlement_atomic",{
     p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hs,p_status:r.status,p_phase:r.phase,
     p_player_updates:[{player_id:actor.id,private_state:privateState}],p_events:events,p_usage_player_id:actor.id,p_usage_id:usageId,p_usage_kind:"active",p_count_usage:true
    });
    if(settlementError){if(settlementError.code==="40001")return out({error:"state_conflict_retry"},409);if(String(settlementError.message||"").includes("EFFECT_CARD_GAME_LIMIT_REACHED"))return out({error:"effect_card_game_limit_reached",used,limit:2},409);throw settlementError;}
    const deathResponse=await fetch(String(Deno.env.get("SUPABASE_URL"))+"/functions/v1/acho-werewolf-day",{method:"POST",headers:{"Content-Type":"application/json","apikey":Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,"Authorization":"Bearer "+Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!},body:JSON.stringify({roomCode:code,token,action:"resolve_yizhi_legacy_death",requestId:deathRequestId})});
    const deathPayload=await deathResponse.json().catch(()=>({error:"invalid_yizhi_death_response"}));
    if(!deathResponse.ok)return out({error:"yizhi_death_resolution_pending",detail:deathPayload.error||"day_resolution_failed",requestId:deathRequestId,version:settlement?.version},502);
    return out({ok:true,authorized:true,executed:true,queued:true,cardId,cardName:card.name||"遗志",usageId,targetSeat:target.seat,targetName:target.name,sourceRole,sourceRoleName:NAMES[sourceRole],activation:"next_night",deathProcessed:deathPayload.deathProcessed===true,guardPending:deathPayload.guardPending===true,phase:deathPayload.phase,used:settlement?.usageCount??used+1,limit:2,version:deathPayload.version??settlement?.version,message:"legacy_queued"});
   }
   // SHENFA: direct night elimination. It bypasses Buxin, reflection, guard/flame and target death passives.
   if(cardCode==="SHENFA"||String(card.name||"")==="神罚"){
    if(e.paused)return out({error:"game_paused"},409);
    if(r.phase!=="night"||e.phase!=="night")return out({error:"shenfa_night_only"},409);
    const targetSeat=Number(b.targetSeat||0);
    if(!Number.isInteger(targetSeat)||targetSeat<=0)return out({error:"shenfa_target_required"},400);
    const target=players.find((p:any)=>Number(p.seat)===targetSeat);
    if(!target)return out({error:"shenfa_target_not_found"},404);
    if(String(target.id)===String(actor.id))return out({error:"shenfa_self_not_allowed"},409);
    if(!alive(target))return out({error:"shenfa_target_not_alive"},409);
    if(used>=2)return out({error:"effect_card_game_limit_reached",used,limit:2},409);
    const nextCards=cards.filter((c:any)=>String(c.id)!==cardId);
    const usedCards=Array.isArray(privateState.usedEffectCards)?privateState.usedEffectCards.slice():[];
    const usedAt=new Date().toISOString();
    usedCards.push({...card,usedCount:1,usedAt,usedUsageId:usageId,targetSeat:target.seat,targetName:target.name});
    privateState.effectCards=nextCards;privateState.usedEffectCards=usedCards;privateState.effectCardsUsed=used+1;
    actor.privateState=privateState;actor.effectCards=nextCards;
    const flameExpiryEvents:any[]=[];endFlameGrace(e,target,"other_death",flameExpiryEvents);
    target.alive=false;target.eliminatedRound=Number(e.round||1);
    // 神罚直接出局：同步夜间死亡历史，供复活、视奸等功能统一识别。
    const currentRound=Number(e.round||1);
    e.nightHistory=Array.isArray(e.nightHistory)?e.nightHistory:[];
    let roundHistory=e.nightHistory.find((item:any)=>Number(item.round)===currentRound);
    if(!roundHistory){
     roundHistory={round:currentRound,at:Date.now(),deathResults:[]};
     e.nightHistory.push(roundHistory);
    }
    roundHistory.deathResults=Array.isArray(roundHistory.deathResults)?roundHistory.deathResults:[];
    if(!roundHistory.deathResults.some((item:any)=>String(item.target?.id||item.playerId||"")===String(target.id)||Number(item.target?.seat??item.seat)===Number(target.seat))){
     roundHistory.deathResults.push({target:{id:target.id,seat:target.seat,name:target.name},reason:"神罚",source:"effect_card"});
    }
    // 神罚目标若是遗志来源或继承目标，相关待处理记录均失效并留档。
    const pendingLegacy=Array.isArray(e.pendingLegacy)?e.pendingLegacy:[];
    const invalidatedLegacy=pendingLegacy.filter((item:any)=>String(item.targetPlayerId)===String(target.id)||String(item.sourcePlayerId)===String(target.id));
    if(invalidatedLegacy.length){
     e.pendingLegacy=pendingLegacy.filter((item:any)=>String(item.targetPlayerId)!==String(target.id)&&String(item.sourcePlayerId)!==String(target.id));
     e.legacyHistory=Array.isArray(e.legacyHistory)?e.legacyHistory:[];
     for(const item of invalidatedLegacy)e.legacyHistory.push({...item,status:String(item.sourcePlayerId)===String(target.id)?"invalidated_source_eliminated":"invalidated_target_eliminated",invalidatedAt:usedAt,invalidatedRound:currentRound,reason:"shenfa"});
    }
    if(String(e.pendingYizhiLegacyDeath?.playerId||"")===String(target.id))e.pendingYizhiLegacyDeath=null;
    e.publicEvents=Array.isArray(e.publicEvents)?e.publicEvents:[];
    e.publicEvents.push("神罚： "+String(target.seat)+"号玩家直接出局");
    const factionVictory=evaluateFactionVictory(players,e.rules||{});
    const finalStatus=factionVictory?"ended":r.status,finalPhase=factionVictory?"ended":r.phase;
    if(factionVictory){e.status="ended";e.phase="ended";e.winner=factionVictory.winner;e.winReason=factionVictory.reason;}
    const publicState={...(r.public_state||{}),status:finalStatus,phase:finalPhase,players:players.map((p:any)=>({id:p.id,seat:p.seat,name:p.name,alive:alive(p),online:p.online})),events:e.publicEvents.slice(-8),winner:factionVictory?.winner||null,winReason:factionVictory?.reason||null};
    const hs=structuredClone(r.host_state||{});
    hs.players=players.map((p:any)=>({...p,roleName:NAMES[p.role],effectCards:p.id===actor.id?nextCards:p.effectCards}));
    hs.room={...(hs.room||{}),status:finalStatus,phase:finalPhase};
    if(factionVictory){hs.screenScene="victory";hs.screenTitle="本局胜利";hs.screenMessage=factionVictory.reason;hs.winner=factionVictory.winner;hs.winReason=factionVictory.reason;}
    const terminalPlayerUpdates:any[]=[{player_id:actor.id,private_state:privateState},{player_id:target.id,is_alive:false}];
    if(factionVictory)clearTransientAwakeningSplitCards(e,dbps,terminalPlayerUpdates,hs);
    const events=[...flameExpiryEvents,
     {audience:"host",event_type:"effect_card_used",payload:{usageId,cardId,cardName:card.name||"神罚",cardCode:"SHENFA",playerId:actor.id,playerSeat:actor.seat,playerName:actor.name,effect:"direct_elimination",targetPlayerId:target.id,targetSeat:target.seat,targetName:target.name,outcome:"success",round:Number(e.round||1)}},
     {audience:"host",event_type:"player_eliminated",payload:{playerId:target.id,seat:target.seat,name:target.name,reason:"神罚",round:Number(e.round||1),sourcePlayerId:actor.id,sourceSeat:actor.seat}},
     {audience:"player_private",recipient_player_id:actor.id,event_type:"effect_card_executed",payload:{usageId,cardId,cardName:card.name||"神罚",effect:"direct_elimination",targetSeat:target.seat,targetName:target.name,message:"shenfa_executed"}},
     {audience:"screen",event_type:"player_eliminated",payload:{seat:target.seat,name:target.name,reason:"神罚"}}
    ];
    if(factionVictory)events.push({audience:"host",event_type:"game_ended",payload:{winner:factionVictory.winner,reason:factionVictory.reason,trigger:"effect_card_shenfa"}},{audience:"screen",event_type:"game_ended",payload:{winner:factionVictory.winner,reason:factionVictory.reason}});
    const {data:settlement,error:settlementError}=await db.rpc("ww_commit_effect_card_settlement_atomic",{
     p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hs,p_status:finalStatus,p_phase:finalPhase,
     p_player_updates:terminalPlayerUpdates,p_events:events,p_usage_player_id:actor.id,p_usage_id:usageId,p_usage_kind:"active",p_count_usage:true
    });
    if(settlementError){if(settlementError.code==="40001")return out({error:"state_conflict_retry"},409);if(String(settlementError.message||"").includes("EFFECT_CARD_GAME_LIMIT_REACHED"))return out({error:"effect_card_game_limit_reached",used,limit:2},409);throw settlementError;}
    return out({ok:true,authorized:true,executed:true,cardId,cardName:card.name||"神罚",usageId,targetSeat:target.seat,targetName:target.name,used:settlement?.usageCount??used+1,limit:2,winner:factionVictory?.winner||null,gameEnded:!!factionVictory,version:settlement?.version,message:"shenfa_executed"});
   }
   // FUHUO resolves directly without host approval. The revive is queued
   // and applied by the next night settlement through engineState.pendingRevives.
   if(cardCode==="FUHUO"){
    if(e.paused)return out({error:"game_paused"},409);
    const currentRound=Number(e.round||1);
    if(currentRound>3||r.phase==="opening"||e.phase==="opening")return out({error:"revive_phase_not_allowed",round:currentRound,phase:e.phase||r.phase,requiredRounds:[1,2,3],requiredPhase:"any_except_opening"},409);
    const targetSeat=Number(b.targetSeat||0);
    if(!Number.isInteger(targetSeat)||targetSeat<=0)return out({error:"revive_target_required"},400);
    const target=players.find((p:any)=>Number(p.seat)===targetSeat);
    if(!target)return out({error:"revive_target_not_found"},404);
    if(target.id===actor.id)return out({error:"revive_self_not_allowed"},409);
    let eliminatedRound=Number(target.eliminatedRound||0);
    if(!eliminatedRound){const seat=Number(target.seat),rounds:number[]=[];for(const h of (e.nightHistory||[])){if((h.deathResults||[]).some((d:any)=>Number(d.target?.seat??d.seat)===seat))rounds.push(Number(h.round||0));}for(const h of (e.dayVoteHistory||[])){if((h.eliminated||[]).some((d:any)=>Number(d.seat)===seat)||Number(h.eliminatedSeat)===seat)rounds.push(Number(h.round||0));}const valid=rounds.filter((n:number)=>n>0);eliminatedRound=valid.length?Math.min(...valid):0;}
    // Legacy sacrifices are logged as player_eliminated events, not in nightHistory/dayVoteHistory.
    if(!eliminatedRound){const {data:timeline,error:timelineError}=await db.from("ww_events").select("event_type,payload,created_at").eq("room_id",r.id).in("event_type",["player_eliminated","night_started"]).order("created_at",{ascending:true});if(timelineError)throw timelineError;const rows=timeline||[];const at=rows.findIndex((x:any)=>x.event_type==="player_eliminated"&&(String(x.payload?.playerId||"")===String(target.id)||Number(x.payload?.seat||0)===Number(target.seat)));if(at>=0){const event=rows[at],nextNight=rows.slice(at+1).find((x:any)=>x.event_type==="night_started");const eventRound=Number(event.payload?.round||0);const nextRound=Number(nextNight?.payload?.round||0);eliminatedRound=eventRound||(nextRound?Math.max(1,nextRound-1):currentRound);}}
    const historyConfirmsElimination=eliminatedRound===1||eliminatedRound===2;
    if(target.is_alive!==false&&target.alive!==false)return out({error:"revive_target_not_eliminated"},409);
    target.alive=false;target.is_alive=false;
    if(historyConfirmsElimination)target.eliminatedRound=eliminatedRound;
    if(!eliminatedRound){const seat=Number(target.seat),rounds:number[]=[];for(const h of (e.nightHistory||[])){if((h.deathResults||[]).some((d:any)=>Number(d.target?.seat)===seat))rounds.push(Number(h.round||0));}for(const h of (e.dayVoteHistory||[])){if((h.eliminated||[]).some((d:any)=>Number(d.seat)===seat)||Number(h.eliminatedSeat)===seat)rounds.push(Number(h.round||0));}const valid=rounds.filter((n:number)=>n>0);eliminatedRound=valid.length?Math.min(...valid):0;}
    if(!historyConfirmsElimination&&eliminatedRound!==1&&eliminatedRound!==2)return out({error:"revive_target_round_not_eligible",targetSeat,eliminatedRound},409);
    const pendingRevives=Array.isArray(e.pendingRevives)?e.pendingRevives.slice():[];
    if(pendingRevives.some((item:any)=>String(item.targetPlayerId)===String(target.id)))return out({error:"revive_target_already_pending"},409);
    if(used>=2)return out({error:"effect_card_game_limit_reached",used,limit:2},409);
    const nextCards=cards.slice();nextCards.splice(cards.indexOf(card),1);
    const usedCards=Array.isArray(privateState.usedEffectCards)?privateState.usedEffectCards.slice():[];
    usedCards.push({...card,usedCount:1,usedAt:new Date().toISOString(),usedUsageId:usageId});
    privateState.effectCards=nextCards;
    privateState.usedEffectCards=usedCards;
    actor.privateState=privateState;actor.effectCards=nextCards;
    e.pendingRevives=[...pendingRevives,{targetPlayerId:target.id,requestedByPlayerId:actor.id,cardId,round:currentRound,queuedAt:new Date().toISOString()}];
    const hs=structuredClone(r.host_state||{});
    hs.players=(players||[]).map((p:any)=>p.id===actor.id?{...p,effectCards:nextCards,roleName:NAMES[p.role]}:Number(p.seat)===targetSeat&&historyConfirmsElimination?{...p,alive:false,roleName:NAMES[p.role]}:{...p,roleName:NAMES[p.role]});
    const events=[
     {audience:"host",event_type:"effect_card_used",payload:{usageId,cardId,cardName:card.name,playerId:actor.id,playerSeat:actor.seat,playerName:actor.name,effect:"revive",targetPlayerId:target.id,targetSeat:target.seat,targetName:target.name,outcome:"success",round:currentRound}},
     {audience:"player_private",recipient_player_id:actor.id,event_type:"effect_card_executed",payload:{usageId,cardId,cardName:card.name,effect:"revive",targetSeat:target.seat,targetName:target.name,round:currentRound,message:"revive_queued"}}
    ];
    const {data:settlement,error:settlementError}=await db.rpc("ww_commit_effect_card_settlement_atomic",{
     p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:hs,p_status:r.status,p_phase:r.phase,
     p_player_updates:[{player_id:actor.id,private_state:privateState},...(historyConfirmsElimination?[{player_id:target.id,is_alive:false}]:[])],p_events:events,p_usage_player_id:actor.id,p_usage_id:usageId,p_usage_kind:"active",p_count_usage:true
    });
    if(settlementError){if(settlementError.code==="40001")return out({error:"state_conflict_retry"},409);if(String(settlementError.message||"").includes("EFFECT_CARD_GAME_LIMIT_REACHED"))return out({error:"effect_card_game_limit_reached",used,limit:2},409);throw settlementError;}
    return out({ok:true,authorized:true,executed:true,queued:true,cardId,cardName:card.name,usageId,targetSeat:target.seat,targetName:target.name,round:currentRound,used:settlement?.usageCount??used+1,limit:2,version:settlement?.version,message:"revive_queued"});
   }
   // SHIJIAN: inspect one eliminated player's real identity once per game.
   if(cardCode==="SHIJIAN"){
    if(e.paused)return out({error:"game_paused"},409);
    if(privateState.voyeurUsed===true||(Array.isArray(privateState.usedEffectCards)&&privateState.usedEffectCards.some((c:any)=>String(c.cardCode||"").toUpperCase()==="SHIJIAN")))return out({error:"voyeur_already_used"},409);
    const targetSeat=Number(b.targetSeat||0);
    if(!Number.isInteger(targetSeat)||targetSeat<=0)return out({error:"voyeur_target_required"},400);
    const targetRow=(dbps||[]).find((p:any)=>Number(p.seat)===targetSeat);
    if(!targetRow)return out({error:"voyeur_target_not_found"},404);
    if(String(targetRow.id)===String(actor.id))return out({error:"voyeur_self_not_allowed"},409);
    const engineTarget=(players||[]).find((p:any)=>String(p.id)===String(targetRow.id)||Number(p.seat)===targetSeat);
    // An elimination history entry is not a permanent death: a later revival can make
    // the same player alive. Only inspect a currently eliminated player. Fail closed
    // if current sources disagree, and never let an identity lookup change target life.
    const currentLifeFlags=[targetRow.is_alive,engineTarget?.alive,engineTarget?.is_alive].filter((value:any)=>typeof value==="boolean");
    const targetIsEliminated=currentLifeFlags.length>0&&currentLifeFlags.every((value:any)=>value===false);
    if(!targetIsEliminated)return out({error:"voyeur_target_not_eliminated"},409);
    if(used>=2)return out({error:"effect_card_game_limit_reached",used,limit:2},409);
    const targetRole=String(targetRow.private_state?.originalRole||targetRow.role||"unknown");
    const targetRoleName=NAMES[targetRole]||targetRole;
    const targetName=String(targetRow.display_name||"玩家");
    const nextCards=cards.filter((c:any)=>String(c.id)!==cardId);
    const usedCards=Array.isArray(privateState.usedEffectCards)?privateState.usedEffectCards.slice():[];
    usedCards.push({...card,usedCount:1,usedAt:new Date().toISOString(),usedUsageId:usageId});
    privateState.effectCards=nextCards;
    privateState.usedEffectCards=usedCards;
    privateState.voyeurUsed=true;
    privateState.lastVoyeurResult={usageId,cardId,cardName:card.name||"视奸",targetSeat,targetName,targetRole,targetRoleName,usedAt:new Date().toISOString()};
    actor.privateState=privateState;
    actor.effectCards=nextCards;
    const hs=structuredClone(r.host_state||{});
    hs.players=(players||[]).map((p:any)=>p.id===actor.id?{...p,effectCards:nextCards,roleName:NAMES[p.role]}:{...p,roleName:NAMES[p.role]});
    const events=[
     {audience:"host",event_type:"effect_card_used",payload:{usageId,cardId,cardName:card.name||"视奸",playerId:actor.id,playerSeat:actor.seat,playerName:actor.name,effect:"voyeur",targetPlayerId:targetRow.id,targetSeat:targetRow.seat,targetName,outcome:"success",targetRole,targetRoleName}},
     {audience:"player_private",recipient_player_id:actor.id,event_type:"effect_card_executed",payload:{usageId,cardId,cardName:card.name||"视奸",effect:"voyeur",targetSeat,targetName,targetRole,targetRoleName,message:"voyeur_result_revealed"}}
    ];
    const {data:settlement,error:settlementError}=await db.rpc("ww_commit_effect_card_settlement_atomic",{
     p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:hs,p_status:r.status,p_phase:r.phase,
     p_player_updates:[{player_id:actor.id,private_state:privateState}],p_events:events,p_usage_player_id:actor.id,p_usage_id:usageId,p_usage_kind:"active",p_count_usage:true
    });
    if(settlementError){if(settlementError.code==="40001")return out({error:"state_conflict_retry"},409);if(String(settlementError.message||"").includes("EFFECT_CARD_GAME_LIMIT_REACHED"))return out({error:"effect_card_game_limit_reached",used,limit:2},409);throw settlementError;}
    return out({ok:true,authorized:true,executed:true,cardId,cardName:card.name||"视奸",usageId,targetSeat,targetName,targetRole,targetRoleName,used:settlement?.usageCount??used+1,limit:2,version:settlement?.version,message:"voyeur_result_revealed"});
   }
   // FANSHUI is explicitly usable immediately at any point during the game.
   if(e.paused)return out({error:"game_paused"},409);
   if(cardCode!=="FANSHUI"&&(r.phase!=="opening"||Date.now()>=Number(e.openingOperationsDeadline||0)))return out({error:"opening_operations_closed"},409);
   const choice=privateState.effectCardChoices?.[cardId];
   if(cardCode!=="FANSHUI"&&choice?.decision!=="use")return out({error:"effect_card_not_enabled"},409);
   if(cardCode!=="FANSHUI"){
    const armed=structuredClone(privateState.effectCardArmed||{});
    if(armed[cardId]?.status==="armed")return out({ok:true,authorized:true,armed:true,executed:false,cardId,cardName:card.name,message:"effect_card_armed_waiting_for_trigger"});
    armed[cardId]={cardId,armedAt:choice.decidedAt||new Date().toISOString(),status:"armed"};
    privateState.effectCardArmed=armed;actor.privateState=privateState;
    const hs=structuredClone(r.host_state||{});
    const hostPlayers=(players||[]).map((p:any)=>({...p,roleName:NAMES[p.role]}));hs.players=hostPlayers;
    const events=[
     {audience:"host",event_type:"effect_card_armed",payload:{cardId,cardName:card.name,playerId:actor.id,playerSeat:actor.seat,playerName:actor.name}},
     {audience:"player_private",recipient_player_id:actor.id,event_type:"effect_card_armed",payload:{cardId,cardName:card.name}}
    ];
    const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:[{player_id:actor.id,private_state:privateState}],p_events:events});
    if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
    return out({ok:true,authorized:true,armed:true,executed:false,cardId,cardName:card.name,version:v,message:"effect_card_armed_waiting_for_trigger"});
   }
   if(used>=2)return out({error:"effect_card_game_limit_reached",used,limit:2},409);
   const priorRole=String(actor.role||"villager"),currentFaction=getFactionAlignment(actor),nextFaction=currentFaction==="wolf"?"good":"wolf";
   const nextCards=cards.slice();nextCards.splice(cards.indexOf(card),1);
   const usedCards=Array.isArray(privateState.usedEffectCards)?privateState.usedEffectCards.slice():[];
   usedCards.push({...card,usedCount:1,usedAt:new Date().toISOString(),usedUsageId:usageId});
   privateState.effectCards=nextCards;privateState.usedEffectCards=usedCards;privateState.faction=nextFaction;privateState.factionAlias=nextFaction==="wolf"?"反水者":null;
   // 反水后实际职业切换为夜枭；反向反水则成为平民。原身份保存在 originalRole 供身份牌显示。
   const nextRole=nextFaction==="wolf"?"wolf":"villager";
   privateState.originalRole=privateState.originalRole||priorRole;privateState.role=nextRole;actor.role=nextRole;actor.originalRole=privateState.originalRole;
   // 反水只清除原职业技能；觉醒技能及其复制能力、移花接木等独立取得的技能/药剂继续归原持有人。
   for(const key of ["nativeRoleSkill","roleSkill","roleActionSkill","witchActionSkill","hunterActionSkill","seerActionSkill","lastRoleAction"]){delete privateState[key];delete actor[key];}
   actor.privateState=privateState;actor.faction=nextFaction;actor.factionAlias=privateState.factionAlias;actor.effectCards=nextCards;
   const factionVictory=evaluateFactionVictory(players,e.rules||{}),finalStatus=factionVictory?"ended":r.status,finalPhase=factionVictory?"ended":r.phase;
   if(factionVictory){e.status="ended";e.phase="ended";e.winner=factionVictory.winner;e.winReason=factionVictory.reason;}
   const publicState={...(r.public_state||{}),status:finalStatus,phase:finalPhase};
   if(factionVictory){publicState.screenScene="victory";publicState.screenTitle="本局胜利";publicState.screenMessage=factionVictory.reason;}
   const hs=structuredClone(r.host_state||{});
   hs.players=(players||[]).map((p:any)=>p.id===actor.id?{...p,role:nextRole,originalRole:privateState.originalRole,originalRoleName:NAMES[privateState.originalRole]||privateState.originalRole,faction:nextFaction,effectCards:nextCards,roleName:NAMES[nextRole]}:{...p,originalRoleName:NAMES[p.originalRole||p.role]||p.originalRole||p.role,roleName:NAMES[p.role]});hs.room=publicState;
   if(factionVictory){hs.screenScene="victory";hs.screenTitle="本局胜利";hs.screenMessage=factionVictory.reason;hs.winner=factionVictory.winner;hs.winReason=factionVictory.reason;}
   const terminalPlayerUpdates:any[]=[{player_id:actor.id,role:nextRole,private_state:privateState}];
   if(factionVictory)clearTransientAwakeningSplitCards(e,dbps,terminalPlayerUpdates,hs);
   const events=[
    {audience:"host",event_type:"effect_card_executed",payload:{usageId,cardId,cardName:card.name,playerId:actor.id,playerSeat:actor.seat,playerName:actor.name,fromFaction:currentFaction,toFaction:nextFaction,fromRole:currentFaction==="wolf"?"wolf":actor.role,toRole:nextRole}},
    {audience:"player_private",recipient_player_id:actor.id,event_type:"effect_card_executed",payload:{usageId,cardId,cardName:card.name,effect:"faction_switched",faction:nextFaction}}
   ];
   if(factionVictory)events.push({audience:"host",event_type:"game_ended",payload:{winner:factionVictory.winner,reason:factionVictory.reason,trigger:"effect_card_faction_switch"}},{audience:"screen",event_type:"game_ended",payload:{winner:factionVictory.winner,reason:factionVictory.reason}});
   const {data:settlement,error:settlementError}=await db.rpc("ww_commit_effect_card_settlement_atomic",{
    p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hs,p_status:finalStatus,p_phase:finalPhase,
    p_player_updates:terminalPlayerUpdates,p_events:events,p_usage_player_id:actor.id,p_usage_id:usageId,p_usage_kind:"active",p_count_usage:true
   });
   if(settlementError){if(settlementError.code==="40001")return out({error:"state_conflict_retry"},409);if(String(settlementError.message||"").includes("EFFECT_CARD_GAME_LIMIT_REACHED"))return out({error:"effect_card_game_limit_reached",used,limit:2},409);throw settlementError;}
   return out({ok:true,authorized:true,executed:true,cardId,cardName:card.name,usageId,used:settlement?.usageCount??used+1,limit:2,faction:nextFaction,gameEnded:!!factionVictory,winner:factionVictory?.winner||null,winReason:factionVictory?.reason||null,version:settlement?.version,message:"effect_card_executed"});
  }
  const actorIsWolf=isWolfFactionMember(actor);
  const nightRoleDurationMs=(role:string)=>timingMs(e,nightRoleTimingKey(role));
  if(action==="role_intro_timeout"){
   if(r.status!=="in_game"||r.phase!=="night"||!e.pendingRole||!e.roleIntroDeadline)return out({error:"role_intro_not_active"},409);
   if(Date.now()<Number(e.roleIntroDeadline))return out({error:"role_intro_not_expired"},409);
   const role=e.pendingRole;e.activeRole=role;e.pendingRole=null;e.roleIntroDeadline=null;
   e.wolfTurnDeadline=role==="wolf"?Date.now()+nightRoleDurationMs(role):null;
   e.roleTurnDeadline=(role==="seer"||role==="witch"||role==="hunter_scent")?Date.now()+nightRoleDurationMs(role):null;
   const hs=structuredClone(r.host_state||{}),hostPlayers=(e.players||[]).map((p:any)=>({...p,roleName:NAMES[p.role]}));hs.players=hostPlayers;hs.activeRole=role;hs.nightStep=e.nightStep;hs.nightComplete=false;
   const events=[{audience:"host",event_type:"night_role_activated",payload:{role,roleName:NAMES[role],step:e.nightStep,automatic:true}}];
   const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:[],p_events:events});
   if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
   const botResults:any[]=[];
   if(e.testModeEnabled===true){
    const bots=(dbps||[]).filter((row:any)=>row.private_state?.isTestBot===true&&!!row.private_state?.testBotToken&&(row.is_alive!==false));
    const botUrl=`${Deno.env.get("SUPABASE_URL")}/functions/v1/acho-werewolf-player`;
    const submitBot=async(bot:any,botAction:string,targetSeat:number|null=null,extra:any={})=>{
     const resp=await fetch(botUrl,{method:"POST",headers:{"Content-Type":"application/json","apikey":Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,"Authorization":`Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!}`},body:JSON.stringify({roomCode:code,playerToken:bot.private_state.testBotToken,action:botAction,...(targetSeat?{targetSeat}:{}),...extra})});
     const payload=await resp.json().catch(()=>({error:"invalid_bot_response"}));
     botResults.push({seat:bot.seat,action:botAction,ok:resp.ok,...(!resp.ok?{error:payload.error||"bot_action_failed"}:{})});
    };
    const live=(e.players||[]).filter((p:any)=>p.alive!==false);
    if(role==="wolf"){
     const livingWolves=live.filter((p:any)=>isWolfFactionMember(p)),wolfVoters=livingWolves.length===1?livingWolves:livingWolves.filter((p:any)=>p.factionAlias!=="反水者");
     const wolfBots=bots.filter((bot:any)=>bot.role==="wolf"&&wolfVoters.some((p:any)=>p.id===bot.id));
     for(const bot of wolfBots){
      const botPlayer=live.find((p:any)=>p.id===bot.id);
      const candidates=live.filter((p:any)=>p.id!==bot.id&&!isWolfFactionMember(p));
      const selfAllowed=(e.rules||{}).wolfSelfAttack!==false;
      const pool=candidates.length?candidates:(selfAllowed?[botPlayer].filter(Boolean):[]);
      if(!pool.length)continue;
      const target=pool[crypto.getRandomValues(new Uint32Array(1))[0]%pool.length];
      await submitBot(bot,"wolf_vote",Number(target.seat));
     }
    }else if(role==="seer"){
     const seerBots=bots.filter((bot:any)=>{
      const row=live.find((p:any)=>p.id===bot.id);
      return !!row&&!isWolfFactionMember(row)&&(row.role==="seer"||(String(bot.private_state?.awakeningBaseRole||row.originalRole||row.role)==="seer"&&(bot.private_state?.awakeningSkills||[]).some((x:any)=>String(x.code||x.skill_code||"").toUpperCase()==="AW-002")&&bot.private_state?.awakeningSkillChoices?.["AW-002"]?.enabled===true)||(row.copiedRole==="seer"&&bot.private_state?.copiedSkillUsed!==true));
     });
     for(const bot of seerBots){
      const candidates=live.filter((p:any)=>p.id!==bot.id);
      const scent=String(bot.private_state?.awakeningBaseRole||bot.role)==="seer"&&(bot.private_state?.awakeningSkills||[]).some((x:any)=>String(x.code||x.skill_code||"").toUpperCase()==="AW-002")&&bot.private_state?.awakeningSkillChoices?.["AW-002"]?.enabled===true;
      const count=scent?Math.min(2,candidates.length):Math.min(1,candidates.length);
      const selected:any[]=[];
      for(let i=0;i<count;i++){
       const index=crypto.getRandomValues(new Uint32Array(1))[0]%candidates.length;
       selected.push(candidates.splice(index,1)[0]);
      }
      if(scent){
       if(selected.length===2)await submitBot(bot,"seer_check",null,{targetSeats:selected.map((target:any)=>Number(target.seat))});
      }else if(selected[0])await submitBot(bot,"seer_check",Number(selected[0].seat));
     }
    }else if(role==="witch"){
     const witchBots=bots.filter((bot:any)=>{
      const row=live.find((p:any)=>p.id===bot.id),stolen=bot.private_state?.stolenPotion;
      return !!row&&!isWolfFactionMember(row)&&((row.role==="witch"&&String(bot.private_state?.awakeningBaseRole||row.role)==="witch"&&bot.private_state?.awakeningSkillChoices?.["AW-002"]?.enabled!==true)||(row.copiedRole==="witch"&&(!stolen?.type||(stolen.used!==true&&["save","poison"].includes(stolen.type)))));
     });
     const voteType=e.wolfVoteFinalType||(e.wolfRunoff?"wolf_runoff_vote":"wolf_vote");
     const wolfVotes=(e.actions||[]).filter((a:any)=>a.type===voteType&&live.some((p:any)=>p.id===a.playerId&&isWolfFactionMember(p)));
     const counts:Record<string,number>={};for(const vote of wolfVotes)if(live.some((p:any)=>p.id===vote.targetPlayerId))counts[vote.targetPlayerId]=(counts[vote.targetPlayerId]||0)+1;
     const vals=Object.values(counts),max=vals.length?Math.max(...vals):0,leaders=Object.keys(counts).filter(id=>counts[id]===max);
     const victim=max>0&&leaders.length===1?live.find((p:any)=>p.id===leaders[0]):null;
     for(const bot of witchBots){
      const stolen=bot.private_state?.stolenPotion,used=bot.private_state?.used||{};
      if(bot.private_state?.copiedRole==="witch"&&!stolen){
       const potionType=victim?"save":"poison";
       await submitBot(bot,"witch_select_stolen_potion",null,{potionType});continue;
      }
      const canSave=stolen?stolen.type==="save"&&stolen.used!==true:used.save!==true;
      const canPoison=stolen?stolen.type==="poison"&&stolen.used!==true:used.poison!==true;
      let acted=false;
      if(victim&&canSave&&((victim.id!==bot.id)||(e.rules||{}).witchSelfSave===true)){
       await submitBot(bot,"witch_save");acted=true;
      }
      if(!acted&&canPoison){
       const choices=live.filter((p:any)=>p.id!==bot.id&&!isWolfFactionMember(p));
       const pool=choices.length?choices:live.filter((p:any)=>p.id!==bot.id);
       if(pool.length){
        const target=pool[crypto.getRandomValues(new Uint32Array(1))[0]%pool.length];
        await submitBot(bot,"witch_poison",Number(target.seat));
       }
      }
     }
    }else if(role==="hunter_scent"){
     const scentBots=bots.filter((bot:any)=>String(bot.private_state?.awakeningBaseRole||bot.role)==="hunter"&&(bot.private_state?.awakeningSkills||[]).some((x:any)=>String(x.code||x.skill_code||"").toUpperCase()==="AW-002")&&bot.private_state?.awakeningSkillChoices?.["AW-002"]?.enabled===true&&live.some((p:any)=>p.id===bot.id));
     for(const bot of scentBots)await submitBot(bot,"hunter_scent_pass");
    }
   }
   return out({ok:true,activated:true,activeRole:role,version:v,testBotActions:botResults});
  }
  if(action==="wolf_turn_timeout"||action==="role_turn_timeout"){
   const copiedRole=String(actor.privateState?.copiedRole||"");
   const stolenRoleSkill=String(actor.privateState?.stolenRoleSkill||"");
   const expectedRole=action==="wolf_turn_timeout"?"wolf":(e.activeRole===copiedRole?copiedRole:e.activeRole===stolenRoleSkill?stolenRoleSkill:actor.role);
   const isWolfTimeout=expectedRole==="wolf";
   if(isWolfTimeout&&!actorIsWolf)return out({error:"not_allowed"},403);
   const deadline=isWolfTimeout?e.wolfTurnDeadline:e.roleTurnDeadline;
   if(r.status!=="in_game"||r.phase!=="night"||!["wolf","seer","witch"].includes(expectedRole)||actor.role!==actorRow.role)return out({error:"not_allowed"},403);
   if(e.activeRole!==expectedRole||!deadline)return out({error:"role_turn_not_active"},409);
   if(e.nightMode==="manual")return out({error:"manual_night_mode"},409);
   if(Date.now()<Number(deadline))return out({error:"role_turn_not_expired"},409);
   if(isWolfTimeout&&!e.wolfRunoff){
    const livingWolfFaction=players.filter((p:any)=>alive(p)&&isWolfFactionMember(p));
    const wolves=livingWolfFaction.length===1?livingWolfFaction:livingWolfFaction.filter((p:any)=>p.factionAlias!=="反水者");
    const votes=(e.actions||[]).filter((a:any)=>a.type==="wolf_vote"&&wolves.some((p:any)=>p.id===a.playerId)&&players.some((p:any)=>p.id===a.targetPlayerId&&alive(p)));
    const counts:Record<string,number>={};for(const v of votes)counts[v.targetPlayerId]=(counts[v.targetPlayerId]||0)+1;
    const values=Object.values(counts),max=values.length?Math.max(...values):0,leaders=Object.keys(counts).filter(k=>counts[k]===max);
    if(max>0&&leaders.length>1){
     e.wolfRunoff=true;e.wolfRunoffCandidates=leaders;e.wolfRunoffDeadline=Date.now()+timingMs(e,"wolfRunoff");e.wolfTurnDeadline=e.wolfRunoffDeadline;
     const summary={candidates:leaders.map(id=>{const p=players.find((x:any)=>x.id===id);return p?{seat:p.seat,name:p.name}:null}).filter(Boolean),seconds:timingSeconds(e,"wolfRunoff")};
     const events=[...wolves.map((p:any)=>({audience:"player_private",recipient_player_id:p.id,event_type:"wolf_runoff_started",payload:summary})),{audience:"host",event_type:"wolf_runoff_started",payload:summary}];
     const hs=structuredClone(r.host_state||{}),hostPlayers=(e.players||[]).map((p:any)=>({...p,roleName:NAMES[p.role]}));hs.players=hostPlayers;hs.activeRole="wolf";hs.nightStep=e.nightStep;hs.nightComplete=false;
     const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:[],p_events:events});
     if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
     return out({ok:true,runoff:true,activeRole:"wolf",wolfRunoffDeadline:e.wolfRunoffDeadline,version:v});
    }
   }
   const timeoutEvents:any[]=[];
   const timeoutPlayerUpdates:any[]=[];
   // 每局唯一的万镜持有者若第一夜10秒内未选择药剂，自动随机获得一瓶；不影响普通掌药者或其他玩家。
   const ownsMirror=Array.isArray(actorRow.private_state?.awakeningSkills)&&actorRow.private_state.awakeningSkills.some((skill:any)=>String(skill.code||skill.skill_code||"").toUpperCase()==="AW-001");
   const mirrorDecision=actorRow.private_state?.awakeningSkillChoices?.["AW-001"]||actor.privateState?.awakeningSkillChoices?.["AW-001"]||{};
   if(!isWolfTimeout&&Number(e.round||1)===1&&r.phase==="night"&&e.phase==="night"&&expectedRole==="witch"&&copiedRole==="witch"&&ownsMirror&&mirrorDecision.enabled===true&&!actorRow.private_state?.stolenPotion?.type){
    const randomValue=crypto.getRandomValues(new Uint32Array(1))[0];
    const potionType=randomValue%2===0?"save":"poison";
    const updatedPrivateState=structuredClone(actorRow.private_state||{});
    updatedPrivateState.stolenPotion={type:potionType,used:false,selectedAt:new Date().toISOString(),source:"万镜复制",expiresAt:"game_end",autoSelected:true};
    actor.privateState=updatedPrivateState;
    actor.stolenPotion=updatedPrivateState.stolenPotion;
    const mirrorEnginePlayer=players.find((p:any)=>String(p.id)===String(actorRow.id));
    if(mirrorEnginePlayer){mirrorEnginePlayer.privateState=updatedPrivateState;mirrorEnginePlayer.stolenPotion=updatedPrivateState.stolenPotion;}
    timeoutPlayerUpdates.push({player_id:actorRow.id,private_state:updatedPrivateState});
    timeoutEvents.push({audience:"player_private",recipient_player_id:actorRow.id,event_type:"mirror_potion_auto_selected",payload:{potionType,autoSelected:true,message:potionType==="save"?"未在规定时间内选择，系统随机给予解药，保留至之后符合条件的夜晚使用。":"未在规定时间内选择，系统随机给予毒药，保留至之后符合条件的夜晚使用。"}});
   }
   if(isWolfTimeout&&e.wolfRunoff)e.wolfVoteFinalType="wolf_runoff_vote";
   e.nightStep=Number(e.nightStep??-1)+1;
   if(e.nightStep>=e.nightQueue.length){e.activeRole=null;e.nightComplete=true;}else{e.activeRole=e.nightQueue[e.nightStep];}
   e.wolfRunoff=false;e.wolfRunoffCandidates=[];e.wolfRunoffDeadline=null;
   e.wolfTurnDeadline=e.activeRole==="wolf"?Date.now()+nightRoleDurationMs(e.activeRole):null;e.roleTurnDeadline=(e.activeRole==="seer"||e.activeRole==="witch")?Date.now()+nightRoleDurationMs(e.activeRole):null;
   const hs=structuredClone(r.host_state||{}),hostPlayers=(e.players||[]).map((p:any)=>({...p,roleName:NAMES[p.role]}));
   hs.players=hostPlayers;hs.activeRole=e.activeRole;hs.nightStep=e.nightStep;hs.nightComplete=e.nightComplete;
   const events=[...timeoutEvents,{audience:"host",event_type:e.nightComplete?"night_roles_complete":"night_role_activated",payload:{role:e.activeRole,roleName:NAMES[e.activeRole]||null,step:e.nightStep,automatic:true}}];
   const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:timeoutPlayerUpdates,p_events:events});
   if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
   return out({ok:true,automatic:true,activeRole:e.activeRole,nightComplete:e.nightComplete,version:v});
  }
  if(action==="wolf_chat_send"){
   if(r.status!=="in_game")return out({error:"wolf_chat_closed"},409);
   if(!actorIsWolf||actorRow.role!==actor.role)return out({error:"role_not_allowed"},403);
   const message=String(b.message||"").trim();if(!message||[...message].length>300)return out({error:"invalid_message"},400);
   const rebelTag=actor.factionAlias==="反水者"||actor.privateState?.factionAlias==="反水者"||actor.private_state?.factionAlias==="反水者"||actor.rebelled===true||actor.privateState?.rebelled===true||actor.private_state?.rebelled===true;const {data:inserted,error:insertError}=await db.from("ww_wolf_chat").insert({room_id:r.id,player_id:actor.id,seat:rebelTag?0:actor.seat,sender_name:rebelTag?"反水者":actorRow.display_name,sender_type:rebelTag?"wolf_rebel":"wolf",message}).select("id,seat,sender_name,sender_type,message,created_at").single();
   if(insertError)throw insertError;return out({ok:true,message:inserted});
  }
  if(r.status!=="in_game"||r.phase!=="night")return out({error:"not_night_phase"},409);
  const targetSeat=Number(b.targetSeat),target=players.find((p:any)=>alive(p)&&p.seat===targetSeat);
  const actions=Array.isArray(e.actions)?e.actions:[];
  // 本夜狼人唯一袭击目标在掌药者行动时已确定：该玩家不能再被毒药选中。
  const wolfVoteType=(e.wolfVoteFinalType||(e.wolfRunoff?"wolf_runoff_vote":"wolf_vote"));
  const currentWolfVotes=actions.filter((a:any)=>a.type===wolfVoteType&&players.some((p:any)=>p.id===a.playerId&&alive(p)&&isWolfFactionMember(p)));
  const currentWolfCounts:Record<string,number>={};
  for(const vote of currentWolfVotes)if(players.some((p:any)=>p.id===vote.targetPlayerId&&alive(p)))currentWolfCounts[vote.targetPlayerId]=(currentWolfCounts[vote.targetPlayerId]||0)+1;
  const currentWolfValues=Object.values(currentWolfCounts),currentWolfMax=currentWolfValues.length?Math.max(...currentWolfValues):0;
  const currentWolfLeaders=Object.keys(currentWolfCounts).filter(id=>currentWolfCounts[id]===currentWolfMax);
  const currentWolfTargetId=currentWolfMax>0&&currentWolfLeaders.length===1?currentWolfLeaders[0]:null;
  const privateState=structuredClone(actorRow.private_state||{});
  const used={save:false,poison:false,...(privateState.used||{})};
  const events:any[]=[];
  const addPrivate=(type:string,payload:any)=>events.push({audience:"player_private",recipient_player_id:actor.id,event_type:type,payload});
  if(action==="hunter_scent_shot"||action==="hunter_scent_pass"){
   if(r.status!=="in_game"||r.phase!=="night"||e.activeRole!=="hunter_scent")return out({error:"not_hunter_scent_turn"},409);
   if(String(actor.awakeningBaseRole||actor.privateState?.awakeningBaseRole||actorRow.private_state?.awakeningBaseRole||actor.originalRole||actor.role)!=="hunter"||!alive(actor)||actorIsWolf)return out({error:"not_allowed"},403);
   const assigned=(actorRow.private_state?.awakeningSkills||[]).some((x:any)=>String(x.code||x.skill_code||"").toUpperCase()==="AW-002");
   const choice=actorRow.private_state?.awakeningSkillChoices?.["AW-002"]||{};
   if(!assigned||choice.enabled!==true)return out({error:"awakening_scent_not_enabled"},403);
   const deadline=Number(e.roleTurnDeadline||0);if(!deadline)return out({error:"hunter_scent_deadline_missing"},409);
   if(Date.now()>=deadline&&action==="hunter_scent_shot")return out({error:"hunter_scent_expired"},409);
   if(actions.some((a:any)=>a.playerId===actor.id&&["hunter_scent_shot","hunter_scent_pass"].includes(a.type)))return out({error:"hunter_scent_already_submitted"},409);
   let selectedTarget:any=null;
   if(action==="hunter_scent_shot"){selectedTarget=players.find((p:any)=>alive(p)&&p.id!==actor.id&&Number(p.seat)===Number(b.targetSeat));if(!selectedTarget)return out({error:"invalid_hunter_scent_target"},400);}
   actions.push({type:action,playerId:actor.id,targetPlayerId:selectedTarget?.id||null,createdAt:new Date().toISOString()});e.actions=actions;
   events.push({audience:"host",event_type:"awakening_scent_hunter_action",payload:{playerId:actor.id,hunterSeat:actor.seat,action,targetSeat:selectedTarget?.seat||null,targetName:selectedTarget?.name||null}});
   addPrivate("awakening_scent_hunter_action_saved",{action,targetSeat:selectedTarget?.seat||null,targetName:selectedTarget?.name||null});
   const hs={...(r.host_state||{}),activeRole:e.activeRole||null,nightActionCounts:{...(r.host_state?.nightActionCounts||{}),hunter_scent:actions.filter((a:any)=>a.type==="hunter_scent_shot"||a.type==="hunter_scent_pass").length}};
   const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:[],p_events:events});
   if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
   return out({ok:true,submitted:true,action,targetSeat:selectedTarget?.seat||null,version:v});
  }

  const requiredRole=actionRole(action);
  const actingRole=requiredRole;
  const copiedRole=String(privateState.copiedRole||"");
  const stolenRoleSkill=String(privateState.stolenRoleSkill||"");
  const firstNight=Number(e.round||1)===1&&r.phase==="night"&&e.phase==="night";
  const yihuaOwnerRow=(dbps||[]).find((row:any)=>(Object.values(row.private_state?.effectCardChoices||{}) as any[]).some((c:any)=>c?.yihuaResolved===true&&String(c.targetPlayerId)===String(actor.id)));
  // YIHUAJEMU: original seer and witch cannot act at all during night one.
  // On subsequent nights their native abilities are independent of the borrowed skill.
  const nativeFirstNightBlocked=firstNight&&!!yihuaOwnerRow&&(actor.role==="seer"||actor.role==="witch");
  const stolenPotion=privateState.stolenPotion&&!privateState.stolenPotion.used?privateState.stolenPotion:null;
  const nativeRole=actor.role===requiredRole&&!nativeFirstNightBlocked;
  const copiedRoleAllowed=(copiedRole==="seer"&&requiredRole==="seer")||(copiedRole==="witch"&&requiredRole==="witch");
  const stolenRoleAllowed=stolenRoleSkill===requiredRole;
  const stolenPotionAction=action==="witch_save"?"save":action==="witch_poison"?"poison":null;
  const usingStolenPotion=(stolenRoleSkill==="witch"||copiedRole==="witch")&&!!stolenPotion&&stolenPotion.type===stolenPotionAction;
  const selectStolenPotionAction=action==="witch_select_stolen_potion";
  if((copiedRole==="witch"||stolenRoleSkill==="witch")&&!nativeRole&&stolenPotionAction&&!usingStolenPotion)return out({error:"尚未选择该药剂，或该药剂已经使用"},403);
  const awakeningScentSeer=String(actor.awakeningBaseRole||actor.privateState?.awakeningBaseRole||actorRow.private_state?.awakeningBaseRole||actor.originalRole||actor.role)==="seer"&&!actorIsWolf&&(actorRow.private_state?.awakeningSkills||[]).some((x:any)=>String(x.code||x.skill_code||"").toUpperCase()==="AW-002")&&actorRow.private_state?.awakeningSkillChoices?.["AW-002"]?.enabled===true;
  const actorIsSilenced=e.openingOperationsCompleted===true&&[...(Array.isArray(e.awakeningSilences)?e.awakeningSilences:[]),...(e.awakeningSilence?.enabled?[e.awakeningSilence]:[])].some((item:any)=>item?.enabled&&String(item.targetPlayerId)===String(actor.id));
  const awakeningBaseRole=String(actor.awakeningBaseRole||actor.privateState?.awakeningBaseRole||actorRow.private_state?.awakeningBaseRole||actor.originalRole||actor.role||"");
  const silenceBlocksNativeAction=actorIsSilenced&&nativeRole&&String(actor.role||"")===awakeningBaseRole;
  if(["seer_check","witch_save","witch_poison","witch_select_stolen_potion","witch_steal_potion"].includes(action)&&silenceBlocksNativeAction&&!(action==="seer_check"&&awakeningScentSeer))return out({error:"awakening_silenced",message:"你已被沉默，本局结束前不能使用原职业神职技能。"},403);
  if(actorIsWolf&&["seer_check","witch_save","witch_poison","witch_steal_potion","witch_select_stolen_potion"].includes(action)&&!stolenRoleAllowed)return out({error:"faction_skill_not_allowed",message:"当前属于黑暗阵营，不能执行原职业神职技能；移花接木取得的技能仍可使用。"},403);
  if(!nativeRole&&!copiedRoleAllowed&&!stolenRoleAllowed&&!usingStolenPotion&&!(action==="witch_select_stolen_potion"&&copiedRole==="witch")&&!(action==="seer_check"&&awakeningScentSeer)&&!(action==="wolf_vote"&&actorIsWolf))return out({error:"role_not_allowed"},403);
  if(action==="witch_pass"){
   if((copiedRole==="witch"||stolenRoleSkill==="witch")&&firstNight&&!privateState.stolenPotion?.type)return out({error:"请先选择解药或毒药，再决定本夜是否使用。"},409);
   if(e.activeRole!=="witch"||!e.roleTurnDeadline||Date.now()>Number(e.roleTurnDeadline))return out({error:"role_turn_expired"},409);
   if(actions.some((a:any)=>a.playerId===actor.id&&(a.type==="witch_pass"||a.type==="witch_save"||a.type==="witch_poison")))return out({error:"witch_action_already_submitted"},409);
   actions.push({type:"witch_pass",playerId:actor.id,targetPlayerId:null,createdAt:new Date().toISOString(),skillSource:copiedRole==="witch"?"万镜复制":stolenRoleSkill==="witch"?"移花接木":"native"});
   e.actions=actions;
   // WITCH_PASS_PENDING_BEGIN: a pass is private to its actor; don't close another holder's turn.
   const otherWitchPending=players.some((p:any)=>{
    if(!alive(p)||String(p.id)===String(actor.id))return false;
    const row=(dbps||[]).find((x:any)=>String(x.id)===String(p.id));
    if(!row||row.is_alive===false)return false;
    if(actions.some((a:any)=>String(a.playerId)===String(p.id)&&["witch_pass","witch_save","witch_poison"].includes(a.type)))return false;
    const ps=row.private_state||{};
    const source=String(ps.stolenRoleSkill||"")==="witch"||String(ps.copiedRole||"")==="witch";
    const borrowedAvailable=source&&(ps.stolenPotion?.type?ps.stolenPotion.used!==true:firstNight);
    const nativeBlocked=firstNight&&(dbps||[]).some((x:any)=>(Object.values(x.private_state?.effectCardChoices||{}) as any[]).some((c:any)=>c?.yihuaResolved===true&&String(c.targetPlayerId)===String(p.id)));
    const baseRole=String(p.awakeningBaseRole||p.privateState?.awakeningBaseRole||ps.awakeningBaseRole||p.originalRole||p.role||"");
    const silenced=e.openingOperationsCompleted===true&&[...(Array.isArray(e.awakeningSilences)?e.awakeningSilences:[]),...(e.awakeningSilence?.enabled?[e.awakeningSilence]:[])].some((item:any)=>item?.enabled&&String(item.targetPlayerId)===String(p.id));
    const nativeAvailable=p.role==="witch"&&!nativeBlocked&&!isWolfFactionMember(p)&&!(silenced&&baseRole==="witch")&&!(baseRole==="witch"&&ps.awakeningSkillChoices?.["AW-002"]?.enabled===true)&&!(ps.used?.save===true&&ps.used?.poison===true);
    return nativeAvailable||borrowedAvailable;
   });
   // WITCH_PASS_PENDING_END
   if(!otherWitchPending){
    e.nightStep=Number(e.nightStep??-1)+1;
    if(e.nightStep>=e.nightQueue.length){e.activeRole=null;e.nightComplete=true;}else{e.activeRole=e.nightQueue[e.nightStep];}
    e.wolfRunoff=false;e.wolfRunoffCandidates=[];e.wolfRunoffDeadline=null;
    e.wolfTurnDeadline=e.activeRole==="wolf"?Date.now()+nightRoleDurationMs(e.activeRole):null;
    e.roleTurnDeadline=(e.activeRole==="seer"||e.activeRole==="witch"||e.activeRole==="hunter_scent")?Date.now()+nightRoleDurationMs(e.activeRole):null;
   }
   const hs=structuredClone(r.host_state||{}),hostPlayers=(e.players||[]).map((p:any)=>({...p,roleName:NAMES[p.role]}));
   hs.players=hostPlayers;hs.activeRole=e.activeRole;hs.nightStep=e.nightStep;hs.nightComplete=e.nightComplete;
   addPrivate("witch_action_ack",{action:"witch_pass",success:true,message:"本夜不使用药剂，药剂保留。"});
   events.push({audience:"host",event_type:"player_action_submitted",payload:{seat:actor.seat,role:actor.role,action:"witch_pass",skillSource:copiedRole==="witch"?"万镜复制":stolenRoleSkill==="witch"?"移花接木":"native"}});
   const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:[],p_events:events});
   if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
   return out({ok:true,passed:true,nightComplete:e.nightComplete,activeRole:e.activeRole,version:v});
  }
  if(selectStolenPotionAction){
   if(!(stolenRoleSkill==="witch"||copiedRole==="witch")||!firstNight||e.activeRole!=="witch"||!e.roleTurnDeadline||Date.now()>Number(e.roleTurnDeadline)||actions.some((a:any)=>a.playerId===actor.id&&(a.type==="witch_save"||a.type==="witch_poison"||a.type==="witch_pass")))return out({error:"掌药者选择时间已结束"},409);
   const potionType=String(b.potionType||"");
   if(!["save","poison"].includes(potionType))return out({error:"请选择解药或毒药"},400);
   privateState.stolenPotion={...(privateState.stolenPotion||{}),type:potionType,used:false,selectedAt:new Date().toISOString(),source:copiedRole==="witch"?"万镜复制":"移花接木",expiresAt:"game_end"};
   actor.privateState=privateState;actor.stolenPotion=privateState.stolenPotion;
   addPrivate(copiedRole==="witch"?"mirror_potion_selected":"yihua_potion_selected",{potionType,message:potionType==="save"?"已选择解药，可救当晚被夜枭袭击的玩家；本夜不使用则保留至之后任意夜晚":"已选择毒药，可选择玩家下毒；本夜不使用则保留至之后任意夜晚"});
   const hs={...(r.host_state||{}),activeRole:e.activeRole||null};
   const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:r.public_state||{},p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:[{player_id:actor.id,private_state:privateState}],p_events:events});
   if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
   return out({ok:true,selected:true,potionType,version:v});
  }
  if(!nativeRole&&copiedRoleAllowed&&privateState.copiedSkillUsed===true)return out({error:"万镜复制的言灵师技能已使用，本局不能再次查验"},409);
  if(e.activeRole!==actingRole)return out({error:"not_your_action_turn"},409);
    if(actingRole==="witch"&&actions.some((a:any)=>a.playerId===actor.id&&a.type==="witch_pass"))return out({error:"witch_action_already_submitted"},409);
if(actingRole==="seer"||actingRole==="witch"){if(!e.roleTurnDeadline||Date.now()>Number(e.roleTurnDeadline))return out({error:"role_turn_expired"},409);}
  const effectiveAction=action==="wolf_vote"&&e.wolfRunoff?"wolf_runoff_vote":action;
  const scentSeerEnabled=awakeningScentSeer;
  const scentWitchDisabled=actor.role==="witch"&&String(actor.awakeningBaseRole||actor.privateState?.awakeningBaseRole||actorRow.private_state?.awakeningBaseRole||actor.role)==="witch"&&actorRow.private_state?.awakeningSkillChoices?.["AW-002"]?.enabled===true;
  if(scentWitchDisabled&&["witch_pass","witch_save","witch_poison"].includes(action))return out({error:"寻香魅影掌药者已失去解药和毒药，不执行普通掌药者行动。"},403);
  const priorAction=actions.find((a:any)=>a.playerId===actor.id&&a.type===effectiveAction);
  const priorSeerChecks=actions.filter((a:any)=>a.playerId===actor.id&&a.type==="seer_check");
  if(priorAction&&action!=="wolf_vote"&&!(action==="seer_check"&&scentSeerEnabled&&priorSeerChecks.length===0))return out({error:"action_already_submitted"},409);
  if(action==="wolf_vote"){
   const livingWolfFaction=players.filter((p:any)=>alive(p)&&isWolfFactionMember(p));
   if(!actorIsWolf||(actor.factionAlias==="反水者"&&livingWolfFaction.length!==1))return out({error:"faction_member_cannot_attack",message:"当前阵营身份不能执行夜枭袭击。"},403);
   const deadline=e.wolfRunoff?e.wolfRunoffDeadline:e.wolfTurnDeadline;
   if(!deadline||Date.now()>Number(deadline))return out({error:"wolf_turn_expired"},409);
   if(!target||flameTargetBlocked(e,target))return out({error:"invalid_target"},400);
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
   const voteWolfFaction=players.filter((p:any)=>alive(p)&&isWolfFactionMember(p));
   const wolves=voteWolfFaction.length===1?voteWolfFaction:voteWolfFaction.filter((p:any)=>p.factionAlias!=="反水者");
   const voteType=(e.wolfVoteFinalType||(e.wolfRunoff?"wolf_runoff_vote":"wolf_vote"));
   const votes=actions.filter((a:any)=>a.type===voteType&&wolves.some((p:any)=>p.id===a.playerId));
   const counts:Record<string,number>={};for(const v of votes)counts[v.targetPlayerId]=(counts[v.targetPlayerId]||0)+1;
   const max=Object.values(counts).length?Math.max(...Object.values(counts)):0;
   const leaders=Object.keys(counts).filter(k=>counts[k]===max);
   const tied=max>0&&leaders.length>1;
   const summary={submitted:votes.length,total:wolves.length,leader:!tied&&max?leaders[0]:null,tied,runoff:!!e.wolfRunoff};
   for(const p of wolves)events.push({audience:"player_private",recipient_player_id:p.id,event_type:"wolf_vote_progress",payload:summary});
   events.push({audience:"host",event_type:"player_action_submitted",payload:{seat:actor.seat,role:actor.role,action}});
   // 夜枭全员完成第一轮投票且平票时，立即开启10秒复投，避免主持端提前推进到下一职业。
   if(!e.wolfRunoff&&votes.length>=wolves.length&&tied){
    e.wolfRunoff=true;e.wolfRunoffCandidates=leaders;e.wolfRunoffDeadline=Date.now()+timingMs(e,"wolfRunoff");e.wolfTurnDeadline=e.wolfRunoffDeadline;
    const runoffSummary={candidates:leaders.map((id:string)=>{const p=players.find((x:any)=>x.id===id);return p?{seat:p.seat,name:p.name}:null}).filter(Boolean),seconds:timingSeconds(e,"wolfRunoff")};
    for(const p of wolves)events.push({audience:"player_private",recipient_player_id:p.id,event_type:"wolf_runoff_started",payload:runoffSummary});
    events.push({audience:"host",event_type:"wolf_runoff_started",payload:runoffSummary});
   }
  }else if(action==="seer_check"){
   if(stolenRoleSkill==="seer"&&privateState.stolenRoleSkillUsed===true)return out({error:"移花接木取得的言灵师查验权已使用"},409);
   if(scentSeerEnabled){
    if(priorSeerChecks.length>0)return out({error:"寻香魅影本夜双人查验已经提交"},409);
    const seats=Array.isArray(b.targetSeats)?b.targetSeats.map((x:any)=>Number(x)):[];
    if(seats.length!==2||!Number.isInteger(seats[0])||!Number.isInteger(seats[1])||seats[0]===seats[1])return out({error:"寻香魅影必须同时选择两名不同玩家"},400);
    const selected=seats.map((seat:number)=>players.find((p:any)=>alive(p)&&Number(p.seat)===seat&&p.id!==actor.id));
    if(selected.some((x:any)=>!x))return out({error:"寻香魅影查验目标无效，请重新选择"},400);
    const scentChecks=Array.isArray(privateState.awakeningScentChecks)?privateState.awakeningScentChecks.slice():[];
    const results=selected.map((target:any,index:number)=>({targetPlayerId:target.id,seat:target.seat,name:target.name,role:target.role,roleName:NAMES[target.role]||String(target.role||"未知职业"),alignment:getFactionAlignment(target),checkedAt:new Date().toISOString(),round:Number(e.round||1),checkNumber:index+1}));
    privateState.awakeningScentChecks=[...scentChecks,...results].slice(-20);
    privateState.privateResult=results[1];actor.privateResult=results[1];
    actor.privateState={...(actor.privateState||{}),awakeningScentChecks:privateState.awakeningScentChecks};
    for(let i=0;i<results.length;i++){
     const result=results[i],target=selected[i],alignmentName=result.alignment==="wolf"?"夜枭":"好人";
     actions.push({type:action,playerId:actor.id,targetPlayerId:target.id,createdAt:result.checkedAt,awakeningScent:true,targetAlignment:result.alignment,targetAlignmentName:alignmentName,checkNumber:i+1});
     addPrivate("awakening_scent_seer_result",{...result,alignmentName,totalChecks:2});
     events.push({audience:"host",event_type:"awakening_scent_seer_result",payload:{playerId:actor.id,playerName:actor.name,seat:actor.seat,role:actor.role,action,skillSource:"寻香魅影",targetSeat:target.seat,targetName:target.name,alignment:result.alignment,alignmentName,checkNumber:i+1,totalChecks:2}});
    }
   }else{
    if(!target)return out({error:"invalid_target"},400);
    const result={targetPlayerId:target.id,seat:target.seat,name:target.name,role:target.role,roleName:NAMES[target.role]||String(target.role||"未知职业"),alignment:getFactionAlignment(target),checkedAt:new Date().toISOString()};
    actor.privateResult=result;privateState.privateResult=result;
    if(!nativeRole&&copiedRoleAllowed){privateState.copiedSkillUsed=true;actor.copiedSkillUsed=true;}
    if(stolenRoleSkill==="seer"){privateState.stolenRoleSkillUsed=true;actor.privateState={...(actor.privateState||{}),stolenRoleSkillUsed:true};}
    addPrivate("seer_result",{...result,alignmentName:result.alignment==="wolf"?"夜枭":"好人"});
    actions.push({type:action,playerId:actor.id,targetPlayerId:target.id,createdAt:new Date().toISOString()});
    events.push({audience:"host",event_type:"player_action_submitted",payload:{playerId:actor.id,playerName:actor.name,seat:actor.seat,role:actor.role,action,skillSource:nativeRole?"native":stolenRoleSkill==="seer"?"移花接木":"万镜复制",targetSeat:target.seat,targetName:target.name}});
   }
  }else if(action==="witch_save"){
   if(used.save&&!usingStolenPotion)return out({error:"witch_save_already_used"},409);
    if(actions.some((a:any)=>a.playerId===actor.id&&(a.type==="witch_save"||a.type==="witch_poison")))return out({error:"witch_action_already_used_this_night"},409);
   const wolfVoteType=(e.wolfVoteFinalType||(e.wolfRunoff?"wolf_runoff_vote":"wolf_vote"));
   const wolfVotes=actions.filter((a:any)=>a.type===wolfVoteType&&players.some((p:any)=>p.id===a.playerId&&alive(p)&&isWolfFactionMember(p)));
   const counts:Record<string,number>={};for(const v of wolfVotes)if(players.some((p:any)=>p.id===v.targetPlayerId&&alive(p)))counts[v.targetPlayerId]=(counts[v.targetPlayerId]||0)+1;
   const vals=Object.values(counts),max=vals.length?Math.max(...vals):0,leaders=Object.keys(counts).filter(k=>counts[k]===max);
   const wolfTarget=!max||leaders.length!==1?null:players.find((p:any)=>p.id===leaders[0]&&alive(p));
   if(!wolfTarget)return out({error:"no_unique_wolf_target"},409);
   const saveTarget=usingStolenPotion?players.find((p:any)=>alive(p)&&Number(p.seat)===Number(b.targetSeat)):wolfTarget;
   if(!saveTarget||saveTarget.id!==wolfTarget.id)return out({error:"解药只能选择今晚被夜枭袭击的玩家"},409);
   if(saveTarget.id===actor.id&&(e.rules||{}).witchSelfSave!==true)return out({error:"witch_self_save_disabled"},403);
   if(usingStolenPotion){
    privateState.stolenPotion={...stolenPotion,used:true,usedAt:new Date().toISOString()};
    actor.stolenPotion=privateState.stolenPotion;
   }else{
    used.save=true;
    privateState.used=used;actor.used={...(actor.used||{}),save:true};
   }
   actions.push({type:action,playerId:actor.id,targetPlayerId:saveTarget.id,createdAt:new Date().toISOString()});
   addPrivate("witch_action_ack",{action,used,success:true,targetSeat:saveTarget.seat});
   events.push({audience:"host",event_type:"player_action_submitted",payload:{seat:actor.seat,role:actor.role,action,skillSource:usingStolenPotion?(copiedRole==="witch"?"万镜复制":"移花接木"):nativeRole?"native":stolenRoleSkill==="witch"?"移花接木":"万镜复制",targetSeat:saveTarget.seat,targetName:saveTarget.name}});
  }else if(action==="witch_poison"){
   if(used.poison&&!usingStolenPotion)return out({error:"witch_poison_already_used"},409);
   if(actions.some((a:any)=>a.playerId===actor.id&&(a.type==="witch_save"||a.type==="witch_poison")))return out({error:"witch_action_already_used_this_night"},409);
   if(!target||target.id===actor.id||flameTargetBlocked(e,target))return out({error:"invalid_target"},400);
   if(currentWolfTargetId&&target.id===currentWolfTargetId)return out({error:"target_already_attacked_by_wolves",message:"该玩家今晚已被夜枭袭击，不能再选择为毒药目标。"},409);
   if(usingStolenPotion){
    privateState.stolenPotion={...stolenPotion,used:true,usedAt:new Date().toISOString()};
    actor.stolenPotion=privateState.stolenPotion;
   }else{
    used.poison=true;
    privateState.used=used;actor.used={...(actor.used||{}),poison:true};
   }
   actions.push({type:action,playerId:actor.id,targetPlayerId:target.id,createdAt:new Date().toISOString()});
   addPrivate("witch_action_ack",{action,used,success:true,targetSeat:target.seat});
   events.push({audience:"host",event_type:"player_action_submitted",payload:{seat:actor.seat,role:actor.role,action,skillSource:usingStolenPotion?(copiedRole==="witch"?"万镜复制":"移花接木"):nativeRole?"native":stolenRoleSkill==="witch"?"移花接木":"万镜复制",targetSeat:target.seat,targetName:target.name}});
  }else return out({error:"unsupported_action"},400);
  e.actions=actions;
  const hs={...(r.host_state||{}),activeRole:e.activeRole||null,nightActionCounts:Object.fromEntries((e.nightQueue||[]).map((role:string)=>[role,role==="hunter_scent"?actions.filter((a:any)=>["hunter_scent_shot","hunter_scent_pass"].includes(a.type)).length:actions.filter((a:any)=>a.type.startsWith(role==="wolf"?"wolf":role==="seer"?"seer":"witch")).length]))};
  const publicState=r.public_state||{};
  const {data:v,error:ce}=await db.rpc("ww_commit_game_state",{p_room_id:r.id,p_expected_version:r.version,p_engine_state:e,p_public_state:publicState,p_host_state:hs,p_status:r.status,p_phase:r.phase,p_player_updates:[{player_id:actor.id,private_state:privateState}],p_events:events});
  if(ce){if(ce.code==="40001")return out({error:"state_conflict_retry"},409);throw ce;}
  return out({ok:true,submitted:true,action,version:v});
 }catch(err){console.error("acho-werewolf-player",err);return out({error:"internal_error"},500);}
});
function actionRole(action:string){return ({wolf_vote:"wolf",seer_check:"seer",witch_save:"witch",witch_poison:"witch",witch_steal_potion:"witch",witch_select_stolen_potion:"witch",witch_pass:"witch"} as Record<string,string>)[action]||"";}
