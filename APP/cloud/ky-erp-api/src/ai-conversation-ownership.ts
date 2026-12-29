// Existing shared/unowned records are deliberately not imported or exposed.
const LEGACY_SCOPE="KYERP_AI_CONVERSATION";
const CONVERSATION_SCOPE="KYERP_AI_CONVERSATION_V2";
type DB=Cloudflare.Env["DB"];
type Row=Record<string,unknown>;
type Identity={tenant:string;actor:string};
const uuid=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const text=(v:unknown)=>typeof v==="string"?v.trim():"";
export function isPrivateAiConversationScope(scope:unknown){
 const key=text(scope).toUpperCase();
 return ["KYERP_AI_WORK_ACCESS_V1","KYERP_PRIVATE_WORK_V1","KYERP_AI_ACTION","KYERP_CHAT_AUDIT","KYERP_CHAT_ACCESS","KYERP_AI_PLATFORM_ACCESS","KYERP_AI_PLATFORM_AUDIT","KYERP_AI_BUDGET_V1"].includes(key)||key===LEGACY_SCOPE||key===CONVERSATION_SCOPE;
}
export function aiConversationIdentity(tenant:unknown,actor:unknown):Identity|null{
 const t=text(tenant),a=text(actor);
 return t&&a&&t.length<=150&&a.length<=150?{tenant:t,actor:a}:null;
}
const actorPredicate="CASE WHEN json_valid(data) THEN json_extract(data,'$.ownerUserId') END=?";
const revisionPredicate="CASE WHEN json_valid(data) THEN json_extract(data,'$.revision') END=?";
const byId="scope=? AND main_company_slug=? AND "+actorPredicate+" AND id=? AND file_name=?";
const bound=(s:Identity,id:string)=>[CONVERSATION_SCOPE,s.tenant,s.actor,id,id];
type Stored={id:string;file_name:string;data:string;created_at:string;updated_at:string};
function view(row:Stored){
 const data=JSON.parse(row.data) as Row;
 return {revision:text(data.revision),conversation:{id:row.id,title:text(data.title)||"KY ERP Sohbeti",messages:Array.isArray(data.messages)?data.messages:[],pageContext:data.pageContext,createdAt:row.created_at,updatedAt:row.updated_at}};
}
export async function listOwnAiConversations(db:DB,s:Identity){
 const result=await db.prepare("SELECT id,file_name,data,created_at,updated_at FROM json_store WHERE scope=? AND main_company_slug=? AND "+actorPredicate+" ORDER BY updated_at DESC LIMIT 80")
  .bind(CONVERSATION_SCOPE,s.tenant,s.actor).all<Stored>();
 return result.results.map(row=>{const {conversation:c}=view(row);return {id:c.id,title:c.title,createdAt:c.createdAt,updatedAt:c.updatedAt,messageCount:c.messages.length};});
}
export async function getOwnAiConversation(db:DB,s:Identity,id:string){
 if(!uuid.test(id))return null;
 const row=await db.prepare("SELECT id,file_name,data,created_at,updated_at FROM json_store WHERE "+byId).bind(...bound(s,id)).first<Stored>();
 return row?view(row):null;
}
export async function saveOwnAiConversation(db:DB,s:Identity,previous:{id:string;revision:string}|null,data:{title:string;messages:unknown[];pageContext:unknown}){
 const revision=crypto.randomUUID(),updatedAt=new Date().toISOString();
 const raw=JSON.stringify({ownerUserId:s.actor,revision,title:data.title,messages:data.messages,pageContext:data.pageContext});
 if(previous){
  if(!uuid.test(previous.id)||!uuid.test(previous.revision))return null;
  const q=await db.prepare("UPDATE json_store SET data=?,updated_at=? WHERE "+byId+" AND "+revisionPredicate)
   .bind(raw,updatedAt,...bound(s,previous.id),previous.revision).run();
  return Number(q.meta?.changes)===1?{id:previous.id,updatedAt}:null;
 }
 const id=crypto.randomUUID();
 const q=await db.prepare("INSERT INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING")
  .bind(id,CONVERSATION_SCOPE,s.tenant,id,raw,updatedAt,updatedAt).run();
 return Number(q.meta?.changes)===1?{id,updatedAt}:null;
}
export async function deleteOwnAiConversation(db:DB,s:Identity,id:string){
 if(!uuid.test(id))return false;
 const q=await db.prepare("DELETE FROM json_store WHERE "+byId).bind(...bound(s,id)).run();
 return Number(q.meta?.changes)===1;
}
