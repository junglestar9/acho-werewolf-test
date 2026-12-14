import { createClient } from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
const clean=(v:unknown,n:number)=>String(v??"").trim().slice(0,n);
const sha=async(v:string)=>{const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")};
async function authorized(codeValue:unknown,tokenValue:unknown){
 const code=clean(codeValue,6),token=clean(tokenValue,512);if(!/^\d{6}$/.test(code)||!token)return false;
 const {data:r,error}=await db.from("ww_rooms").select("id,host_token_hash,expires_at").eq("room_code",code).is("deleted_at",null).maybeSingle();if(error)throw error;
 if(!r||new Date(r.expires_at).getTime()<=Date.now())return false;
 const hash=await sha(token);
 const {data:ss,error:se}=await db.from("ww_host_sessions").select("id,last_seen_at").eq("room_id",r.id).eq("session_token_hash",hash).is("released_at",null).maybeSingle();if(se)throw se;
 if(ss){if(Date.now()-new Date(ss.last_seen_at||0).getTime()>10000){const {error:e}=await db.from("ww_host_sessions").update({last_seen_at:new Date().toISOString()}).eq("id",ss.id);if(e)throw e;}return true;}
 const {count,error:ce}=await db.from("ww_host_sessions").select("id",{count:"exact",head:true}).eq("room_id",r.id);if(ce)throw ce;if((count||0)>0)return false;
 const expected=String(r.host_token_hash||"");if(hash.length!==expected.length)return false;let diff=0;for(let i=0;i<hash.length;i++)diff|=hash.charCodeAt(i)^expected.charCodeAt(i);return diff===0;
}
function validate(v:Record<string,unknown>){
 const type=clean(v.conflict_type,30),a=clean(v.item_a,100),b=clean(v.item_b,100),resolution=clean(v.resolution,30);
 if(!["skill_skill","card_card","card_skill"].includes(type)||!a||!b||a.toLowerCase()===b.toLowerCase())throw new Error("invalid_conflict_pair");
 if(!["first_distributed","host_choice","item_a","item_b","both_cancel","both_apply"].includes(resolution))throw new Error("invalid_resolution");
 return {conflict_type:type,item_a:a,item_b:b,resolution,priority_note:clean(v.priority_note,500)};
}
Deno.serve(async(req)=>{if(req.method==="OPTIONS")return new Response("ok",{headers:cors});if(req.method!=="POST")return reply({error:"method_not_allowed"},405);
 try{const body=await req.json();if(!await authorized(body.roomCode,body.hostToken))return reply({error:"host_auth_required"},401);const action=clean(body.action,30);
 if(action==="list"){const {data,error}=await db.from("acho_conflict_rules").select("*").order("conflict_type").order("item_a").order("item_b");if(error)throw error;return reply({ok:true,rules:data||[]});}
 if(action==="create"){const rule=validate(body.rule||{});const {data,error}=await db.from("acho_conflict_rules").insert(rule).select("*").single();if(error){if(error.code==="23505")return reply({error:"conflict_rule_exists"},409);throw error;}return reply({ok:true,rule:data},201);}
 if(action==="update"){const id=clean(body.id,64);if(!/^[0-9a-f-]{36}$/i.test(id))return reply({error:"invalid_id"},400);const rule=validate(body.rule||{});const {data,error}=await db.from("acho_conflict_rules").update({...rule,updated_at:new Date().toISOString()}).eq("id",id).select("*").maybeSingle();if(error){if(error.code==="23505")return reply({error:"conflict_rule_exists"},409);throw error;}if(!data)return reply({error:"not_found"},404);return reply({ok:true,rule:data});}
 if(action==="set_enabled"){const id=clean(body.id,64);if(!/^[0-9a-f-]{36}$/i.test(id)||typeof body.enabled!=="boolean")return reply({error:"invalid_request"},400);const {data,error}=await db.from("acho_conflict_rules").update({enabled:body.enabled,updated_at:new Date().toISOString()}).eq("id",id).select("*").maybeSingle();if(error)throw error;if(!data)return reply({error:"not_found"},404);return reply({ok:true,rule:data});}
 if(action==="delete"){const id=clean(body.id,64);if(!/^[0-9a-f-]{36}$/i.test(id))return reply({error:"invalid_id"},400);const {data,error}=await db.from("acho_conflict_rules").delete().eq("id",id).select("id").maybeSingle();if(error)throw error;if(!data)return reply({error:"not_found"},404);return reply({ok:true});}
 return reply({error:"unknown_action"},400);
 }catch(e){const m=e instanceof Error?e.message:"internal_error";if(m==="invalid_conflict_pair"||m==="invalid_resolution")return reply({error:m},400);console.error("conflict-rule-manager",e);return reply({error:"internal_error"},500);}
});