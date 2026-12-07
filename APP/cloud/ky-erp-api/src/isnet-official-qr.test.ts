import test from "node:test";
import assert from "node:assert/strict";
import {expectedOfficialQr,verifyDecodedOfficialQr} from "./isnet-official-qr.ts";
import {buildTestUblFromOperatorDraft} from "./isnet-operator-ubl.ts";
const address={street:"SENTETIK",buildingNumber:"1",district:"TEST",city:"TEST",postalCode:"00000",country:"Türkiye"};
const sender={id:"s",taxNo:"00000000000",name:"SENTETIK KISI",taxOffice:"TEST",address,firstName:"SENTETIK",familyName:"KISI"};
const receiver={id:"r",taxNo:"0000000000",name:"SENTETIK ALICI",taxOffice:"TEST",address};
const common={environment:"TEST" as const,sender,receiver,localEttn:"11111111-2222-3333-4444-555555555555",localDocumentNo:"TST2026000000001",issueTime:"10:00:00"};
const item=(rate:string)=>({description:"SENTETIK",quantity:"100",price:"10",vatRate:rate,unit:"C62"});
const inv=()=>buildTestUblFromOperatorDraft({...common,kind:"INVOICE",draft:{issueDate:"2026-12-07",partyId:"r",scenario:"TICARIFATURA",currency:"TRY",lines:[item("20"),item("10"),item("20")]}}).xml;
const disp=()=>buildTestUblFromOperatorDraft({...common,kind:"DISPATCH",draft:{issueDate:"2026-12-07",partyId:"r",scenario:"TEMELIRSALIYE",currency:"TRY",lines:[item("0")],deliveryAddress:"TEST",driver:"TEST KISI",plate:"34TEST001",dispatchDate:"2026-12-07",dispatchTime:"10:01"},shipment:{value:"0",currency:"TRY",driverFirstName:"TEST",driverLastName:"KISI",driverNationalityId:"00000000000",deliveryAddress:address,plate:"34TEST001"}}).xml;
test("invoice QR checks document identity and VAT rate amounts from XML",()=>{
 const xml=inv(),q=expectedOfficialQr(xml,"E_FATURA");
 assert.equal(q.vkntckn,sender.taxNo);assert.equal(q.avkntckn,receiver.taxNo);
 assert.equal(q["kdvmatrah(20)"],"2000.00");assert.equal(q["hesaplanankdv(20)"],"400.00");
 assert.equal(q["kdvmatrah(10)"],"1000.00");assert.equal(q.odenecek,"3500.00");
 assert.doesNotThrow(()=>verifyDecodedOfficialQr(xml,"E_FATURA",JSON.stringify(q)));
 for(const field of ["ettn","no","vkntckn","avkntckn","parabirimi","odenecek","kdvmatrah(20)"])assert.throws(()=>verifyDecodedOfficialQr(xml,"E_FATURA",JSON.stringify({...q,[field]:"1"})));
 assert.throws(()=>verifyDecodedOfficialQr(xml,"E_FATURA",JSON.stringify(q).slice(0,-1)+',"no":"TST2026000000001"}'),/QR_DUPLICATE_FIELD/);
 assert.throws(()=>verifyDecodedOfficialQr(xml,"E_IRSALIYE",JSON.stringify(q)),/QR_KIND/);
});
test("dispatch QR requires actual transport data and rejects old document QR",()=>{
 const xml=disp(),q=expectedOfficialQr(xml,"E_IRSALIYE");
 assert.equal(q.plaka,"34TEST001");assert.equal(q.sevktarihi,"2026-12-07");assert.equal(q.sevkzamani,"10:01:00");
 assert.doesNotThrow(()=>verifyDecodedOfficialQr(xml,"E_IRSALIYE",JSON.stringify(q)));
 assert.throws(()=>verifyDecodedOfficialQr(xml,"E_IRSALIYE",JSON.stringify({...q,plaka:"34TEST999"})),/QR_FIELD_MISMATCH:plaka/);
 assert.throws(()=>expectedOfficialQr(xml.replace(/<cbc:LicensePlateID[^>]*>.*?<\/cbc:LicensePlateID>/,""),"E_IRSALIYE"),/QR_TRANSPORT_REQUIRED/);
 assert.throws(()=>expectedOfficialQr(xml.replace("TST2026000000001","TASLAK"),"E_IRSALIYE"),/QR_DOCUMENT_IDENTITY/);
});
