import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {validDocumentModelLineId,recoveredOfficialLineId,recoveredOfficialModelLineGuard} from "./e-belge-recovered-line-identity.ts";
const doc="76ff9441-76c7-4348-b137-1d7d20fd2a4e",other="d4c1951a-f37b-448b-81f3-dac50e933c27",old="xml-repair:"+doc+":1",newId=recoveredOfficialLineId(doc,"1");
test("existing and future repaired line IDs accept only the same document and bounded line number",()=>{
 assert.equal(validDocumentModelLineId(doc,old),true);
 assert.equal(validDocumentModelLineId(doc,newId),true);
 assert.equal(validDocumentModelLineId(doc,"regular-line-id"),true);
 assert.equal(validDocumentModelLineId(other,old),false);
 assert.equal(validDocumentModelLineId(doc,"xml-repair:"+doc+":31"),false);
 assert.equal(validDocumentModelLineId(doc,"xml-repair:"+doc+":01"),false);
 assert.equal(validDocumentModelLineId(doc,"xml-repair:"+doc+":1/2"),false);
 assert.throws(()=>recoveredOfficialLineId(doc,"31"));
});
test("database guard binds repaired identifiers to their canonical receipt, line number, amount, unit and description",()=>{
 const db=new DatabaseSync(":memory:");
 try{
  db.exec("CREATE TABLE json_store(id,main_company_slug,scope,file_name,data);");
  const scope="E_BELGE_OFFICIAL_ZERO_LINE_REPAIR",raw=JSON.stringify({sourceRepair:"OFFICIAL_ZERO_LINE_XML_V1",sourceXmlSha256:"xml",sourcePdfSha256:"pdf"});
  const q=db.prepare("WITH d(id,main_company_slug) AS (VALUES(?,'tenant')),l(id,line_no,quantity,unit_code,description,raw_metadata) AS (VALUES(?,1,4704,'C62',?,?)) SELECT 1 AS ok FROM d,l WHERE "+recoveredOfficialModelLineGuard);
  for(const i of [old,newId]){
   assert.equal(q.get(doc,i,"GOSALEN",raw),undefined);
   db.prepare("INSERT INTO json_store VALUES(?,?,?,?,?)").run(scope+":tenant:"+doc,"tenant",scope,doc,JSON.stringify({documentId:doc,xmlSha256:"xml",pdfSha256:"pdf",lines:[{id:i,lineNo:1,description:"GOSALEN",quantity:4704,unitCode:"C62"}]}));
   assert.equal(q.get(doc,i,"GOSALEN",raw)?.ok,1);
   assert.equal(q.get(other,i,"GOSALEN",raw),undefined);
   assert.equal(q.get(doc,i,"unrelated model",raw),undefined);
   assert.equal(q.get(doc,i,"GOSALEN",'{"sourceRepair":"OFFICIAL_ZERO_LINE_XML_V1"}'),undefined);
   db.exec("DELETE FROM json_store;");
  }
  assert.equal(q.get(doc,"regular-line-id","regular","{}")?.ok,1);
 }finally{db.close()}
});
