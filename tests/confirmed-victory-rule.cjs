const fs=require('node:fs'),assert=require('node:assert/strict');
const paths=["backend/acho-werewolf-day/faction-runtime.js","backend/acho-werewolf-resolve/acho-werewolf-effects/faction-runtime.js","backend/acho-werewolf-player/acho-werewolf-effects/faction-runtime.js"];
const cases=[["wolves all out",["villager","seer"],"光明阵营"],["wolf zero even gods zero",["villager"],"光明阵营"],["zero gods",["wolf","villager","villager"],"黑暗阵营"],["zero villagers",["wolf","seer","witch"],"黑暗阵营"],["strict fewer villagers",["wolf","wolf","villager","seer","witch","hunter"],"黑暗阵营"],["equal continues",["wolf","wolf","villager","villager","seer"],null],["villagers more continues",["wolf","villager","villager","hunter"],null]];
let checks=0;
for(const path of paths){
 const code=fs.readFileSync(path,'utf8');
 const evaluate=new Function(code.replace(/\bexport\s+/g,'')+'\nreturn evaluateFactionVictory;')();
 for(const mode of ['parity','edge','city']){
  for(const [label,roles,winner] of cases){
   const players=roles.map((role,i)=>({id:String(i),role,alive:true}));
   assert.equal(evaluate(players,{victoryMode:mode})?.winner??null,winner,path+' '+mode+' '+label);
   checks++;
  }
 }
 assert.equal(evaluate([{id:'1',role:'wolf',alive:false},{id:'2',role:'villager',alive:true},{id:'3',role:'seer',alive:true}],{})?.winner,'光明阵营');checks++;
}
console.log('Confirmed victory rule checks:',checks);
