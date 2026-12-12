// Disposable local D1 + actual KYERP Worker HTTP. Never uses the remote database.
import {spawn,spawnSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {randomUUID} from "node:crypto";
import {hash} from "bcryptjs";
import assert from "node:assert/strict";
import {incomingReviewedSourceBrowseSql,sourceReservationGuard} from "../src/e-belge-source-reservation.ts";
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
 for(const [id,tenant,write,view,approve=0] of [["pricing-user",t,1,1],["pricing-readonly",t,0,1],["pricing-other",other,1,1],["pricing-denied",t,0,0],["pricing-approver",t,1,1,1],["pricing-update-only",t,0,1]]){
  sql(["--command",`INSERT INTO auth_users(id,username,password_hash,full_name,role,is_active,must_change_password,created_at,updated_at) VALUES(${quote(id)},${quote(id)},${quote(digest)},${quote(id)},'VIEWER',1,0,${quote(now)},${quote(now)});INSERT INTO auth_user_security(user_id,email,main_company_slug,role_override,mfa_enabled,email_verified,approval_required,google_mfa_enabled,microsoft_mfa_enabled,recovery_codes_acknowledged,login_policy,session_seconds,recovery_phone_verified,owner_recovery_enabled,created_at,updated_at) VALUES(${quote(id)},${quote(id+"@example.invalid")},${quote(tenant)},NULL,0,0,0,0,0,0,'PASSWORD_ONLY',28800,0,0,${quote(now)},${quote(now)});INSERT INTO auth_user_module_permissions(id,user_id,module_key,can_view,can_create,can_update,can_delete,can_approve) VALUES(${quote(id+"-perm")},${quote(id)},'MUHASEBE',${view},${write},${write},0,${approve});`]);
 }
 await start();
 const login=async username=>{const r=expect(await request("/api/auth/login","",{username,password,deviceLabel:"Pricing local smoke"}),200,"login");assert.equal(r.stage,"AUTHENTICATED");assert.ok(r.token);return r.token;};
 const updateOnly=await login("pricing-update-only");
 const token=await login("pricing-user"),readOnly=await login("pricing-readonly"),foreign=await login("pricing-other"),denied=await login("pricing-denied"),approver=await login("pricing-approver");
 expect(await request(url("/cases")),401,"no session");expect(await request(url("/cases"),token),503,"migration missing");
 await stop();
 for(const file of ["0030_file_hub_multistorage.sql","0034_accounting_document_core.sql","0050_mail_communication_core.sql","0063_ebelge_operator_drafts.sql","0065_pricing_core.sql","0066_company_contact_authority.sql","0067_pricing_mail_cache_review.sql","0068_pricing_invoice_review_records.sql","0069_pricing_written_mail_decisions.sql","0070_ebelge_source_scope_reviews.sql","0071_ebelge_document_role_reviews.sql"])sql(["--file","migrations/"+file]);
 // Use the same business calendar as calculateInvoiceReview (Istanbul midnight).
 const invoiceDate=new Date(Date.now()-86400000).toLocaleDateString("sv-SE",{timeZone:"Europe/Istanbul"});
 sql(["--command",`INSERT INTO file_hub_assets(id,main_company_slug,file_name,sha256,size_bytes,status,first_seen_at,last_seen_at,created_at,updated_at) VALUES('xml1','${t}','synthetic.xml','${"a".repeat(64)}',100,'AVAILABLE',${quote(now)},${quote(now)},${quote(now)},${quote(now)});INSERT INTO accounting_documents(id,main_company_slug,direction,document_type,status,record_scope,document_no,issue_date,currency,party_company_id,xml_file_asset_id,raw_metadata,created_at,updated_at) VALUES('invoice1','${t}','OUTGOING','INVOICE','APPROVED','OFFICIAL','SYNTHETIC-1',${quote(invoiceDate)},'TRY','c1','xml1','{"ublVerified":true}',${quote(now)},${quote(now)});INSERT INTO accounting_document_lines(id,main_company_slug,document_id,line_no,description,quantity,unit_code,unit_price,discount_total,tax_amount,line_total,raw_metadata,created_at,updated_at) VALUES('line1','${t}','invoice1',1,'Synthetic model line',100,'C62',8,0,160,800,'{"modelId":"model1"}',${quote(now)},${quote(now)});`]);await start();
 await stop();

 // Isolated e-Belge source fixture: canonical link columns only, no production schema write.
 sql(["--command",`ALTER TABLE companies ADD COLUMN company_type TEXT;ALTER TABLE companies ADD COLUMN type TEXT;ALTER TABLE companies ADD COLUMN tax_no TEXT;UPDATE companies SET company_type='BOTH',type='BOTH',tax_no='1234567890' WHERE main_company_slug='${t}';CREATE TABLE accounting_document_model_links(main_company_slug TEXT NOT NULL,document_id TEXT NOT NULL,document_line_id TEXT NOT NULL,model_id TEXT NOT NULL);INSERT INTO accounting_document_model_links VALUES('${t}','dispatch-source','dispatch-line','model1');`]);
 for(const [id,direction,kind,hashChar,metadata] of [["dispatch-source","OUTGOING","GIDEN_IRSALIYE","b",{ublVerified:true}],["incoming-customer","INCOMING","GELEN_IRSALIYE","c",{ublVerified:true}],["incoming-supplier","INCOMING","GELEN_IRSALIYE","d",{ublVerified:true}],["purchase-invoice","INCOMING","GELEN_FATURA","e",{ublVerified:true,invoiceTypeCode:"SATIS"}],["incoming-unknown","INCOMING","GELEN_IRSALIYE","f",{ublVerified:true}],["incoming-new-work","INCOMING","GELEN_IRSALIYE","1",{ublVerified:true}],["incoming-new-buy","INCOMING","GELEN_IRSALIYE","2",{ublVerified:true}]]){
   const xml="xml-"+id;
   sql(["--command",`INSERT INTO file_hub_assets(id,main_company_slug,file_name,sha256,size_bytes,status,first_seen_at,last_seen_at,created_at,updated_at) VALUES(${quote(xml)},'${t}',${quote(id+".xml")},${quote(hashChar.repeat(64))},100,'AVAILABLE',${quote(now)},${quote(now)},${quote(now)},${quote(now)});INSERT INTO accounting_documents(id,main_company_slug,direction,document_type,status,record_scope,document_no,issue_date,currency,party_company_id,party_name,party_tax_no,xml_file_asset_id,raw_metadata,created_at,updated_at) VALUES(${quote(id)},'${t}',${quote(direction)},${quote(kind)},'APPROVED','OFFICIAL',${quote(id)},${quote(invoiceDate)},'TRY','c1','Synthetic Customer','1234567890',${quote(xml)},${quote(JSON.stringify(metadata))},${quote(now)},${quote(now)});`]);
 }
 sql(["--command",`INSERT INTO accounting_document_lines(id,main_company_slug,document_id,line_no,description,quantity,unit_code,created_at,updated_at) VALUES('dispatch-line','${t}','dispatch-source',1,'Synthetic source',100,'C62',${quote(now)},${quote(now)}),('incoming-line','${t}','incoming-customer',1,'Synthetic incoming',100,'C62',${quote(now)},${quote(now)}),('new-work-line','${t}','incoming-new-work',1,'Synthetic new work',100,'C62',${quote(now)},${quote(now)}),('new-buy-line','${t}','incoming-new-buy',1,'Synthetic new buy',100,'C62',${quote(now)},${quote(now)});INSERT INTO accounting_document_drafts(id,main_company_slug,kind,party_company_id,payload,created_by,updated_by,created_at,updated_at) VALUES('00000000-0000-4000-8000-000000000001','${t}','DISPATCH','c1',${quote(JSON.stringify({issueDate:invoiceDate,partyName:"Synthetic Customer",partyId:"c1",scenario:"TEMELIRSALIYE",currency:"TRY",lines:[{sourceDocumentId:"incoming-customer",sourceLineId:"incoming-line",description:"Synthetic incoming",unit:"C62",quantity:"40.000"}]}))},'fixture','fixture',${quote(now)},${quote(now)});INSERT INTO accounting_document_relations(id,main_company_slug,document_id,related_document_id,relation_type,created_at) VALUES('rel-sale','${t}','dispatch-source','incoming-customer','DISPATCH_OF',${quote(now)}),('rel-buy','${t}','purchase-invoice','incoming-supplier','INVOICE_OF',${quote(now)});`]);
 const mailAt=new Date(Date.now()-86400000).toISOString();
 const table=(price)=>"<table><tr><th>MODEL</th><th>PLM</th><th>RENK</th><th>ADET</th><th>1 BASKI TUR</th></tr><tr><td>Sample Model</td><td>SAMPLE1</td><td>V1</td><td>100</td><td>"+price+"</td></tr></table>";
 sql(["--command",`INSERT INTO mail_accounts(id,main_company_slug,provider_type,account_type,email_address,status,approval_status,provider_connected,created_at,updated_at) VALUES('mail1','${t}','MICROSOFT_365','PERSONAL','synthetic@example.invalid','ACTIVE','APPROVED',1,${quote(now)},${quote(now)});INSERT INTO mail_folders(id,main_company_slug,account_id,folder_type,name,sync_enabled,created_at,updated_at) VALUES('folder1','${t}','mail1','INBOX','Inbox',1,${quote(now)},${quote(now)});`]);
 for(const [id,price] of [["mail-priced","8,75"],["mail-unpriced",""]])sql(["--command",`INSERT INTO mail_messages(id,main_company_slug,account_id,folder_id,internet_message_id,direction,sender_email,subject,body_html,sent_at,received_at,is_read,has_attachments,created_at,updated_at) VALUES(${quote(id)},'${t}','mail1','folder1',${quote(id+"@example.invalid")},'INCOMING','person@example.invalid','Synthetic decision',${quote(table(price))},${quote(mailAt)},${quote(mailAt)},0,0,${quote(now)},${quote(now)});`]);
 for(const id of ["pricing-user","pricing-approver"])sql(["--command",`INSERT INTO auth_user_module_permissions(id,user_id,module_key,can_view,can_create,can_update,can_delete,can_approve) VALUES(${quote(id+"-mail")},${quote(id)},'MAIL',1,1,1,0,0);INSERT INTO mail_account_members(id,main_company_slug,account_id,user_id,can_view,can_link_entity,created_at,updated_at) VALUES(${quote(id+"-member")},'${t}','mail1',${quote(id)},1,1,${quote(now)},${quote(now)});`]);
 // Synthetic removed XLSX: fail before any Graph/OAuth request; all callers must return 422.
 sql(["--command",`UPDATE mail_messages SET provider_message_id='fixture-provider-id' WHERE id='mail-priced' AND main_company_slug='${t}';INSERT INTO mail_attachments(id,main_company_slug,message_id,provider_attachment_id,file_name,size_bytes,is_inline,provider_metadata,created_at) VALUES('xlsx-removed','${t}','mail-priced','fixture-attachment','fixture.xlsx',100,0,'{"removed":true}',${quote(now)});`]);
 sql(["--command","UPDATE auth_user_module_permissions SET can_update=1 WHERE user_id='pricing-update-only' AND module_key='MUHASEBE'"]);
 await start();
 // Exact candidate query against disposable D1. Expose SQL compilation failures in synthetic fixtures only.
 const bindValues=[t,"c1","","","incoming-new-work","incoming-new-work",201,0];let bindIndex=0;
 const boundSourceSql=incomingReviewedSourceBrowseSql.replace(/\?/g,()=>{const v=bindValues[bindIndex++];return typeof v==="number"?String(v):quote(v)});
 assert.equal(bindIndex,bindValues.length);
 sql(["--command",boundSourceSql]);
 const xlsxPath="/api/mail/messages/mail-priced/attachments/xlsx-removed/";
 const xlsxQuery="?"+new URLSearchParams({mainCompanySlug:t,accountId:"mail1",sheet:"Sheet1",row:"1",column:"1",expectedDigest:"fixture"}).toString();
 for(const suffix of ["pricing-preview/microsoft","pricing-candidate/microsoft"]){const fail=expect(await request(xlsxPath+suffix+xlsxQuery,token),422,"removed XLSX GET returns source error");assert.equal(fail.error.code,"PRICING_XLSX_REVIEW");}
 const xlsxFail=expect(await request(xlsxPath+"pricing-candidate/microsoft?mainCompanySlug="+t,token,{mainCompanySlug:t,accountId:"mail1",sheet:"Sheet1",row:1,column:1,expectedDigest:"fixture",caseId:"fixture"}),422,"removed XLSX POST returns source error");assert.equal(xlsxFail.error.code,"PRICING_XLSX_REVIEW");
 console.log("PRICING_XLSX_FAILURE_PROPAGATION_LOCAL_HTTP_PASS");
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
 assert.ok(Date.parse(call.occurredAt)<Date.parse(invoiceDate+"T00:00:00+03:00"),"fixture approval must predate Istanbul invoice day");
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

 const priceQuery=(patch={})=>url("/source-line-reference?"+new URLSearchParams({documentId:"dispatch-source",lineId:"dispatch-line",partyId:"c1",currency:"TRY",quantity:"100",unit:"C62",...patch}).toString());
 expect(await request(priceQuery()),401,"source reference requires session");
 expect(await request(priceQuery(),foreign),403,"source reference cross tenant rejected");
 expect(await request(priceQuery(),denied),403,"source reference requires accounting view");
 const candidate=expect(await request(priceQuery(),readOnly),200,"canonical source approved price candidate").data;
 assert.equal(candidate.status,"REVIEW_REQUIRED");assert.equal(candidate.reason,"COMMERCIAL_SCOPE_CONFIRMATION_REQUIRED");assert.equal(candidate.transferAllowed,false);assert.equal(candidate.sendAllowed,false);assert.equal(candidate.candidates.length,1);assert.equal(candidate.candidates[0].price,"8.5000");assert.equal(candidate.candidates[0].transferAllowed,false);
 assert.equal(expect(await request(priceQuery({quantity:"99"}),readOnly),200,"different draft quantity blocked").data.reason,"DRAFT_QUANTITY_OR_UNIT_REVIEW");
 assert.equal(expect(await request(priceQuery({currency:"USD"}),readOnly),200,"different currency no candidate").data.candidates.length,0);
 assert.equal(expect(await request(priceQuery({partyId:"unknown"}),readOnly),200,"wrong party no candidate").data.candidates.length,0);
 const scopeApproval={mainCompanySlug:t,documentId:"dispatch-source",lineId:"dispatch-line",partyId:"c1",currency:"TRY",quantity:"100",unit:"C62",token:candidate.candidates[0].token,sourceNote:"Synthetic exact order variant and operation attestation",confirmed:true};
 const scopeUrl=url("/source-line-reference/approve");
 expect(await request(scopeUrl,token,scopeApproval),403,"creator cannot approve source scope");
 expect(await request(scopeUrl,foreign,scopeApproval),403,"foreign cannot approve source scope");
 expect(await request(scopeUrl,approver,{...scopeApproval,confirmed:false}),422,"explicit scope confirmation required");
 expect(await request(scopeUrl,approver,{...scopeApproval,token:"a".repeat(64)}),409,"stale scope token rejected");
 const bound=expect(await request(scopeUrl,approver,scopeApproval),200,"source scope approved").data;
 assert.equal(bound.status,"SCOPE_RECORDED");assert.equal(bound.transferAllowed,false);assert.equal(bound.sendAllowed,false);
 expect(await request(scopeUrl,approver,scopeApproval),200,"identical scope approval idempotent");
 expect(await request(scopeUrl,approver,{...scopeApproval,sourceNote:"Different evidence must not overwrite"}),409,"scope note immutable");
 const boundRead=expect(await request(priceQuery(),readOnly),200,"scope readback").data;assert.equal(boundRead.status,"SCOPE_CONFIRMED");assert.equal(boundRead.candidates[0].scopeConfirmed,true);assert.equal(boundRead.transferAllowed,false);
 const today=new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Istanbul"});
 const transferUrl=url("/source-line-reference/transfer"),transfer={mainCompanySlug:t,documentId:"dispatch-source",lineId:"dispatch-line",partyId:"c1",currency:"TRY",quantity:"100",unit:"C62",token:scopeApproval.token,issueDate:today,scenario:"TICARIFATURA",confirmed:true};
 expect(await request(transferUrl,readOnly,transfer),403,"readonly cannot transfer price");
 expect(await request(transferUrl,foreign,transfer),403,"foreign cannot transfer price");
 expect(await request(transferUrl,token,{...transfer,confirmed:false}),422,"explicit price transfer required");
 expect(await request(transferUrl,token,{...transfer,issueDate:invoiceDate}),422,"backdated price transfer blocked");
 const patch=expect(await request(transferUrl,token,transfer),200,"current approved price transfer").data;
 assert.equal(expect(await request(priceQuery(),updateOnly),200,"update-only transfer visibility").data.canRequestTransfer,true);
 assert.equal(expect(await request(transferUrl,updateOnly,transfer),200,"update-only can transfer price").data.pricePatch.price,"8.5000");
 assert.deepEqual(patch.pricePatch,{price:"8.5000",approvedPriceToken:scopeApproval.token});assert.equal(patch.saveRequired,true);assert.equal(patch.sendAllowed,false);
 const draftUrl="/api/e-belge/operator-drafts?mainCompanySlug="+t,invoiceDraftId="00000000-0000-4000-8000-000000000010";
 const invoicePayload={issueDate:today,partyId:"c1",scenario:"TICARIFATURA",currency:"TRY",lines:[{sourceDocumentId:"dispatch-source",sourceLineId:"dispatch-line",description:"Synthetic source",unit:"C62",quantity:"100",price:"0",vatRate:"20",discountRate:"0"}]};
 const createdInvoice=expect(await request(draftUrl,token,{mainCompanySlug:t,id:invoiceDraftId,kind:"INVOICE",payload:invoicePayload}),201,"isolated invoice draft created").data.draft;
 const invoiceEditUrl="/api/e-belge/operator-drafts/"+invoiceDraftId+"?mainCompanySlug="+t;
 const saveInvoice=(version,payload)=>request(invoiceEditUrl,token,{mainCompanySlug:t,version,action:"SAVE",payload},"PATCH");
 const approvedPayload={...invoicePayload,lines:[{...invoicePayload.lines[0],...patch.pricePatch}]};
 // Approved price is immutable commercial evidence, not permission for a new discount or currency.
 expect(await saveInvoice(createdInvoice.version,{...approvedPayload,lines:[{...approvedPayload.lines[0],discountRate:"10"}]}),400,"approved token cannot silently discount");
 expect(await saveInvoice(createdInvoice.version,{...approvedPayload,currency:"EUR"}),400,"approved TRY token cannot become EUR");
 expect(await saveInvoice(createdInvoice.version,{...approvedPayload,lines:[{...approvedPayload.lines[0],quantity:"99"}]}),400,"approved quantity cannot change");
 const manualPayload={...invoicePayload,lines:[{...invoicePayload.lines[0],price:"8.5000",discountRate:"10"}]};
 const manualSaved=expect(await saveInvoice(createdInvoice.version,manualPayload),200,"separate manual discount save").data.draft;
 assert.equal(manualSaved.payload.currency,"TRY");assert.equal(manualSaved.payload.lines[0].quantity,"100.000");assert.equal(manualSaved.payload.lines[0].discountRate,"10.00");assert.equal(manualSaved.payload.lines[0].vatRate,"20.00");assert.equal(manualSaved.payload.lines[0].sourceLineId,"dispatch-line");assert.equal(manualSaved.payload.lines[0].approvedPriceToken,undefined);
 assert.equal(manualSaved.payload.net,"765.00");assert.equal(manualSaved.payload.vat,"153.00");assert.equal(manualSaved.payload.total,"918.00");
 let savedInvoice=expect(await saveInvoice(manualSaved.version,approvedPayload),200,"explicit price-only draft save").data.draft;
 assert.equal(savedInvoice.payload.currency,"TRY");assert.equal(savedInvoice.payload.lines[0].discountRate,"0.00");assert.equal(savedInvoice.payload.net,"850.00");assert.equal(savedInvoice.payload.vat,"170.00");assert.equal(savedInvoice.payload.total,"1020.00");
 expect(await saveInvoice(manualSaved.version,approvedPayload),409,"stale repeat save cannot overwrite");
 expect(await request(draftUrl,token,{mainCompanySlug:t,id:invoiceDraftId,kind:"INVOICE",payload:approvedPayload}),409,"duplicate draft identity rejected");
 console.log("EBELGE_DISCOUNT_CURRENCY_QUANTITY_AND_RETRY_LOCAL_HTTP_PASS");
 assert.equal(savedInvoice.payload.lines[0].price,"8.5000");assert.equal(savedInvoice.payload.lines[0].vatRate,"20.00");assert.equal(savedInvoice.payload.lines[0].quantity,"100.000");assert.equal(savedInvoice.payload.lines[0].sourceLineId,"dispatch-line");assert.equal(savedInvoice.state,"DRAFT");assert.equal(savedInvoice.payload.lines[0].approvedPriceToken,scopeApproval.token);
 const roleApprove="/api/e-belge/operator-incoming-source-review/approve?mainCompanySlug="+t;
 const roleQuery=id=>"/api/e-belge/operator-incoming-source-review?mainCompanySlug="+t+"&documentId="+id+"&partyId=c1";
 const workReview=expect(await request(roleQuery("incoming-new-work"),approver),200,"role snapshot before approval").data.authorization;
 const buyReview=expect(await request(roleQuery("incoming-new-buy"),approver),200,"supplier snapshot before approval").data.authorization;
 const roleInput={mainCompanySlug:t,documentId:"incoming-new-work",partyId:"c1",role:"CUSTOMER_WORK",sourceNote:"Synthetic customer material and work order checked",expectedToken:workReview.reviewToken,confirmed:true};
 const browseRole=id=>"/api/e-belge/operator-dispatch-sources?mainCompanySlug="+t+"&partyId=c1&documentId="+id+"&targetKind=DISPATCH";
 assert.equal(expect(await request(browseRole("incoming-new-work"),token),200,"unreviewed dual source blocked").data.items.length,0);
 expect(await request(roleApprove,token,roleInput),403,"creator cannot approve dual role");
 expect(await request(roleApprove,foreign,roleInput),403,"foreign cannot approve dual role");
 expect(await request(roleApprove,approver,{...roleInput,documentId:"incoming-customer"}),409,"existing official relation blocks role authority");
 expect(await request(roleApprove,approver,{...roleInput,expectedToken:"f".repeat(64)}),409,"stale role snapshot rejected");
 const roleResult=expect(await request(roleApprove,approver,roleInput),200,"specific customer work role approved").data;assert.equal(roleResult.authorization.canPrepare,true);assert.equal(roleResult.sendAllowed,false);
 expect(await request(roleApprove,approver,{...roleInput,role:"SUPPLIER_PURCHASE"}),409,"conflicting role immutable");
 const purchase=expect(await request(roleApprove,approver,{...roleInput,documentId:"incoming-new-buy",role:"SUPPLIER_PURCHASE",expectedToken:buyReview.reviewToken}),200,"specific supplier role approved").data;assert.equal(purchase.authorization.canPrepare,false);
 assert.equal(expect(await request(browseRole("incoming-new-buy"),token),200,"supplier source blocked").data.items.length,0);
 const sourceRows=expect(await request(browseRole("incoming-new-work"),token),200,"approved dual source browse").data.items;assert.equal(sourceRows.length,1);assert.equal(sourceRows[0].internalRemaining,100);
 const workId="00000000-0000-4000-8000-000000000011";
 const workPayload={issueDate:today,partyId:"c1",scenario:"TEMELIRSALIYE",currency:"TRY",dispatchDate:today,dispatchTime:"10:00",deliveryAddress:"Synthetic address",driver:"Synthetic driver",plate:"TEST",lines:[{sourceDocumentId:"incoming-new-work",sourceLineId:"new-work-line",description:"Synthetic new work",unit:"C62",quantity:"60"}]};
 const testGuard=sourceReservationGuard(t,workId,"c1",JSON.stringify(workPayload),"DISPATCH",true);
 let guardIndex=0;const compiledGuard=("SELECT 1 AS allowed WHERE 1=1"+testGuard.sql).replace(/\?/g,()=>quote(testGuard.args[guardIndex++]));
 assert.equal(guardIndex,testGuard.args.length);sql(["--command",compiledGuard]);
 const workDraft=expect(await request(draftUrl,token,{mainCompanySlug:t,id:workId,kind:"DISPATCH",payload:workPayload}),201,"dual work internal draft").data.draft;assert.equal(workDraft.state,"DRAFT");
 expect(await request(draftUrl,token,{mainCompanySlug:t,id:"00000000-0000-4000-8000-000000000012",kind:"DISPATCH",payload:{...workPayload,lines:[{...workPayload.lines[0],quantity:"41"}]}}),409,"dual role cannot exceed reservation");
 const workSave=expect(await request("/api/e-belge/operator-drafts/"+workId+"?mainCompanySlug="+t,token,{mainCompanySlug:t,version:workDraft.version,action:"SAVE",payload:{...workPayload,lines:[{...workPayload.lines[0],quantity:"50"}]}},"PATCH"),200,"dual work draft edit").data.draft;assert.equal(workSave.payload.lines[0].quantity,"50.000");
 expect(await request("/api/e-belge/operator-drafts/"+workId+"?mainCompanySlug="+t,approver,{mainCompanySlug:t,version:workSave.version,action:"CHECK"},"PATCH"),409,"dual role CHECK remains locked");
 console.log("EBELGE_CONTROLLED_PRICE_TRANSFER_AND_DUAL_ROLE_DRAFT_LOCAL_PASS");
 if(process.env.KYERP_EBELGE_LIVE_BROWSER_QA==="1"||(process.env.CI==="true"&&String(process.env.GITHUB_HEAD_REF||"").startsWith("codex/ebelge-fiyat-cift-cari-"))){
  // Same disposable Worker, actual React workspace and HTTP transport; never production.
  const frontend=fileURLToPath(new URL("../../../app/ky-erp-frontend/",import.meta.url));
  const deps=spawnSync(process.platform==="win32"?"npm.cmd":"npm",["ci","--no-audit","--no-fund"],{cwd:frontend,env,stdio:"inherit",timeout:180000,shell:process.platform==="win32"});if(deps.error||deps.status!==0)throw Error("Frontend QA dependencies unavailable");
  const proof=await new Promise((resolve,reject)=>{const p=spawn(process.execPath,["scripts/ebelge-real-http-browser-qa.mjs"],{cwd:frontend,env:{...env,KY_QA_WORKER_ORIGIN:base,KY_QA_SESSION:token,KY_QA_TENANT:t,KY_QA_DRAFT:invoiceDraftId,KY_QA_VERSION:String(savedInvoice.version)},stdio:["ignore","pipe","pipe"]});let output="";p.stdout.on("data",b=>{output+=b;});p.stderr.on("data",b=>{output+=b;});p.on("error",reject);p.on("exit",code=>code===0?resolve(output):reject(Error("Browser QA failed: "+output.slice(-5000))));});
  assert.match(proof,/EBELGE_REAL_BROWSER_HTTP_PASS/);console.log(proof.trim());
  const list=expect(await request(draftUrl+"&kind=INVOICE&state=ACTIVE",readOnly),200,"browser persisted invoice readback").data;
  assert.equal(list.items.filter(d=>d.id===invoiceDraftId).length,1);
  const actual=list.items.find(d=>d.id===invoiceDraftId);assert.equal(actual.version,savedInvoice.version+1);assert.equal(actual.state,"DRAFT");assert.deepEqual(actual.payload.lines,savedInvoice.payload.lines);assert.equal(actual.payload.total,"1020.00");savedInvoice=actual;
 }

 const diagnostics="/api/e-belge/operator-incoming-source-review?mainCompanySlug="+t+"&documentId=incoming-customer&partyId=c1";
 expect(await request(diagnostics,foreign),403,"foreign diagnostic forbidden");
 const diagnostic=expect(await request(diagnostics,readOnly),200,"exact dual role source diagnostics").data;
 assert.ok(diagnostic.reasons.includes("DOCUMENT_ROLE_APPROVAL_REQUIRED"));assert.ok(diagnostic.reasons.includes("OFFICIAL_RELATION_REVIEW"));assert.ok(diagnostic.reasons.includes("ACTIVE_DRAFT_EXISTS"));assert.equal(diagnostic.existingDrafts[0].id,"00000000-0000-4000-8000-000000000001");assert.equal(diagnostic.units[0].internalRemaining,60);assert.equal(diagnostic.officialRemainingVerified,false);assert.equal(diagnostic.sendAllowed,false);
 const existingQuery=(patch={})=>"/api/e-belge/operator-existing-dispatch-draft?"+new URLSearchParams({mainCompanySlug:t,draftId:diagnostic.existingDrafts[0].id,documentId:"incoming-customer",partyId:"c1",version:"1",...patch}).toString();
 expect(await request(existingQuery(),foreign),403,"foreign cannot open source draft");
 expect(await request(existingQuery({version:"2"}),readOnly),409,"changed draft version rejected");
 expect(await request(existingQuery({documentId:"incoming-unknown"}),readOnly),409,"wrong source draft link rejected");
 const opened=expect(await request(existingQuery(),readOnly),200,"existing source draft opened without creation").data;
 assert.equal(opened.draft.id,diagnostic.existingDrafts[0].id);assert.equal(opened.draft.version,1);assert.equal(opened.draft.payload.lines[0].quantity,"40.000");
 console.log("EBELGE_EXISTING_SOURCE_DRAFT_LOCAL_HTTP_PASS");
 console.log("EBELGE_SOURCE_SCOPE_AND_RESERVATION_LOCAL_HTTP_PASS");
 const rolePath="/api/muhasebe/incoming-dispatches/billing?mainCompanySlug="+t;
 const work=expect(await request(rolePath,readOnly),200,"dual role document-level evidence");
 const roles=work.data?.rows||work.rows;
 assert.ok(Array.isArray(roles));
 for(const [id,state] of [["incoming-customer","CUSTOMER_WORK_EVIDENCE"],["incoming-supplier","SUPPLIER_PURCHASE_EVIDENCE"],["incoming-unknown","REVIEW_REQUIRED"]]){
  const row=roles.find(r=>r.id===id);assert.equal(row.companyType,"BOTH");assert.equal(row.documentRoleReview.state,state);assert.equal(row.documentRoleReview.canPrepareDispatch,false);assert.equal(row.documentRoleReview.canPrepareInvoice,false);assert.equal(row.documentRoleReview.companyRoleChange,false);assert.equal(row.workLifecycle,null);
 }
 expect(await request(rolePath,foreign),403,"dual role cross tenant rejected");
 console.log("EBELGE_SOURCE_PRICE_AND_DUAL_ROLE_LOCAL_HTTP_PASS");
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
 const summary=expect(await request(url(path+"/invoice-reconciliation"),readOnly),200,"invoice review aggregate").data;assert.equal(summary.summaries[0].reviewedQuantity,100);assert.equal(summary.summaries[0].netDeltaScaled,"-500000");assert.equal(summary.complete,false);assert.equal(summary.allocationVerified,false);assert.deepEqual(summary.paymentPlans,[]);
 const assignRole={...role,role:"ASSIGNER",requestId:"role-assign-fixture"};
 expect(await request(roleUrl,approver,assignRole),200,"dated assignment role");
 const sourceParams={mainCompanySlug:t,accountId:"mail1",table:1,row:1,column:4,caseId:first.id};
 const sourceQuery="?"+new URLSearchParams(sourceParams).toString(),mailPath=id=>"/api/mail/messages/"+id;
 const options=expect(await request(mailPath("mail-priced")+"/pricing-decision-options"+sourceQuery,approver),200,"written options").data;
 assert.equal(options.drafts.length,1);assert.equal(options.drafts[0].amount,"87500");
 const decision={...sourceParams,expectedDigest:options.digest,outcome:"PRICE_APPROVED",draftId:options.drafts[0].id,ourPersonId:"pricing-user",sourceNote:"Synthetic explicit written price confirmation",confirmed:true};
 const decisionUrl=mailPath("mail-priced")+"/pricing-decision/approve?mainCompanySlug="+t;
 expect(await request(decisionUrl,token,decision),403,"creator cannot approve written decision");
 expect(await request(decisionUrl,approver,{...decision,expectedDigest:"wrong"}),409,"changed mail digest refused");
 const written=expect(await request(decisionUrl,approver,decision),200,"written price decision").data;assert.equal(written.amount,"87500");
 assert.equal(expect(await request(decisionUrl,approver,decision),200,"written decision idempotent").data.id,written.id);
 expect(await request(decisionUrl,approver,{...decision,outcome:"PRICE_REJECTED"}),409,"same written cell different decision refused");
 const blank=expect(await request(mailPath("mail-unpriced")+"/pricing-decision-options"+sourceQuery,approver),200,"unpriced options").data;
 assert.equal(blank.unpriced,true);
 const unpriced=expect(await request(mailPath("mail-unpriced")+"/pricing-decision/approve?mainCompanySlug="+t,approver,{...decision,outcome:"ASSIGNED_UNPRICED",draftId:null,expectedDigest:blank.digest,sourceNote:"Synthetic assignment without any price"}),200,"unpriced written assignment").data;
 assert.equal(unpriced.amount,null);
 const mailReference=expect(await request(url(path+"/verbal-reviews"),readOnly),200,"written and unpriced history").data;
 assert.equal(mailReference.references[0].reference.amount,"87500");assert.equal(mailReference.references[0].reference.channel,"MAIL");assert.equal(mailReference.written.length,2);
 const revoke={...role,requestId:"role-fixture-2",action:"REVOKE",effectiveAt:new Date(Date.parse(call.occurredAt)-500).toISOString()};
 expect(await request(roleUrl,approver,revoke),200,"retroactive revoke kept in history");
 const invalidated=expect(await request(url(path+"/verbal-reviews"),token),200,"retroactive review invalidation").data;
 assert.equal(invalidated.items[0].status,"ROLE_REVIEW_REQUIRED");assert.equal(invalidated.references[0].reference,null);assert.equal(invalidated.written.find(w=>w.outcome==="PRICE_APPROVED")?.status,"ROLE_REVIEW_REQUIRED");assert.equal(invalidated.written.find(w=>w.outcome==="ASSIGNED_UNPRICED")?.status,"ROLE_REVIEW_CONFIRMED");
 const revokedSource=expect(await request(priceQuery(),readOnly),200,"revoked approval no candidate").data;assert.equal(revokedSource.candidates.length,0);assert.equal(revokedSource.status,"REVIEW_REQUIRED");expect(await request(transferUrl,token,transfer),409,"revoked price cannot transfer");expect(await request("/api/e-belge/operator-drafts/"+invoiceDraftId+"?mainCompanySlug="+t,token,{mainCompanySlug:t,version:savedInvoice.version,action:"SAVE",payload:savedInvoice.payload},"PATCH"),400,"revoked price reference cannot save");
 const history=expect(await request(url(path+"/history"),readOnly),200,"read-only history").data;assert.equal(history.length,3);assert.equal(history.find(r=>r.kind==="PHONE_DECLARATION")?.recorded_by,"pricing-user");
 await stop();await start();const persisted=expect(await request(url(path+"/history"),token),200,"restart retained history").data;assert.deepEqual(persisted,history);assert.deepEqual(expect(await request(url(path+"/verbal-reviews"),readOnly),200,"restart retained written decisions").data.written,invalidated.written);assert.deepEqual(expect(await request(url(path+"/invoice-reviews"),token),200,"restart retained invoice review").data,beforeRestart);const list=expect(await request(url("/cases"),token),200,"restart case list").data;assert.equal(list.rows.length,1);
 console.log(JSON.stringify({ok:true,checks,scope:"isolated LOCAL Worker/D1",caseCount:list.rows.length,eventCount:persisted.length,verbalAuthority:"UNCONFIRMED"}));
}catch(e){console.error(e?.stack||e);console.error(logs.slice(-10000));process.exitCode=1;}
finally{await stop();rmSync(dir,{recursive:true,force:true});}
