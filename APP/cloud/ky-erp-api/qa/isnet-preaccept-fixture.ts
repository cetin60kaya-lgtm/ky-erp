import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
export const root=fileURLToPath(new URL("../",import.meta.url));
export const tenant="qa-only-a",other="qa-only-b",date="2026-12-01";
export const ettn="abcdef12-abcd-4abc-8def-abcdef123456";
export const enc=(s:string)=>new TextEncoder().encode(s).buffer;
export const xml=(note="QA original",kind="Invoice")=>{
 const u="urn:oasis:names:specification:ubl:schema:xsd:",inv=kind==="Invoice";
 const party=(tag:string,tax:string,name:string)=>'<cac:'+tag+'><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">'+tax+'</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>'+name+'</cbc:Name></cac:PartyName></cac:Party></cac:'+tag+'>';
 return enc('<'+kind+' xmlns="'+u+kind+'-2" xmlns:cac="'+u+'CommonAggregateComponents-2" xmlns:cbc="'+u+'CommonBasicComponents-2"><cbc:ID>QA12026000000001</cbc:ID><cbc:UUID>'+ettn+'</cbc:UUID><cbc:IssueDate>'+date+'</cbc:IssueDate><cbc:Note>'+note+'</cbc:Note>'+party(inv?"AccountingSupplierParty":"DespatchSupplierParty","2345678901","QA Supplier")+party(inv?"AccountingCustomerParty":"DeliveryCustomerParty","1234567890","QA Buyer")+(inv?'<cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode><cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode><cac:LegalMonetaryTotal><cbc:LineExtensionAmount>20</cbc:LineExtensionAmount><cbc:PayableAmount>20</cbc:PayableAmount></cac:LegalMonetaryTotal><cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="C62">2</cbc:InvoicedQuantity><cbc:LineExtensionAmount>20</cbc:LineExtensionAmount><cac:Item><cbc:Name>QA service</cbc:Name></cac:Item><cac:Price><cbc:PriceAmount>10</cbc:PriceAmount></cac:Price></cac:InvoiceLine>':'<cac:DespatchLine><cbc:ID>1</cbc:ID><cbc:DeliveredQuantity unitCode="C62">2</cbc:DeliveredQuantity><cac:Item><cbc:Name>QA service</cbc:Name></cac:Item></cac:DespatchLine>')+'</'+kind+'>');
};
export const pdf=enc("%PDF-1.4\nQA original\n%%EOF\n"),changedPdf=enc("%PDF-1.4\nQA changed!\n%%EOF\n");
export function fixture(){
 const sql=new DatabaseSync(":memory:");
 for(const name of ["0030_file_hub_multistorage.sql","0034_accounting_document_core.sql","0036_accounting_document_archive_queue.sql"])sql.exec(readFileSync(join(root,"migrations",name),"utf8"));
 sql.exec(`CREATE TABLE main_companies(slug TEXT PRIMARY KEY,name TEXT,tax_number TEXT,is_active INTEGER DEFAULT 1);
 INSERT INTO main_companies(slug,name,tax_number) VALUES('${tenant}','QA Buyer','1234567890'),('${other}','QA Buyer B','1234567890');
 CREATE TABLE companies(id TEXT PRIMARY KEY,main_company_slug TEXT,name TEXT,normalized_name TEXT,company_type TEXT,type TEXT,tax_no TEXT,tax_office TEXT,phone TEXT,email TEXT,address TEXT,current_balance REAL,opening_balance REAL,default_record_type TEXT,is_active INTEGER,supplier_debt_tracking INTEGER,customer_receivable_tracking INTEGER,payment_mode TEXT,vat_tracking_enabled INTEGER,created_at TEXT,updated_at TEXT,deleted_at TEXT);
 CREATE TABLE stock_movements(main_company_slug TEXT); CREATE TABLE accounting_physical_operations(main_company_slug TEXT); CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,file_name TEXT,data TEXT,created_at TEXT,updated_at TEXT);
 `);
 for(const scope of [tenant,other])sql.prepare("INSERT INTO json_store VALUES(?,?,?,?,?,?,?)").run('ISNET_OFFICE_AUTOMATION_V1:'+scope,'ISNET_OFFICE_AUTOMATION_V1',scope,'period',JSON.stringify({startDate:date}),date,date);
 let batchMode="normal";
 const DB={prepare(q:string){const bind=(...args:any[])=>({q,args,first:async()=>sql.prepare(q).get(...args)??null,all:async()=>({results:sql.prepare(q).all(...args)}),run:async()=>({meta:{changes:Number(sql.prepare(q).run(...args).changes)}})});return {...bind(),bind}},async batch(stmts:any[]){if(batchMode==="timeout-before")throw Error("QA_TIMEOUT");const out:any[]=[];sql.exec("BEGIN IMMEDIATE");try{for(const s of stmts){if(batchMode==="rollback"&&/INSERT INTO accounting_document_lines/i.test(s.q))throw Error("QA_ROLLBACK");out.push(/^SELECT/i.test(s.q)?{results:sql.prepare(s.q).all(...s.args)}:{meta:{changes:Number(sql.prepare(s.q).run(...s.args).changes)}});}sql.exec("COMMIT");}catch(e){sql.exec("ROLLBACK");throw e}if(batchMode==="timeout-after")throw Error("QA_TIMEOUT_AFTER");return out}};
 const objects=new Map<string,ArrayBuffer>();let puts=0;let storageMode="normal";
 const FILES={async put(key:string,data:ArrayBuffer){puts++;if(storageMode==="timeout"&&key.endsWith(".pdf"))throw Error("QA_STORAGE_TIMEOUT");objects.set(key,data.slice(0))},async get(key:string){const data=objects.get(key);return data?{arrayBuffer:async()=>storageMode==="corrupt"&&key.endsWith(".pdf")?changedPdf.slice(0):data.slice(0)}:null},async delete(key:string){objects.delete(key)}};
 const count=(t:string,scope=tenant)=>Number(sql.prepare("SELECT count(*) n FROM "+t+" WHERE main_company_slug=?").get(scope)!.n);
 const doc=()=>sql.prepare("SELECT * FROM accounting_documents WHERE main_company_slug=?").get(tenant)!;
 const asset=(ext:string)=>sql.prepare("SELECT * FROM file_hub_assets WHERE main_company_slug=? AND extension=?").get(tenant,ext)!;
 return {sql,c:{env:{DB,FILES}},objects,count,doc,asset,puts:()=>puts,setBatch:(v:string)=>{batchMode=v},setStorage:(v:string)=>{storageMode=v}};
}
