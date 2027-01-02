const fs=require('node:fs'),assert=require('node:assert/strict');
for(const page of ['host','player','index']){
const html=fs.readFileSync('crossborder-v1/'+page+'.html','utf8');
const parts=[...html.matchAll(/const hasBorrowedNightSkill=living\.some\(x=>\[x\.copiedRole,x\.stolenRoleSkill,x\.privateState\?\.copiedRole,x\.privateState\?\.stolenRoleSkill\]\.includes\(active\)\);/g)];
assert.equal(parts.length,2,page+' missing both guards');
for(const part of parts){const relevant=new Function('living','active',part[0]+'return hasBorrowedNightSkill;');for(const role of ['witch','seer']){assert.equal(relevant([{role}],role),false);for(const field of ['copiedRole','stolenRoleSkill']){assert(relevant([{role},{[field]:role}],role));assert(relevant([{role},{privateState:{[field]:role}}],role));}}}
assert(html.includes('completed=!hasBorrowedNightSkill&&acts.some'),page+' witch early completion not protected');assert(html.includes('completed=!hasBorrowedNightSkill&&seers.length'),page+' seer early completion not protected');assert(html.includes("host('role_turn_timeout_fallback'"),page+' timeout fallback missing');
}
console.log('PASS three test pages: borrowed witch/seer wait full role duration');
