import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readReconciliationCandidates} from "./e-belge-reconciliation-candidates.ts";
test("candidate read filters tenant, direction and party, batches line queries and rejects truncated result",async()=>{
 const sql=new DatabaseSync(":memory:");try{
 sql.exec("CREATE TABLE accounting_documents(id TEXT,main_company_slug TEXT,direction TEXT,document_type TEXT,deleted_at TEXT,issue_date TEXT,created_at TEXT,party_company_id TEXT,party_tax_no TEXT); CREATE TABLE accounting_document_lines(id TEXT,main_company_slug TEXT,document_id TEXT,line_no INTEGER);");
 const add=(id:string,tenant:string,party:string,direction="INCOMING")=>{sql.prepare("INSERT INTO accounting_documents VALUES(?,?,?,?,NULL,?,?,?,?)").run(id,tenant,direction,"GELEN_IRSALIYE","2026-12-01","2026-12-01",party,party==="a"?"1111111111":"2222222222");sql.prepare("INSERT INTO accounting_document_lines VALUES(?,?,?,1)").run("line"+id,tenant,id)};
 for(let i=0;i<161;i++)add("d"+i,"tenant","a");add("other","other","a");add("wrong","tenant","b");add("out","tenant","a","OUTGOING");
 let reads=0;const db={prepare(q:string){return{bind(...args:any[]){return{async all(){reads++;return{results:sql.prepare(q).all(...args)}}}}}}} as unknown as Cloudflare.Env["DB"];
 const invoice={direction:"INCOMING",party_company_id:"a",party_tax_no:"1111111111"};
 const result=await readReconciliationCandidates(db,"tenant",invoice,"2026-11-01","2026-12-31");
 assert.equal(result.length,161);assert.equal(reads,4);assert.ok(result.every(x=>x.lines.length===1&&x.doc.main_company_slug==="tenant"));
 for(let i=161;i<501;i++)add("d"+i,"tenant","a");
 await assert.rejects(readReconciliationCandidates(db,"tenant",invoice,"2026-11-01","2026-12-31"),(e:any)=>e.code==="DISPATCH_CANDIDATE_LIMIT");
 }finally{sql.close()}
});
