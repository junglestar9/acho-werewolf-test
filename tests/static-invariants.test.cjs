const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'crossborder-v1/index.html'), 'utf8');
const host = fs.readFileSync(path.join(root, 'backend/acho-werewolf-host/index.ts'), 'utf8');
const day = fs.readFileSync(path.join(root, 'backend/acho-werewolf-day/index.ts'), 'utf8');
const state = fs.readFileSync(path.join(root, 'backend/acho-werewolf-state/index.ts'), 'utf8');
const player = fs.readFileSync(path.join(root, 'backend/acho-werewolf-player/index.ts'), 'utf8');
const resolve = fs.readFileSync(path.join(root, 'backend/acho-werewolf-resolve/index.ts'), 'utf8');

test('all inline browser scripts parse', () => {
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attrs, body]) => body.trim() && !/\bsrc\s*=/.test(attrs)
      && !/\btype\s*=\s*["']application\/(?:ld\+json|json)/i.test(attrs));
  assert.ok(scripts.length >= 1, 'expected the remaining page inline scripts to be present');
  for (const [, , source] of scripts) assert.doesNotThrow(() => new Function(source));
});







test('live projection uses the screen-scoped public state and shared projection renderer', () => {
  assert.match(html, /<div id="screen" class="panel hidden" aria-label="实时游戏投屏"><\/div>/);
  assert.match(html, /api\('state',\{mode:'screen',roomCode:s\.code,screenTopic:s\.screen\}\)/);
  assert.match(html, /function renderLiveScreenState\(state\)/);
  assert.match(html, /window\.renderProjectionRoomPlayers\(players\)/);
  assert.match(html, /window\.setProjectionScreenPhase\(state\.phase\)/);
  assert.match(state, /if\(mode==="screen"\)/);
  assert.match(state, /const topic=String\(b\.screenTopic\|\|""\)/);
  assert.match(state, /state\.players=publicPlayers/);
  assert.match(state, /countdownDeadline:gamePhase===\"opening\"/);
  assert.match(html, /state\.countdownDeadline\|\|state\.openingOperationsDeadline/);
  assert.doesNotMatch(html, /data-host-page="screenPreset"|hostPageScreenPreset|compactScreenSettingsDialog|screenPresetEditor|syncPresetPreview|buildScreenPlayerMarkup|applyScreenPreset|screenPresetList|presetPreview|__achoPresetPreviewMode/);
  assert.match(html, /id="openScreen"/);
  assert.match(html, /q\.get\('view'\)==='screen'&&q\.get\('room'\)&&q\.get\('t'\)/);
  assert.match(html, /async function sendPlayerDanmaku\(\)/);
  assert.doesNotMatch(html, /function sendDanmakuControl\(|room_danmaku_control|hostDanmakuToggle|hostDanmakuPause|关闭弹幕|暂停显示/);
  assert.match(html, /room_danmaku/);
});

test('vote submission supports abstain, changing a vote, and deadline enforcement', () => {
  assert.match(day, /const abstain=b\.abstain===true/);
  assert.match(day, /actions\.filter\(\(a:any\)=>!\(a\.playerId===actor\.id&&a\.kind===expected\)\)/);
  assert.match(day, /Date\.now\(\)>=Number\(e\.dayFlow\.deadline\|\|0\)/);
  assert.match(day, /for\(const p of eligible\)if\(!seen\.has\(p\.id\)\)submissions\.push\(\{kind,playerId:p\.id,target:null,abstain:true\}\)/);
});

test('normal vote and runoff timers remain 20 and 10 seconds', () => {
  assert.match(day, /deadline:voteNow\+timingMs\(e,isRunoff\?"runoff":"vote"\)/);
  assert.match(day, /deadline:runoffNow\+timingMs\(e,"runoff"\)/);
});

test('night progression validates expected step and timeout state', () => {
  assert.match(host, /expectedStep!==Number\(e\.nightStep\?\?-1\)/);
  assert.match(host, /Date\.now\(\)<deadline/);
  assert.match(host, /role_turn_timeout_fallback/);
});

test('finished-game event history is retained and scoped to the next game start', () => {
  const endStart = host.indexOf('action==="end_game"');
  assert.ok(endStart >= 0, 'end_game action must exist');
  const endBlock = host.slice(endStart, endStart + 3200);
  assert.doesNotMatch(endBlock, /ww_events["']?\)\.delete/);
  assert.match(host, /e\.actions=\[\];e\.actionLog=\[\];e\.seerHistory=\[\];e\.witchHistory=\[\]/);
  assert.match(state, /gameStartMs[\s\S]{0,180}q=q\.gte\("created_at",new Date\(gameStartMs\)\.toISOString\(\)\)/);
});











test('room capacity is constrained to 4 through 20 players', () => {
  assert.match(host, /max<4\|\|max>20/);
  assert.match(host, /players\.length<4\|\|players\.length>r\.max_players/);
  assert.match(host, /role_count_must_match_players/);
});

test('test bots use the first free unlocked seat and preserve manual human roles', () => {
  const botStart = host.indexOf('action==="add_test_bot"');
  const botEnd = host.indexOf('action==="remove_test_bot"', botStart);
  const block = host.slice(botStart, botEnd);
  assert.match(block, /const seat=firstFreeSeat\(used,locked,r\.max_players\)/);
  assert.match(block, /if\(e\.manualRoleMode===true\)\{e\.manualAssignments=e\.manualAssignments\|\|\{\};e\.manualAssignments\[String\(seat\)\]="villager";\}/);
  assert.match(block, /e\.roleConfig\.villager=Math\.max\(0,players\.length-special\)/);
});

test('test bot timeout automation only runs in enabled test mode after the role deadline', () => {
  const botStart = host.indexOf('action==="advance_test_bot_role_timeout"');
  const botEnd = host.indexOf('action==="skip_hunter_scent_timeout"', botStart);
  const block = host.slice(botStart, botEnd);
  assert.match(block, /e\.testModeEnabled!==true/);
  assert.match(block, /Date\.now\(\)<Number\(deadline\)/);
  assert.match(block, /role==="wolf"\?"wolf_turn_timeout"/);
});

test('all active backend labels use 掌药者 consistently', () => {
  for (const source of [host, day, player, state]) {
    assert.doesNotMatch(source, /掌药师/);
  }
  assert.match(host, /witch:"掌药者"/);
});

test('test bot seat allocator skips occupied and locked seats within room capacity', () => {
  const match = host.match(/function firstFreeSeat\(used,locked,maxPlayers\)\{[^\n]*\}/);
  assert.ok(match, 'shared seat allocator must exist');
  const firstFreeSeat = new Function(match[0] + '; return firstFreeSeat;')();
  assert.equal(firstFreeSeat(new Set([1, 3]), new Set([2]), 4), 4);
  assert.equal(firstFreeSeat(new Set([1, 3]), new Set([2, 4]), 4), 0);
  assert.equal(firstFreeSeat(new Set([2, 3]), new Set([1]), 4), 4);
  assert.equal(firstFreeSeat(new Set([1, 2]), new Set(), 4), 3);
});

test('removing a test bot uses one atomic database mutation and does not recommit stale room state', () => {
  const removeStart = host.indexOf('action==="remove_test_bot"');
  const removeEnd = host.indexOf('action==="lock_seat"', removeStart);
  const block = host.slice(removeStart, removeEnd);
  assert.match(block, /db\.rpc\("ww_kick_and_compact_players"/);
  assert.match(block, /return out\(\{ok:true,removed:true,seat,name:bot\.display_name,playersRenumbered:true,version:updatedRoom\.version\}\)/);
  assert.doesNotMatch(block, /ww_commit_game_state/);
  assert.doesNotMatch(block, /e\.manualRoleMode=false/);
});

test('20-seat bot allocation never selects a locked or out-of-range seat', () => {
  const match = host.match(/function firstFreeSeat\(used,locked,maxPlayers\)\{[^\n]*\}/);
  assert.ok(match, 'shared seat allocator must exist');
  const firstFreeSeat = new Function(match[0] + '; return firstFreeSeat;')();
  const used = new Set(Array.from({ length: 19 }, (_, i) => i + 1));
  assert.equal(firstFreeSeat(used, new Set([20]), 20), 0);
  used.delete(17);
  assert.equal(firstFreeSeat(used, new Set([18, 19, 20]), 20), 17);
});

test('day speech, discussion, and voting durations match the agreed game rules', () => {
  assert.match(host, /deadline:speakerSeats\.length\?now\+timingMs\(e,"speech"\):0/);
  assert.match(host, /speakerDuration:timingMs\(e,"speech"\)/);
  assert.match(host, /flow\.deadline=now\+timingMs\(e,"discussion"\)/);
  assert.match(host, /flow\.deadline=Date\.now\(\)\+timingMs\(e,"vote"\);e\.phase="voting"/);
  assert.match(host, /flow\.stage==="discussion"[\s\S]{0,220}flow\.deadline=now\+timingMs\(e,"vote"\)/);
});

test('day test mode skips bot speeches and manual day mode blocks automatic ticks', () => {
  assert.match(host, /e\.testModeEnabled===true\?allAlive\.filter\(\(p:any\)=>p\.isBot\):\[\]/);
  assert.match(host, /skippedBotSeats:skippedBots\.map/);
  assert.match(host, /if\(e\.dayMode==="manual"\)return out\(\{error:"manual_day_mode"\},409\)/);
  assert.match(host, /if\(Date\.now\(\)<Number\(flow\.deadline\|\|0\)\)return out\(\{error:"day_flow_not_expired"\},409\)/);
});

test('personal speech timeout advances only the active living speaker', () => {
  assert.match(day, /action==="speech_timeout"/);
  assert.match(day, /Number\(flow\.currentSeat\)!==Number\(actor\.seat\)/);
  assert.match(day, /Date\.now\(\)<Number\(flow\.deadline\|\|0\)/);
  assert.match(day, /flow\.deadline=Date\.now\(\)\+timingMs\(e,"speech"\);flow\.speakerDuration=timingMs\(e,"speech"\)/);
});

test('revive card can be used at any non-opening phase in rounds one through three', () => {
  assert.match(player, /if\(currentRound>3\|\|r\.phase==="opening"\|\|e\.phase==="opening"\)/);
  assert.match(player, /requiredRounds:\[1,2,3\]/);
  assert.match(player, /historyConfirmsElimination=eliminatedRound===1\|\|eliminatedRound===2/);
  assert.doesNotMatch(player, /requiredPhase:"night"/);
});

test('unused revive cards are discarded automatically when round four begins', () => {
  assert.match(day, /if\(Number\(e\.round\)>3\)/);
  assert.match(day, /expireReason:"revive_window_expired"/);
  assert.match(day, /pendingReviveCardExpiryUpdates/);
  assert.match(day, /effect_card_expired/);
  assert.match(day, /第三天入夜前未使用，自动放弃/);
});

test('Legacy records the holder current faction and alias at use time', () => {
  assert.match(player, /const sourceFaction=isWolfFactionMember\(actor\)\?"wolf":"good"/);
  assert.match(player, /sourceRole,sourceFaction,sourceFactionAlias,targetPlayerId/);
  assert.match(host, /pending\.sourceFaction\|\|\(isWolfFactionMember\(player\)\?"wolf":"good"\)/);
  assert.match(host, /sourceRole,sourceFaction,sourceFactionAlias,targetPlayerId/);
});

test('Legacy inheritance applies the recorded profession and faction, not role-derived alignment', () => {
  assert.match(day, /const inheritedFaction=String\(item\.sourceFaction\|\|\(inheritedRole==="wolf"\?"wolf":"good"\)\)/);
  assert.match(day, /target\.role=inheritedRole;target\.faction=inheritedFaction;target\.factionAlias=inheritedFactionAlias\|\|null/);
  assert.match(day, /ps\.role=inheritedRole;ps\.originalRole=inheritedRole;ps\.faction=inheritedFaction;ps\.factionAlias=inheritedFactionAlias\|\|null/);
});


test('revive card cannot target a player who has already been revived', () => {
  assert.match(player, /if\(target\.is_alive!==false&&target\.alive!==false\)return out\(\{error:"revive_target_not_eliminated"\},409\)/);
  assert.match(player, /target\.alive=false;target\.is_alive=false/);
  assert.doesNotMatch(player, /target\.is_alive!==false&&target\.alive!==false&&!historyConfirmsElimination/);
});

test('不信 covers knife, poison, and sniper attacks in night resolution and respects assigned-card priority', () => {
  assert.match(resolve, /if\(code===\"BUXIN\"\|\|String\(card\.name\|\|\"\"\)===\"不信\"\)return \[\"knife\",\"poison\",\"sniper\"\]\.includes\(attackType\)/);
  assert.match(resolve, /const first=cards\.find\(/);
  assert.match(resolve, /if\(Number\(ps\.effectCardsUsed\|\|0\)>=2\)return \"none\"/);
  assert.match(resolve, /privateState\.effectCardsUsed=usageCount\+1/);
  assert.match(resolve, /按发牌顺序优先处理第一张符合本次攻击条件的卡/);
});

test('寻香魅影 follows the holder original profession after role changes', () => {
  assert.ok(player.includes('const awakeningScentSeer=String(actor.awakeningBaseRole'));
  assert.doesNotMatch(player, /const awakeningScentSeer=actor\.role===/);
  assert.ok(player.includes('targetSeats:selected.map'));
  assert.ok(player.includes('role==="seer"&&String(p.awakeningBaseRole'));
  assert.ok(player.includes('String(actor.awakeningBaseRole||actor.privateState?.awakeningBaseRole||actorRow.private_state?.awakeningBaseRole||actor.originalRole||actor.role)!=="hunter"'));
  assert.ok(host.includes('if(role==="hunter_scent")return String(row.private_state?.awakeningBaseRole'));
  assert.ok(host.includes('role==="seer"&&String(p.awakeningBaseRole'));
  // Night-role eligibility follows the original profession only while AW-002 is enabled,
  // and still excludes dark-faction holders.
  const roleHelper=day.match(/function hasNightRole\(players:any\[\],role:string\)\{[\s\S]*?\n\}/)?.[0];
  assert.ok(roleHelper);
  const hasNightRole=new Function('isWolfFactionMember',roleHelper.replace('players:any[],role:string','players,role').replace('(p:any)','(p)')+';return hasNightRole;')(p=>p.role==='wolf'||p.dark===true);
  assert.equal(hasNightRole([{role:'villager',awakeningBaseRole:'seer',awakeningSkillChoices:{'AW-002':{enabled:true}}}],'seer'),true);
  assert.equal(hasNightRole([{role:'villager',awakeningBaseRole:'seer',awakeningSkillChoices:{'AW-002':{enabled:false}}}],'seer'),false);
  assert.equal(hasNightRole([{role:'wolf',awakeningBaseRole:'seer',awakeningSkillChoices:{'AW-002':{enabled:true}}}],'seer'),false);
  assert.equal(hasNightRole([{role:'witch',awakeningSkillChoices:{'AW-002':{enabled:true}}}],'witch'),false);
  assert.ok(day.includes('!isWolfFactionMember(p)&&String(p.awakeningBaseRole'));
});

test('烈焰重生 consumes its one chance after either successful or failed 遗志 adjudication', () => {
  assert.match(host, /\["flame_keep_card","flame_consume_card","legacy_only"\]\.includes\(decision\)/);
  assert.match(host, /const confirmedAt=new Date\(\)\.toISOString\(\);\s*e\.awakeningFlameUsed=\{\.\.\.\(e\.awakeningFlameUsed\|\|\{\}\),\[String\(player\.id\)\]:true\}/);
  assert.match(host, /applied:decision!=="legacy_only",adjudicationDecision:decision/);
  assert.doesNotMatch(host, /if\(decision!=="legacy_only"\)\{[\s\S]{0,700}awakeningFlameUsed/);
});

test('寻香魅影 clears its scheduled return record even if 复活卡 revived the player earlier', () => {
  assert.match(day, /e\.round>=deathRound\+4/);
  assert.match(day, /delete p\.awakeningScentDeathRound;\s*if\(p\.alive===false\)/);
  assert.match(day, /e\.pendingScentRevivalUpdates=\[\.\.\.\(e\.pendingScentRevivalUpdates\|\|\[\]\),\.\.\.revived\]/);
});

test('host day controls highlight discussion and voting only in their matching stages', () => {
  assert.ok(html.includes("$('startDayDiscussion').classList.toggle('is-current',dayDiscussion)"));
  assert.ok(html.includes("$('vote').classList.toggle('is-current',dayVoting)"));
  assert.doesNotMatch(html, /\$\('vote'\)\.classList\.toggle\('is-current',dayDiscussion\)/);
});

test('starting day voting retries version conflicts only while discussion remains active', () => {
  assert.ok(html.includes("'start_day_voting'].includes(String(b.action||''))"));
  assert.ok(html.includes("String(b.action||'')==='start_day_voting'"));
  assert.ok(html.includes("flow?.stage==='discussion'"));
  assert.ok(html.includes("flow?.stage==='voting'"));
  assert.ok(html.includes("公讨阶段已变化，未重复开启投票"));
});


test('unused legacy gold avatar generators stay removed', () => {
  assert.equal(html.includes('function royalSilhouetteData('), false);
  assert.equal(html.includes('function royalProjectionSilhouette('), false);
});

test('player state reuses one auxiliary roster query for avatars and conditional private lookups', () => {
  assert.match(state, /const playerAuxSelect=needsRoomPlayerDetails\?/);
  assert.match(state, /select\(playerAuxSelect\)\.eq\("room_id",r\.id\)/);
  assert.match(state, /new Map\(\(dbps\|\|\[\]\)\.map/);
  assert.doesNotMatch(state, /playerAvatarRows|playerAvatarError/);
});

test('player state skips legacy event timeline reads when current engine history covers every eliminated player', () => {
  assert.match(state, /const engineHistorySeats=new Set<number>\(\)/);
  assert.match(state, /const needsLegacyTimeline=\(e\.players\|\|\[\]\)\.some/);
  assert.match(state, /if\(needsLegacyTimeline&&\(r\.status===\"in_game\"\|\|r\.status===\"ended\"\)/);
});

test('screen player seats are rendered only when visible player data changes', () => {
  assert.match(html, /__achoScreenPlayersSignature!==signature/);
  assert.match(html, /window\.renderProjectionRoomPlayers\(players\);window\.__achoScreenPlayersSignature=signature/);
});

test('Realtime refresh bursts are coalesced and adaptive polling sleeps between refreshes', () => {
  assert.match(html, /function queueRealtimeRefresh\(\)[\s\S]{0,220}setTimeout\(\(\)=>\{realtimeRefreshTimer=0;refresh\(\)\},120\)/);
  assert.match(html, /function schedulePoll\(\)[\s\S]{0,260}const interval=window\.__achoGameActive\?3000:5000/);
  assert.match(html, /timer=setTimeout\(\(\)=>\{timer=null;[\s\S]{0,160}schedulePoll\(\)\},interval\)/);
  assert.match(html, /document\.visibilityState==='hidden'[\s\S]{0,120}clearTimeout\(timer\)/);
  assert.doesNotMatch(html, /function poll\(\)[\s\S]{0,300}setInterval\(\(\)=>/);
  assert.match(html, /function getScreenDanmakuSeatMap\(\)[\s\S]{0,220}seatMap=new Map\(\)/);
  assert.match(html, /function flushScreenDanmaku\(\)[\s\S]{0,100}getScreenDanmakuSeatMap\(\)/);
  assert.match(html, /if\(roundEl&&roundEl\.textContent!==roundText\)roundEl\.textContent=roundText/);
  assert.match(html, /if\(phaseEl&&phaseEl\.textContent!==phaseText\)phaseEl\.textContent=phaseText/);
  assert.match(html, /if\(window\.__achoScreenCountdownTimer\)\{clearInterval\(window\.__achoScreenCountdownTimer\)/);
  assert.match(html, /document\.visibilityState==='visible'&&!window\.__achoScreenCountdownTimer/);
  assert.match(html, /\.on\('broadcast',\{event:'\*'\},\(\)=>queueRealtimeRefresh\(\)\)/);
});

test('confirmed duplicate CSS declarations stay deduplicated', () => {
  const timerA = '#player .player-opening-timer>div:first-child{justify-content:center!important;flex-direction:column}';
  const timerB = '#player .player-opening-timer>div:first-child>strong:first-child{letter-spacing:.04em}';
  assert.equal(html.split(timerA).length - 1, 1);
  assert.equal(html.split(timerB).length - 1, 1);
  assert.equal(html.split("#identityRevealModal .identity-reveal-back{background:#000}").length - 1, 1);
  assert.equal(html.includes('.ps-preset-manager'), false);
});

test('obsolete endgame layout and superseded player identity layout CSS stay removed', () => {
  assert.equal(html.includes('acho-eg-layout'), false);
  assert.equal(html.includes('#player .player-identity-layout{grid-template-columns:minmax(130px,.55fr) minmax(0,1.45fr);gap:14px;align-items:stretch}'), false);
  assert.equal(html.includes('@media(max-width:640px){#player .player-identity-layout{grid-template-columns:minmax(0,1fr)}#player .player-role-card.has-custom-art{width:100%;max-width:none;min-height:0!important;height:auto;aspect-ratio:2/3;margin:0 auto}}'), false);
  assert.equal(html.includes('#player .player-identity-layout{grid-template-columns:minmax(220px,.8fr) minmax(0,1.2fr);gap:16px;align-items:start}'), true);
  assert.match(html, /#psPreview \.acho-eg-results\{[^}]*grid-template-columns:minmax\(0,1fr\) minmax\(0,2\.7fr\) minmax\(0,1fr\)/);
});

test('obsolete preset-manager CSS classes stay removed while live preset controls remain styled', () => {
  for (const obsolete of ['ps-preset-manager', 'ps-preset-heading', 'ps-section-kicker', 'ps-preset-mark']) {
    assert.equal(html.includes(obsolete), false, obsolete + ' should not remain');
  }
  assert.match(html, /class="projection-preset-manager"/);
  assert.match(html, /\.ps-preset-controls\{/);
  assert.match(html, /\.ps-preset-actions\{/);
  assert.match(html, /#psCloudDelete\{/);
  assert.match(html, /id="psCloudStatus" class="muted"/);
});

test('unused projection studio legacy selectors stay removed', () => {
  for (const obsolete of ['projection-transition-box', 'ps-table-edge', 'projection-edit-layout-button']) {
    assert.equal(html.includes(obsolete), false, obsolete + ' should not remain');
  }
  assert.match(html, /\.projection-studio-head,\.projection-preview-toolbar\{display:flex;align-items:center;justify-content:space-between;gap:12px\}/);
  assert.match(html, /\.projection-preview-toolbar/);
  assert.match(html, /\.projection-preview/);
});


test('screen roster renderer refreshes only when player data or active speaker changes', () => {
  assert.match(html, /JSON\.stringify\(\[Number\(window\.__achoActiveSpeakerSeat\|\|0\),players\.map/);
  assert.match(html, /window\.__achoScreenPlayersSignature!==signature/);
});

test('host roster renderer skips unchanged player seats between state refreshes', () => {
  assert.match(html, /window\.__achoHostPlayersSignature!==signature/);
  assert.match(html, /window\.renderProjectionRoomPlayers\(allPlayers,activeSpeakerSeat\)/);
  assert.match(html, /allPlayers\.map\(x=>\[x\.id,x\.seat,x\.name,x\.alive,x\.online,x\.avatar,x\.customAvatar,x\.role,x\.status\]\)/);
});


test('player avatar picker custom-choice grid rule appears only once', () => {
  const rule = '#player .player-avatar-picker:has(.player-avatar-custom-choice){grid-template-columns:repeat(auto-fit,110px)}';
  assert.equal(html.split(rule).length - 1, 1);
});


// Regression: a normal player's vote must be retried on concurrent room-version
// conflicts without changing the chosen seat, duplicating a click, or voting late.
const playerPage = fs.readFileSync(path.join(root, 'crossborder-v1/player.html'), 'utf8');
const voteRetrySource = playerPage.slice(
  playerPage.indexOf('/* PLAYER_DAY_VOTE_RETRY_BEGIN'),
  playerPage.indexOf('/* PLAYER_DAY_VOTE_RETRY_END */')
);
assert.ok(voteRetrySource.includes('submitPlayerDayVote'), 'player vote retry helper missing');
function voteHarness(control) {
  return new Function('control', `
    const s={mode:'player',code:'111222',player:'local-test-token'};
    let now=1000,calls=[],messages=[],refreshCount=0;
    const buttons=[{disabled:false},{disabled:false},{disabled:false}],note={textContent:''};
    const document={querySelectorAll:()=>buttons},$=id=>id==='dayVoteSelection'?note:null;
    const serverNow=()=>now,say=t=>messages.push(t),refresh=async()=>{refreshCount++};
    const setTimeout=(fn,ms)=>{now+=ms;Promise.resolve().then(fn)};
    const api=async(f,b)=>{
      calls.push({fn:f,kind:b.kind,round:b.round,target:b.targetSeat,abstain:b.abstain,roomCode:b.roomCode});
      return control(b,calls.length,{advance:ms=>{now+=ms},setRoom:r=>s.code=r,
        setPhase:(phase,round=1)=>syncPlayerDayVoteView({phase,round,dayFlow:{deadline:20000}},true),
        resync:()=>syncPlayerDayVoteView({phase:'voting',round:1,dayFlow:{deadline:20000}},true),
        buttons,note});
    };
    ${voteRetrySource}
    return {s,calls,messages,buttons,note,
      open:(phase='voting',round=1,deadline=20000)=>syncPlayerDayVoteView({phase,round,dayFlow:{deadline}},true),
      vote:submitPlayerDayVote};
  `)(control);
}
const voteConflict=()=>{throw Error('state_conflict_retry')};
test('voting retries concurrent version conflicts with the exact same target', async()=>{
  const h=voteHarness((b,n)=>n<=3?voteConflict():{ok:true});h.open();
  await h.vote({targetSeat:6});
  assert.equal(h.calls.length,4);
  assert.ok(h.calls.every(x=>x.target===6&&x.kind==='vote'));
  assert.match(h.messages[0],/已投给 6 号/);
  assert.ok(h.buttons.every(x=>!x.disabled));
});
test('voting does not retry non-conflict errors or submit past the deadline', async()=>{
  let h=voteHarness(()=>{throw Error('invalid_vote_target')});h.open();
  await h.vote({targetSeat:6});assert.equal(h.calls.length,1);
  h=voteHarness((b,n,c)=>{c.advance(300);voteConflict()});h.open('voting',1,1200);
  await h.vote({targetSeat:6});
  assert.equal(h.calls.length,1);assert.match(h.messages[0],/倒数已结束/);
});
test('voting locks additional clicks even if polling rerenders during the request', async()=>{
  let release;const hold=new Promise(r=>{release=r});
  const h=voteHarness(async(b,n,c)=>{if(n===1){c.resync();assert.ok(c.buttons.every(x=>x.disabled));await hold}return {ok:true}});
  h.open();const first=h.vote({targetSeat:6});await h.vote({targetSeat:7});
  assert.equal(h.calls.length,1);release();await first;
  assert.ok(h.buttons.every(x=>!x.disabled));
});
test('voting stops retries when the ballot ends and caps exhausted conflicts', async()=>{
  let h=voteHarness((b,n,c)=>{c.setPhase('day');voteConflict()});h.open();
  await h.vote({targetSeat:6});assert.equal(h.calls.length,1);
  h=voteHarness(voteConflict);h.open();await h.vote({targetSeat:6});
  assert.equal(h.calls.length,24);assert.match(h.messages[0],/房间繁忙/);
});
test('runoff abstention keeps its original ballot and choice during conflict recovery', async()=>{
  const h=voteHarness((b,n)=>n===1?voteConflict():{ok:true});h.open('runoff',2,20000);
  await h.vote({abstain:true});
  assert.equal(h.calls.length,2);
  assert.ok(h.calls.every(x=>x.abstain&&x.kind==='runoff_vote'&&x.round===2));
  assert.match(h.messages[0],/弃票/);
});

test('voting survives ten successive concurrent updates inside the normal ballot window', async()=>{
  const h=voteHarness((b,n,c)=>{c.advance(720);return n<=10?voteConflict():{ok:true}});h.open('voting',1,21000);
  await h.vote({targetSeat:6});
  assert.equal(h.calls.length,11);
  assert.ok(h.calls.every(x=>x.target===6&&x.kind==='vote'));
  assert.match(h.messages[0],/已投给 6 号/);
});
test('extended retry stops at the actual deadline rather than exhausting all attempts', async()=>{
  const h=voteHarness((b,n,c)=>{c.advance(1050);voteConflict()});h.open('runoff',1,11000);
  await h.vote({abstain:true});
  assert.ok(h.calls.length>5&&h.calls.length<24);
  assert.match(h.messages[0],/倒数已结束/);
});

const danmakuSource=playerPage.slice(playerPage.indexOf('async function sendPlayerDanmaku()'),playerPage.indexOf('function notifyRoomWakeup('));
function danmakuHarness(){
  return new Function(`
    let now=10000,reply='ok',ready=true,hold=null,lastPlayerDanmakuAt=0,playerDanmakuSending=false,realtimeReady=true;
    const fields={playerDanmakuInput:{value:'测试弹幕六字'},playerDanmakuHint:{textContent:''},playerDanmakuSend:{disabled:false},playerDanmakuCount:{textContent:''}},calls=[];
    const s={mode:'player',code:'111222',me:{alive:true,seat:7}},document={getElementById:id=>fields[id]};
    const Date={now:()=>now},crypto={randomUUID:()=>'mock-message-id'},ensureRoomRealtime=()=>{realtimeReady=ready};
    const realtimeChannel={send:async m=>{calls.push(m);if(hold)await hold;return reply}};
    ${danmakuSource}
    return {fields,calls,s,send:sendPlayerDanmaku,
      setReply:r=>reply=r,setReady:r=>ready=r,advance:ms=>now+=ms,hold:p=>hold=p};
  `)();
}
test('player danmaku confirms server acknowledgment and preserves input when delivery times out',async()=>{
  const h=danmakuHarness();h.setReply('timed out');
  await h.send();assert.match(h.fields.playerDanmakuHint.textContent,/未确认/);
  assert.equal(h.fields.playerDanmakuInput.value,'测试弹幕六字');
  h.setReply('ok');await h.send();assert.equal(h.fields.playerDanmakuHint.textContent,'已发送。');
  assert.equal(h.calls[1].payload.message,'测试弹幕六');
  assert.equal(h.fields.playerDanmakuInput.value,'');
  assert.match(playerPage,/broadcast:\{self:false,ack:s\.mode==='player'\}/);
});
test('player danmaku blocks repeat send, disconnected channel, and eliminated player',async()=>{
  const h=danmakuHarness();let release;h.hold(new Promise(r=>release=r));
  const first=h.send();await h.send();assert.equal(h.calls.length,1);release();await first;
  h.fields.playerDanmakuInput.value='再发';await h.send();assert.equal(h.calls.length,1);
  h.advance(1600);h.setReady(false);await h.send();assert.match(h.fields.playerDanmakuHint.textContent,/连接/);
  h.setReady(true);h.s.me.alive=false;await h.send();assert.match(h.fields.playerDanmakuHint.textContent,/出局/);
  assert.equal(h.calls.length,1);assert.ok(h.fields.playerDanmakuSend.disabled);
});
test('danmaku style callback references its defined color variable',()=>{
  assert.doesNotMatch(playerPage,/'text color',textColor\)/);
  assert.match(playerPage,/'text color',screenDanmakuTextColor\)/);
});

test('projection danmaku honors preset font size and scales bubble without clipping',()=>{
  for(const page of [html,playerPage,fs.readFileSync(path.join(root,'crossborder-v1/host.html'),'utf8')]){
    assert.match(page,/id="psDanmakuSize" type="range" min="12" max="36" value="28"/);
    assert.match(page,/max-width:min\(260px,44vw\)/);
    assert.match(page,/--screen-danmaku-font-size,28px/);
    assert.match(page,/if\(p.fontSize!=null\)setScreenDanmakuFontSize\(p.fontSize\)/);
    assert.match(page,/textColor:settings.danmakuTextColor,fontSize:window.__achoGetProjectionDanmakuSize\(\)/);
    const snippet=page.slice(page.indexOf('function normalizeScreenDanmakuFontSize('),page.indexOf('function setScreenDanmakuFontSize('));
    const normalize=new Function(snippet+';return normalizeScreenDanmakuFontSize;')();
    assert.equal(normalize(28),28);assert.equal(normalize(36),36);assert.equal(normalize(90),36);assert.equal(normalize(1),12);assert.equal(normalize(undefined),28);
  }
});


test('effect cards are visible in opening and BUXIN stays passive without activation controls',()=>{
 for(const page of [html,playerPage,fs.readFileSync(path.join(root,'crossborder-v1/host.html'),'utf8')]){
  assert(page.includes('被动生效 · 等待免疫触发'));
  assert(page.includes('不信按卡库规则自动生效，无需开局启用或跳过。'));
  assert(!page.includes('待决定 · 请在60秒内选择'));
  assert(!page.includes('if(effectBox&&phase!=="waiting"&&phase!=="opening"&&phase!=="ended"'));
 }
});


test('player-side rebel chat omits the linkable player ID while host records retain it',()=>{
 assert(state.includes('return rebelled?{...m,player_id:null,seat:0,sender_name:"反水者",sender_type:"wolf_rebel"}:m;'));
 assert(state.includes('if(rebelled)return {...m,seat:0,sender_name:"反水者",sender_type:"wolf_rebel"}'));
});

test('host usage history includes conflict rulings without exposing them to players', () => {
  const hostFilter='.eq("audience","host").or("event_type.like.awakening_%,event_type.like.effect_card_%,event_type.eq.player_action_submitted,event_type.eq.conflict_rule_applied")';
  assert.ok(state.includes(hostFilter),'authorized host usage history must include conflict rulings');
  assert.equal(state.split('event_type.eq.conflict_rule_applied').length-1,1,'conflict event filter must be host-only');
  assert.match(state,/q=q\.gte\("created_at",new Date\(gameStartMs\)\.toISOString\(\)\)/);
});
