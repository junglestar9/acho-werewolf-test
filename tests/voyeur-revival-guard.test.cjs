const fs=require('node:fs'),assert=require('node:assert/strict'),vm=require('node:vm');
const src=fs.readFileSync('backend/acho-werewolf-player/index.ts','utf8');
const q=src.slice(src.indexOf('// SHIJIAN:'),src.indexOf('// FANSHUI is explicitly'));
const m=q.match(/const currentLifeFlags=(.*);\n    const targetIsEliminated=(.*);/);
assert(m,'current life guard not found');
const code=m[1].replaceAll('(value:any)','(value)'),expr=m[2].replaceAll('(value:any)','(value)');
const allowed=(targetRow,engineTarget)=>vm.runInNewContext('const currentLifeFlags='+code+';'+expr,{targetRow,engineTarget});
for(const row of [
 [{is_alive:true},{alive:true},false,'revived living player'],
 [{is_alive:true},{alive:true,is_alive:true},false,'living player'],
 [{is_alive:false},{alive:false},true,'eliminated player'],
 [{is_alive:false},{alive:false,is_alive:false},true,'eliminated player both engine flags'],
 [{is_alive:true},{alive:false},false,'inconsistent read'],
 [{is_alive:false},{alive:true},false,'inconsistent revival read'],
 [{is_alive:false},undefined,true,'only persisted current death'],
 [{is_alive:true},undefined,false,'only persisted current life'],
 [{},undefined,false,'no current life data'],
 [{is_alive:false},{alive:false,is_alive:true},false,'conflicting engine flags']
]){assert.equal(allowed(row[0],row[1]),row[2],row[3]);console.log('PASS',row[3]);}
assert(!q.includes('eliminatedInHistory')&&!q.includes('targetRow.is_alive=false')&&!q.includes('engineTarget.alive=false'),'history still mutates life');
assert(q.includes('p_player_updates:[{player_id:actor.id,private_state:privateState}]'),'voyeur alters a target record');
console.log('PASS no target mutation or historic death override');
