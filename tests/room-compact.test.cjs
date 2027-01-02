const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{stripTypeScriptTypes}=require('node:module');
const dir='backend/acho-werewolf-state/';
const src=fs.readFileSync(dir+'index.ts','utf8').replace(/^import .+;\r?\n/gm,'');
const deps=['flame-grace.js','faction-runtime.js','screen-online-status.js'].map(name=>fs.readFileSync(dir+name,'utf8').replace(/^export /gm,'')).join('\n');
const handlerCode=stripTypeScriptTypes(src,{mode:'strip'});
function mock(status='in_game'){
 const avatar='data:image/webp;base64,'+'A'.repeat(100000);
 const me={id:'p1',seat:1,display_name:'fixture1',role:'villager',is_alive:true,is_online:true,updated_at:new Date().toISOString(),private_state:{avatar,customAvatar:avatar}};
 const roster=Array.from({length:20},(_,j)=>({id:'p'+(j+1),seat:j+1,name:'fixture'+(j+1),alive:j!==4,role:'villager',eliminatedRound:j===4?1:null}));
 const room={id:'room1',room_code:'123456',expires_at:new Date(Date.now()+3600000).toISOString(),status,phase:status==='waiting'?'waiting':'day',version:4,public_state:{players:roster,round:2},host_state:{},engine_state:{players:roster,round:2,phase:status==='waiting'?'waiting':'day',nightHistory:[],dayVoteHistory:[],actions:[]}};
 const calls=[];const db={from(table){let cols='',filters={};const b={select(c){cols=c;return b},eq(k,v){filters[k]=v;return b},is(){return b},filter(){return b},in(){return b},gte(){return b},order(){return b},limit(){return b},maybeSingle(){return b},then(resolve,reject){try{calls.push({table,cols,filters});let data=null;
 if(table==='ww_rooms')data=cols==='version'?{version:room.version}:structuredClone(room);
 if(table==='ww_players'){if(cols.includes('avatar:private_state'))data=roster.map(p=>({id:p.id,avatar,customAvatar:avatar}));else if(cols==='id')data={id:me.id};else if(cols.includes('private_state,updated_at'))data=filters.token_hash===require('node:crypto').createHash('sha256').update('fixture-token').digest('hex')?structuredClone(me):null;else data=[];}
 if(table==='ww_events')data=cols==='created_at'?null:[];
 if(table==='ww_wolf_chat')data=[];
 return Promise.resolve({data,error:null}).then(resolve,reject)}catch(e){return Promise.reject(e).then(resolve,reject)}}};return b}};
 let handler;new Function('Deno','createClient','require',deps+'\n'+handlerCode)({env:{get:()=>''},serve:h=>{handler=h}},()=>db,require);
 const run=async(compact,token='fixture-token')=>{const response=await handler(new Request('http://fixture',{method:'POST',body:JSON.stringify({roomCode:'123456',mode:'player',playerToken:token,compactPlayerRoster:compact})}));const body=await response.json();assert.equal(response.status,token==='fixture-token'?200:403,JSON.stringify(body).slice(0,1200));return body};
 return {run,calls,avatar};
}
for(const status of ['waiting','in_game'])test('compact player roster retains own avatar, seats, current state and auth in '+status,async()=>{const {run,calls,avatar}=mock(status);const old=await run(false);assert(old.publicState.players.every(x=>x.avatar===avatar));assert.equal(old.me.avatar,avatar);assert.equal(calls.filter(x=>x.cols.includes('avatar:private_state')).length,1);calls.length=0;const fast=await run(true);assert.equal(calls.filter(x=>x.cols.includes('avatar:private_state')).length,0);assert.equal(fast.me.avatar,avatar);assert.equal(fast.me.customAvatar,avatar);assert.equal(fast.publicState.players.length,20);assert(fast.publicState.players.every(p=>!('avatar'in p)&&!('customAvatar'in p)));const simplify=x=>{const copy=structuredClone(x);delete copy.serverNow;copy.publicState.players.forEach(p=>{delete p.avatar;delete p.customAvatar});return copy};assert.deepEqual(simplify(fast),simplify(old));assert(JSON.stringify(fast).length<JSON.stringify(old).length*.1);assert.equal((await run(true,'invalid-token')).error,'invalid_player_token');console.log('fixture '+status+': '+JSON.stringify(old).length+' -> '+JSON.stringify(fast).length+' bytes');});
