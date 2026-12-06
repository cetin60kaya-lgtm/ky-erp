import test from "node:test";
import assert from "node:assert/strict";
import { selectOriginalEBelgeFiles } from "./eBelgeOriginalFiles.js";

test("provider XML and PDF remain on the same document card regardless of order", () => {
  const files=[{id:"x1",file_name:"HKN_001.XML"},{id:"p1",file_name:"HKN_001.pdf"}];
  const result=selectOriginalEBelgeFiles(files);
  assert.equal(result.xml.id,"x1");
  assert.equal(result.pdf.id,"p1");
  assert.deepEqual(result.other,[]);
});
test("PDF missing never hides the original XML", () => {
  const result=selectOriginalEBelgeFiles([{id:"x2",extension:"XML"}]);
  assert.equal(result.pdf,null);
  assert.equal(result.xml.id,"x2");
});
test("other attachments are preserved and never treated as original PDF/XML", () => {
  const result=selectOriginalEBelgeFiles([{id:"z",file_name:"scan.jpg"},{id:"x",fileName:"a.xml"},{id:"p",fileName:"a.PDF"}]);
  assert.equal(result.xml.id,"x");assert.equal(result.pdf.id,"p");
  assert.equal(result.other[0].id,"z");
});
test("missing and malformed file lists do not crash document review", () => {
  assert.deepEqual(selectOriginalEBelgeFiles(null),{xml:null,pdf:null,other:[]});
  assert.deepEqual(selectOriginalEBelgeFiles([{},null]),{xml:null,pdf:null,other:[]});
});

test("ana kimlik dışındaki ek ve inceleme dosyaları orijinal olarak gösterilmez",()=>{const files=[{id:"old",extension:"PDF",relation_type:"PDF"},{id:"p",extension:"PDF",relation_type:"PDF"},{id:"x",extension:"XML",relation_type:"XML"},{id:"review",extension:"XML",relation_type:"SOURCE_REVIEW"}];const a=selectOriginalEBelgeFiles(files,{pdf_file_asset_id:"p",xml_file_asset_id:"x"});assert.equal(a.pdf.id,"p");assert.equal(a.xml.id,"x");assert.equal(selectOriginalEBelgeFiles(files,{pdf_file_asset_id:null,xml_file_asset_id:"review"}).xml,null);assert.equal(selectOriginalEBelgeFiles(files).pdf,null);});
