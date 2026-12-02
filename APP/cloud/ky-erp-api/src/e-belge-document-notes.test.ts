import test from "node:test";
import assert from "node:assert/strict";
import {readCanonicalDocumentNotes,resolveDocumentResponsible,replaceDocumentResponsibleNote,mergeVerifiedDispatchNotes} from "./e-belge-document-notes.ts";
test("only root UBL notes are retained, including line breaks",()=>{
 const xml='<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:b="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"><b:Note>PO: 123\nTeslim Eden: Eski Kişi</b:Note><b:Note>İkinci not</b:Note><Line><b:Note>Kalem</b:Note></Line></Invoice>';
 assert.deepEqual(readCanonicalDocumentNotes(xml),["PO: 123\nTeslim Eden: Eski Kişi","İkinci not"]);
 assert.deepEqual(readCanonicalDocumentNotes("<Invoice><Note>Unverified</Note></Invoice>"),[]);
});
const input={companyId:"c1",modelIds:["m1"],mappings:[{companyId:"c1",modelId:"m1",departmentCode:"165-2",responsibleContactId:"r1"}],contacts:[{id:"r1",firmId:"c1",departmentCode:"165-2",fullName:"Örnek Sorumlu",employeeNo:"0001",businessCenter:"ÖRNEK"}]};
test("exact model responsibility; no cross-firm fallback or incomplete identity",()=>{
 const p=resolveDocumentResponsible(input);
 assert.deepEqual(p,{fullName:"Örnek Sorumlu",employeeNo:"0001",businessCenter:"ÖRNEK"});
 assert.equal(resolveDocumentResponsible({...input,companyId:"c2"}),null);
 assert.equal(resolveDocumentResponsible({...input,modelIds:["m1","m2"]}),null);
 assert.equal(resolveDocumentResponsible({...input,contacts:[{...input.contacts[0],employeeNo:""}]}),null);
});
test("replace only responsible labels, preserve PO and independent commercial notes",()=>{
 const p=resolveDocumentResponsible(input)!;
 const original="PO: 123\nTeslim Eden: Eski Kişi\nSicil No: 0099\nİşletme Merkezi: ESKİ\nSevk notu: A";
 const out=replaceDocumentResponsibleNote(original,p);
 assert.equal(out,"PO: 123\nTeslim Eden: Örnek Sorumlu\nSicil No: 0001\nİşletme Merkezi: ÖRNEK\nSevk notu: A");
 assert.equal(replaceDocumentResponsibleNote(out,p),out);
 assert.throws(()=>replaceDocumentResponsibleNote("Teslim Eden: Eski Kişi Sicil No: 99",p));
});

test("invoice inherits issued dispatch notes without duplication or conflicting responsibility",()=>{
 const source=["PO: 123\nTeslim Eden: Örnek Kişi\nSicil No: 0001"];
 const saved=mergeVerifiedDispatchNotes(source,"Muhasebe notu");
 assert.equal(saved,"PO: 123\nTeslim Eden: Örnek Kişi\nSicil No: 0001\nMuhasebe notu");
 assert.equal(mergeVerifiedDispatchNotes(source,saved),saved);
 assert.throws(()=>mergeVerifiedDispatchNotes(source,"Teslim Eden: Başka Kişi"));
 assert.throws(()=>mergeVerifiedDispatchNotes(["a".repeat(2001)],""));
});
