import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {outgoingNamesFromCanonicalDocument,assertOutgoingArchiveNumberAvailable} from "./e-belge-outgoing-archive-names.ts";
const no="HKN2026000000001",ddm="DDM2026000000002",e1="12345678-1234-4321-9876-123456789012",e2="22345678-1234-4321-9876-123456789012",root="MUHASEBE/e-Belgeler";
function fixture(){
 const sql=new DatabaseSync(":memory:");
 sql.exec("CREATE TABLE accounting_documents(id TEXT,main_company_slug TEXT,uuid TEXT,document_no TEXT,direction TEXT,party_company_id TEXT,raw_metadata TEXT,deleted_at TEXT); CREATE TABLE accounting_document_lines(main_company_slug TEXT,document_id TEXT,line_no INTEGER,description TEXT,raw_metadata TEXT); CREATE TABLE model_records(id TEXT,main_company_slug TEXT,model_name TEXT,model_code TEXT,company_id TEXT,customer_id TEXT,deleted_at TEXT); CREATE TABLE file_hub_locations(main_company_slug TEXT,storage_connection_id TEXT,relative_path TEXT,is_available INTEGER);");
 const add=(id:string,n:string,e:string)=>{sql.prepare("INSERT INTO accounting_documents VALUES(?,?,?,?,?,?,?,NULL)").run(id,"tenant",e,n,"OUTGOING","customer","{}");sql.prepare("INSERT INTO accounting_document_lines VALUES(?,?,?,?,?)").run("tenant",id,1,"DİO","{}");};
 add("inv",no,e1);add("disp",ddm,e2);
 sql.exec("INSERT INTO model_records VALUES('m','tenant','DİO','DIO','customer',NULL,NULL),('other','other','DİO','DIO','customer',NULL,NULL),('m2','tenant','DİO','DIO','different',NULL,NULL)");
 const db={prepare(q:string){return{bind(...args:any[]){return{async first(){return sql.prepare(q).get(...args)??null},async all(){return{results:sql.prepare(q).all(...args)}}}}}}} as unknown as Cloudflare.Env["DB"];
 return {sql,db};
}
test("canonical HKN and DDM use the same exact customer-scoped model name",async()=>{const f=fixture();try{
 assert.deepEqual(await outgoingNamesFromCanonicalDocument(f.db,"tenant","inv",no,e1,no+".xml"),["DİO"]);
 assert.deepEqual(await outgoingNamesFromCanonicalDocument(f.db,"tenant","disp",ddm,e2,ddm+".pdf"),["DİO"]);
 assert.deepEqual(await outgoingNamesFromCanonicalDocument(f.db,"other","inv",no,e1,no+".xml"),[]);
 assert.deepEqual(await outgoingNamesFromCanonicalDocument(f.db,"tenant","inv",no,e2,no+".xml"),[]);
 f.sql.exec("UPDATE accounting_document_lines SET description='NO MODEL' WHERE document_id='inv'");
 assert.deepEqual(await outgoingNamesFromCanonicalDocument(f.db,"tenant","inv",no,e1,no+".xml"),[]);
 }finally{f.sql.close()}});
test("same-number old archive and different ETTN fail closed",async()=>{const f=fixture();try{
 await assertOutgoingArchiveNumberAvailable(f.db,"tenant","c",root,"INVOICE_OUT",no,e1,"inv");
 await assert.rejects(assertOutgoingArchiveNumberAvailable(f.db,"tenant","c",root,"INVOICE_OUT",no,e2,"inv"),/NUMBER_CONFLICT/);
 f.sql.prepare("INSERT INTO file_hub_locations VALUES(?,?,?,1)").run("tenant","c",root+"/Giden e-Fatura/"+no+"_old.pdf");
 await assert.rejects(assertOutgoingArchiveNumberAvailable(f.db,"tenant","c",root,"INVOICE_OUT",no,e1,"inv"),/EXISTING_NUMBER_REVIEW/);
 }finally{f.sql.close()}});
