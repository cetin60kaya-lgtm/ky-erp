// Disposable local D1 + actual KYERP Worker HTTP. Never uses the remote database.
import {spawn,spawnSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {randomUUID} from "node:crypto";
import {hash} from "bcryptjs";
import assert from "node:assert/strict";
const root=fileURLToPath(new URL("../",import.meta.url));
const cli=join(root,"node_modules/wrangler/bin/wrangler.js"),config="wrangler.production-local.jsonc",database="ky-erp-production-local";
const dir=mkdtempSync(join(tmpdir(),"ky-pricing-local-")),port=8791,base=`http://127.0.0.1:${port}`;
const env={...process.env,CI:"true",NO_D1_WARNING:"true"};
const quote=v=>"'"+String(v).replaceAll("'","''")+"'";
let child=null,logs="",checks=0;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
function sql(args){const r=spawnSync(process.execPath,[cli,"d1","execute",database,"--local","--config",config,"--persist-to",dir,...args],{cwd:root,env,encoding:"utf8",timeout:45000});if(r.error)throw r.error;if(r.status!==0)throw Error("LOCAL D1 fixture failed: "+String(r.stderr||r.stdout).slice(-4000));}
async function start(){
  child=spawn(process.execPath,[cli,"dev","--local","--config",config,"--persist-to",dir,"--ip","127.0.0.1","--port",String(port)],{cwd:root,env,stdio:["ignore","pipe","pipe"],detached:process.platform!=="win32"});
  child.stdout.on("data",b=>{logs=(logs+b).slice(-20000);});child.stderr.on("data",b=>{logs=(logs+b).slice(-20000);});
  for(let i=0;i<60;i++){if(child.exitCode!==null)throw Error("Local Worker stopped");try{const r=await fetch(base+"/api/health",{signal:AbortSignal.timeout(1500)});if(r.ok)return;}catch{}await pause(500);}
  throw Error("Local Worker not ready");
}
async function stop(){if(!child)return;const p=child;child=null;if(p.exitCode===null){try{if(process.platform==="win32")spawnSync("taskkill",["/PID",String(p.pid),"/T","/F"],{stdio:"ignore",timeout:10000});else process.kill(-p.pid,"SIGTERM");}catch{try{p.kill("SIGTERM");}catch{}}for(let i=0;i<30&&p.exitCode===null&&p.signalCode===null;i++)await pause(100);}await pause(500);}
async function request(path,token="",body=undefined,method=body===undefined?"GET":"POST"){
 const r=await fetch(base+path,{method,headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)});return {status:r.status,body:await r.json().catch(()=>({}))};
}
function expect(r,status,label){assert.equal(r.status,status,`${label}: HTTP ${r.status} ${r.body?.error?.code||""}`);checks++;return r.body;}
const api="/api/muhasebe/pricing",t="pricing-test-one",other="pricing-test-two",url=(suffix,tenant=t)=>api+suffix+(suffix.includes("?")?"&":"?")+"mainCompanySlug="+tenant;
try{
 for(const file of ["0018_auth_mfa_sessions.sql","0019_auth_dual_mfa_recovery.sql","0021_auth_security_policy_owner_recovery.sql","0022_auth_same_browser_session_guard.sql"])sql(["--file","migrations/"+file]);
 const now=new Date().toISOString(),password="Synthetic-"+randomUUID(),digest=await hash(password,10);
 sql(["--command",`CREATE TABLE main_companies(id TEXT PRIMARY KEY,slug TEXT UNIQUE,name TEXT);CREATE TABLE companies(id TEXT,main_company_slug TEXT,name TEXT,is_active INTEGER,deleted_at TEXT,PRIMARY KEY(main_company_slug,id));CREATE TABLE company_aliases(company_id TEXT,main_company_slug TEXT,raw_name TEXT,is_active INTEGER,deleted_at TEXT);CREATE TABLE model_records(id TEXT,main_company_slug TEXT,company_id TEXT,customer_id TEXT,model_name TEXT,model_code TEXT,order_no TEXT,deleted_at TEXT,PRIMARY KEY(main_company_slug,id));CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,file_name TEXT,data TEXT,created_at TEXT,updated_at TEXT);CREATE TABLE activity_logs(id TEXT PRIMARY KEY,main_company_slug TEXT,module TEXT,entity_type TEXT,entity_id TEXT,action TEXT,action_type TEXT,description TEXT,old_value TEXT,new_value TEXT,after_data TEXT,actor TEXT,created_at TEXT);INSERT INTO main_companies VALUES('m1','${t}','Synthetic One'),('m2','${other}','Synthetic Two');INSERT INTO companies VALUES('c1','${t}','Synthetic Customer',1,NULL),('c1','${other}','Other Customer',1,NULL);INSERT INTO model_records VALUES('model1','${t}','c1','c1','Sample Model','SAMPLE1','ORDER1',NULL),('model1','${other}','c1','c1','Other Model','OTHER1','ORDER1',NULL);INSERT INTO json_store VALUES('jc1','MUHASEBE_INVOICE_MAIL_CONTACT','${t}','p1',${quote(JSON.stringify({customerName:"Synthetic Customer",customerKey:"SYNTHETIC CUSTOMER",groupCode:"150-1",firstName:"Synthetic",lastName:"Contact",email:"person@example.invalid",recipientKind:"TO",active:true,phone:""}))},${quote(now)},${quote(now)});`]);
 for(const [id,tenant,write,view,approve=0] of [["pricing-user",t,1,1],["pricing-readonly",t,0,1],["pricing-other",other,1,1],["pricing-denied",t,0,0],["pricing-approver",t,1,1,1]]){
  sql(["--command",`INSERT INTO auth_users(id,username,password_hash,full_name,role,is_active,must_change_password,created_at,updated_at) VALUES(${quote(id)},${quote(id)},${quote(digest)},${quote(id)},'VIEWER',1,0,${quote(now)},${quote(now)});INSERT INTO auth_user_security(user_id,email,main_company_slug,role_override,mfa_enabled,email_verified,approval_required,google_mfa_enabled,microsoft_mfa_enabled,recovery_codes_acknowledged,login_policy,session_seconds,recovery_phone_verified,owner_recovery_enabled,created_at,updated_at) VALUES(${quote(id)},${quote(id+"@example.invalid")},${quote(tenant)},NULL,0,0,0,0,0,0,'PASSWORD_ONLY',28800,0,0,${quote(now)},${quote(now)});INSERT INTO auth_user_module_permissions(id,user_id,module_key,can_view,can_create,can_update,can_delete,can_approve) VALUES(${quote(id+"-perm")},${quote(id)},'MUHASEBE',${view},${write},${write},0,${approve});`]);
 }
 await start();
 const login=async username=>{const r=expect(await request("/api/auth/login","",{username,password,deviceLabel:"Pricing local smoke"}),200,"login");assert.equal(r.stage,"AUTHENTICATED");assert.ok(r.token);return r.token;};
 const token=await login("pricing-user"),readOnly=await login("pricing-readonly"),foreign=await login("pricing-other"),denied=await login("pricing-denied"),approver=await login("pricing-approver");
 expect(await request(url("/cases")),401,"no session");expect(await request(url("/cases"),token),503,"migration missing");
 await stop();
 for(const file of ["0030_file_hub_multistorage.sql","0034_accounting_document_core.sql","0050_mail_communication_core.sql","0065_pricing_core.sql","0066_company_contact_authority.sql","0067_pricing_mail_cache_review.sql","0068_pricing_invoice_review_records.sql"])sql(["--file","migrations/"+file]);
 const invoiceDate=new Date(Date.now()-86400000).toISOString().slice(0,10);
 sql(["--command",`INSERT INTO file_hub_assets(id,main_company_slug,file_name,sha256,size_bytes,status,first_seen_at,last_seen_at,created_at,updated_at) VALUES('xml1','${t}','synthetic.xml','${"a".repeat(64)}',100,'AVAILABLE',${quote(now)},${quote(now)},${quote(now)},${quote(now)});INSERT INTO accounting_documents(id,main_company_slug,direction,document_type,status,record_scope,document_no,issue_date,currency,party_company_id,xml_file_asset_id,raw_metadata,created_at,updated_at) VALUES('invoice1','${t}','OUTGOING','INVOICE','APPROVED','OFFICIAL','SYNTHETIC-1',${quote(invoiceDate)},'TRY','c1','xml1','{"ublVerified":true}',${quote(now)},${quote(now)});INSERT INTO accounting_document_lines(id,main_company_slug,document_id,line_no,description,quantity,unit_code,unit_price,discount_total,tax_amount,line_total,raw_metadata,created_at,updated_at) VALUES('line1','${t}','invoice1',1,'Synthetic model line',100,'C62',8,0,160,800,'{"modelId":"model1"}',${quote(now)},${quote(now)});`]);await start();
 const models=expect(await request(url("/models?q=Sample"),token),200,"canonical model search").data.rows;assert.equal(models.length,1);assert.equal(models[0].model_id,"model1");
 expect(await request(url("/cases"),denied),403,"no accounting view");expect(await request(url("/cases"),foreign),403,"foreign tenant");
 const body={mainCompanySlug:t,customerId:"c1",modelId:"model1",variantKey:"V1",workKey:"ORDER1",operationKey:"PRINT",previousCaseId:null};
 expect(await request(url("/cases"),readOnly,body),403,"view only cannot create");expect(await request(url("/cases"),token,{...body,mainCompanySlug:other}),400,"conflicting tenant");
 const first=expect(await request(url("/cases"),token,body),200,"create case").data;const second=expect(await request(url("/cases"),token,body),200,"repeat case request").data;assert.equal(first.id,second.id);
 const path="/cases/"+first.id;
 const draft={mainCompanySlug:t,requestId:"local-draft-1",round:1,amount:"85000",scope:{tenant:t,customer:"c1",model:"model1",variant:"V1",technique:"PRINT",specification:"front",season:"S1",productionYear:2027,unit:"PIECE",currency:"TRY",tax:"EXCLUDED",minQty:100,maxQty:100}};
 const [a,b]=await Promise.all([request(url(path+"/drafts"),token,draft),request(url(path+"/drafts"),token,draft)]);assert.equal(expect(a,200,"draft").data.id,expect(b,200,"duplicate draft").data.id);
 expect(await request(url(path+"/drafts"),token,{...draft,amount:"90000"}),409,"changed request conflict");expect(await request(url(path+"/history",other),foreign),404,"foreign case id");
 const parties=expect(await request(url(path+"/verbal-parties"),token),200,"directory parties").data;assert.equal(parties.external.length,1);assert.equal(parties.external[0].id,"p1");
 const call={...draft,requestId:"local-call-1",occurredAt:new Date(Date.now()-2*86400000).toISOString(),channel:"PHONE",outcome:"PRICE_APPROVED",ourPersonId:"pricing-user",customerPersonId:"p1",giverSide:"OUR",giverPersonId:"pricing-user",deciderPersonId:"p1",sourceNote:"Synthetic call, not actual approval"};
 expect(await request(url(path+"/verbal-declarations"),token,{...call,customerAuthority:"CONFIRMED"}),400,"authority injection refused");expect(await request(url(path+"/verbal-declarations"),token,{...call,customerPersonId:"unknown"}),400,"unknown party rejected");
 const c=expect(await request(url(path+"/verbal-declarations"),token,call),200,"atomic verbal declaration").data;assert.equal(c.authority_status,"UNCONFIRMED");assert.equal(expect(await request(url(path+"/verbal-declarations"),token,call),200,"verbal retry").data.id,c.id);
 const roleUrl="/api/muhasebe/company-contacts/c1/p1/authority/approve?mainCompanySlug="+t;
 const role={mainCompanySlug:t,requestId:"role-fixture-1",role:"PRICE_APPROVER",action:"GRANT",effectiveAt:new Date(Date.now()-3*86400000).toISOString(),sourceNote:"Synthetic approved customer role"};
 const reviewUrl=url(path+"/verbal-declarations/"+c.id+"/approve"),review={mainCompanySlug:t,sourceNote:"Synthetic independently reviewed conversation"};
 expect(await request(reviewUrl,approver,review),409,"approval without customer role rejected");
 expect(await request(roleUrl,token,role),403,"creator cannot grant authority");
 const grant=expect(await request(roleUrl,approver,role),200,"verified contact role and binding").data;
 assert.equal(grant.contact_id,"p1");assert.equal(expect(await request(roleUrl,approver,role),200,"authority idempotency").data.id,grant.id);
 expect(await request(reviewUrl,token,review),403,"creator cannot review price");
 const verified=expect(await request(reviewUrl,approver,review),200,"verbal role review").data;
 assert.equal(verified.authority_event_id,grant.id);
 assert.equal(expect(await request(reviewUrl,approver,review),200,"review idempotency").data.id,verified.id);
 const reviewList=expect(await request(url(path+"/verbal-reviews"),readOnly),200,"review history").data.items;
 assert.equal(reviewList[0].status,"ROLE_REVIEW_CONFIRMED");
 assert.equal(expect(await request(url(path+"/verbal-reviews"),readOnly),200,"current reviewed price").data.references[0].reference.amount,"85000");
 const currentReference=expect(await request(url(path+"/verbal-reviews"),readOnly),200,"reference for invoice review").data.references[0].reference;
 const invoiceReview={mainCompanySlug:t,documentId:"invoice1",lineId:"line1",referenceEvidenceId:currentReference.evidenceId,expectedReference:"85000",expectedActual:"80000",expectedQuantity:100,sourceNote:"Synthetic same order and technical scope review"};
 const invoiceUrl=url(path+"/invoice-reviews/approve");
 expect(await request(invoiceUrl,token,invoiceReview),403,"creator cannot approve invoice review");
 expect(await request(invoiceUrl,approver,{...invoiceReview,expectedActual:"90000"}),409,"stale invoice preview refused");
 const inv=expect(await request(invoiceUrl,approver,invoiceReview),200,"persistent manual invoice difference").data;
 assert.equal(inv.total_delta_scaled,"-500000");assert.equal(inv.source,"HISTORICAL_MANUAL_REVIEW");
 assert.equal(expect(await request(invoiceUrl,approver,invoiceReview),200,"same invoice review idempotent").data.id,inv.id);
 expect(await request(invoiceUrl,approver,{...invoiceReview,sourceNote:"Different synthetic review note"}),409,"existing invoice review conflict");
 expect(await request(url(path+"/invoice-reviews",other),foreign),404,"foreign invoice review history denied");
 const beforeRestart=expect(await request(url(path+"/invoice-reviews"),readOnly),200,"invoice review history").data;assert.equal(beforeRestart.rows.length,1);
 const revoke={...role,requestId:"role-fixture-2",action:"REVOKE",effectiveAt:new Date(Date.parse(call.occurredAt)-500).toISOString()};
 expect(await request(roleUrl,approver,revoke),200,"retroactive revoke kept in history");
 const invalidated=expect(await request(url(path+"/verbal-reviews"),token),200,"retroactive review invalidation").data;
 assert.equal(invalidated.items[0].status,"ROLE_REVIEW_REQUIRED");assert.equal(invalidated.references[0].reference,null);
 const history=expect(await request(url(path+"/history"),readOnly),200,"read-only history").data;assert.equal(history.length,2);assert.equal(history.find(r=>r.kind==="PHONE_DECLARATION")?.recorded_by,"pricing-user");
 await stop();await start();const persisted=expect(await request(url(path+"/history"),token),200,"restart retained history").data;assert.deepEqual(persisted,history);assert.deepEqual(expect(await request(url(path+"/invoice-reviews"),token),200,"restart retained invoice review").data,beforeRestart);const list=expect(await request(url("/cases"),token),200,"restart case list").data;assert.equal(list.rows.length,1);
 console.log(JSON.stringify({ok:true,checks,scope:"isolated LOCAL Worker/D1",caseCount:list.rows.length,eventCount:persisted.length,verbalAuthority:"UNCONFIRMED"}));
}catch(e){console.error(e?.stack||e);console.error(logs.slice(-10000));process.exitCode=1;}
finally{await stop();rmSync(dir,{recursive:true,force:true});}
