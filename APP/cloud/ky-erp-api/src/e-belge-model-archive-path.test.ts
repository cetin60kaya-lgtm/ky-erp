import test from "node:test";
import assert from "node:assert/strict";
import {buildEBelgeArchiveRelativePath,flatArchiveOriginalPath,modelArchiveFileStem,safeArchiveSegment} from "./e-belge-model-archive-path.ts";
const identity="b4b4b4b4-1234-4321-9876-123456789012";
const base={root:"MUHASEBE/e-Belgeler",date:"2026-11-15",party:"SENTETIK FIRMA",direction:"INCOMING",
 documentType:"GELEN_IRSALIYE",documentNo:"THA2026000123",documentIdentity:identity,modelNames:["MODEL-A","MODEL-B"]};
test("XML and PDF share one immutable stem, directly in the existing document folder",()=>{
 const xml=buildEBelgeArchiveRelativePath({...base,originalFileName:"reference.xml"});
 const pdf=buildEBelgeArchiveRelativePath({...base,originalFileName:"reference.pdf"});
 assert.equal(xml,"MUHASEBE/e-Belgeler/Gelen e-İrsaliye/THA2026000123_"+identity+".xml");
 assert.equal(pdf,xml.replace(/\.xml$/,".pdf"));
 assert.equal(xml,flatArchiveOriginalPath(base.root,"DISPATCH_IN",base.documentNo,identity,"xml"));
});
test("five existing folders, no year/month/day/company/model/document subfolder",()=>{
 for(const [direction,documentType,folder,source] of [
 ["INCOMING","GELEN_FATURA","Gelen e-Fatura","INVOICE_IN"],["OUTGOING","GIDEN_FATURA","Giden e-Fatura","INVOICE_OUT"],
 ["INCOMING","GELEN_İRSALİYE","Gelen e-İrsaliye","DISPATCH_IN"],["OUTGOING","DESPATCH","Giden e-İrsaliye","DISPATCH_OUT"],["OUTGOING","E-ARŞİV","Giden e-Arşiv","ARCHIVE_OUT"]] as const){
 const output=buildEBelgeArchiveRelativePath({...base,direction,documentType,originalFileName:"test.xml"});
 assert.equal(output,base.root+"/"+folder+"/THA2026000123_"+identity+".xml");
 assert.equal(output,flatArchiveOriginalPath(base.root,source,base.documentNo,identity,"xml"));
 assert.equal(output,buildEBelgeArchiveRelativePath({...base,direction,documentType,date:"2027-01-01",party:"OTHER",modelNames:["CHANGED"],originalFileName:"new.xml"}));
 }
});
test("legacy root uses its existing direction catalog and no extra folders",()=>{
 assert.equal(buildEBelgeArchiveRelativePath({...base,root:"Hakan Emp/e-Belge",originalFileName:"x.xml"}),"Hakan Emp/e-Belge/GELEN-IRSALIYE/THA2026000123_"+identity+".xml");
});
test("same document number with different ETTN never collides; invalid identity fails closed",()=>{
 const a=buildEBelgeArchiveRelativePath({...base,originalFileName:"x.xml"});
 const b=buildEBelgeArchiveRelativePath({...base,documentIdentity:"a4b4b4b4-1234-4321-9876-123456789012",originalFileName:"x.xml"});
 assert.notEqual(a,b);assert.throws(()=>buildEBelgeArchiveRelativePath({...base,documentIdentity:"../x",originalFileName:"x.xml"}),/ARCHIVE_DOCUMENT_ID_REQUIRED/);
});
test("legacy model label helper stays available; Windows-safe name",()=>{
 assert.equal(safeArchiveSegment("A/B\\C:*?\"<>|"),"A-B-C-------");
 assert.equal(modelArchiveFileStem("DOC",["M1","M1","M2"]),"DOC M1 - M2");
 assert.equal(safeArchiveSegment("CON"),"BELIRTILMEDI");
});

test("new verified HKN and DDM original paths have only their own number and model names",()=>{
 const hkn="HKN2026000000001",ddm="DDM2026000000002",models=["DİO","DİO","MODEL-A"];
 const invoice=flatArchiveOriginalPath(base.root,"INVOICE_OUT",hkn,identity,"pdf",models);
 const dispatch=flatArchiveOriginalPath(base.root,"DISPATCH_OUT",ddm,identity,"xml",models);
 assert.equal(invoice,base.root+"/Giden e-Fatura/"+hkn+" DİO - MODEL-A.pdf");
 assert.equal(dispatch,base.root+"/Giden e-İrsaliye/"+ddm+" DİO - MODEL-A.xml");
 assert.equal(flatArchiveOriginalPath(base.root,"INVOICE_OUT",hkn,identity,"xml",[]),base.root+"/Giden e-Fatura/"+hkn+".xml");
 assert.equal(flatArchiveOriginalPath(base.root,"INVOICE_OUT",hkn,identity,"xml"),base.root+"/Giden e-Fatura/"+hkn+"_"+identity+".xml");
 assert.throws(()=>flatArchiveOriginalPath(base.root,"INVOICE_OUT",hkn,"../invalid","xml",models),/ARCHIVE_DOCUMENT_ID_REQUIRED/);
});
