import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {resolve} from "node:path";
import {build} from "esbuild";
import {Hono} from "hono";
import { lotDecisionForIncoming,persistedSupplierLotPolicy,supplierBoyahaneRouteFromSnapshot,SUPPLIER_LOT_SCOPE } from "./supplier-lot-preference.ts";
import {KOZBEY} from "./kozbey-xml-catalog-core.ts";

test("material disposition follows explicit supplier LOT preference without overriding real mandatory cards or auto-inventing LOT",()=>{
 const card={id:"p",code:"SUP.21",is_active:1},line={description:"Ambalaj",documentDirection:"INCOMING",supplierProductCode:"SUP.21",unitCode:"C62"};
 const base={routing:"EXPENSE",chemical:false},p={lotEligibleSupplier:true};
 assert.equal(lotDecisionForIncoming(card,line,{...p,lotTrackingPreference:"DEFAULT"},base),null);
 assert.equal(lotDecisionForIncoming(card,line,{...p,lotTrackingPreference:"TRACK"},base)?.lotPolicy,"REQUIRED");
 assert.equal(lotDecisionForIncoming(card,{...line,documentDirection:"OUTGOING"},{...p,lotTrackingPreference:"TRACK"},base),null);
 assert.equal(lotDecisionForIncoming(card,{...line,description:"Nakliye hizmet bedeli"},{...p,lotTrackingPreference:"TRACK"},base),null);
 assert.equal(lotDecisionForIncoming(card,line,{...p,lotTrackingPreference:"NO_TRACK"},base)?.routing,"CONSUMABLE");
 assert.equal(lotDecisionForIncoming(card,{...line,supplierProductCode:"DIFFERENT"},{...p,lotTrackingPreference:"NO_TRACK"},base)?.routing,"EXPENSE");
 assert.equal(lotDecisionForIncoming(card,line,{...p,lotTrackingPreference:"NO_TRACK"},{...base,chemical:true})?.routing,"EXPENSE");
 assert.equal(lotDecisionForIncoming({...card,_source:"BOYAHANE",lotPolicy:"NONE",approvalStatus:"APPROVED"},line,{...p,lotTrackingPreference:"NO_TRACK"},{routing:"BOYAHANE",chemical:true})?.routing,"CONSUMABLE");
 assert.equal(lotDecisionForIncoming({...card,lotPolicy:"REQUIRED"},line,{...p,lotTrackingPreference:"NO_TRACK"},{routing:"BOYAHANE",chemical:true})?.lotPolicy,"REQUIRED");
 assert.equal(persistedSupplierLotPolicy(card,"STOCK",{supplierLotMode:"TRACK",supplierLotScope:"FIRMA_KARTI_V1"},{supplierLotMode:"TRACK"}),"REQUIRED");
 assert.equal(supplierBoyahaneRouteFromSnapshot({supplierLotMode:"TRACK",supplierLotScope:"FIRMA_KARTI_V1",lotRequired:true},{supplierLotMode:"TRACK"},false),true);
 assert.equal(supplierBoyahaneRouteFromSnapshot({supplierLotMode:"NO_TRACK",supplierLotScope:"FIRMA_KARTI_V1",lotRequired:false},{supplierLotMode:"NO_TRACK"},true),false);
 assert.equal(supplierBoyahaneRouteFromSnapshot({}, {},true),true);
 assert.equal(persistedSupplierLotPolicy(card,"BOYAHANE",{supplierLotMode:"NO_TRACK",supplierLotScope:"FIRMA_KARTI_V1"},{supplierLotMode:"DEFAULT"}),"REQUIRED");
});

