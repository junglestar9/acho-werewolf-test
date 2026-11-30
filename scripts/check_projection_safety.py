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


require('if(![1,2,3,4].includes(preset))return out({error:"invalid_screen_preset"},400)' in host,
        "host preset API accepts presets one through four")
require('screenPreset:[1,2,3,4].includes(Number(r.host_state?.screenPreset))?Number(r.host_state.screenPreset):1' in screen,
        "screen response forwards all four supported presets")
require('data-screen-preset="3"' in page and
        'preset-three' in page and
        "screen.classList.toggle('preset-three',v==='3')" in page,
        "third preset has an independent host control and projection style")

require('data-screen-preset="4"' in page and
        "preset-four" in page and
        "screen.classList.toggle('preset-four',v==='4')" in page,
        "fourth preset has an independent host control and projection style")
require("presetFour=$('screen').classList.contains('preset-four')" in page and
        "seatX=isLeft?7:93" in page and
        "seatY=sideCount<=1?50:7+(row/(sideCount-1))*86" in page,
        "fourth preset distributes player seats in two vertical side columns")
require("#screen.preset-four:not(.hidden)" in page and
        "#screen.preset-four .screen-center-panel" in page,
        "fourth preset retains a separate central stage and 16:9 projection canvas")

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
require("count<=6?39:count<=12?45:47" in page and
        "count<=6?39:count<=12?43:44" in page,
        "player seat ellipse expands for larger rosters")


require("#screen.preset-three:not(.hidden)" in page and
        "aspect-ratio:16/9!important" in page and
        "width:min(100vw,177.7778vh)!important" in page,
        "third preset projection canvas keeps a centered 16:9 aspect ratio")
require("#screen.preset-three .screen-center-panel" in page and
        "overflow-y:auto!important" in page and
        "pointer-events:auto!important" in page and
        "white-space:pre-wrap!important" in page and
        "overflow-wrap:anywhere!important" in page,
        "third preset long scene titles and announcements wrap and remain scroll-readable")
require("#screen.preset-three .screen-side" in page and
        "max-height:82%!important" in page and
        "#screen.preset-three .screen-footer span" in page,
        "third preset side panels and footer constrain long host text within their safe areas")
require("@media(max-height:420px) and (orientation:landscape)" in page and
        "#screen.preset-three #screenPlayers.roster-compact .screen-player" in page,
        "third preset includes short-landscape and compact mobile casting rules")
require("count<=6?39:count<=12?45:47" in page and
        "count<=6?39:count<=12?43:44" in page,
        "third preset increases seat ellipse spacing for larger player counts")


# Approximate third-preset seat collision regression in normalized stage coordinates.
# The production code uses independent horizontal and vertical ellipse radii.
# Card dimensions are normalized against the central stage, not the full canvas.
import math
roster_cases = [
    # count, rx, ry, card width / stage width, card height / stage height
    (4, 0.39, 0.39, 0.070, 0.138),
    (8, 0.39, 0.39, 0.070, 0.138),
    (12, 0.45, 0.43, 0.058, 0.119),
    (16, 0.47, 0.44, 0.050, 0.104),
    (20, 0.47, 0.44, 0.050, 0.104),
]
center = (0.5, 0.5, 0.42, 0.30)
for count, rx, ry, card_w, card_h in roster_cases:
    rects = []
    for seat in range(count):
        angle = math.radians(-90 + seat * 360 / count)
        x = 0.5 + rx * math.cos(angle)
        y = 0.5 + ry * math.sin(angle)
        rects.append((x-card_w/2, y-card_h/2, x+card_w/2, y+card_h/2))
    for i, a in enumerate(rects):
        require(a[0] >= 0 and a[1] >= 0 and a[2] <= 1 and a[3] <= 1,
                f"third preset {count}-player seats remain inside central stage")
        for b in rects[i+1:]:
            overlap_x = min(a[2],b[2]) - max(a[0],b[0])
            overlap_y = min(a[3],b[3]) - max(a[1],b[1])
            require(not (overlap_x > 0 and overlap_y > 0),
                    f"third preset {count}-player seat cards do not overlap")
        overlap_x = min(a[2],center[0]+center[2]/2) - max(a[0],center[0]-center[2]/2)
        overlap_y = min(a[3],center[1]+center[3]/2) - max(a[1],center[1]-center[3]/2)
        require(not (overlap_x > 0 and overlap_y > 0),
                f"third preset {count}-player seats clear the central message panel")

print("All projection security and control checks passed.")
