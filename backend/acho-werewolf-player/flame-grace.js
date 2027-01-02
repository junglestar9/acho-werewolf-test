// AW-006 v2: one extra full round, phase-matched expiry. No changes to legacy active matches.
export const flameV2=e=>Number(e?.awakeningFlameRuleVersion||0)===2;
export function flameGraceRecord(e,p){
 if(!flameV2(e)||!p)return null;
 const record=e.awakeningFlameGrace?.[String(p.id)];
 return record&&typeof record==='object'?record:null;
}
export function flameTargetBlocked(e,p){const r=flameGraceRecord(e,p);return !!(r?.active===true&&p.alive!==false);}
export function blockedFlameSeats(e,players){return (Array.isArray(players)?players:[]).filter(p=>flameTargetBlocked(e,p)).map(p=>Number(p.seat)).filter(Number.isInteger)}
export function registerFlameGrace(e,p,source,reason,requestId,phase){
 if(!flameV2(e)||!p)return null;
 const id=String(p.id);const old=flameGraceRecord(e,p);
 if(old)return old;
 const round=Number(e.round||1),expiryPhase=source==='night'?'night':source==='day'?'day':phase==='night'?'night':'day';
 const rec={requestId:requestId||crypto.randomUUID(),playerId:id,playerSeat:Number(p.seat),playerName:p.name||'',reason:String(reason||'淘汰'),source,phase:phase||expiryPhase,round,expiryRound:round+1,expiryPhase,active:true,triggeredAt:new Date().toISOString()};
 e.awakeningFlameGrace={...(e.awakeningFlameGrace||{}),[id]:rec};
 return rec;
}
export function activateFlameGrace(e,p,source,reason,phase,events){
 if(!flameV2(e)||!p||p.alive===false||e.awakeningFlameUsed?.[String(p.id)]===true)return null;
 const choice=p.awakeningSkillChoices?.['AW-006']||p.privateState?.awakeningSkillChoices?.['AW-006']||{};
 if(choice.enabled!==true)return null;
 const rec=registerFlameGrace(e,p,source,reason,null,phase);if(!rec)return null;
 e.awakeningFlameUsed={...(e.awakeningFlameUsed||{}),[String(p.id)]:true};
 const resolution={...rec,confirmed:true,automatic:true,confirmedAt:rec.triggeredAt,applied:true,appliedAt:rec.triggeredAt,used:true};
 e.awakeningFlameResolutions={...(e.awakeningFlameResolutions||{}),[String(p.id)]:resolution};
 e.awakeningFlameHistory=[...(Array.isArray(e.awakeningFlameHistory)?e.awakeningFlameHistory:[]),resolution].slice(-30);
 events.push({audience:'host',event_type:'awakening_flame_rebirth_confirmed',payload:resolution});
 events.push({audience:'player_private',recipient_player_id:p.id,event_type:'awakening_flame_triggered',payload:{requestId:rec.requestId,round:rec.round,expiryRound:rec.expiryRound,expiryPhase:rec.expiryPhase,message:'烈焰重生已触发'}});
 return rec;
}
export function dueFlamePlayers(e,players,phase){
 if(!flameV2(e))return [];
 const n=Number(e.round||1);
 return (Array.isArray(players)?players:[]).filter(p=>{const rec=flameGraceRecord(e,p);return p.alive!==false&&rec?.active===true&&rec.expiryPhase===phase&&n>=Number(rec.expiryRound)});
}
export function endFlameGrace(e,p,kind,events){
 const rec=flameGraceRecord(e,p);
 if(!rec||rec.active!==true)return null;
 const id=String(p.id),endedAt=new Date().toISOString(),updated={...rec,active:false,endKind:kind,endedRound:Number(e.round||1),endedAt};
 e.awakeningFlameGrace={...(e.awakeningFlameGrace||{}),[id]:updated};
 if(kind==='expired'){
   events.push({audience:'host',event_type:'awakening_flame_expired',payload:{requestId:rec.requestId,playerId:id,playerSeat:p.seat,playerName:p.name,round:Number(e.round||1),phase:rec.expiryPhase,reason:'延寿期满，自动出局'}});
   events.push({audience:'player_private',recipient_player_id:p.id,event_type:'awakening_flame_expired',payload:{requestId:rec.requestId,round:Number(e.round||1),phase:rec.expiryPhase,message:'烈焰重生延寿期满'}});
 }else{
   events.push({audience:'host',event_type:'awakening_flame_grace_ended',payload:{requestId:rec.requestId,playerId:id,playerSeat:p.seat,playerName:p.name,round:Number(e.round||1),reason:'延寿期间被其他合法机制淘汰'}});
 }
 return updated;
}
export function ownFlameGrace(e,p){
 const r=flameGraceRecord(e,p);
 if(!r)return null;
 return {requestId:r.requestId,active:r.active===true&&p.alive!==false&&e.status!=='ended',round:r.round,expiryRound:r.expiryRound,expiryPhase:r.expiryPhase,endKind:r.endKind||null,endedRound:r.endedRound||null,triggeredAt:r.triggeredAt};
}
