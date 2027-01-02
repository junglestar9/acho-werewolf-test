const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{stripTypeScriptTypes}=require('node:module');
const source=fs.readFileSync('backend/acho-werewolf-room/index.ts','utf8');
function mockRoom(){
 const records={ww_rooms:[{id:'fixture-room-id',room_code:'123456',status:'waiting',phase:'waiting',version:1,max_players:12,expires_at:new Date(Date.now()+3600000).toISOString(),deleted_at:null,engine_state:{lockedSeats:[]},public_state:{status:'waiting'},host_state:{big:'never selected'}}],ww_players:[]},calls=[];
 const db={from(table){let action='read',columns='*',value,filters=[],single=false;
  const b={
   select(c){columns=c;return b},eq(k,v){filters.push(row=>k==='private_state->>joinRequestId'?row.private_state?.joinRequestId===v:row[k]===v);return b},is(k,v){filters.push(row=>row[k]===v);return b},order(){return b},maybeSingle(){single=true;return b},single(){single=true;return b},
   update(v){action='update';value=v;return b},insert(v){action='insert';value=v;return b},
   then(resolve,reject){try{calls.push({table,action,columns});const matched=records[table].filter(row=>filters.every(f=>f(row)));let rows=matched;
     if(action==='insert'){const row={id:'fixture-player-'+(records.ww_players.length+1),...value};records[table].push(row);rows=[row]}
     if(action==='update')rows.forEach(row=>Object.assign(row,value));
     const projected=rows.map(row=>{if(columns==='*')return {...row};const obj={};for(const c of columns.split(',')){if(c==='lockedSeats:engine_state->lockedSeats')obj.lockedSeats=row.engine_state?.lockedSeats;else if(c==='joinRequestId:private_state->>joinRequestId')obj.joinRequestId=row.private_state?.joinRequestId;else obj[c]=row[c]}return obj});
     resolve({data:single?projected[0]||null:projected,error:null});
    }catch(e){reject(e)}}
  };return b}};
 let handler;const code=stripTypeScriptTypes(source).replace(/^import.*$/gm,'');new Function('createClient','Deno',code)(()=>db,{env:{get:()=> 'fixture-only-not-a-secret'},serve:fn=>{handler=fn}});
 const run=async body=>{const r=await handler(new Request('https://fixture.invalid/join',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'join_room',roomCode:'123456',...body})}));return{status:r.status,...await r.json()}};
 return {run,calls,records};
}
test('fast join returns confirmed seat and token without loading room snapshots or full private player state twice',async()=>{
 const {run,calls,records}=mockRoom();const req={name:'fixture',joinRequestId:'a'.repeat(32),fastJoin:true};
 const a=await run(req);assert.equal(a.status,201);assert.equal(a.me.seat,1);assert(a.playerToken);assert.equal(records.ww_players.length,1);
 assert.equal(calls.filter(c=>c.table==='ww_rooms'&&c.action==='read').length,1);assert.equal(calls.filter(c=>c.table==='ww_players'&&c.action==='read').length,1);assert.equal(calls.filter(c=>c.table==='ww_players'&&c.action==='insert').length,1);
 assert(!calls.some(c=>c.action==='read'&&(c.columns==='*'||c.columns.split(',').includes('private_state'))));
 assert.equal(a.room.players.length,1);assert.equal(a.room.players[0].token_hash,undefined);assert.equal(a.room.players[0].private_state,undefined);
 const b=await run(req);assert.equal(b.resumed,true);assert.equal(b.playerToken,a.playerToken);assert.equal(b.me.id,a.me.id);assert.equal(records.ww_players.length,1);
 records.ww_rooms[0].status='in_game';const c=await run({resumeToken:a.playerToken,fastJoin:true});assert.equal(c.resumed,true);assert.equal(c.me.id,a.me.id);assert.equal(c.playerToken,a.playerToken);
 const bad=await run({resumeToken:'not-the-token',fastJoin:true});assert.equal(bad.status,403);
 const rejected=await run({name:'other',joinRequestId:'b'.repeat(32),fastJoin:true});assert.equal(rejected.status,409);assert.equal(records.ww_players.length,1);
});
test('older clients still get a fresh lightweight roster',async()=>{const {run,calls}=mockRoom();const a=await run({name:'legacy',joinRequestId:'c'.repeat(32)});assert.equal(a.status,201);assert.equal(a.room.players[0].name,'legacy');assert.equal(calls.filter(c=>c.table==='ww_rooms'&&c.action==='read').length,2);assert.equal(calls.filter(c=>c.table==='ww_rooms'&&c.action==='update').length,1);});
test('all pages use nonblocking font and stable join retry; transparent PNG fallback is preserved',()=>{for(const n of ['index','host','player']){const s=fs.readFileSync('crossborder-v1/'+n+'.html','utf8');assert(s.includes('media="print" onload="this.media=\'all\'"'));assert(s.includes('fastJoin:true'));assert(s.includes('seat_race_retry_join'));assert(s.includes('joinPendingStatus'));assert(s.includes('fast/lobby-title-v1.webp'));assert(s.includes('assets/entry-gothic/lobby-title.png'));assert(s.includes('resumeToken:s.player'));}});
