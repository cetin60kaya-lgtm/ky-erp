import type { Context } from "hono";
import { hashFileHubAgentSecret } from "./file-hub-agent-auth.ts";

const scope="FILE_HUB_PSD_DEVICE_V1";
const rowId=(tenant:string)=>"psd-preview-device-v1:"+tenant;
export const isPsdDeviceKey=(key:string)=>/^kypsd1_[a-f0-9]{64}$/.test(key);
export const isPsdDeviceClaim=(key:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key);
const fingerprint=(s:string)=>/^[a-f0-9]{64}$/.test(s);

export function readPsdDevice(db:D1Database,tenant:string){
 return db.prepare("SELECT json_extract(data,'$.fingerprint') fingerprint FROM json_store WHERE id=? AND scope=? AND main_company_slug=? AND json_valid(data)").bind(rowId(tenant),scope,tenant).first<{fingerprint:string}>();
}
export async function enrollPsdDevice(db:D1Database,tenant:string,hash:string,stamp:string){
 if(!fingerprint(hash))return "INVALID";
 const saved=await db.prepare("INSERT OR IGNORE INTO json_store(id,scope,main_company_slug,file_name,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").bind(rowId(tenant),scope,tenant,"PSD Preview",JSON.stringify({fingerprint:hash}),stamp,stamp).run();
 if(Number(saved.meta.changes)===1)return "REGISTERED";
 return (await readPsdDevice(db,tenant))?.fingerprint===hash?"ALREADY_REGISTERED":"EXISTS";
}
export async function revokePsdDevice(db:D1Database,tenant:string){
 await db.prepare("DELETE FROM json_store WHERE id=? AND scope=? AND main_company_slug=?").bind(rowId(tenant),scope,tenant).run();
}
export async function acceptedPsdDevice(c:Context<any>,tenant:string,key:string){
 if(!tenant||!isPsdDeviceKey(key))return false;
 const stored=(await readPsdDevice(c.env.DB,tenant))?.fingerprint||"";
 if(!fingerprint(stored))return false;
 const actual=await hashFileHubAgentSecret(key);
 let diff=0;
 for(let i=0;i<stored.length;i++)diff|=stored.charCodeAt(i)^actual.charCodeAt(i);
 return diff===0;
}

// A successful verified queue poll is a direct consumer heartbeat, not a
// general File Hub heartbeat. The conditional write is limited to once/minute.
export async function recordPsdDevicePoll(db:D1Database,tenant:string,stamp:string){
 const previous=new Date(Date.parse(stamp)-60_000).toISOString();
 await db.prepare("UPDATE json_store SET data=json_set(data,'$.lastPoll',?),updated_at=? WHERE id=? AND scope=? AND main_company_slug=? AND json_valid(data) AND COALESCE(json_extract(data,'$.lastPoll'),'')<?").bind(stamp,stamp,rowId(tenant),scope,tenant,previous).run();
}
export async function lastPsdDevicePoll(db:D1Database,tenant:string){
 const row=await db.prepare("SELECT json_extract(data,'$.lastPoll') AS lastPoll FROM json_store WHERE id=? AND scope=? AND main_company_slug=? AND json_valid(data)").bind(rowId(tenant),scope,tenant).first<{lastPoll:string}>();
 return row?.lastPoll||"";
}
