import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import fs from "node:fs";
import {recoveredOfficialModelLineGuard} from "./e-belge-recovered-line-identity.ts";
const code=fs.readFileSync(new URL("./e-belge-invoice-line-model.ts",import.meta.url),"utf8");
const scope=code.match(/export const modelLinkDocumentScope="([^"]+)"/)?.[1];
test("verified customer dispatches can link models; suppliers and cancelled, invalid or duplicate docs cannot",()=>{
  assert.ok(scope);
  const db=new DatabaseSync(":memory:");
  db.exec("CREATE TABLE d(direction,document_type,record_scope,deleted_at,status,xml_file_asset_id,raw_metadata,duplicate_of_id,party_tax_no); CREATE TABLE co(company_type,type,tax_no)");
  const cases=[
    [{},1],[{direction:"OUTGOING",document_type:"GIDEN_IRSALIYE"},1],[{direction:"OUTGOING",document_type:"GIDEN_FATURA"},1],
    [{document_type:"GELEN_FATURA"},0],[{direction:"OUTGOING"},0],[{company:"SUPPLIER"},0],[{company:""},0],[{party_tax_no:"wrong"},0],
    [{record_scope:"TEST"},0],[{status:"CANCELLED"},0],[{status:"DRAFT"},0],[{duplicate_of_id:"previous"},0],
    [{xml_file_asset_id:null},0],[{raw_metadata:"not-json"},0],[{raw_metadata:JSON.stringify({ublVerified:false})},0]
  ] as const;
  for(const [patch,expected] of cases){
    const a={direction:"INCOMING",document_type:"GELEN_IRSALIYE",record_scope:"OFFICIAL",deleted_at:null,status:"REVIEW_REQUIRED",xml_file_asset_id:"xml",raw_metadata:JSON.stringify({ublVerified:true}),duplicate_of_id:null,company:"CUSTOMER",party_tax_no:"taha-tax",...patch};
    db.exec("DELETE FROM d; DELETE FROM co");
    db.prepare("INSERT INTO d VALUES(?,?,?,?,?,?,?,?,?)").run(a.direction,a.document_type,a.record_scope,a.deleted_at,a.status,a.xml_file_asset_id,a.raw_metadata,a.duplicate_of_id,a.party_tax_no);
    db.prepare("INSERT INTO co VALUES(?,?,?)").run(a.company,a.company,"taha-tax");
    assert.equal(db.prepare("SELECT COUNT(*) n FROM d JOIN co WHERE "+scope).get()?.n,expected,JSON.stringify(patch));
  }
  db.close();
});


test("guarded insert maps only a verified customer dispatch line, never rewrites evidence",()=>{
 const insertLine=code.split("\n").find(l=>l.includes('prepare("INSERT INTO accounting_document_model_links'));
 const parsed=insertLine?.match(/prepare\("([^"]+)"\+modelLinkDocumentScope\+"([^"]+)"\+recoveredOfficialModelLineGuard\+"([^"]+)"\+activeStatus\+"([^"]+)"\)/);
 assert.ok(parsed&&scope);
 const active=code.match(/const activeStatus="([^"]+)"/)?.[1];assert.ok(active);
 const sql=parsed[1]+scope+parsed[2]+recoveredOfficialModelLineGuard+parsed[3]+active+parsed[4];
 const db=new DatabaseSync(":memory:");
 db.exec(`
 CREATE TABLE accounting_documents(id,main_company_slug,party_company_id,direction,document_type,record_scope,deleted_at,status,xml_file_asset_id,raw_metadata,duplicate_of_id,party_tax_no);
 CREATE TABLE accounting_document_lines(id,main_company_slug,document_id,updated_at,raw_metadata,quantity,unit_code,description,line_no);
 CREATE TABLE json_store(id,main_company_slug,scope,file_name,data);
 CREATE TABLE model_records(id,main_company_slug,company_id,customer_id,deleted_at,status);
 CREATE TABLE companies(id,main_company_slug,deleted_at,is_active,company_type,type,tax_no);
 CREATE TABLE accounting_document_model_links(id,main_company_slug,document_id,document_line_id,model_id,created_at,UNIQUE(main_company_slug,document_id,document_line_id,model_id));
 INSERT INTO accounting_documents VALUES('dispatch','hakan','taha','INCOMING','GELEN_IRSALIYE','OFFICIAL',NULL,'REVIEW_REQUIRED','xml','{"ublVerified":true}',NULL,'taha-tax');
 INSERT INTO accounting_document_lines VALUES('line','hakan','dispatch','v1','{}',10356,'C62','L-BUNELLA-M-TR 1010099094',1);
 INSERT INTO companies VALUES('taha','hakan',NULL,1,'CUSTOMER','CUSTOMER','taha-tax');
 INSERT INTO model_records VALUES('bunella','hakan','taha','taha',NULL,'ACTIVE'),('competing','hakan','taha','taha',NULL,'ACTIVE'),('ozan-model','hakan','ozan','ozan',NULL,'ACTIVE');
 `);
 const add=(id:string,model:string,tenant="hakan",version="v1")=>db.prepare(sql).run(id,"now",model,tenant,"dispatch","line",version).changes;
 assert.equal(add("0","bunella","bad-tenant"),0);
 assert.equal(add("1","bunella","hakan","old-version"),0);
 assert.equal(add("2","ozan-model"),0);
 assert.equal(add("3","bunella"),1);
 assert.equal(add("4","bunella"),0);
 assert.equal(add("5","competing"),0);
 assert.deepEqual({...db.prepare("SELECT quantity,unit_code,description,raw_metadata FROM accounting_document_lines").get()},{quantity:10356,unit_code:"C62",description:"L-BUNELLA-M-TR 1010099094",raw_metadata:"{}"});
 assert.equal(db.prepare("SELECT model_id FROM accounting_document_model_links").get()?.model_id,"bunella");
 db.close();
});
