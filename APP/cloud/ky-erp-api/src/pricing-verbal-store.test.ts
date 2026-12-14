import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {appendVerbalDecision,type VerbalInput} from "./pricing-verbal-store.ts";
const schema=readFileSync(new URL("../migrations/0065_pricing_core.sql",import.meta.url),"utf8");
type V=string|number|null;
function fixture(){
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE companies(id TEXT,main_company_slug TEXT,deleted_at TEXT);CREATE TABLE model_records(id TEXT,main_company_slug TEXT,company_id TEXT,customer_id TEXT,deleted_at TEXT);INSERT INTO companies VALUES('c1','t1',NULL);INSERT INTO model_records VALUES('m1','t1','c1','c1',NULL);");db.exec(schema);
 db.exec("INSERT INTO pricing_cases VALUES('t1','p1','c1','m1','v1','o1','print',NULL,'2026-01-01T00:00:00Z')");
 function prepare(sql:string){const q=db.prepare(sql);let args:V[]=[];const s={bind(...v:V[]){args=v;return s;},async first<T>(){return (q.get(...args)??null) as T|null;},execute(){return q.run(...args);}};return s;}
 const adapter={prepare,async batch(statements:ReturnType<typeof prepare>[]){db.exec("BEGIN");try{for(const s of statements)s.execute();db.exec("COMMIT");}catch(e){db.exec("ROLLBACK");throw e;}}};
 const input:VerbalInput={requestId:"r1",scope:{tenant:"t1",customer:"c1",model:"m1",variant:"v1",technique:"print",specification:"front",season:"S1",productionYear:2027,unit:"PIECE",currency:"TRY",tax:"EXCLUDED",minQty:100,maxQty:100},round:1,amount:"80000",occurredAt:"2026-01-01T00:00:00Z",channel:"PHONE",outcome:"PRICE_APPROVED",ourContact:{tenant:"t1",company:"seller",person:"internal1",department:null},customerContact:{tenant:"t1",company:"c1",person:"external1",department:"team1"},priceGivenBy:null,decidedBy:{tenant:"t1",company:"c1",person:"external2",department:"team1"},sourceNote:"synthetic conversation"};
 return {db,input,save:(x:VerbalInput=input,tenant="t1")=>appendVerbalDecision(adapter,tenant,"actor1","p1",x),count:(table:"pricing_events"|"pricing_decision_evidence")=>db.prepare("SELECT COUNT(*) n FROM "+table).get()?.n};
}
test("event and evidence saved together; authority remains unconfirmed",async()=>{const f=fixture();try{const a=await f.save();assert.equal(a.authority_status,"UNCONFIRMED");assert.equal(f.count("pricing_events"),1);assert.equal(f.count("pricing_decision_evidence"),1);const d=f.db.prepare("SELECT * FROM pricing_decision_evidence").get();assert.equal(d?.decider_person_id,"external2");assert.equal(d?.recorded_by,"actor1");assert.equal(d?.giver_person_id,null);}finally{f.db.close();}});
test("exact retry preserves evidence and conflicting retry is rejected",async()=>{const f=fixture();try{const a=await f.save();assert.deepEqual(await f.save(),a);await assert.rejects(f.save({...f.input,amount:"90000"}),/SOURCE_CONFLICT/);assert.equal(f.count("pricing_events"),1);assert.equal(f.count("pricing_decision_evidence"),1);}finally{f.db.close();}});
test("evidence failure rolls back inserted event",async()=>{const f=fixture();try{f.db.exec("CREATE TRIGGER forced_error BEFORE INSERT ON pricing_decision_evidence BEGIN SELECT RAISE(ABORT,'FORCED_FAILURE'); END;");await assert.rejects(f.save(),/FORCED_FAILURE/);assert.equal(f.count("pricing_events"),0);assert.equal(f.count("pricing_decision_evidence"),0);f.db.exec("DROP TRIGGER forced_error");await f.save();assert.equal(f.count("pricing_events"),1);}finally{f.db.close();}});
test("foreign case, model mismatch and missing approver fail without writes",async()=>{const f=fixture();try{await assert.rejects(f.save(f.input,"t2"),/NOT_FOUND/);await assert.rejects(f.save({...f.input,scope:{...f.input.scope,model:"m2"}}),/SCOPE_MISMATCH/);await assert.rejects(f.save({...f.input,decidedBy:null}),/DECIDER_MISSING/);assert.equal(f.count("pricing_events"),0);}finally{f.db.close();}});
