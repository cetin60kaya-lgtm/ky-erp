import test from "node:test";
import assert from "node:assert/strict";
import { parseCanonicalEBelgeUbl, officeUblTaxReviewCode } from "./e-belge-ubl.ts";

const fixture=(extra="",customerTax="9876543210")=>`<?xml version="1.0"?>
<Invoice xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
 xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
 <cbc:ID>HKN2026000000999</cbc:ID>
 <cbc:IssueDate>2026-11-14</cbc:IssueDate>
 <cbc:InvoiceTypeCode>IADE</cbc:InvoiceTypeCode>
 <cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID>1234567890</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>Örnek Tedarikçi</cbc:Name></cac:PartyName></cac:Party></cac:AccountingSupplierParty>
 <cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID>${customerTax}</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>Örnek Alıcı</cbc:Name></cac:PartyName></cac:Party></cac:AccountingCustomerParty>
 ${extra}
 <cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="NIU">2</cbc:InvoicedQuantity><cac:Item><cbc:Name>Ürün</cbc:Name></cac:Item></cac:InvoiceLine>
</Invoice>`;

test("UBL-TR: iade faturası korunur, doğru tanımlı VKN'ler ile belge doğrulanır",()=>{
 const doc=parseCanonicalEBelgeUbl(fixture(),"INCOMING");
 assert.equal(doc.documentNo,"HKN2026000000999");
 assert.equal(doc.documentType,"IADE_FATURA");
 assert.equal(doc.rawMetadata.ublVerified,true);
 assert.deepEqual(doc.rawMetadata.ublQualityIssues,[]);
});
test("UBL-TR: eksik karşı taraf VKN'si sahte firma kartı onayı üretmez",()=>{
 const doc=parseCanonicalEBelgeUbl(fixture("",""),"INCOMING");
 assert.equal(doc.rawMetadata.ublVerified,false);
 assert.ok(doc.rawMetadata.ublQualityIssues.includes("CUSTOMER_TAX_REVIEW"));
});
test("UBL-TR: belge numarası/tarih/kalem olmadan kayıt oluşturulmaz",()=>{
 for(const xml of [
   fixture().replace("<cbc:ID>HKN2026000000999</cbc:ID>","<cbc:Note>Numarasız</cbc:Note>"),
   fixture().replace("<cbc:IssueDate>2026-11-14</cbc:IssueDate>",""),
   fixture().replace(/<cac:InvoiceLine>.*<\/cac:InvoiceLine>/,""),
 ]){
   assert.throws(()=>parseCanonicalEBelgeUbl(xml,"INCOMING"),
       (e:any)=>e.code==="UBL_TR_REQUIRED_FIELDS_MISSING");
 }
});
test("UBL-TR: DTD/ENTITY içeren belgeler otomatik yüklenmez",()=>{
 assert.throws(()=>parseCanonicalEBelgeUbl("<!DOCTYPE Invoice [<!ENTITY x SYSTEM 'file:///etc/passwd'>]>"+fixture(),"INCOMING"),
     (e:any)=>e.code==="UBL_TR_UNSAFE_XML");
});

test("LOT etiketi numara değildir; kalem LOT numarası okunur",()=>{const withNote=(note:string)=>fixture().replace("<cbc:Name>Ürün</cbc:Name>",`<cbc:Name>Ürün</cbc:Name><cbc:Description>${note}</cbc:Description>`);assert.equal(parseCanonicalEBelgeUbl(withNote("LOT NO"),"INCOMING").lines[0]?.lotNo,"");assert.equal(parseCanonicalEBelgeUbl(withNote("Lot No: ABC-42"),"INCOMING").lines[0]?.lotNo,"ABC-42");assert.equal(parseCanonicalEBelgeUbl(withNote("Parti No: 42-B"),"INCOMING").lines[0]?.lotNo,"42-B");});

