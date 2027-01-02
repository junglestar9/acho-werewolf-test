const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const paths=['backend/acho-werewolf-day/faction-runtime.js','backend/acho-werewolf-resolve/acho-werewolf-effects/faction-runtime.js','backend/acho-werewolf-player/acho-werewolf-effects/faction-runtime.js','backend/acho-werewolf-state/faction-runtime.js'];
const roles=(spec)=>spec.flatMap(([role,n,faction])=>Array.from({length:n},(_,i)=>({id:role+i,role,alive:true,...(faction?{faction}:{})})));
const cases=[
['602918: two villagers plus two gods vs three wolves continues',roles([['villager',2],['seer',1],['witch',1],['wolf',3]]),null],
['three against three continues',roles([['villager',1],['seer',1],['witch',1],['wolf',3]]),null],
['two living good vs three dark still continues',roles([['villager',1],['seer',1],['wolf',3]]),null],
['two living good vs twelve dark still continues',roles([['villager',1],['seer',1],['wolf',12]]),null],
['all villagers eliminated still loses',roles([['seer',2],['witch',1],['wolf',1]]),'黑暗阵营'],
['all gods eliminated still loses',roles([['villager',3],['wolf',1]]),'黑暗阵营'],
['all dark eliminated takes precedence',roles([['villager',1],['seer',1]]),'光明阵营'],
['converted god and numerical disadvantage still continue',roles([['villager',1,'good'],['seer',1,'good'],['witch',1,'wolf'],['wolf',2,'wolf']]),null],
['converted wolf counts toward good',roles([['villager',1,'good'],['seer',1,'good'],['wolf',1,'good'],['wolf',2,'wolf']]),null]];
for(const path of paths){const src=fs.readFileSync(path,'utf8').replace(/^export /gm,'');const evaluate=new Function(src+'\nreturn evaluateFactionVictory;')();for(const [label,p,expected] of cases)test(path+' '+label,()=>{for(const mode of ['parity','edge','city']){const result=evaluate(p,{victoryMode:mode});assert.equal(result?.winner||null,expected,JSON.stringify(result))}})}
