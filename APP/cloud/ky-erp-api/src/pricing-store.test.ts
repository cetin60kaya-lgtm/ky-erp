import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pricingStore,type PricingDb} from "./pricing-store.ts";
import type {PriceScope} from "./pricing-domain.ts";
const schema=readFileSync(new URL("../schema-candidates/pricing-schema-candidate.sql",import.meta.url),"utf8");
function adapter(db:DatabaseSync):PricingDb{
 return {prepare(sql){const stmt=db.prepare(sql);let args:(string|number|null)[]=[];const wrapper={bind(...v:(string|number|null)[]){args=v;return wrapper;},async first<T>(){return (stmt.get(...args)??null) as T|null;},async all<T>(){return {results:stmt.all(...args) as T[]};},async run(){return stmt.run(...args);}};return wrapper;}};
}
function seed(db:DatabaseSync){db.exec(`CREATE TABLE companies(id TEXT,main_company_slug TEXT,deleted_at TEXT);CREATE TABLE model_records(id TEXT,main_company_slug TEXT,company_id TEXT,customer_id TEXT,deleted_at TEXT);INSERT INTO companies VALUES('c1','t1',NULL),('c2','t1',NULL),('c1','t2',NULL);INSERT INTO model_records VALUES('m1','t1','c1','c1',NULL),('m1','t2','c1','c1',NULL),('m2','t1','c1','c2',NULL);`);db.exec(schema);}
const info={customerId:"c1",modelId:"m1",variantKey:"v1",workKey:"order1",operationKey:"print"};
const scope:PriceScope={tenant:"t1",customer:"c1",model:"m1",variant:"v1",technique:"print",specification:"front",season:"S1",productionYear:2027,unit:"PIECE",currency:"TRY",tax:"EXCLUDED",minQty:100,maxQty:100};
const draft={requestId:"req1",scope,round:1,amount:"80000"};
async function withDb(fn:(db:DatabaseSync,store:ReturnType<typeof pricingStore>)=>Promise<void>){const db=new DatabaseSync(":memory:");try{seed(db);await fn(db,pricingStore(adapter(db),"t1","u1"));}finally{db.close();}}
test("case creation is idempotent and uses existing canonical IDs",()=>withDb(async(db,s)=>{const [a,b]=await Promise.all([s.createCase(info),s.createCase(info)]);assert.equal(a.id,b.id);assert.equal(db.prepare("SELECT COUNT(*) n FROM pricing_cases").get()?.n,1);await assert.rejects(s.createCase({...info,customerId:"c2"}),/CANONICAL_LINK_UNCONFIRMED/);await assert.rejects(s.createCase({...info,modelId:"m2"}),/CANONICAL_LINK_UNCONFIRMED/);}));
test("repeat new work links previous case, cannot silently relink",()=>withDb(async(_db,s)=>{const a=await s.createCase(info);const b=await s.createCase({...info,workKey:"order2",previousCaseId:a.id});assert.notEqual(a.id,b.id);assert.equal(b.previous_case_id,a.id);await assert.rejects(s.createCase({...info,workKey:"order2"}),/CASE_CONFLICT/);await assert.rejects(s.createCase({...info,previousCaseId:a.id}),/REPEAT_LINK_INVALID/);}));
test("draft retry returns exact event and changed content conflicts",()=>withDb(async(db,s)=>{const a=await s.createCase(info);const [x,y]=await Promise.all([s.appendDraft(a.id,draft),s.appendDraft(a.id,draft)]);assert.deepEqual(x,y);assert.equal(x.kind,"DRAFT");assert.equal(x.actor_id,"u1");await assert.rejects(s.appendDraft(a.id,{...draft,amount:"90000"}),/SOURCE_CONFLICT/);assert.equal((await s.history(a.id)).length,1);assert.throws(()=>db.prepare("UPDATE pricing_events SET amount_scaled='90000'").run(),/IMMUTABLE/);}));
test("tenant isolation and invalid price scope fail closed",()=>withDb(async(db,s)=>{const a=await s.createCase(info);const other=pricingStore(adapter(db),"t2","u2");await assert.rejects(other.history(a.id),/NOT_FOUND/);await assert.rejects(other.appendDraft(a.id,{...draft,scope:{...scope,tenant:"t2"}}),/NOT_FOUND/);await assert.rejects(s.appendDraft(a.id,{...draft,scope:{...scope,variant:"v2"}}),/SCOPE_MISMATCH/);await assert.rejects(s.appendDraft(a.id,{...draft,amount:"0"}),/DRAFT_INVALID/);}));
test("database reopen retains event and retry identity",async()=>{const folder=mkdtempSync(join(tmpdir(),"pricing-test-"));const path=join(folder,"test.sqlite");let db=new DatabaseSync(path);try{seed(db);let s=pricingStore(adapter(db),"t1","u1");const a=await s.createCase(info);const e=await s.appendDraft(a.id,draft);db.close();db=new DatabaseSync(path);s=pricingStore(adapter(db),"t1","u1");assert.deepEqual(await s.appendDraft(a.id,draft),e);assert.equal((await s.history(a.id)).length,1);}finally{db.close();rmSync(folder,{recursive:true,force:true});}});
