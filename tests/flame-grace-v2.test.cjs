const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{stripTypeScriptTypes}=require('node:module');
const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const dir=t=>'backend/acho-werewolf-'+t+'/';
const source=t=>read(dir(t)+'index.ts');
const player=(id,seat=1)=>({id,seat,name:'fixture'+seat,alive:true,role:'villager',awakeningSkillChoices:{'AW-006':{enabled:true}},privateState:{effectCards:[]}});
const engine=(round=1)=>({status:'in_game',phase:'night',round,players:[],pendingHunters:[],awakeningFlameRuleVersion:2,awakeningFlameUsed:{},awakeningFlameGrace:{},awakeningFlameHistory:[]});
let helper;
test.before(async()=>{helper=await import('../backend/acho-werewolf-day/flame-grace.js')});
test('night trigger grants exactly one full round, consumes once, private audience only',()=>{
 const e=engine(),p=player('holder'),q=player('other',2),events=[];e.players=[p,q];const x=helper.activateFlameGrace(e,p,'night','昨夜出局','night',events);
 assert.equal(p.alive,true);assert.equal(x.expiryRound,2);assert.equal(x.expiryPhase,'night');assert.equal(e.awakeningFlameUsed[p.id],true);
 assert.equal(helper.activateFlameGrace(e,p,'night','重复','night',events),null);assert.deepEqual(events.map(x=>x.audience),['host','player_private']);assert.equal(events[1].recipient_player_id,p.id);
 assert.deepEqual(helper.blockedFlameSeats(e,e.players),[1]);assert.equal(helper.ownFlameGrace(e,q),null);assert.equal(helper.ownFlameGrace(e,p).active,true);
 assert.equal(helper.dueFlamePlayers(e,e.players,'night').length,0);e.round=2;assert.equal(helper.dueFlamePlayers(e,e.players,'day').length,0);assert.deepEqual(helper.dueFlamePlayers(e,e.players,'night'),[p]);
 helper.endFlameGrace(e,p,'expired',events);assert.equal(helper.flameTargetBlocked(e,p),false);assert.equal(helper.dueFlamePlayers(e,e.players,'night').length,0);assert.equal(helper.activateFlameGrace(e,p,'night','再试','night',events),null);
});
test('day trigger expires only after the NEXT final day boundary',()=>{
 const e=engine(3),p=player('day-holder'),events=[];e.players=[p];e.phase='voting';helper.activateFlameGrace(e,p,'day','被投票放逐','voting',events);assert.equal(helper.ownFlameGrace(e,p).expiryRound,4);assert.equal(helper.ownFlameGrace(e,p).expiryPhase,'day');e.round=4;assert.equal(helper.dueFlamePlayers(e,e.players,'night').length,0);assert.deepEqual(helper.dueFlamePlayers(e,e.players,'day'),[p]);
});
test('legacy game and disabled awakening retain old rules; direct bypass ends protection',()=>{
 const p=player('legacy'),e=engine();delete e.awakeningFlameRuleVersion;const events=[];assert.equal(helper.activateFlameGrace(e,p,'night','攻击','night',events),null);assert.equal(helper.flameTargetBlocked(e,p),false);
 e.awakeningFlameRuleVersion=2;p.awakeningSkillChoices['AW-006'].enabled=false;assert.equal(helper.activateFlameGrace(e,p,'night','攻击','night',events),null);
 p.awakeningSkillChoices['AW-006'].enabled=true;helper.activateFlameGrace(e,p,'night','攻击','night',events);helper.endFlameGrace(e,p,'other_death',events);p.alive=false;p.alive=true;assert.equal(helper.flameTargetBlocked(e,p),false);assert.equal(helper.activateFlameGrace(e,p,'day','投票','voting',events),null);
});
test('actual day death pipeline automatically activates flame without pending confirmation',()=>{
 const d=source('day'),a=d.indexOf('function die('),b=d.indexOf('function hasNightRole(',a);assert(a>=0&&b>a);
 const compiled=stripTypeScriptTypes(d.slice(a,b));
 const die=new Function('alive','invalidatePendingLegacy','flameV2','activateFlameGrace','endFlameGrace',compiled+'; return die;')(p=>p.alive!==false,()=>{},helper.flameV2,helper.activateFlameGrace,helper.endFlameGrace);
 const p=player('holder'),e=engine(1),updates=[],events=[];e.phase='voting';e.players=[p];assert.equal(die(e,p,'被投票放逐','',updates,events),false);assert.equal(e.pendingAwakeningFlame,undefined);assert.equal(e.pendingDayDeath,undefined);assert.equal(p.alive,true);assert.equal(helper.ownFlameGrace(e,p).expiryPhase,'day');assert.equal(events.length,2);
});
test('actual day final-boundary function expires before winner evaluation, never during runoff or pending adjudication',()=>{
 const d=source('day'),a=d.indexOf('function finishAfterDeaths('),b=d.indexOf('Deno.serve(',a);const compiled=stripTypeScriptTypes(d.slice(a,b));let judgedAlive=null;
 const finish=new Function('flameV2','dueFlamePlayers','endFlameGrace','invalidatePendingLegacy','victory',compiled+';return finishAfterDeaths;')(helper.flameV2,helper.dueFlamePlayers,helper.endFlameGrace,()=>{},ps=>{judgedAlive=ps[0].alive;return null});
 const p=player('holder'),e=engine(1),updates=[],events=[];e.players=[p];helper.activateFlameGrace(e,p,'day','被投票放逐','voting',events);e.round=2;e.phase='day';
 finish(e,e.players,'day',updates,events);assert.equal(p.alive,true);e.awakeningFlameDayBoundary=2;e.pendingAwakeningGuard={};finish(e,e.players,'day',updates,events);assert.equal(p.alive,true);delete e.pendingAwakeningGuard;finish(e,e.players,'day',updates,events);assert.equal(judgedAlive,false);assert.equal(p.eliminatedRound,2);assert.equal(updates[0].is_alive,false);assert.equal(e.awakeningFlameDayBoundary,undefined);assert.equal(events.filter(x=>x.event_type==='awakening_flame_expired'&&x.audience==='host').length,1);
});
test('actual night final-boundary block expires before history and victory evaluation',()=>{
 const r=source('resolve'),start=r.indexOf('for(const p of dueFlamePlayers(e,players,"night"))'),end=r.indexOf('if(!resolvedDeaths.length&&!publicEvents.length)',start);assert(start>=0&&end>start);const block=stripTypeScriptTypes(r.slice(start,end));
 const p=player('holder'),e=engine(1),effectEvents=[],updates=[],resolvedDeaths=[],publicEvents=[];e.players=[p];helper.activateFlameGrace(e,p,'night','昨夜出局','night',effectEvents);e.round=2;
 new Function('e','players','dueFlamePlayers','endFlameGrace','effectEvents','invalidatePendingLegacy','updates','resolvedDeaths','publicEvents',block)(e,e.players,helper.dueFlamePlayers,helper.endFlameGrace,effectEvents,()=>{},updates,resolvedDeaths,publicEvents);
 assert.equal(p.alive,false);assert.equal(p.eliminatedRound,2);assert.equal(updates[0].is_alive,false);assert.equal(resolvedDeaths.length,1);assert.equal(effectEvents.filter(x=>x.event_type==='awakening_flame_expired'&&x.audience==='host').length,1);assert(r.indexOf('for(const p of dueFlamePlayers')<r.lastIndexOf('evaluateFactionVictory(players,e.rules)'));
});
test('all backend copies use same helper; protected selectors enforced by player, day and atomic SQL',()=>{
 const shared=read(dir('day')+'flame-grace.js');for(const type of ['host','resolve','player','state'])assert.equal(read(dir(type)+'flame-grace.js'),shared);
 assert(source('player').includes('!target||flameTargetBlocked(e,target)'));assert(source('player').includes('!target||target.id===actor.id||flameTargetBlocked(e,target)'));assert(source('day').includes('!target||target.id===actor.id||flameTargetBlocked(e,target)'));assert(source('day').includes('e.awakeningFlameDayBoundary=Number(e.round||1)'));
 const migration=fs.readdirSync(path.join(root,'supabase/migrations')).find(x=>x.endsWith('_flame_grace_vote_target_protection.sql'));assert(migration);const sql=read('supabase/migrations/'+migration);assert(sql.includes("e->'awakeningFlameGrace'->(target->>'id')->>'active'='true'"));
 assert(source('state').includes('awakeningFlameGrace:ownFlameGrace(e,factionPlayer)'));assert(source('state').includes('unavailableVoteSeats:'));assert(source('state').includes('unavailableAttackSeats:'));
});
test('all pages filter attack and vote targets without disabling seer and give private notice',()=>{
 for(const page of ['index','host','player']){const s=read('crossborder-v1/'+page+'.html');assert(s.includes('wolfTargets=wolfTargets.filter(x=>!attackBlocked.has(Number(x.seat)))'));assert(s.includes('roleTargets.filter(x=>!attackBlocked.has(Number(x.seat)))'));assert.equal(s.split("voteTargets.map(x=>'<button type=\"button\" data-day-vote=").length-1,2);assert(s.includes('window.AchoFlameGraceUI?.host(d)'));assert(s.includes('window.AchoFlameGraceUI?.player(d)'));}
 const ui=read('crossborder-v1/assets/flame-grace-ui.js');assert(ui.includes('d?.me?.awakeningFlameGrace'));assert(!ui.includes('screen'));
});
test('an auto-rebirth ballot never marks a living holder as eliminated in public vote history',()=>{
 const d=source('day');
 assert.equal(d.split('eliminatedSeat:flameV2(e)?(deaths[0]?.seat??null):seat').length-1,2);
 assert.equal(d.split('before.has(String(x.id))&&!alive(x)').length-1,2);
 assert(d.includes('eliminatedSeat:result.eliminatedSeat??null'));
 const e=engine(1),p=player('holder'),events=[];e.players=[p];
 const before=new Set(e.players.filter(x=>x.alive).map(x=>x.id));
 helper.activateFlameGrace(e,p,'day','被投票放逐','voting',events);
 const deaths=e.players.filter(x=>before.has(x.id)&&!x.alive);
 assert.equal(deaths[0]?.seat??null,null);assert.equal(p.alive,true);
});