test("company-card GET is read-only; explicit PATCH is CAS scoped, persisted in supplier profile and keeps unrelated records untouched",async()=>{
 const r=await build({stdin:{contents:'export {registerAccountingCompanyLotProfile} from "./src/accounting-company-lot-profile.ts";export {getEBelgeSupplierProfile,eBelgeProductRouting} from "./src/e-belge-product-store.ts";',resolveDir:process.cwd(),loader:"ts"},bundle:true,platform:"node",format:"esm",write:false,plugins:[{name:"mock-signed-operator-gate",setup(p){
  p.onResolve({filter:/e-belge-draft-routes/},()=>({path:"guard",namespace:"local"}));
  p.onLoad({filter:/guard/,namespace:"local"},()=>({contents:'export const operatorAccess=(c,method,b={})=>{const tenant=c.req.header("x-qa-tenant");const actor=c.req.header("x-qa-role");return tenant&&actor&&(method==="GET"||actor==="WRITER")&&(!b.mainCompanySlug||b.mainCompanySlug===tenant)?{tenant,userId:"qa"}:null};'}));
 }}]});
 const m=await import("data:text/javascript;base64,"+Buffer.from(r.outputFiles[0]!.contents).toString("base64"));
 const sql=new DatabaseSync(":memory:");
 try{
  sql.exec(`CREATE TABLE companies(id,main_company_slug,name,company_type,type,is_active,tax_no,updated_at,deleted_at,fibe_rate);
   CREATE TABLE json_store(id PRIMARY KEY,scope,main_company_slug,file_name,data,created_at,updated_at);
   CREATE TABLE accounting_documents(id PRIMARY KEY,raw_metadata);
   CREATE TABLE stock_movements(id);`);
  const put=(s:string,...v:any[])=>sql.prepare(s).run(...v);
  const rows=(s:string,...v:any[])=>sql.prepare(s).all(...v);
  put("INSERT INTO companies VALUES('supplier','a','QA Kimya','SUPPLIER','SUPPLIER',1,'1234567890','snapshot',NULL,10),('customer','a','QA','CUSTOMER','CUSTOMER',1,'3234567890','snapshot',NULL,0),('foreign','b','QA','SUPPLIER','SUPPLIER',1,'4234567890','snapshot',NULL,0),(?,?,'Kozbey','SUPPLIER','SUPPLIER',1,?,'snapshot',NULL,10)",KOZBEY.companyId,KOZBEY.tenant,KOZBEY.tax);
  put("INSERT INTO json_store VALUES('legacy',?,'a','supplier',?,'1','1')",SUPPLIER_LOT_SCOPE,JSON.stringify({companyId:"supplier",isChemicalSupplier:true,requireLot:true,allowNegativeStock:false}));
  put("INSERT INTO accounting_documents VALUES('old','{\"old\":true}')");
  const env={DB:{prepare:(s:string)=>({bind:(...v:any[])=>({first:async()=>rows(s,...v)[0]??null,all:async()=>({results:rows(s,...v)}),run:async()=>({meta:put(s,...v)})})})}};
  const app=new Hono();m.registerAccountingCompanyLotProfile(app);
  const call=async(id:string,method="GET",tenant="a",role="WRITER",body?:Row)=>{
   const res=await app.request("/api/muhasebe/firma-profilleri/"+id+"/lot-takibi",{method,headers:{"Content-Type":"application/json","x-qa-tenant":tenant,"x-qa-role":role},...(body?{body:JSON.stringify(body)}:{})},env);
   return {status:res.status,body:await res.json() as any};
  };
  const initial=await call("supplier");
  assert.equal(initial.status,200);
  assert.deepEqual([initial.body.data.preference,initial.body.data.effective,initial.body.data.source],["DEFAULT","TRACK","EXISTING_PROFILE"]);
  assert.equal(rows("SELECT * FROM json_store").length,1,"GET never writes");
  assert.equal((await call("foreign")).status,404);
  assert.equal((await call("customer")).status,404);
  const b={preference:"NO_TRACK",expectedVersion:null,confirm:true};
  assert.equal((await call("supplier","PATCH","a","READER",b)).status,403);
  assert.equal((await call("supplier","PATCH","a","WRITER",{...b,mainCompanySlug:"b"})).status,403);
  assert.equal((await call(KOZBEY.companyId,"PATCH",KOZBEY.tenant,"WRITER",{...b,preference:"TRACK"})).status,409);
  const sameDefault=await call("supplier","PATCH","a","WRITER",{...b,preference:"DEFAULT"});
  assert.equal(sameDefault.status,200);
  assert.equal(rows("SELECT * FROM json_store").length,1,"Untouched default does not create a row");
  const done=await call("supplier","PATCH","a","WRITER",b);
  assert.equal(done.status,200,JSON.stringify(done));
  assert.equal(done.body.data.effective,"NO_TRACK");
  assert.equal((await call("supplier","PATCH","a","WRITER",{...b,preference:"TRACK"})).status,409,"stale null cannot win");
  assert.equal((await m.getEBelgeSupplierProfile({env},"a","supplier")).requireLot,false);
  assert.equal(JSON.parse(String(rows("SELECT data FROM json_store WHERE id='legacy'")[0]!.data)).requireLot,true);
  assert.equal(rows("SELECT fibe_rate FROM companies WHERE id='supplier'")[0]!.fibe_rate,10);
  assert.equal(rows("SELECT raw_metadata FROM accounting_documents")[0]!.raw_metadata,'{"old":true}');
  assert.equal(rows("SELECT * FROM stock_movements").length,0);
 }finally{sql.close();}
});
type Row=Record<string,any>;
