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
  assert.ok(scripts.length >= 4, 'expected the page inline scripts to be present');
  for (const [, , source] of scripts) assert.doesNotThrow(() => new Function(source));
});

test('projection presets are limited to castle and circular layouts', () => {
  assert.doesNotMatch(html, /id="compactScreenLayout"/);
  assert.match(html, /const layout=p\?\.layout==='plaque'\?'plaque':'circle'/);
  assert.match(html, /name:'环形预设',layout:'circle'/);
  assert.match(html, /p\.layout==='plaque'/);
  assert.match(html, /row\.preset\?\.layout==='plaque'\?'plaque':'circle'/);
  assert.match(html, /async function refreshCloudPresetList/);
  assert.match(html, /cloudPresets=data\.presets\|\|\[\]/);
});

test('cloud projection preset manager uses the persisted host session and selected preset layout', () => {
  assert.match(html, /acho_ww_host_session_v1/);
  assert.match(html, /roomCode:session\.code,hostToken:session\.host/);
  assert.match(html, /SUPABASE_URL='https:\/\/yukyfbxyhpkoaxrgvxfs\.supabase\.co'/);
  assert.match(html, /fetch\(window\.__ACHO_SCREEN_PRESET_SUPABASE_URL\+'\/functions\/v1\/acho-screen-presets'/);
  assert.match(html, /const layout=row\.preset\?\.layout==='plaque'\?'plaque':'circle'/);
  assert.match(html, /__applyServerScreenPreset\(p\.id,p\.layout,mode\)/);
  assert.doesNotMatch(html, /compactScreenLayout/);
});

test('projection preview supports 6 through 20 players with circular and two-row plaque layouts', () => {
  const select = html.match(/<select id="compactPreviewCount"[\s\S]*?<\/select>/);
  assert.ok(select, 'preview player count selector must exist');
  const counts = [...select[0].matchAll(/<option value="(\d+)"/g)].map(x => Number(x[1]));
  assert.deepEqual(counts, Array.from({ length: 15 }, (_, i) => i + 6));
  assert.match(html, /i\*2\*Math\.PI\/previewCount/);
  assert.match(html, /const previewColumns=Math\.ceil\(previewCount\/2\)/);
  assert.match(html, /gridTemplateRows='repeat\(2,minmax\(0,1fr\)\)'/);
  assert.match(html, /previewGrid=plaqueLayout/);
});

test('background manager supports thumbnails and independent removal', () => {
  for (const id of ['compactUnifiedBgThumb', 'compactDayBgThumb', 'compactNightBgThumb',
    'compactRemoveUnifiedBg', 'compactRemoveDayBg', 'compactRemoveNightBg']) {
    assert.ok(html.includes('id="' + id + '"'), id + ' should exist');
  }
  assert.match(html, /p\[key\]=null/);
  assert.match(html, /function updateBackgroundControls\(p\)/);
});

test('uploaded images retain the 5 MB limit and are compressed where supported', () => {
  assert.match(html, /imageMaxBytes=5\*1024\*1024/);
  assert.match(html, /canvas\.toBlob\(r,'image\/webp',\.78\)/);
  assert.match(html, /blob\.size>1500\*1024/);
  assert.match(html, /const imageMaxBytes=5\*1024\*1024/);
  assert.match(html, /if\(file\.size>imageMaxBytes\)/);
  assert.match(html, /cloudPreset\('upload_image',\{id:p\.id,field,dataUrl:value\}\)/);
});

test('projection settings remain locked after a game starts', () => {
  assert.match(html, /if\(await checkLock\(\)\)\{locked=true;btn.disabled=true;throw Error\(/);
});

test('vote submission supports abstain, changing a vote, and deadline enforcement', () => {
  assert.match(day, /const abstain=b\.abstain===true/);
  assert.match(day, /actions\.filter\(\(a:any\)=>!\(a\.playerId===actor\.id&&a\.kind===expected\)\)/);
  assert.match(day, /Date\.now\(\)>=Number\(e\.dayFlow\.deadline\|\|0\)/);
  assert.match(day, /for\(const p of eligible\)if\(!seen\.has\(p\.id\)\)submissions\.push\(\{kind,playerId:p\.id,target:null,abstain:true\}\)/);
});

test('normal vote and runoff timers remain 20 and 10 seconds', () => {
  assert.match(day, /deadline:voteNow\+\(isRunoff\?10000:20000\)/);
  assert.match(day, /deadline:runoffNow\+10000/);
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

test('circular seats scale down at high player counts and card number plates stay in their row', () => {
  assert.match(html, /dataset\.playerCount=String\(count\)/);
  assert.match(html, /--screen-circle-seat-scale/);
  assert.match(html, /data-screen-layout="circle"[^}]*var\(--screen-circle-seat-scale,1\)/);
  assert.match(html, /data-screen-layout="cards"[^}]*screen-seat\{position:relative/);
});

test('projection settings fail closed when room state cannot be verified', () => {
  assert.match(html, /无法连接服务器确认本局状态，投屏设置暂时锁定/);
  assert.match(html, /catch\(e\)\{window\.__compactSettingsLockReason=.*return true\}/);
});

test('color controls drive the live projection preview', () => {
  for (const id of ['compactSeatBorder', 'compactAvatarBorder', 'compactInfoBorder',
    'compactSeatFill', 'compactTextColor', 'compactAliveColor', 'compactDeadColor']) {
    assert.ok(html.includes(id), id + ' should be wired to preview');
  }
  assert.match(html, /compactSeatBorder[^}]*renderPreview/);
  assert.match(html, /center\.style\.borderColor=v\.infoBorder/);
});

test('real projection selects day and night backgrounds from the active scene', () => {
  assert.match(html, /screen\.classList\.contains\('stage-night'\)\?p\.nightBackground:p\.dayBackground/);
  assert.match(html, /__applyServerScreenPreset\(p\.activeScreenPresetId\|\|''/);
});

test('projection background images are stored in IndexedDB, not Base64 localStorage', () => {
  assert.match(html, /indexedDB\.open\(DB_NAME,1\)/);
  assert.match(html, /createObjectStore\(STORE\)/);
  assert.match(html, /objectStore\(STORE\)\.put\(\{blob,type:blob\.type,updatedAt:Date\.now\(\)\}/);
  assert.match(html, /__idbImage/);
  assert.match(html, /URL\.createObjectURL\(record\.blob\)/);
  assert.match(html, /URL\.revokeObjectURL\(url\)/);
});

test('legacy Base64 backgrounds migrate automatically to IndexedDB references', () => {
  assert.match(html, /value\.startsWith\('data:image\/'\)/);
  assert.match(html, /const key=await put\(p\.id\|\|'system-default-gothic',field,value\)/);
  assert.match(html, /localStorage\.setItem\(KEY,JSON\.stringify\(all\.map/);
  assert.match(html, /await window\.__screenPresetImageStore\.hydrate\(active\(\)\)/);
});

test('screen rendering loads shared cloud presets before applying them', () => {
  assert.match(html, /window\.__applyServerScreenPreset=async function/);
  assert.match(html, /action:'list'/);
  assert.match(html, /const preset=\{\.\.\.row\.preset,id:row\.id,name:row\.name\}/);
  assert.match(html, /apply\(preset,layout\)/);
  assert.match(html, /await window\.__applyServerScreenPreset\(p\.activeScreenPresetId/);
  assert.match(html, /__applyServerScreenPreset\(p\.id,p\.layout,mode\)/);
});

test('IndexedDB failures are reported without silently opening an empty preset', () => {
  assert.match(html, /读取本地投屏背景失败：/);
  assert.match(html, /catch\(e\)\{alert\('读取本地投屏背景失败：'/);
});

test('plaque preview uses the dedicated frame image and keeps seat labels with player names', () => {
  assert.match(html, /plaqueLayout\?'.*assets\/plaque\/file_00000000684482078a0ca2a7ed5df020\.png/);
  assert.match(html, /nameRow\.append\(seat,name\);el\.append\(av,nameRow,status\)/);
  assert.match(html, /previewGrid\?'clamp\(42px,5vw,76px\)'/);
  assert.match(html, /top:'\+\(plaqueLayout\?'76%'/);
});

test('circle preview uses the live projection seat and avatar scale rules', () => {
  assert.match(html, /clamp\(116px,8\.8vw,158px\)/);
  assert.match(html, /clamp\(76px,6\.1vw,106px\)/);
  assert.match(html, /50\+43\*Math\.cos\(-Math\.PI\/2\+i\*2\*Math\.PI\/previewCount\)/);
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

test('removing a test bot keeps manual role mode and remaps human assignments', () => {
  const removeStart = host.indexOf('action==="remove_test_bot"');
  const removeEnd = host.indexOf('action==="lock_seat"', removeStart);
  const block = host.slice(removeStart, removeEnd);
  assert.match(block, /nextAssignments\[String\(newSeat\)\]=e\.manualAssignments\[String\(oldSeat\)\]/);
  assert.match(block, /e\.manualAssignments=nextAssignments/);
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
  assert.match(host, /deadline:speakerSeats\.length\?now\+20000:0/);
  assert.match(host, /speakerDuration:20000/);
  assert.match(host, /flow\.deadline=now\+300000/);
  assert.match(host, /flow\.deadline=Date\.now\(\)\+20000;e\.phase="voting"/);
  assert.match(host, /flow\.stage==="discussion"[\s\S]{0,220}flow\.deadline=now\+20000/);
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
  assert.match(day, /flow\.deadline=Date\.now\(\)\+20000;flow\.speakerDuration=20000/);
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

test('projection preset images upload to shared server storage', () => {
  assert.match(html, /async function uploadPresetImages\(p\)/);
  assert.match(html, /cloudPreset\('upload_image',\{id:p\.id,field,dataUrl:value\}\)/);
  assert.match(html, /p\[field\]=result\.url/);
  assert.match(html, /visual\[field\]=result\.url/);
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
  assert.ok(day.includes('role==="seer"&&String(p.awakeningBaseRole'));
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
