import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {documentStart,documentDateScope,documentDateSql,validIssueDay,enforceIntakeDay} from "./e-belge-document-period.ts";

test("firm period reads only the exact existing automation record; query-only mode still supplies period",async()=>{
 const db=new DatabaseSync(":memory:");try{
 db.exec("CREATE TABLE json_store(id TEXT PRIMARY KEY,scope TEXT,main_company_slug TEXT,data TEXT)");
 for(const [tenant,date] of [["one","2026-12-01"],["two","2026-11-01"]])db.prepare("INSERT INTO json_store VALUES(?,?,?,?)").run("ISNET_OFFICE_AUTOMATION_V1:"+tenant,"ISNET_OFFICE_AUTOMATION_V1",tenant,JSON.stringify({enabled:true,autoArchive:false,startDate:date}));
 const d1={prepare:(sql:string)=>({bind:(...args:any[])=>({first:async()=>db.prepare(sql).get(...args)})})} as any;
 assert.equal(await documentStart(d1,"one"),"2026-12-01");assert.equal(await documentStart(d1,"two"),"2026-11-01");assert.equal(await documentStart(d1,"none"),"");
 db.prepare("UPDATE json_store SET data=? WHERE main_company_slug='one'").run('{"startDate":"2026-02-30"}');await assert.rejects(()=>documentStart(d1,"one"),/DOCUMENT_START_INVALID/);
 }finally{db.close()}
});
test("inclusive 30 November / 1 December boundary uses source document date, not identical upload date; archive and review partition",()=>{
 const db=new DatabaseSync(":memory:");try{
 db.exec("CREATE TABLE docs(id TEXT,main_company_slug TEXT,issue_date TEXT,created_at TEXT,direction TEXT,source TEXT,read_state TEXT)");
 const rows=[["old","one","2026-11-30","INCOMING","ISNET","READ"],["old-drive","one","2026-11-30","OUTGOING","DRIVE","UNREAD"],["new","one","2026-12-01","INCOMING","DRIVE","UNREAD"],["new-isnet","one","2026-12-01","OUTGOING","ISNET","READ"],["missing","one",null,"INCOMING","DRIVE","UNREAD"],["invalid","one","2026-11-31","OUTGOING","ISNET","UNREAD"],["other","two","2026-12-01","INCOMING","DRIVE","UNREAD"]];
 for(const [id,tenant,date,dir,source,read] of rows)db.prepare("INSERT INTO docs VALUES(?,?,?, '2026-12-13T02:00:00Z',?,?,?)").run(id,tenant,date,dir,source,read);
 const list=(scope:string)=>db.prepare("SELECT id FROM docs d WHERE main_company_slug=? AND ("+documentDateSql("d.issue_date","2026-12-01",scope)+") ORDER BY id").all("one").map(r=>r.id);
 assert.deepEqual(list("ACTIVE"),["new","new-isnet"]);assert.deepEqual(list("HISTORY"),["old","old-drive"]);assert.deepEqual(list("ARCHIVE"),["new","new-isnet","old","old-drive"]);assert.deepEqual(list("REVIEW"),["invalid","missing"]);
 const active=documentDateSql("d.issue_date","2026-12-01");
 assert.deepEqual({...db.prepare("SELECT count(*) total,count(CASE WHEN direction='INCOMING' AND read_state='UNREAD' THEN 1 END) unread,count(CASE WHEN direction='OUTGOING' THEN 1 END) outgoing FROM docs d WHERE main_company_slug=? AND ("+active+")").get("one")},{total:2,unread:1,outgoing:1});
 assert.equal(db.prepare("SELECT read_state FROM docs WHERE id='old'").get()?.read_state,"READ");assert.equal(db.prepare("SELECT count(*) n FROM docs").get()?.n,7);
 assert.equal(documentDateScope("injected"),null);
 }finally{db.close()}
});
test("verified source day is inclusive, invalid and unverified days fail closed, no received-date fallback",()=>{
 assert.equal(validIssueDay("2026-12-01"),true);assert.equal(validIssueDay("2026-02-30"),false);
 for(const source of ["ISNET","DRIVE"]){assert.doesNotThrow(()=>enforceIntakeDay("2026-12-01","2026-12-01"));assert.throws(()=>enforceIntakeDay("2026-12-01","2026-11-30"),{code:"DOCUMENT_BEFORE_START"});assert.throws(()=>enforceIntakeDay("2026-12-01",null),{code:"DOCUMENT_DATE_REVIEW"});assert.throws(()=>enforceIntakeDay("2026-12-01","2026-12-01",false),{code:"DOCUMENT_DATE_REVIEW"});assert.ok(source)}
});
