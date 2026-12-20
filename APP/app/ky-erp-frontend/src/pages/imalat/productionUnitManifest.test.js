import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {parseProductionUnitManifest,productionUnitFingerprint} from "./productionUnitManifest.js";
const head="Belge no;Özgün PDF adı;PDF SHA-256;Satır no;Kanonik miktar;Bağlı model;Kaynak açıklama;PDF miktar ve birim;XML kaynak birimi;Özgün XML adı;XML SHA-256;Kanıt durumu";
const a="a".repeat(64),b="b".repeat(64);
const row=(doc="QAF2026000000001",line=1,display="2.974Adet",source="NIU")=>`${doc};orijinal.pdf;${a};${line};2974;MODEL;"Nihai; açıklama";${display};${source};orijinal.xml;${b};Doğrulandı`;
test("Excel/BOM kanıt CSV: Türkçe Adet, quoted columns, 22 documents / 36 lines",()=>{
 const lines=Array.from({length:22},(_,i)=>row("QAF202600000"+String(i).padStart(4,"0")));
 for(let i=0;i<14;i++)lines.push(row("QAF202600000"+String(i).padStart(4,"0"),2,"2.974 Adet"));
 const result=parseProductionUnitManifest("\uFEFF"+head+"\r\n"+lines.join("\r\n"));
 assert.equal(result.length,22);
 assert.equal(result.flatMap(doc=>doc.lines).length,36);
 assert.deepEqual(result[0].lines[1],{lineNo:2,qty:2974,pdfSha:a,xmlSha:b,xmlUnit:"NIU",pdfPrintedUnit:"ADET"});
});
test("wrong quantity/unit, duplicate row and injected source unit are rejected",()=>{
 for(const bad of [row(undefined,1,"2.973 Adet"),row(undefined,1,"2.974 KG"),row(undefined,1,undefined,"KG"),row()+"\n"+row(),row().replace(a,"bad"),row().replace("açıklama",'"açıklama')])
   assert.throws(()=>parseProductionUnitManifest(head+"\n"+bad));
});
test("preview fingerprint matches worker SHA-256 and is order sensitive",async()=>{
 const fingerprint=await productionUnitFingerprint([a,b]);
 assert.equal(fingerprint,createHash("sha256").update(JSON.stringify([a,b])).digest("hex"));
 assert.notEqual(fingerprint,await productionUnitFingerprint([b,a]));
});
