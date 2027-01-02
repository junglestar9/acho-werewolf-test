import { blockedFlameSeats,ownFlameGrace } from "./flame-grace.js";
import { createClient } from "npm:@supabase/supabase-js@2";
import { isWolfFactionMember, getFactionAlignment } from "./faction-runtime.js";
import { isPlayerOnline, PLAYER_ONLINE_GRACE_MS } from "./screen-online-status.js";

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
const NAMES:Record<string,string>={villager:"平民",wolf:"夜枭",witch:"掌药者",hunter:"游侠",seer:"言灵师"};
const pub=(p:any)=>({id:p.id,seat:p.seat,name:p.display_name,alive:p.is_alive!==false,online:p.is_online,avatar:p.avatar||null,customAvatar:null});
async function authenticateHostSession(roomId:string,credential:string,legacyHash:string){
 const suppliedHash=await hash(credential);
 const {data:session,error}=await db.from("ww_host_sessions").select("id,slot,last_seen_at").eq("room_id",roomId).eq("session_token_hash",suppliedHash).is("released_at",null).maybeSingle();
 if(error)throw error;
 if(session){
  // Host state is polled frequently; throttle the activity timestamp write to once per 10 seconds.
  const lastSeenMs=session.last_seen_at?new Date(session.last_seen_at).getTime():0;
  if(lastSeenMs&&Date.now()-lastSeenMs<10000)return {sessionId:session.id,slot:Number(session.slot),legacy:false};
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
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return out({error:"method_not_allowed"},405);
 try{
  const b=await req.json(),code=String(b.roomCode||"").trim(),mode=String(b.mode||"");
  if(!/^[A-Z0-9]{4,12}$/.test(code)||!["host","player","screen"].includes(mode))return out({error:"invalid_input"},400);
  const {data:r,error:re}=await db.from("ww_rooms").select("id,room_code,expires_at,status,phase,version,public_state,host_state,engine_state,host_token_hash,host_topic,screen_topic,created_at").eq("room_code",code.toUpperCase()).is("deleted_at",null).maybeSingle();
  if(re)throw re;if(!r||new Date(r.expires_at).getTime()<=Date.now())return out({error:"room_not_found_or_expired"},404);
  const publicState={...(r.public_state||{roomCode:code,status:r.status,phase:r.phase,players:[]}),timingSettings:timingSnapshot(r.engine_state)};
  if(mode==="screen"){
   const topic=String(b.screenTopic||"");if(!topic||!eq(topic,r.screen_topic))return out({error:"invalid_screen_token"},403);
   const hs=r.host_state||{},gamePhase=String(r.engine_state?.phase||r.phase||""),dayStage=String(r.engine_state?.dayFlow?.stage||""),nightEngine=r.engine_state||{},nightQueue=Array.isArray(nightEngine.nightQueue)?nightEngine.nightQueue:[],nightStep=Number(nightEngine.nightStep??-1),nightRole=String(nightEngine.pendingRole||nightEngine.activeRole||""),nightRoleIndex=nightQueue.indexOf(nightRole),nightRoleActionSeconds=timingSeconds(nightEngine,nightRoleTimingKey(nightRole)),nightFutureSeconds=nightRoleIndex>=0?nightQueue.slice(nightRoleIndex+1).reduce((sum:number,role:string)=>sum+3+timingSeconds(nightEngine,nightRoleTimingKey(role)),0):0,nightRoleDeadline=nightEngine.pendingRole===nightRole?Number(nightEngine.roleIntroDeadline||0)+nightRoleActionSeconds*1000+nightFutureSeconds*1000:nightEngine.activeRole===nightRole?Number((nightRole==="wolf"?(nightEngine.wolfRunoffDeadline||nightEngine.wolfTurnDeadline):nightEngine.roleTurnDeadline)||0)+nightFutureSeconds*1000:0,nightTotalDeadline=gamePhase==="night"&&!nightEngine.nightComplete&&nightRoleIndex>=0&&nightRoleDeadline>0?nightRoleDeadline:null,manualMode=hs.screenControlMode==="manual",autoScene=r.status==="ended"?"victory":r.status!=="in_game"?"lobby":gamePhase==="night"?"night":["voting","runoff"].includes(gamePhase)||dayStage==="voting"?"voting":gamePhase==="hunter"?"elimination":gamePhase==="day"&&dayStage==="speech"?"speech":gamePhase==="day"&&dayStage==="discussion"?"discussion":gamePhase==="day"?"day":"lobby",scene=r.status==="ended"?"victory":manualMode?String(hs.manualScreenScene||hs.screenScene||"lobby"):autoScene,autoTitle:Record<string,string>={lobby:"月夜大厅",night:"天黑请闭眼",day:"天亮了",speech:"玩家发言",discussion:"自由讨论",voting:"投票进行中",results:"投票结果",elimination:"玩家出局",victory:"本局胜利",blank:""},autoMessage=scene==="day"?(hs.daySpeakerMessage||"天亮了，请存活玩家开始发言"):scene==="speech"?(hs.daySpeakerMessage||"请当前玩家开始发言"):scene==="discussion"?"自由讨论进行中":scene==="night"?"夜晚行动中，请所有玩家闭眼":scene==="voting"?"请玩家进行投票":scene==="elimination"?"玩家出局":scene==="victory"?(r.engine_state?.winReason||((r.engine_state?.winner||"光明阵营")+"获胜！")):"",state:any={roomCode:code,timingSettings:timingSnapshot(nightEngine),screenScene:scene,screenTitle:gamePhase==="opening"?"开局操作":r.status==="ended"?"本局胜利":manualMode?(hs.screenTitle??autoTitle[scene]??""):(autoTitle[scene]??""),screenMessage:r.status==="ended"?(r.engine_state?.winReason||((r.engine_state?.winner||"光明阵营")+"获胜！")):manualMode?String(hs.screenMessage||""):autoMessage,status:r.status,phase:gamePhase,paused:!!r.engine_state?.paused,openingOperationsDeadline:gamePhase==="opening"?(r.engine_state?.openingOperationsDeadline||null):null,countdownDeadline:gamePhase==="opening"?(r.engine_state?.openingOperationsDeadline||null):gamePhase==="night"?(nightTotalDeadline):gamePhase==="hunter"?(r.engine_state?.hunterIntroDeadline||r.engine_state?.hunterTurnDeadline||null):(r.engine_state?.dayFlow?.deadline||null),round:r.engine_state?.round||0,winner:r.engine_state?.winner||null,winReason:r.engine_state?.winReason||null,screenControlMode:manualMode?"manual":"auto",activeScreenPresetId:typeof hs.activeScreenPresetId==="string"?hs.activeScreenPresetId:"",screenLayout:["cards","circle","sides"].includes(hs.screenLayout)?hs.screenLayout:"cards",screenBackgroundMode:hs.screenBackgroundMode==="daynight"?"daynight":"unified",screenAnimationNonce:Number(hs.screenAnimationNonce||0),dayFlow:r.engine_state?.dayFlow?{stage:String(r.engine_state.dayFlow.stage||""),currentSeat:Number(r.engine_state.dayFlow.currentSeat||0)||null,deadline:Number(r.engine_state.dayFlow.deadline||0),speakerSeats:Array.isArray(r.engine_state.dayFlow.speakerSeats)?r.engine_state.dayFlow.speakerSeats.map((n:number)=>Number(n)).filter((n:number)=>Number.isInteger(n)&&n>0):[]}:null};
   const {data:ps,error:pe}=await db.from("ww_players").select(scene==="victory"?"id,seat,display_name,is_alive,is_online,role,avatar:private_state->>avatar,customAvatar:private_state->>customAvatar,updated_at":"id,seat,display_name,is_alive,is_online,avatar:private_state->>avatar,customAvatar:private_state->>customAvatar,updated_at").eq("room_id",r.id).order("seat");
   if(pe)throw pe;
   // Use the committed engine player state as the source of truth for elimination display.
   const enginePlayers=Array.isArray(r.engine_state?.players)?r.engine_state.players:[];
   const enginePlayersById=new Map(enginePlayers.map((p:any)=>[p.id,p]));
   const publicPlayers=(ps||[]).map((p:any)=>{const ep=enginePlayersById.get(p.id);return {...pub(p),...(scene==="victory"?{role:p.role||null}:{}),online:isPlayerOnline(p),alive:ep?ep.alive!==false:p.is_alive!==false};});
   if(["lobby","night","day","speech","discussion","voting","results","elimination","victory"].includes(scene))state.players=publicPlayers;
   if(["day","results","elimination"].includes(scene))state.events=scene==="elimination"?[(hs.daySpeakerMessage||"请存活玩家开始发言")]:scene==="day"?(hs.daySpeakerMessage?[hs.daySpeakerMessage]:["请存活玩家开始发言"]):(r.engine_state?.publicEvents||[]).slice(-5);
   if(scene==="voting"||scene==="results"){
    const kind=r.phase==="runoff"?"runoff_vote":"vote",acts=r.engine_state?.actions||[];
    const submittedVoters=new Set<any>();for(const a of acts){if(a.kind===kind)submittedVoters.add(a.playerId);}let aliveTotal=0;for(const p of publicPlayers){if(p.alive)aliveTotal++;}
    state.voteProgress={active:["voting","runoff"].includes(r.phase),submitted:submittedVoters.size,total:aliveTotal};
   }
   const latestDayVote=Array.isArray(r.engine_state?.dayVoteHistory)?r.engine_state.dayVoteHistory[r.engine_state.dayVoteHistory.length-1]:null;
   const dayVoteResolved=scene==="day"&&r.phase==="day"&&Number(latestDayVote?.round)===Number(r.engine_state?.round||1)&&Array.isArray(r.engine_state?.lastVoteResults)&&r.engine_state.lastVoteResults.length>0;
   if(r.engine_state?.rules?.revealVotes===true&&!["voting","runoff"].includes(r.phase)&&(scene==="results"||dayVoteResolved))state.voteReveal=r.engine_state?.lastVoteResults||[];
   if(scene==="victory"&&r.status==="ended"){
    state.winner=r.engine_state?.winner||"";
    state.players=(ps||[]).map((p:any)=>{const ep=enginePlayersById.get(p.id);return {...pub(p),role:p.role,roleName:NAMES[p.role],faction:getFactionAlignment(ep||{role:p.role})};});
   }
   const {data:screenVersion,error:screenVersionError}=await db.from("ww_rooms").select("version").eq("id",r.id).maybeSingle();
   if(screenVersionError)throw screenVersionError;
   if(!screenVersion||Number(screenVersion.version)!==Number(r.version))return out({error:"state_conflict_retry"},409);
   return out({ok:true,mode,version:r.version,serverNow:Date.now(),publicState:state});
  }
  if(mode==="host"){
   const token=String(b.hostToken||"");if(!token)return out({error:"missing_credentials"},400);
   const hostAuth=await authenticateHostSession(r.id,token,String(r.host_token_hash||""));if(!hostAuth)return out({error:"invalid_host_token"},403);
   const {data:hostPlayers,error:hpe}=await db.from("ww_players").select("id,seat,display_name,is_alive,is_online,role,avatar:private_state->>avatar,customAvatar:private_state->>customAvatar,isTestBot:private_state->isTestBot,awakeningSkillChoices:private_state->awakeningSkillChoices,effectCardChoices:private_state->effectCardChoices,updated_at").eq("room_id",r.id).order("seat");if(hpe)throw hpe;
   const onlineCutoff=new Date(Date.now()-PLAYER_ONLINE_GRACE_MS).toISOString();
   const stale=(hostPlayers||[]).filter((p:any)=>p.is_online===true&&p.updated_at&&p.updated_at<onlineCutoff);
   if(stale.length){const ids=stale.map((p:any)=>p.id);const {error:offlineError}=await db.from("ww_players").update({is_online:false}).in("id",ids).eq("room_id",r.id);if(offlineError)throw offlineError;for(const p of stale)p.is_online=false;}
   const syncedPublicState={...publicState,status:r.status,phase:r.engine_state?.phase||r.phase,round:r.engine_state?.round||publicState.round||0,players:(r.engine_state?.players||[]).map((p:any)=>({id:p.id,seat:p.seat,name:p.name,alive:p.alive!==false,online:p.online})) ,runoffCandidates:Array.isArray(r.engine_state?.runoffCandidates)?r.engine_state.runoffCandidates:[],dayFlow:r.engine_state?.dayFlow||null,winner:r.engine_state?.winner||null,winReason:r.engine_state?.winReason||null};const hostState={roleConfig:r.host_state?.roleConfig||{},rules:r.host_state?.rules||{},manualRoleMode:r.host_state?.manualRoleMode===true,manualAssignments:r.host_state?.manualAssignments||{},screenControlMode:r.host_state?.screenControlMode==="manual"?"manual":"auto",activeScreenPresetId:typeof r.host_state?.activeScreenPresetId==="string"?r.host_state.activeScreenPresetId:"",screenLayout:["cards","circle","sides"].includes(r.host_state?.screenLayout)?r.host_state.screenLayout:"cards",screenBackgroundMode:r.host_state?.screenBackgroundMode==="daynight"?"daynight":"unified",effectCardAssignments:r.engine_state?.effectCardAssignments||{},winner:r.engine_state?.winner||null,winReason:r.engine_state?.winReason||null,players:(hostPlayers||[]).map((p:any)=>({id:p.id,seat:p.seat,name:p.display_name,alive:p.is_alive!==false,is_online:p.is_online===true,isBot:p.isTestBot===true||p.isTestBot==="true",role:p.role||null,roleName:p.role?NAMES[p.role]||p.role:null,avatar:p.avatar||null,customAvatar:p.customAvatar||null,awakeningSkillChoices:p.awakeningSkillChoices||{},effectCardChoices:p.effectCardChoices||{}}))};let wolfChat:any[]=[];const canWolfChat=r.status==="in_game";
   const assignedCardIdSet=new Set<string>();for(const assigned of Object.values(r.engine_state?.effectCardAssignments||{})){if(Array.isArray(assigned)){for(const id of assigned)assignedCardIdSet.add(String(id));}else assignedCardIdSet.add(String(assigned));}const assignedCardIds=[...assignedCardIdSet];
   const [chatResult,hostSessionsResult,usageRecordsResult,assignedCardsResult,hostVersionResult]=await Promise.all([
    canWolfChat?(()=>{let q:any=db.from("ww_wolf_chat").select("id,player_id,seat,sender_name,sender_type,message,created_at").eq("room_id",r.id);const cursor=b.wolfChatCursor;if(cursor?.createdAt&&cursor?.id){const stamp=String(cursor.createdAt).replace(/,/g,"");q=q.or(`created_at.gt.${stamp},and(created_at.eq.${stamp},id.gt.${String(cursor.id).replace(/,/g,"")})`).order("created_at",{ascending:true}).order("id",{ascending:true}).limit(50)}else{q=q.order("created_at",{ascending:false}).order("id",{ascending:false}).limit(50)}return q})():Promise.resolve({data:[],error:null}),
    db.from("ww_host_sessions").select("slot,last_seen_at").eq("room_id",r.id).is("released_at",null).gt("last_seen_at",new Date(Date.now()-5*60*1000).toISOString()).order("slot"),
    (()=>{let q:any=db.from("ww_events").select("id,event_type,payload,created_at").eq("room_id",r.id).eq("audience","host").or("event_type.like.awakening_%,event_type.like.effect_card_%,event_type.eq.player_action_submitted,event_type.eq.conflict_rule_applied").not("event_type","in","(awakening_skill_assignments_updated,awakening_split_card_assignments_updated,effect_card_assignments_updated)");const gameStartMs=Number(r.engine_state?.gameStartedAt||0);if(gameStartMs>0)q=q.gte("created_at",new Date(gameStartMs).toISOString());const cursor=b.usageRecordsCursor;if(cursor?.createdAt&&cursor?.id){const stamp=String(cursor.createdAt).replace(/,/g,"");q=q.or(`created_at.gt.${stamp},and(created_at.eq.${stamp},id.gt.${String(cursor.id).replace(/,/g,"")})`).order("created_at",{ascending:true}).order("id",{ascending:true}).limit(200)}else{q=q.order("created_at",{ascending:false}).order("id",{ascending:false}).limit(200)}return q})(),
    assignedCardIds.length?db.from("acho_effect_cards").select("id,name,card_code").in("id",assignedCardIds):Promise.resolve({data:[],error:null}),
    db.from("ww_rooms").select("version").eq("id",r.id).maybeSingle()
   ]);
   if(chatResult.error)throw chatResult.error;
   if(hostSessionsResult.error)throw hostSessionsResult.error;
   if(usageRecordsResult.error)throw usageRecordsResult.error;
   if(assignedCardsResult.error)throw assignedCardsResult.error;
   if(hostVersionResult.error)throw hostVersionResult.error;
   const hostEnginePlayersById=new Map((r.engine_state?.players||[]).map((p:any)=>[String(p.id),p]));
   wolfChat=(chatResult.data||[]).map((m:any)=>{const sender=hostEnginePlayersById.get(String(m.player_id));const rebelled=sender?.rebelled===true||sender?.privateState?.rebelled===true||sender?.private_state?.rebelled===true||sender?.factionAlias==="反水者"||sender?.privateState?.factionAlias==="反水者"||sender?.private_state?.factionAlias==="反水者"||m.sender_type==="wolf_rebel";if(rebelled)return {...m,seat:0,sender_name:"反水者",sender_type:"wolf_rebel"};return m;});if(!b.wolfChatCursor)wolfChat.reverse();
   const hostSessions=hostSessionsResult.data||[];
   hostState.usageRecords=usageRecordsResult.data||[];if(!b.usageRecordsCursor)hostState.usageRecords.reverse();
   hostState.effectCardAssignmentDetails={};for(const card of assignedCardsResult.data||[])hostState.effectCardAssignmentDetails[String(card.id)]={name:card.name,cardCode:card.card_code};
   const hostVersion=hostVersionResult.data;
   if(!hostVersion||Number(hostVersion.version)!==Number(r.version))return out({error:"state_conflict_retry"},409);
   const historyKeys=["nightHistory","dayVoteHistory","hunterHistory"];const fullEngineState=r.engine_state||{};const historyGameId=String(fullEngineState.gameStartedAt||"");const historyCursor=b.historyCursor||null;let historyDelta=false;const engineStateOut={...fullEngineState};if(historyCursor&&historyCursor.gameStartedAt===historyGameId&&historyKeys.every(k=>Number.isInteger(Number(historyCursor.counts?.[k]))&&Number(historyCursor.counts[k])>=0&&Number(historyCursor.counts[k])<=((Array.isArray(fullEngineState[k])?fullEngineState[k]:[]).length))){historyDelta=true;for(const k of historyKeys){const rows=Array.isArray(fullEngineState[k])?fullEngineState[k]:[];engineStateOut[k]=rows.slice(Number(historyCursor.counts[k]));}}return out({ok:true,mode,version:r.version,serverNow:Date.now(),publicState:syncedPublicState,hostState,engineState:engineStateOut,historyGameId,historyDelta,hostTopic:r.host_topic,screenTopic:r.screen_topic,canWolfChat,wolfChat,hostSlot:hostAuth.slot,hostSessions:(hostSessions||[]).map(v=>({slot:Number(v.slot),lastSeenAt:v.last_seen_at}))});
  }
  const token=String(b.playerToken||"");if(!token)return out({error:"missing_credentials"},400);
  const th=await hash(token);const {data:me,error:pe}=await db.from("ww_players").select("id,seat,display_name,role,is_alive,is_online,private_state,updated_at").eq("room_id",r.id).eq("token_hash",th).maybeSingle();
  if(pe)throw pe;
  if(!me)return out({error:"invalid_player_token"},403);
  const playerIndex=new Map((r.engine_state?.players||[]).map((p:any)=>[String(p.id),p]));
  const preRole=me.role||null,preStored=me.private_state||{},preEnginePlayer=playerIndex.get(String(me.id))||{},preEnginePrivate=preEnginePlayer.privateState||{},preAwakening=preStored.awakeningSkillChoices||preEnginePrivate.awakeningSkillChoices||{},preMirror=preAwakening["AW-001"]||{},preCopiedRole=preMirror.enabled===true?String(preStored.copiedRole||preMirror.copiedRole||preEnginePrivate.copiedRole||preEnginePlayer.copiedRole||""):"";
  const needsRoomPlayerDetails=(Number(r.engine_state?.round||1)===1&&(preRole==="seer"||preRole==="witch"))||(r.status==="in_game"&&r.phase==="night"&&r.engine_state?.activeRole==="witch"&&!r.engine_state?.paused&&me.is_alive!==false&&preCopiedRole==="witch");
  const compactPlayerRoster=b.compactPlayerRoster===true;
  const playerAuxSelect=needsRoomPlayerDetails?(compactPlayerRoster?"id,effectCardChoices:private_state->effectCardChoices,used:private_state->used":"id,avatar:private_state->>avatar,customAvatar:private_state->>customAvatar,effectCardChoices:private_state->effectCardChoices,used:private_state->used"):"id,avatar:private_state->>avatar,customAvatar:private_state->>customAvatar";
  const {data:dbps,error:playersError}=(!compactPlayerRoster||needsRoomPlayerDetails)?await db.from("ww_players").select(playerAuxSelect).eq("room_id",r.id):{data:[],error:null};
  if(playersError)throw playersError;
  // Player state polling doubles as a heartbeat. Refresh at most once every 60 seconds.
  if(!me.updated_at||Date.now()-new Date(me.updated_at).getTime()>60000||me.is_online!==true){
   const {data:heartbeatPlayer,error:heartbeatError}=await db.from("ww_players").update({is_online:true,updated_at:new Date().toISOString()}).eq("id",me.id).eq("room_id",r.id).eq("token_hash",th).select("id").maybeSingle();
   if(heartbeatError)throw heartbeatError;
   if(!heartbeatPlayer)return out({error:"invalid_player_token"},403);
  }
  const e=r.engine_state||{},acts=Array.isArray(e.actions)?e.actions:[];
  const role=me.role||null,storedPrivateState=me.private_state||{},myActions=acts.filter((a:any)=>a.playerId===me.id);
  const enginePlayer=preEnginePlayer;
  const targetPlayersById=playerIndex;for(const p of publicState.players||[]){if(!targetPlayersById.has(String(p.id)))targetPlayersById.set(String(p.id),p);}
  const enginePrivateState=enginePlayer.privateState||{};
  const identityRole=String(storedPrivateState.originalRole||enginePrivateState.originalRole||enginePlayer.originalRole||role||"");
  const awakeningBaseRole=String(storedPrivateState.awakeningBaseRole||enginePrivateState.awakeningBaseRole||enginePlayer.awakeningBaseRole||identityRole||role||"");
  const awakeningChoices=storedPrivateState.awakeningSkillChoices||enginePrivateState.awakeningSkillChoices||{};
  const mirrorChoice=awakeningChoices["AW-001"]||{};
  const copiedRole=mirrorChoice.enabled===true?String(storedPrivateState.copiedRole||mirrorChoice.copiedRole||enginePrivateState.copiedRole||enginePlayer.copiedRole||""):"";
  const stolenAction=myActions.find((a:any)=>a.type==="witch_steal_potion")||null;
  const stolenPotion=storedPrivateState.stolenPotion||enginePrivateState.stolenPotion||enginePlayer.stolenPotion||(stolenAction?{type:stolenAction.potionType,used:myActions.some((a:any)=>(a.type==="witch_save"||a.type==="witch_poison")&&new Date(a.createdAt||0).getTime()>=new Date(stolenAction.createdAt||0).getTime()),stolenAt:stolenAction.createdAt||null}:null);
  const stolenActive=!!stolenPotion&&stolenPotion.used!==true;
  const stolenRole=stolenActive?"witch":null;
  const used={save:false,poison:false,...(storedPrivateState.used||{})};
  const activeSilenceRecords=[...(Array.isArray(e.awakeningSilences)?e.awakeningSilences:[]),...(e.awakeningSilence?.enabled?[e.awakeningSilence]:[])];
  const nativeProfessionSkillDisabled=r.status==="in_game"&&e.openingOperationsCompleted===true&&role===awakeningBaseRole&&activeSilenceRecords.some((item:any)=>item?.enabled&&String(item.targetPlayerId)===String(me.id));
  const factionPlayer=enginePlayer.id!==undefined?enginePlayer:{id:me.id,role,faction:storedPrivateState.faction};
  factionPlayer.faction=factionPlayer.faction||storedPrivateState.faction||(role==="wolf"?"wolf":role?"good":null);
  const meIsWolf=isWolfFactionMember(factionPlayer);
  const myNightActions=myActions.map((a:any)=>a.type),hasWitchPotionAction=myNightActions.some((t:string)=>t==="witch_save"||t==="witch_poison"),hasWitchPassAction=myNightActions.includes("witch_pass");
  // Recover a seer result from the private engine action if the player row private_state was not persisted.
  const hasSeerSkill=role==="seer"||copiedRole==="seer"||storedPrivateState.stolenRoleSkill==="seer"||enginePrivateState.stolenRoleSkill==="seer";
  let seerAction:any=null;const mySeerActions:any[]=[];
  if(hasSeerSkill){for(const a of myActions){if(a.type==="seer_check"){if(!seerAction)seerAction=a;mySeerActions.push(a);}}}
  const seerTarget=seerAction?targetPlayersById.get(String(seerAction.targetPlayerId)):null;
  const seerHistory:any[]=[];
  if(hasSeerSkill){
   const appendSeerHistory=(a:any)=>{const target=targetPlayersById.get(String(a.targetPlayerId));if(target){const targetRole=String(target.role||target.originalRole||"");seerHistory.push({targetPlayerId:target.id,seat:target.seat,name:target.name||target.display_name||"玩家",role:targetRole||null,roleName:targetRole?(NAMES[targetRole]||targetRole):"职业资料不可用",alignment:getFactionAlignment(target),checkedAt:a.createdAt||null});}};
   for(const a of (Array.isArray(e.seerHistory)?e.seerHistory:[])){if(String(a.playerId)===String(me.id))appendSeerHistory(a);}
   for(const a of mySeerActions)appendSeerHistory(a);
  }
  const seerResult=seerHistory.length?seerHistory[seerHistory.length-1]:((role==="seer"||copiedRole==="seer"||storedPrivateState.stolenRoleSkill==="seer"||enginePrivateState.stolenRoleSkill==="seer")?storedPrivateState.privateResult||null:null);
  const {awakeningSplitCardId:_hiddenEngineSplitCardId,...safeEnginePrivateState}=enginePrivateState;
  const {awakeningSplitCardId:_hiddenStoredSplitCardId,...safeStoredPrivateState}=storedPrivateState;
  const safeEndedStoredPrivateState=r.status==="ended"?{...safeStoredPrivateState,effectCards:(Array.isArray(safeStoredPrivateState.effectCards)?safeStoredPrivateState.effectCards:[]).filter((c:any)=>c.transientUntilGameEnd!==true)}:safeStoredPrivateState;
  const mergedPrivateState={...safeEnginePrivateState,...safeEndedStoredPrivateState,stolenPotion};
  const privateState=(role==="seer"||copiedRole==="seer"||storedPrivateState.stolenRoleSkill==="seer"||enginePrivateState.stolenRoleSkill==="seer")&&seerResult?{...mergedPrivateState,privateResult:seerResult}:mergedPrivateState;
  let awakeningSplitCard:any=null;
  const slashChoice=awakeningChoices["AW-003"]||{};
  const splitCardId=String(storedPrivateState.awakeningSplitCardId||enginePrivateState.awakeningSplitCardId||enginePlayer.awakeningSplitCardId||"");
  if(slashChoice.enabled===true&&slashChoice.decision!=="skip"&&splitCardId){
   const {data:splitCard,error:splitCardError}=await db.from("acho_effect_cards").select("id,card_code,name,image_url,effect_text,usage_condition,usage_limit,enabled").eq("id",splitCardId).eq("enabled",true).maybeSingle();
   if(splitCardError)throw splitCardError;
   if(splitCard)awakeningSplitCard={id:splitCard.id,cardCode:splitCard.card_code,name:splitCard.name,imageUrl:splitCard.image_url||null,effectText:splitCard.effect_text||"",usageCondition:splitCard.usage_condition||"",usageLimit:Number(splitCard.usage_limit||1)};
  }
  const witchHistory:any[]=[];
  if(role==="witch"||copiedRole==="witch"||storedPrivateState.stolenRoleSkill==="witch"||enginePrivateState.stolenRoleSkill==="witch"){
   const appendWitchHistory=(a:any)=>{const target=targetPlayersById.get(String(a.targetPlayerId));if(target)witchHistory.push({action:a.type,seat:target.seat,name:target.name||target.display_name||"玩家",checkedAt:a.createdAt||null});};
   for(const a of (Array.isArray(e.witchHistory)?e.witchHistory:[])){if(String(a.playerId)===String(me.id))appendWitchHistory(a);}
   for(const a of myActions){if(a.type==="witch_save"||a.type==="witch_poison")appendWitchHistory(a);}
  }
  const stolenRoleSkill=storedPrivateState.stolenRoleSkill||enginePrivateState.stolenRoleSkill||enginePlayer.stolenRoleSkill||null;
  const firstNight=Number(e.round||1)===1;
  let stolenFromMe=false;for(const row of (dbps||[])){for(const choice of Object.values(row.effectCardChoices||{})){const c:any=choice;if(c?.yihuaResolved===true&&String(c.targetPlayerId)===String(me.id)){stolenFromMe=true;break;}}if(stolenFromMe)break;}
  const nativeFirstNightBlocked=firstNight&&stolenFromMe&&(role==="seer"||role==="witch");
  const stolenRoleSkillUsed=storedPrivateState.stolenRoleSkillUsed===true||enginePrivateState.stolenRoleSkillUsed===true;
  const myVoteKind=r.phase==="runoff"?"runoff_vote":"vote";
  let myVoteAction:any=null;for(let i=myActions.length-1;i>=0;i--){if(myActions[i].kind===myVoteKind){myVoteAction=myActions[i];break;}}
  const myVote=!!myVoteAction;
  const myVoteTargetSeat=myVoteAction&&!myVoteAction.abstain?Number(myVoteAction.target):null;
  const activeTurn=!e.paused&&r.status==="in_game"&&r.phase==="night"&&((e.activeRole===role&&(role!=="wolf"||meIsWolf))||(copiedRole&&e.activeRole===copiedRole)||(stolenRoleSkill&&e.activeRole===stolenRoleSkill)||(meIsWolf&&e.activeRole==="wolf"))&&me.is_alive!==false;
  const livingWolfFaction=(e.players||[]).filter((p:any)=>p.alive!==false&&isWolfFactionMember(p));
  const canWolfVote=activeTurn&&meIsWolf&&e.activeRole==="wolf"&&(factionPlayer.factionAlias!=="反水者"||livingWolfFaction.length===1);
  const wolfTeamVotes:any[]=[];
  if(meIsWolf&&me.is_alive!==false&&r.status==="in_game"&&r.phase==="night"){
   const latestVotesByWolf=new Map<any,{first:any;second:any}>();
   for(const a of acts){if(a.type!=="wolf_vote"&&a.type!=="wolf_runoff_vote")continue;const entry=latestVotesByWolf.get(a.playerId)||{first:null,second:null};if(a.type==="wolf_vote")entry.first=a;else entry.second=a;latestVotesByWolf.set(a.playerId,entry);}
   for(const w of (e.players||[])){if(!isWolfFactionMember(w))continue;const own=latestVotesByWolf.get(w.id)||{first:null,second:null},first=own.first,second=own.second,latest=second||first,target=latest?playerIndex.get(String(latest.targetPlayerId)):null,firstTarget=first?playerIndex.get(String(first.targetPlayerId)):null,secondTarget=second?playerIndex.get(String(second.targetPlayerId)):null;wolfTeamVotes.push({seat:w.factionAlias==="反水者"?0:w.seat,name:w.factionAlias||w.name,targetSeat:target?.seat||null,targetName:target?.name||null,firstTargetSeat:firstTarget?.seat||null,firstTargetName:firstTarget?.name||null,secondTargetSeat:secondTarget?.seat||null,secondTargetName:secondTarget?.name||null});}
  }
  const scentSeerAssigned=(storedPrivateState.awakeningSkills||[]).some((x:any)=>String(x.code||x.skill_code||"").toUpperCase()==="AW-002")&&storedPrivateState.awakeningSkillChoices?.["AW-002"]?.enabled===true&&role==="seer"&&awakeningBaseRole==="seer"&&!meIsWolf;
  const scentSeerChecksThisNight=acts.filter((a:any)=>a.type==="seer_check"&&String(a.playerId)===String(me.id)&&Number(new Date(a.createdAt||0).getTime())>=Number(e.roleTurnDeadline||0)-timingMs(e,"seer")).length;
  const canSeerCheck=activeTurn&&((role==="seer"&&(!nativeProfessionSkillDisabled||scentSeerAssigned)&&!nativeFirstNightBlocked)||(copiedRole==="seer"&&storedPrivateState.copiedSkillUsed!==true)||(stolenRoleSkill==="seer"&&!stolenRoleSkillUsed))&&e.activeRole==="seer"&&(scentSeerAssigned?scentSeerChecksThisNight===0:!myNightActions.includes("seer_check"));
  const witchPotionUsedThisNight=hasWitchPotionAction;
  const witchStealUsedThisNight=myNightActions.includes("witch_steal_potion");
  const sourcePotionState=(dbps||[]).find((p:any)=>p.id===mirrorChoice.targetPlayerId)?.used||{};
  const sourceUsed={save:false,poison:false,...(sourcePotionState||{})};
  const canWitchSteal=activeTurn&&copiedRole==="witch"&&!storedPrivateState.stolenPotion&&!witchStealUsedThisNight&&!witchPotionUsedThisNight&&["save","poison"].some((t:string)=>!sourceUsed[t]);
  const canChooseStolenPotion=activeTurn&&(stolenRoleSkill==="witch"||copiedRole==="witch")&&firstNight&&!storedPrivateState.stolenPotion?.type&&!hasWitchPotionAction&&!hasWitchPassAction;
  const scentWitchDisabled=role==="witch"&&awakeningBaseRole==="witch"&&awakeningChoices["AW-002"]?.enabled===true;
  const canWitchSave=activeTurn&&e.activeRole==="witch"&&!witchPotionUsedThisNight&&((role==="witch"&&!nativeProfessionSkillDisabled&&!scentWitchDisabled&&!nativeFirstNightBlocked&&!used.save)||(copiedRole==="witch"&&stolenActive&&stolenPotion?.type==="save")||(stolenRoleSkill==="witch"&&stolenActive&&stolenPotion?.type==="save"));
  const canWitchPoison=activeTurn&&e.activeRole==="witch"&&!witchPotionUsedThisNight&&((role==="witch"&&!nativeProfessionSkillDisabled&&!scentWitchDisabled&&!nativeFirstNightBlocked&&!used.poison)||(copiedRole==="witch"&&stolenActive&&stolenPotion?.type==="poison")||(stolenRoleSkill==="witch"&&stolenActive&&stolenPotion?.type==="poison"));
  const roleActionSkill=canSeerCheck?"seer":(canChooseStolenPotion||canWitchSave||canWitchPoison?"witch":null);
  let witchVictim:any=null;
  if((role==="witch"||copiedRole==="witch"||stolenRoleSkill==="witch")&&r.status==="in_game"&&r.phase==="night"){
   const voteType=e.wolfVoteFinalType||(e.wolfRunoff?"wolf_runoff_vote":"wolf_vote"),counts:Record<string,number>={};let max=0,leaderCount=0,leaderId="";
   for(const a of acts){
    if(a.type!==voteType)continue;
    const wolf=playerIndex.get(String(a.playerId)),target=playerIndex.get(String(a.targetPlayerId));
    if(!wolf?.alive||!isWolfFactionMember(wolf)||!target?.alive)continue;
    const targetId=String(a.targetPlayerId),count=(counts[targetId]||0)+1;counts[targetId]=count;
    if(count>max){max=count;leaderCount=1;leaderId=targetId;}else if(count===max){leaderCount++;}
   }
   if(max>0&&leaderCount===1){const victim=playerIndex.get(leaderId);if(victim?.alive)witchVictim={seat:victim.seat,name:victim.name};}
  }
  const canHunterShot=((role==="hunter"&&!nativeProfessionSkillDisabled)||copiedRole==="hunter"||stolenRoleSkill==="hunter")&&me.is_alive===false&&r.phase==="hunter"&&(e.pendingHunters||[])[0]===me.seat;
  const scentChoice=awakeningChoices["AW-002"]||{};
  const scentAction=myActions.find((a:any)=>a.type==="hunter_scent_shot"||a.type==="hunter_scent_pass")||null;
  const isHunterScentStage=r.status==="in_game"&&r.phase==="night"&&e.activeRole==="hunter_scent"&&role==="hunter"&&awakeningBaseRole==="hunter"&&!meIsWolf&&scentChoice.enabled===true;
  const canHunterScent=isHunterScentStage&&me.is_alive!==false&&!scentAction&&!!e.roleTurnDeadline;
  const ownAwakeningGuard=(Array.isArray(e.awakeningGuards)?e.awakeningGuards:[]).find((g:any)=>String(g.guardianPlayerId)===String(me.id))||null;
  const pendingOwnGuard=e.pendingAwakeningGuard&&String(e.pendingAwakeningGuard.guardianPlayerId)===String(me.id)?e.pendingAwakeningGuard:null;
  const awakeningGuardStatus=ownAwakeningGuard?{targetSeat:ownAwakeningGuard.targetSeat,targetName:ownAwakeningGuard.targetName||"玩家",status:pendingOwnGuard?"待主持裁定":ownAwakeningGuard.lastDecision==="success"?"守护成功":ownAwakeningGuard.lastDecision==="failure"?"守护失败":ownAwakeningGuard.triggered?"已触发":"守护生效中",decision:ownAwakeningGuard.lastDecision||null,triggered:ownAwakeningGuard.triggered===true}:null;
  const canLastWords=false;
  let wolfChat:any[]=[];const canWolfChat=r.status==="in_game"&&meIsWolf&&me.is_alive!==false;
  if(canWolfChat){let chatQuery:any=db.from("ww_wolf_chat").select("id,player_id,seat,sender_name,sender_type,message,created_at").eq("room_id",r.id);const chatCursor=b.wolfChatCursor;if(chatCursor?.createdAt&&chatCursor?.id){const stamp=String(chatCursor.createdAt);const id=String(chatCursor.id);if(!/^\d{4}-\d{2}-\d{2}T[\d:.+-]+Z?$/.test(stamp)||!/^[0-9a-f-]{16,64}$/i.test(id))return out({error:"invalid_chat_cursor"},400);chatQuery=chatQuery.or(`created_at.gt.${stamp},and(created_at.eq.${stamp},id.gt.${id})`).order("created_at",{ascending:true}).order("id",{ascending:true}).limit(50);}else{chatQuery=chatQuery.order("created_at",{ascending:true}).order("id",{ascending:true}).limit(100);}const {data:chat,error:chatError}=await chatQuery;if(chatError)throw chatError;const playerEnginePlayersById=playerIndex;wolfChat=(chat||[]).map((m:any)=>{const sender=playerEnginePlayersById.get(String(m.player_id));const rebelled=sender?.rebelled===true||sender?.privateState?.rebelled===true||sender?.factionAlias==="反水者"||sender?.privateState?.factionAlias==="反水者"||m.sender_type==="wolf_rebel";return rebelled?{...m,player_id:null,seat:0,sender_name:"反水者",sender_type:"wolf_rebel"}:m;});}
  let eliminationStatus="存活";
  if(me.is_alive===false){
   const seat=Number(me.seat);
   const votedOut=(e.dayVoteHistory||[]).some((h:any)=>(h.eliminated||[]).some((x:any)=>Number(x.seat)===seat)||Number(h.eliminatedSeat)===seat);
   const takenAway=(e.hunterHistory||[]).some((h:any)=>h.action==="shot"&&Number(h.targetSeat)===seat);
   let poisoned=false;for(const a of (e.witchHistory||[])){if((a.type==="witch_poison"||!a.type)&&(Number(a.targetSeat)===seat||a.targetPlayerId===me.id)){poisoned=true;break;}}if(!poisoned){for(const a of acts){if(a.type==="witch_poison"&&(Number(a.targetSeat)===seat||a.targetPlayerId===me.id)){poisoned=true;break;}}}
   let nightDeath:any=null;for(const h of (e.nightHistory||[])){for(const d of (h.deathResults||[])){if(Number(d.target?.seat??d.seat)===seat){nightDeath=d;break;}}if(nightDeath)break;}
   const nightReason=String(nightDeath?.reason||"");
   const wolfAttacked=!!nightDeath&&!poisoned&&!/狙击|猎人|游侠/.test(nightReason);
   eliminationStatus=poisoned?"被毒走":takenAway?"被带走":votedOut?"被票走":wolfAttacked?"被袭击":"被带走";
  }
  // Revalidate the player credential and room version after assembling the response.
  // This prevents a request that began before a concurrent host kick from returning stale player data.
  const [{data:currentPlayer,error:currentPlayerError},{data:currentRoom,error:currentRoomError}]=await Promise.all([
   db.from("ww_players").select("id").eq("id",me.id).eq("room_id",r.id).eq("token_hash",th).maybeSingle(),
   db.from("ww_rooms").select("version").eq("id",r.id).maybeSingle()
  ]);
  if(currentPlayerError)throw currentPlayerError;
  if(currentRoomError)throw currentRoomError;
  if(!currentPlayer)return out({error:"invalid_player_token"},403);
  if(!currentRoom||Number(currentRoom.version)!==Number(r.version))return out({error:"state_conflict_retry"},409);
let gameStartedAt=Number(e.gameStartedAt||0)>0?new Date(Number(e.gameStartedAt)).toISOString():null;if(!gameStartedAt){const {data:latestGameStart,error:latestGameStartError}=await db.from("ww_events").select("created_at").eq("room_id",r.id).eq("event_type","role_assigned").order("created_at",{ascending:false}).limit(1).maybeSingle();if(latestGameStartError)throw latestGameStartError;gameStartedAt=latestGameStart?.created_at||null;}let playerUsageRecords:any[]=[];if(r.status==="in_game"){const usageQuery=db.from("ww_events").select("id,event_type,payload,created_at").eq("room_id",r.id).eq("event_type","effect_card_used").filter("payload->>playerId","eq",String(me.id));if(gameStartedAt)usageQuery.gte("created_at",gameStartedAt);const usageCursor=b.playerUsageCursor;if(usageCursor?.gameStartedAt===gameStartedAt&&usageCursor?.createdAt&&usageCursor?.id){const stamp=String(usageCursor.createdAt),id=String(usageCursor.id);if(!/^\d{4}-\d{2}-\d{2}T[\d:.+-]+Z?$/.test(stamp)||!/^[0-9a-f-]{16,64}$/i.test(id))return out({error:"invalid_usage_cursor"},400);usageQuery.or(`created_at.gt.${stamp},and(created_at.eq.${stamp},id.gt.${id})`).order("created_at",{ascending:true}).order("id",{ascending:true}).limit(50);}else{usageQuery.order("created_at",{ascending:false}).order("id",{ascending:false}).limit(30);}const {data:playerUsageRecordsRaw,error:playerUsageRecordsError}=await usageQuery;if(playerUsageRecordsError)throw playerUsageRecordsError;playerUsageRecords=playerUsageRecordsRaw||[];}
 const engineHistorySeats=new Set<number>();for(const h of (e.nightHistory||[])){for(const d of (h.deathResults||[])){const seat=Number(d.target?.seat??d.seat);if(Number.isInteger(seat)&&seat>0)engineHistorySeats.add(seat);}}for(const h of (e.dayVoteHistory||[])){for(const d of (h.eliminated||[])){const seat=Number(d.seat);if(Number.isInteger(seat)&&seat>0)engineHistorySeats.add(seat);}const seat=Number(h.eliminatedSeat);if(Number.isInteger(seat)&&seat>0)engineHistorySeats.add(seat);}const needsLegacyTimeline=(e.players||[]).some((p:any)=>p.alive===false&&!Number(p.eliminatedRound||0)&&!engineHistorySeats.has(Number(p.seat)));let timeline:any[]=[];if(needsLegacyTimeline&&(r.status==="in_game"||r.status==="ended")&&Array.isArray(e.players)&&e.players.length){const eliminationTimelineQuery=db.from("ww_events").select("event_type,payload,created_at").eq("room_id",r.id).in("event_type",["player_eliminated","night_started"]);if(gameStartedAt)eliminationTimelineQuery.gte("created_at",gameStartedAt);const {data:eliminationTimeline,error:eliminationTimelineError}=await eliminationTimelineQuery.order("created_at",{ascending:true});if(eliminationTimelineError)throw eliminationTimelineError;timeline=eliminationTimeline||[];}
 const nextNightRounds:number[]=new Array(timeline.length);let nextNightRound=0;for(let i=timeline.length-1;i>=0;i--){nextNightRounds[i]=nextNightRound;if(timeline[i].event_type==="night_started")nextNightRound=Math.max(1,Number(timeline[i].payload?.round||1)-1);}const legacyEliminationRounds=new Map<string,number>();for(let i=0;i<timeline.length;i++){const ev=timeline[i];if(ev.event_type!=="player_eliminated")continue;const playerId=String(ev.payload?.playerId||"");const seat=Number(ev.payload?.seat||0);if(!playerId&&!seat)continue;const inferred=Number(ev.payload?.round||0)||(nextNightRounds[i]||Number(e.round||1));const key=playerId||("seat:"+seat);if(!legacyEliminationRounds.has(key))legacyEliminationRounds.set(key,inferred);}
const eliminationRoundBySeat=new Map<number,number>();const addEliminationRound=(seat:number,round:number)=>{if(Number.isNaN(seat)||round<=0)return;const previous=eliminationRoundBySeat.get(seat);if(previous===undefined||round<previous)eliminationRoundBySeat.set(seat,round);};for(const h of (e.nightHistory||[])){const round=Number(h.round||0);for(const d of (h.deathResults||[]))addEliminationRound(Number(d.target?.seat??d.seat),round);}for(const h of (e.dayVoteHistory||[])){const round=Number(h.round||0);for(const d of (h.eliminated||[]))addEliminationRound(Number(d.seat),round);addEliminationRound(Number(h.eliminatedSeat),round);}const avatarByPlayerId=new Map((dbps||[]).map((p:any)=>[String(p.id),{avatar:p.avatar||null,customAvatar:p.customAvatar||null}]));const playerRoster=(e.players||[]).map((p:any)=>{const seat=Number(p.seat),historyRound=eliminationRoundBySeat.get(seat),historyOut=historyRound!==undefined,legacyRound=legacyEliminationRounds.get(String(p.id))||legacyEliminationRounds.get("seat:"+seat)||0,eliminatedRound=Number(p.eliminatedRound||0)||(historyOut?historyRound:legacyRound),avatarData=avatarByPlayerId.get(String(p.id))||{};return {id:p.id,seat:p.seat,name:p.name,alive:p.alive!==false&&!historyOut,eliminatedRound:(!p.alive||historyOut)?eliminatedRound||null:null,...(compactPlayerRoster?{}:{avatar:avatarData.avatar||null,customAvatar:avatarData.customAvatar||null})};});
  return out({ok:true,mode,version:r.version,serverNow:Date.now(),publicState:{...publicState,activeScreenPresetId:typeof r.host_state?.activeScreenPresetId==="string"?r.host_state.activeScreenPresetId:"",screenLayout:["cards","circle","sides"].includes(r.host_state?.screenLayout)?r.host_state.screenLayout:"cards",screenBackgroundMode:r.host_state?.screenBackgroundMode==="daynight"?"daynight":"unified",status:r.status,phase:e.phase||r.phase,round:e.round||publicState.round||0,players:playerRoster,runoffCandidates:Array.isArray(e.runoffCandidates)?e.runoffCandidates:[],dayFlow:e.dayFlow||null,dayReactions:(e.dayReactions||publicState.dayReactions||[]).slice(-60),winner:e.winner||null,winReason:e.winReason||null},me:{id:me.id,seat:me.seat,name:me.display_name,alive:me.is_alive,online:me.is_online,avatar:me.private_state?.avatar||null,customAvatar:me.private_state?.customAvatar||null,status:eliminationStatus,effectCards:(Array.isArray(privateState.effectCards)?privateState.effectCards:[]).map((card:any)=>{const choice=privateState.effectCardChoices?.[String(card.id)]||{};return {...card,...(choice.yihuaResolved===true?{openingResult:choice.copyFailed?"failed":"executed",yihuaTargetRole:choice.targetRole||null}: {})};}),stolenRoleSkill,usedEffectCards:Array.isArray(storedPrivateState.usedEffectCards)?storedPrivateState.usedEffectCards:[],effectCardsUsed:Number(storedPrivateState.effectCardsUsed||0),awakeningSkills:Array.isArray(storedPrivateState.awakeningSkills)?storedPrivateState.awakeningSkills:[],awakeningSkillChoices:storedPrivateState.awakeningSkillChoices||{},awakeningSplitCard,awakeningSilenced:nativeProfessionSkillDisabled,awakeningGuard:awakeningGuardStatus,awakeningFlameGrace:ownFlameGrace(e,factionPlayer)},unavailableAttackSeats:(canWolfVote||canWitchPoison||canChooseStolenPotion)?blockedFlameSeats(e,e.players):[],unavailableVoteSeats:["voting","runoff"].includes(r.phase)?blockedFlameSeats(e,e.players):[],privateState,seerResult,seerHistory,witchHistory,playerUsageRecords:playerUsageRecords||[],playerUsageGameStartedAt:gameStartedAt,paused:!!e.paused,openingOperationsCompleted:e.openingOperationsCompleted===true,pendingRole:e.pendingRole===role||e.pendingRole===copiedRole||e.pendingRole===stolenRoleSkill||(e.pendingRole==="hunter_scent"&&role==="hunter"&&!meIsWolf&&scentChoice.enabled===true)?e.pendingRole:null,roleIntroDeadline:e.pendingRole===role||e.pendingRole===copiedRole||e.pendingRole===stolenRoleSkill||(stolenActive&&e.pendingRole===stolenRole)||(e.pendingRole==="hunter_scent"&&role==="hunter"&&!meIsWolf&&scentChoice.enabled===true)?e.roleIntroDeadline||null:null,seerDebug:role==="seer"||copiedRole==="seer"?{activeRole:e.activeRole||null,phase:r.phase,status:r.status,actionsCount:acts.length,actionFound:!!seerAction,actionTargetId:seerAction?.targetPlayerId||null,targetFound:!!seerTarget,targetSeat:seerTarget?.seat||null,targetRole:seerTarget?.role||null,privateResultFound:!!seerResult,deadline:e.roleTurnDeadline||null,playerId:me.id}:null,role,roleName:role?NAMES[role]:null,identityRole,identityRoleName:identityRole?(NAMES[identityRole]||identityRole):null,nativeWitchFirstNightBlocked:false,copiedRole:copiedRole||null,faction:factionPlayer.faction,roleAssigned:!!role,canAct:canWolfVote||canSeerCheck||canWitchSave||canWitchPoison||canWitchSteal||canChooseStolenPotion||canHunterScent,wolfTurnDeadline:meIsWolf&&me.is_alive===true&&r.status==="in_game"&&r.phase==="night"&&e.activeRole==="wolf"?e.wolfTurnDeadline||null:null,wolfRunoff:meIsWolf&&!!e.wolfRunoff,wolfRunoffCandidates:meIsWolf?(e.wolfRunoffCandidates||[]).map((id:string)=>{const p=targetPlayersById.get(String(id));return p?{id:p.id,seat:p.seat,name:p.name}:null}).filter(Boolean):[],wolfRunoffDeadline:meIsWolf?(e.wolfRunoffDeadline||null):null,wolfSelectionHistory:meIsWolf?(e.wolfSelectionHistory||[]):[],roleTurnDeadline:((e.activeRole==="seer"&&(role==="seer"||copiedRole==="seer"||stolenRoleSkill==="seer"&&firstNight&&!stolenRoleSkillUsed))||(e.activeRole==="witch"&&(role==="witch"&&!nativeFirstNightBlocked||copiedRole==="witch"||stolenRoleSkill==="witch"))||(e.activeRole==="hunter_scent"&&role==="hunter"&&awakeningBaseRole==="hunter"&&!meIsWolf&&scentChoice.enabled===true))?e.roleTurnDeadline||null:null,witchVictim,wolfTeamVotes,canWolfVote,canSeerCheck,isScentSeer:scentSeerAssigned,scentSeerChecksThisNight,canWitchSave,canWitchPoison,canWitchSteal,canChooseStolenPotion,roleActionSkill,stolenRoleSkillUsed,stolenPotion:stolenPotion||null,nativeFirstNightBlocked,canHunterShot,hunterIntroDeadline:canHunterShot?e.hunterIntroDeadline||null:null,hunterTurnDeadline:canHunterShot?e.hunterTurnDeadline||null:null,isHunterScentStage,canHunterScent,hunterScentDeadline:isHunterScentStage?e.roleTurnDeadline||null:null,hunterScentAction:scentAction?{action:scentAction.type,targetSeat:targetPlayersById.get(String(scentAction.targetPlayerId))?.seat||null}:null,canLastWords,canWolfChat,wolfChat,submittedVote:myVote,myVoteTargetSeat,nightActionSubmitted:myNightActions});
 }catch(err){console.error("acho-werewolf-state",err);const x:any=err||{};const detail=JSON.stringify({name:x.name||null,message:x.message||null,code:x.code||null,details:x.details||null,hint:x.hint||null,status:x.status||null,stack:typeof x.stack==="string"?x.stack.slice(0,500):null});return out({error:"internal_error",detail:detail.slice(0,1200)},500);}
});