test("official root UUID and typed party IDs are not taken from nested references or other identifiers",()=>{const xml=fixture('<cac:AdditionalDocumentReference><cbc:UUID>OLD</cbc:UUID></cac:AdditionalDocumentReference>').replace('<cbc:IssueDate>','<cbc:UUID>NEW</cbc:UUID><cbc:IssueDate>').replace('<cbc:ID>1234567890</cbc:ID>','<cbc:ID schemeID="OTHER">777</cbc:ID></cac:PartyIdentification><cac:PartyIdentification><cbc:ID schemeID="VKN">1234567890</cbc:ID>');const v=parseCanonicalEBelgeUbl(xml,"INCOMING");assert.equal(v.uuid,"NEW");assert.equal(v.supplierTaxNo,"1234567890");assert.equal(v.rawMetadata.ublVerified,true);const ambiguous=xml.replace('schemeID="OTHER">777','schemeID="VKN">1111111111');assert.equal(parseCanonicalEBelgeUbl(ambiguous,"INCOMING").rawMetadata.ublVerified,false);});
test("dispatch root with nested invoice line remains a dispatch",()=>{const xml=fixture().replace("<Invoice ","<DespatchAdvice ").replace("</Invoice>","</DespatchAdvice>").replace(/AccountingSupplierParty/g,"DespatchSupplierParty").replace(/AccountingCustomerParty/g,"DeliveryCustomerParty").replace(/InvoiceLine/g,"DespatchLine").replace(/InvoicedQuantity/g,"DeliveredQuantity").replace("</cac:DespatchLine>","<cac:Shipment><cac:GoodsItem><cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity>999</cbc:InvoicedQuantity></cac:InvoiceLine></cac:GoodsItem></cac:Shipment></cac:DespatchLine>");const v=parseCanonicalEBelgeUbl(xml,"OUTGOING");assert.equal(v.documentType,"GIDEN_IRSALIYE");assert.equal(v.lines.length,1);assert.equal(v.lines[0].quantity,2);});

test("office intake XML diagnostics retain exact tax acceptance and expose only fixed reasons",()=>{
 const supplier="<cbc:ID>1234567890</cbc:ID>";
 const cases:[string,string|null][]=[
  [fixture(),null],
  [fixture().replace(supplier,"<cbc:ID schemeID=\"VKN\">1234567890</cbc:ID>"),null],
  [fixture().replace(supplier,"<cbc:ID schemeID=\"TCKN\">12345678901</cbc:ID>"),null],
  [fixture().replace(supplier,"<cbc:ID schemeID=\"OTHER\">1234567890</cbc:ID>"),"INTAKE_XML_SUPPLIER_TAX_MISSING"],
  [fixture().replace(supplier,"<cbc:ID schemeID=\"VKN\">12345678901</cbc:ID>"),"INTAKE_XML_SUPPLIER_TAX_INVALID"],
  [fixture().replace(supplier,supplier+"</cac:PartyIdentification><cac:PartyIdentification>"+supplier),"INTAKE_XML_SUPPLIER_TAX_AMBIGUOUS"],
  [fixture("",""),"INTAKE_XML_CUSTOMER_TAX_MISSING"],
  [fixture("","123"),"INTAKE_XML_CUSTOMER_TAX_INVALID"],
  [fixture().replace("<cbc:ID>9876543210</cbc:ID>","<cbc:ID>9876543210</cbc:ID></cac:PartyIdentification><cac:PartyIdentification><cbc:ID>9876543210</cbc:ID>"),"INTAKE_XML_CUSTOMER_TAX_AMBIGUOUS"],
  [fixture("","").replace(supplier,"<cbc:ID/>"),"INTAKE_XML_BOTH_TAX_REVIEW"],
 ];
 for(const [xml,expected] of cases){const parsed=parseCanonicalEBelgeUbl(xml,"INCOMING");assert.equal(officeUblTaxReviewCode(parsed),expected);assert.equal(parsed.rawMetadata.ublVerified,expected===null);}
 assert.equal(officeUblTaxReviewCode({rawMetadata:{ublVerified:false,ublQualityIssues:["SUPPLIER_TAX_REVIEW"],ublTaxIdentityDiagnostics:{supplier:"unexpected"}}}),"INTAKE_XML_REVIEW");
});
