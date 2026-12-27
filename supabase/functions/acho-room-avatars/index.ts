import { createClient } from "npm:@supabase/supabase-js@2";
const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const db = createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
const out=(v:unknown,s=200)=>new Response(JSON.stringify(v),{status:s,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
const hash=async(s:string)=>{const d=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join("")};
const eq=(a:string,b:string)=>a.length===b.length&&[...a].reduce((n,c,i)=>n|(c.charCodeAt(0)^b.charCodeAt(i)),0)===0;
async function getRoom(code:string){const {data,error}=await db.from("ww_rooms").select("id,room_code,host_token_hash,screen_topic,expires_at,deleted_at").eq("room_code",code.toUpperCase()).is("deleted_at",null).maybeSingle();if(error)throw error;if(!data||new Date(data.expires_at).getTime()<=Date.now())return null;return data}
async function authorize(r:any,b:any){
 const mode=String(b.mode||"");
 if(mode==="host"){const token=String(b.hostToken||"");if(!token)return false;const h=await hash(token);const {data:s,error}=await db.from("ww_host_sessions").select("id").eq("room_id",r.id).eq("session_token_hash",h).is("released_at",null).maybeSingle();if(error)throw error;if(s)return true;const {count,error:ce}=await db.from("ww_host_sessions").select("id",{count:"exact",head:true}).eq("room_id",r.id);if(ce)throw ce;return (count||0)===0&&eq(h,String(r.host_token_hash||""))}
 if(mode==="screen")return !!b.screenTopic&&eq(String(b.screenTopic),String(r.screen_topic||""));
 if(mode==="player"){const token=String(b.playerToken||"");if(!token)return false;const h=await hash(token);const {data:p,error}=await db.from("ww_players").select("id").eq("room_id",r.id).eq("token_hash",h).maybeSingle();if(error)throw error;return !!p}
 return false;
}
Deno.serve(async req=>{if(req.method==="OPTIONS")return new Response("ok",{headers:cors});if(req.method!=="POST")return out({error:"method_not_allowed"},405);try{
 const b=await req.json(),code=String(b.roomCode||"").trim();if(!/^\d{6}$/.test(code))return out({error:"invalid_room_code"},400);
 const r=await getRoom(code);if(!r)return out({error:"room_not_found_or_expired"},404);if(!await authorize(r,b))return out({error:"unauthorized"},403);
 const action=String(b.action||"");
 if(action==="list"){const {data,error}=await db.from("ww_global_avatars").select("id,public_url,sort_order,created_at").order("sort_order").order("created_at");if(error)throw error;return out({ok:true,scope:"global",avatars:(data||[]).map((x:any)=>({id:x.id,url:x.public_url,sortOrder:x.sort_order}))})}
 if(String(b.mode)!=="host")return out({error:"host_only"},403);
 if(action==="upload"){
  const source=String(b.dataUrl||""),parts=source.match(/^data:(image\/[^;]+);base64,([A-Za-z0-9+/]+=*)$/i);
  if(!parts||!["image/png","image/jpeg","image/webp","image/gif","image/avif"].includes(parts[1].toLowerCase()))return out({error:"invalid_image"},400);
  const raw=atob(parts[2]),bytes=new Uint8Array(raw.length);if(bytes.length>5*1024*1024)return out({error:"image_too_large"},413);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
  const mime=parts[1].toLowerCase(),ext=mime==="image/jpeg"?"jpg":mime.split("/")[1],path="global/avatars/"+crypto.randomUUID()+"."+ext;
  const {data:up,error:ue}=await db.storage.from("ww-screen-preset-assets").upload(path,bytes,{contentType:mime,cacheControl:"31536000",upsert:false});if(ue)throw ue;
  const {data:pub}=db.storage.from("ww-screen-preset-assets").getPublicUrl(up.path);
  const {data:current,error:le}=await db.from("ww_global_avatars").select("sort_order").order("sort_order",{ascending:false}).limit(1);if(le)throw le;
  const sortOrder=Math.max(0,Number(current?.[0]?.sort_order??-1)+1);
  const {data:row,error:ie}=await db.from("ww_global_avatars").insert({storage_path:up.path,public_url:pub.publicUrl,sort_order:sortOrder}).select("id,public_url,sort_order").single();
  if(ie){await db.storage.from("ww-screen-preset-assets").remove([up.path]);throw ie}
  return out({ok:true,scope:"global",avatar:{id:row.id,url:row.public_url,sortOrder:row.sort_order}});
 }
 if(action==="delete"){const id=String(b.id||"");const {data:row,error:re}=await db.from("ww_global_avatars").select("id,storage_path").eq("id",id).maybeSingle();if(re)throw re;if(!row)return out({error:"avatar_not_found"},404);const {error:se}=await db.storage.from("ww-screen-preset-assets").remove([row.storage_path]);if(se)throw se;const {error:de}=await db.from("ww_global_avatars").delete().eq("id",id);if(de)throw de;return out({ok:true,deleted:true,scope:"global"})}
 if(action==="reorder"){const ids=Array.isArray(b.ids)?b.ids.map(String):[];for(let i=0;i<ids.length;i++){const {error}=await db.from("ww_global_avatars").update({sort_order:i,updated_at:new Date().toISOString()}).eq("id",ids[i]);if(error)throw error}return out({ok:true,scope:"global"})}
 return out({error:"unsupported_action"},400);
 }catch(e){console.error("acho-room-avatars",e);return out({error:"internal_error",message:String((e as any)?.message||e)},500)}});