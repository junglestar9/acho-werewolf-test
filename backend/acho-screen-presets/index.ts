import { createClient } from "npm:@supabase/supabase-js@2";
const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {auth:{persistSession:false,autoRefreshToken:false}});
const out=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
const hash=async(s:string)=>{const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join("")};
const eq=(a:string,b:string)=>a.length===b.length&&[...a].reduce((n,c,i)=>n|(c.charCodeAt(0)^b.charCodeAt(i)),0)===0;
async function host(roomCode:string,token:string){
 if(!/^\d{6}$/.test(roomCode)||!token)return false;
 const {data:r,error}=await db.from("ww_rooms").select("id,host_token_hash,expires_at,status").eq("room_code",roomCode).maybeSingle();
 if(error)throw error;if(!r||new Date(r.expires_at).getTime()<=Date.now())return false;
 const supplied=await hash(token);
 const {data:s,error:se}=await db.from("ww_host_sessions").select("id,last_seen_at").eq("room_id",r.id).eq("session_token_hash",supplied).is("released_at",null).maybeSingle();
 if(se)throw se;
 if(s){const last=s.last_seen_at?new Date(s.last_seen_at).getTime():0;if(last&&Date.now()-last<10000)return true;
  const {data:t,error:te}=await db.from("ww_host_sessions").update({last_seen_at:new Date().toISOString()}).eq("id",s.id).is("released_at",null).select("id").maybeSingle();if(te)throw te;return !!t;
 }
 const {count,error:ce}=await db.from("ww_host_sessions").select("id",{count:"exact",head:true}).eq("room_id",r.id);if(ce)throw ce;
 return (count||0)===0&&eq(supplied,String(r.host_token_hash||""));
}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return out({error:"method_not_allowed"},405);
 try{
  const b=await req.json(),action=String(b.action||"");
  if(action==="list"){
   const {data,error}=await db.from("ww_screen_presets").select("id,name,preset,version,updated_at").order("updated_at",{ascending:false});
   if(error)throw error;return out({ok:true,presets:data||[]});
  }
  if(!await host(String(b.roomCode||""),String(b.hostToken||"")))return out({error:"invalid_host_token"},403);
  if(action==="save"){
   const id=String(b.id||"").trim(),name=String(b.name||"").trim(),preset=b.preset;
   if(!id||id.length>120||!name||name.length>80||!preset||typeof preset!=="object"||Array.isArray(preset))return out({error:"invalid_preset"},400);
   const {data:existing,error:readError}=await db.from("ww_screen_presets").select("version").eq("id",id).maybeSingle();if(readError)throw readError;
   const nextVersion=Number(existing?.version||0)+1;
   const {data,error}=await db.from("ww_screen_presets").upsert({id,name,preset,version:nextVersion,updated_at:new Date().toISOString()},{onConflict:"id"}).select("id,name,preset,version,updated_at").single();
   if(error)throw error;return out({ok:true,preset:data});
  }
  if(action==="delete"){
   const id=String(b.id||"").trim();if(!id)return out({error:"preset_id_required"},400);
   const {data,error}=await db.from("ww_screen_presets").delete().eq("id",id).select("id").maybeSingle();
   if(error)throw error;if(!data)return out({error:"preset_not_found"},404);return out({ok:true,deleted:true,id});
  }
  if(action==="upload_image"){
   const id=String(b.id||"").trim(),field=String(b.field||""),source=String(b.dataUrl||"");
   if(!id||id.length>120||!(["background","dayBackground","nightBackground","defaultAvatar","seatFrameBackground","seatFrameImage","avatarFrameImage","infoFrameImage","titleImage","danmakuFrame","endgameLightBackground","endgameDarkBackground","endgameLightTitle","endgameDarkTitle","endgameSeatBackground","endgameSeatFrame","endgameStatsFrame"].includes(field)||/^defaultAvatar_\d{1,3}$/.test(field)))return out({error:"invalid_image_target"},400);
   const m=source.match(/^data:(image\/(?:png|jpeg|webp|gif|avif));base64,([A-Za-z0-9+/]+=*)$/i);if(!m)return out({error:"invalid_image"},400);
   const raw=atob(m[2]),bytes=new Uint8Array(raw.length);if(bytes.length>5*1024*1024)return out({error:"image_too_large"},413);
   for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
   const mime=m[1].toLowerCase(),ext=mime==="image/jpeg"?"jpg":mime.split("/")[1],path="shared/"+encodeURIComponent(id)+"/"+field+"-"+crypto.randomUUID()+"."+ext;
   const {data:uploaded,error}=await db.storage.from("ww-screen-preset-assets").upload(path,bytes,{contentType:mime,cacheControl:"31536000",upsert:false});if(error)throw error;
   const {data:pub}=db.storage.from("ww-screen-preset-assets").getPublicUrl(uploaded.path);
   return out({ok:true,url:pub.publicUrl});
  }
  return out({error:"unsupported_action"},400);
 }catch(e){console.error("acho-screen-presets",e);return out({error:"internal_error"},500)}
});