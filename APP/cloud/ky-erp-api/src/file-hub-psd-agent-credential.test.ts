import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { hashFileHubAgentSecret } from "./file-hub-agent-auth.ts";
import { acceptedPsdDevice,enrollPsdDevice,readPsdDevice,revokePsdDevice } from "./file-hub-psd-agent-credential.ts";
test("preview enrollment is idempotent without silent rotation; tenant, wrong key and revoke denial",async()=>{
 const sql=new DatabaseSync(":memory:");
 sql.exec("CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,file_name TEXT,data TEXT,created_at TEXT,updated_at TEXT)");
 const DB={prepare(q:string){return {bind(...values: string[]){return {first:async()=>sql.prepare(q).get(...values),run:async()=>({meta:sql.prepare(q).run(...values)})}}}}} as unknown as D1Database;
 const ctx={env:{DB}} as any,key="kypsd1_"+"a".repeat(64),other="kypsd1_"+"b".repeat(64),stamp="2026-12-19";
 try{
  const a=await hashFileHubAgentSecret(key),b=await hashFileHubAgentSecret(other);
  assert.equal(await enrollPsdDevice(DB,"t",key,stamp),"INVALID");assert.equal(await enrollPsdDevice(DB,"t",a,stamp),"REGISTERED");assert.equal(await enrollPsdDevice(DB,"t",a,stamp),"ALREADY_REGISTERED");assert.equal(await enrollPsdDevice(DB,"t",b,stamp),"EXISTS");
  assert.equal((await readPsdDevice(DB,"t"))?.fingerprint,a);assert.equal(await acceptedPsdDevice(ctx,"t",key),true);
  assert.equal(await acceptedPsdDevice(ctx,"u",key),false);assert.equal(await acceptedPsdDevice(ctx,"t",other),false);
  await revokePsdDevice(DB,"t");assert.equal(await acceptedPsdDevice(ctx,"t",key),false);
 }finally{sql.close();}
});
test("PSD devices never replace general auth or bypass source proof",()=>{
 const s=readFileSync(new URL("./file-hub-agent-public.ts",import.meta.url),"utf8");
 for(const name of ["heartbeat","ingest","missing"]){const chunk=s.split("async function "+name+"(")[1].split("async function")[0];assert.match(chunk,/verifyFileHubAgentCredential/);assert.doesNotMatch(chunk,/const access=await previewCredential/);}
 for(const name of ["claimPsdPreview","sourcePsdPreview","failPsdPreview","previewUpload"]){const chunk=s.split("async function "+name+"(")[1].split("async function")[0];assert.match(chunk,/access.previewOnly/);}
});
