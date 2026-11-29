#!/usr/bin/env python3
"""Guard projection-state privacy and host-controlled presentation invariants."""
from pathlib import Path
import re

state = Path("supabase/functions/acho-werewolf-state/index.ts").read_text(encoding="utf-8")
host = Path("supabase/functions/acho-werewolf-host/index.ts").read_text(encoding="utf-8")
page = Path("crossborder-v1/index.html").read_text(encoding="utf-8")

def require(condition, message):
    if not condition:
        raise SystemExit("FAIL: " + message)
    print("PASS: " + message)

# Isolate the public projection response branch, not the host/player responses.
start = state.find('if(mode==="screen"){')
end = state.find('\n  if(mode==="host"){', start)
require(start >= 0 and end > start, "screen response branch exists")
screen = state[start:end]

require('const topic=String(b.screenTopic||"")' in screen and
        'eq(topic,r.screen_topic)' in screen and
        'invalid_screen_token' in screen,
        "projection requests require the room screen token")

# The public player serializer must not include role or private state.
pub_match = re.search(r'const pub=\(p:any\)=>\(\{([^}]*)\}\)', state)
require(pub_match is not None, "public player serializer exists")
pub_fields = pub_match.group(1)
require(not re.search(r"\brole\s*:", pub_fields) and
        not re.search(r"\broleName\s*:", pub_fields) and
        not re.search(r"\bprivate_state\s*:", pub_fields),
        "normal public player payload excludes role and private-state fields")

# Role-bearing fields may only be added inside the ended-game victory branch.
role_write = screen.find('state.players=(ps||[]).map((p:any)=>({...pub(p),role:p.role,roleName:NAMES[p.role]}))')
victory_guard = screen.find('if(scene==="victory"&&r.status==="ended")')
require(victory_guard >= 0 and role_write > victory_guard,
        "role details are added only after game-ended victory guard")
require('scene==="victory"?"id,seat,display_name,is_alive,is_online,role,private_state"' in screen,
        "role/private columns are selected only for victory scene")

require('r.engine_state?.rules?.revealVotes===true' in screen and
        '!["voting","runoff"].includes(r.phase)' in screen and
        '(scene==="results"||dayVoteResolved)' in screen,
        "vote details require revealVotes and cannot appear during active voting")
require('dayFlow:r.engine_state?.dayFlow?' in screen,
        "projection receives only the explicitly mapped public day-flow fields")

# Host presentation API must validate scenes and prevent premature victory screens.
require('action==="set_screen_presentation"' in host,
        "host presentation action exists")
require('if(!SCENES.includes(scene))return out({error:"invalid_screen_scene"},400)' in host,
        "host presentation action validates scene names")
require('if(scene==="victory"&&status!=="ended")return out({error:"game_not_ended"},409)' in host,
        "host cannot manually force victory before game ends")
require('if(mode==="auto"){hs.manualScreenScene=null;}' in host,
        "returning to automatic mode clears manual scene override")

# Front-end control should send changes to the server and use nonce for replay.
require("host('set_screen_presentation',{mode:'auto'})" in page and
        "host('set_screen_presentation',{mode:'manual'" in page,
        "host UI sends automatic/manual mode changes to server")
require("p.screenAnimationNonce||0" in page,
        "projection animation key includes server replay nonce")


require('if(![1,2,3].includes(preset))return out({error:"invalid_screen_preset"},400)' in host,
        "host preset API accepts presets one, two and three")
require('screenPreset:[1,2,3].includes(Number(hs.screenPreset))?Number(hs.screenPreset):1' in screen,
        "screen response forwards all three supported presets")
require('data-screen-preset="3"' in page and
        'preset-three' in page and
        "screen.classList.toggle('preset-three',v==='3')" in page,
        "third preset has an independent host control and projection style")
require("sceneId==='night'?'stage-night'" in page and
        "['day','speech','elimination'].includes(sceneId)?'stage-dawn'" in page and
        "['voting','runoff','results'].includes(sceneId)?'stage-vote'" in page,
        "projection stage lighting follows canonical game scene identifiers")


require("playersLayer.classList.toggle('roster-compact',rosterCount>=15)" in page and
        "playersLayer.classList.toggle('roster-medium',rosterCount>=9&&rosterCount<15)" in page and
        "playersLayer.classList.toggle('roster-open',rosterCount<9)" in page,
        "projection roster selects open, medium and compact layouts from live player count")
require("#screen.preset-three #screenPlayers.roster-compact .screen-player" in page and
        "#screen.preset-three #screenPlayers.roster-medium .screen-player" in page,
        "third preset provides separate compact and medium seat sizing")
require("count<=6?39:count<=12?43:47" in page and
        "count<=6?39:count<=12?44:48" in page,
        "player seat ellipse expands for larger rosters")


require("#screen.preset-three:not(.hidden)" in page and
        "aspect-ratio:16/9!important" in page and
        "width:min(100vw,177.7778vh)!important" in page,
        "third preset projection canvas keeps a centered 16:9 aspect ratio")
require("@media(max-height:420px) and (orientation:landscape)" in page and
        "#screen.preset-three #screenPlayers.roster-compact .screen-player" in page,
        "third preset includes short-landscape and compact mobile casting rules")
require("count<=6?39:count<=12?45:49" in page and
        "count<=6?39:count<=12?46:49" in page,
        "third preset increases seat ellipse spacing for larger player counts")

print("All projection security and control checks passed.")
