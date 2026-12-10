import test from "node:test";
import assert from "node:assert/strict";
import {buildTestUblFromOperatorDraft,buildProdUblFromOperatorDraft,buildSourceLinkedProdUbl} from "./isnet-operator-ubl.ts";
import {buildTestTagRequest,parseTestTagResponse,queryTestTags} from "./isnet-test-tag-evidence.ts";
import {requireProviderUnsignedStructure} from "./isnet-soap-provider-numbering.ts";
import {parseCanonicalEBelgeUbl} from "./e-belge-ubl.ts";
import {expectedOfficialQr} from "./isnet-official-qr.ts";
const address={street:"TEST Sokak",buildingNumber:"1",district:"Merkez",city:"Istanbul",postalCode:"34000",country:"Türkiye"};
const sender={id:"sender",taxNo:"0000000000",name:"TEST Tedarikçi",taxOffice:"TEST",address};
const receiver={id:"receiver",taxNo:"1111111111",name:"TEST Alıcı",taxOffice:"TEST",address};
const common={environment:"TEST" as const,sender,receiver,localEttn:"11111111-2222-3333-4444-555555555555",localDocumentNo:"TST2026000000001",issueTime:"10:00:00"};
const line=(description:string,quantity:string,price:string,vatRate:string,freeKind="")=>({description,quantity,price,vatRate,freeKind,unit:"C62",discountRate:"0"});
const invoice={...common,kind:"INVOICE" as const,draft:{issueDate:"2026-11-26",partyId:"receiver",scenario:"TICARIFATURA",currency:"TRY",note:"TEST & XML <NOT FOR SENDING>",lines:[line("TEST Emprime baskı","100","10","20"),line("TEST Numune","10","0","0","SAMPLE"),line("TEST Kumaş sakatı","5","0","0","FABRIC_DEFECT"),line("TEST Baskı sakatı","5","0","0","PRINT_DEFECT")]},exemptions:[1,2,3].map(lineIndex=>({lineIndex,approved:true as const,approvalRef:"test-only",code:"351",reason:"TEST bedelsiz teslim"}))};
const dispatch={...common,kind:"DISPATCH" as const,localDocumentNo:"TST2026000000002",draft:{issueDate:"2026-11-26",partyId:"receiver",scenario:"TEMELIRSALIYE",currency:"TRY",note:"NOT FOR SENDING",lines:[line("TEST Emprime baskı","5000","0","0")],deliveryAddress:"TEST Sokak 1",driver:"TEST Sürücü",plate:"34TEST001",dispatchDate:"2026-11-26",dispatchTime:"10:01"},shipment:{value:"50000.00",currency:"TRY" as const,driverFirstName:"TEST",driverLastName:"Sürücü",driverNationalityId:"00000000000",deliveryAddress:address,plate:"34TEST001"}};
test("four-line operator draft produces the same calculated amounts; explicit exemption, escaped notes, no submit",()=>{
 const r=buildTestUblFromOperatorDraft(invoice);
 assert.equal(r.net,"1000.00");assert.equal(r.vat,"200.00");assert.equal(r.total,"1200.00");
 assert.equal(r.sendAllowed,false);assert.match(r.xml,/LineCountNumeric>4</);assert.match(r.xml,/TEST &amp; XML &lt;NOT FOR SENDING&gt;/);
 assert.match(r.xml,/PayableAmount currencyID="TRY">1200.00/);
 assert.doesNotThrow(()=>requireProviderUnsignedStructure(new TextEncoder().encode(r.xml),"E_FATURA"));
 assert.throws(()=>buildTestUblFromOperatorDraft({...invoice,exemptions:[]}),/UBL_EXEMPTION_APPROVAL/);
 assert.throws(()=>buildTestUblFromOperatorDraft({...invoice,receiver:{...receiver,id:"wrong"}}),/UBL_PARTY_MISMATCH/);
 assert.throws(()=>buildTestUblFromOperatorDraft({...invoice,draft:{...invoice.draft,scenario:"EARSIVFATURA"}}),/UBL_UNSUPPORTED_SCENARIO/);
 assert.throws(()=>buildTestUblFromOperatorDraft({...invoice,draft:{...invoice.draft,lines:[{...invoice.draft.lines[0],discountRate:"100"},...invoice.draft.lines.slice(1)]}}),/UBL_FULL_DISCOUNT_REVIEW_REQUIRED/);
 const sourced=buildTestUblFromOperatorDraft({...invoice,sourceDespatches:[{documentNo:"TST2026000000003",issueDate:"2026-11-25"}]});
 assert.match(sourced.xml,/DespatchDocumentReference/);
});
test("operator dispatch includes verified shipment value and structured driver",()=>{
 const r=buildTestUblFromOperatorDraft(dispatch);
 assert.equal(r.sendAllowed,false);assert.match(r.xml,/ValueAmount currencyID="TRY">50000.00/);
 assert.match(r.xml,/DeliveredQuantity unitCode="C62">5000.000/);
 assert.doesNotThrow(()=>requireProviderUnsignedStructure(new TextEncoder().encode(r.xml),"E_IRSALIYE"));
 assert.throws(()=>buildTestUblFromOperatorDraft({...dispatch,shipment:undefined}),/UBL_SHIPMENT_REQUIRED/);
 assert.throws(()=>buildTestUblFromOperatorDraft({...dispatch,shipment:{...dispatch.shipment,driverFirstName:"wrong"}}),/UBL_DRIVER_MISMATCH/);
 assert.throws(()=>buildTestUblFromOperatorDraft({...dispatch,draft:{...dispatch.draft,dispatchTime:"09:59"}}),/UBL_DISPATCH_TIME/);
});
const S="http://schemas.xmlsoap.org/soap/envelope/",T="http://tempuri.org/",M="http://schemas.datacontract.org/2004/07/EInvoice.Service.Model",AR="http://schemas.microsoft.com/2003/10/Serialization/Arrays";
const tagFixture=(op="GetTaxPayer")=>'<s:Envelope xmlns:s="'+S+'" xmlns:t="'+T+'" xmlns:m="'+M+'" xmlns:a="'+AR+'"><s:Body><t:'+op+'Response><t:'+op+'Result><m:Result>Success</m:Result><m:TaxPayers><m:TaxPayer><m:TaxPayerTaxCode>0000000000</m:TaxPayerTaxCode><m:InboxTagList><a:string>urn:mail:fixture@example.invalid</a:string></m:InboxTagList><m:OutboxTagList><a:string>urn:mail:sender@example.invalid</a:string></m:OutboxTagList></m:TaxPayer></m:TaxPayers></t:'+op+'Result></t:'+op+'Response></s:Body></s:Envelope>';
test("tag lookup pinned address WSDL; exact party, namespace and operation, no arbitrary TEST company",async()=>{
 const h=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode("0000000000"))),n=>n.toString(16).padStart(2,"0")).join("");
 for(const kind of ["E_FATURA","E_IRSALIYE"] as const){
  const op=kind==="E_FATURA"?"GetTaxPayer":"GetDespatchTaxPayer",req=buildTestTagRequest(kind,"0000000000");
  assert.equal(req.headers.SOAPAction,'"'+T+'IAddressBookService/'+op+'"');
  assert.match(req.endpoint,/AddressBookService/);
  const r=await parseTestTagResponse(tagFixture(op),kind,h);
  assert.deepEqual(r.inboxTags,["urn:mail:fixture@example.invalid"]);assert.deepEqual(r.outboxTags,["urn:mail:sender@example.invalid"]);
  await assert.rejects(()=>parseTestTagResponse(tagFixture(op),kind,"a".repeat(64)),/TEST_TAG_IDENTITY/);
  await assert.rejects(()=>parseTestTagResponse(tagFixture(op).replace("urn:mail:fixture@example.invalid","invalid"),kind,h),/TEST_TAG_INVALID/);
 }
 let calls=0;await assert.rejects(()=>queryTestTags("E_FATURA","0000000000",async()=>{calls++;return new Response(tagFixture())}),/TEST_COMPANY_NOT_ALLOWED/);assert.equal(calls,0);
});

test("source-linked draft never becomes an unsigned send candidate by dropping source provenance",()=>{
 const link={sourceDocumentId:"source-doc",sourceLineId:"source-line"};
 assert.throws(()=>buildTestUblFromOperatorDraft({...invoice,draft:{...invoice.draft,lines:[{...invoice.draft.lines[0],...link},...invoice.draft.lines.slice(1)]}}),/UBL_SOURCE_RECONCILIATION_REQUIRED/);
 assert.throws(()=>buildTestUblFromOperatorDraft({...dispatch,draft:{...dispatch.draft,lines:[{...dispatch.draft.lines[0],...link}]}}),/UBL_SOURCE_RECONCILIATION_REQUIRED/);
});

test("unsigned TCKN party uses explicit person names and identity scheme for invoice and dispatch",()=>{
 const person={...sender,taxNo:"00000000000",firstName:"SENTETIK",familyName:"KISI"};
 for(const input of [invoice,dispatch]){
  const r=buildTestUblFromOperatorDraft({...input,sender:person});
  assert.equal(r.sendAllowed,false);
  assert.match(r.xml,/schemeID="TCKN">00000000000<\/cbc:ID>/);
  assert.match(r.xml,/<cac:Person><cbc:FirstName>SENTETIK<\/cbc:FirstName><cbc:FamilyName>KISI<\/cbc:FamilyName><\/cac:Person>/);
  assert.doesNotMatch(r.xml,/schemeID="VKN">00000000000</);
  assert.throws(()=>buildTestUblFromOperatorDraft({...input,sender:{...person,firstName:undefined}}),/UBL_FIELD_REQUIRED:firstName/);
  assert.throws(()=>buildTestUblFromOperatorDraft({...input,environment:"PROD" as "TEST",sender:person}),/UBL_TEST_ONLY/);
 }
});

test("carrier company dispatch preserves exact saved carrier identity, no fabricated driver",()=>{
 const input={...dispatch,draft:{...dispatch.draft,driver:"",plate:"",transportMode:"CARRIER",carrier:"SENTETIK TASIMACI",carrierTaxNo:"0000000000"},shipment:{value:"0",currency:"TRY" as const,deliveryAddress:address,carrier:{name:"SENTETIK TASIMACI",taxNo:"0000000000"}}};
 const r=buildTestUblFromOperatorDraft(input);
 assert.match(r.xml,/<cac:CarrierParty><cac:PartyIdentification><cbc:ID schemeID="VKN">0000000000/);
 assert.doesNotMatch(r.xml,/<cac:DriverPerson>|<cbc:LicensePlateID/);
 assert.equal(r.sendAllowed,false);
 assert.doesNotThrow(()=>requireProviderUnsignedStructure(new TextEncoder().encode(r.xml),"E_IRSALIYE"));
 assert.throws(()=>buildTestUblFromOperatorDraft({...input,shipment:{...input.shipment,carrier:{name:"OTHER",taxNo:"0000000000"}}}),/UBL_CARRIER_MISMATCH/);
});

test("PROD builder shares amounts and shipment rules but never releases an unvalidated or fixture document",()=>{
 const production={...invoice,environment:"PROD" as const,draft:{...invoice.draft,note:"",lines:invoice.draft.lines.map(l=>({...l,description:l.description.replace("TEST ","")}))}};
 const built=buildProdUblFromOperatorDraft(production);
 assert.equal(built.total,"1200.00");assert.equal(built.sendAllowed,false);assert.equal(built.requiresExternalValidation,true);
 assert.throws(()=>buildProdUblFromOperatorDraft({...invoice,environment:"PROD"}),/UBL_PROD_FIXTURE_NOT_ALLOWED/);
 assert.throws(()=>buildProdUblFromOperatorDraft({...production,sourceDespatches:[{documentNo:"TST2026000000003",issueDate:"2026-11-25"}]}),/UBL_SOURCE_RECONCILIATION_REQUIRED/);
 assert.throws(()=>buildProdUblFromOperatorDraft({...production,environment:"TEST" as "PROD"}),/UBL_PROD_ONLY/);
 const sh=buildProdUblFromOperatorDraft({...dispatch,environment:"PROD",draft:{...dispatch.draft,note:""}});
 assert.match(sh.xml,/ValueAmount currencyID="TRY">50000.00/);assert.equal(sh.sendAllowed,false);
});

test("PROD ordinary line discount preserves GIB gross total and canonical net/VAT without double discount",()=>{
 const built=buildProdUblFromOperatorDraft({...invoice,environment:"PROD",exemptions:[],draft:{...invoice.draft,note:"",lines:[line("Baskı","100","10","20"),{...line("İşçilik","3.125","12.3456","10"),discountRate:"12.34"}].map((l,i)=>i===0?{...l,discountRate:"10"}:l)}});
 assert.equal(built.net,"933.82");assert.equal(built.vat,"183.38");assert.equal(built.total,"1117.20");
 assert.match(built.xml,/<cbc:MultiplierFactorNumeric>0\.1000<\/cbc:MultiplierFactorNumeric>/);
 assert.match(built.xml,/<cbc:MultiplierFactorNumeric>0\.1234<\/cbc:MultiplierFactorNumeric>/);
 assert.match(built.xml,/<cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="TRY">1038.58<\/cbc:LineExtensionAmount><cbc:TaxExclusiveAmount currencyID="TRY">933.82<\/cbc:TaxExclusiveAmount>/);
 assert.match(built.xml,/<cbc:AllowanceTotalAmount currencyID="TRY">104.76<\/cbc:AllowanceTotalAmount>/);
 assert.match(built.xml,/<cbc:LineExtensionAmount currencyID="TRY">900.00<\/cbc:LineExtensionAmount><cac:AllowanceCharge>/);
 const parsed=parseCanonicalEBelgeUbl(built.xml,"OUTGOING");
 assert.equal(parsed.subtotal,933.82);assert.equal(parsed.discountTotal,104.76);assert.equal(parsed.taxTotal,183.38);assert.equal(parsed.payableTotal,1117.20);assert.equal(parsed.lines[0].lineTotal,900);assert.equal(parsed.lines[0].discountTotal,100);
 const qr=expectedOfficialQr(built.xml,"E_FATURA");assert.equal(qr.malhizmettoplam,"1038.58");assert.equal(qr["kdvmatrah(20)"],"900.00");assert.equal(qr.odenecek,"1117.20");
 assert.equal(built.sendAllowed,false);
});
test("source-linked dispatch keeps 4000 quantity and original 5000 source identity, no send",()=>{
 const ref={sourceDocumentId:"source",sourceLineId:"line"};
 const proof=[{sourceDocumentId:"source",sourceAssetId:"asset",documentNo:"SRC2026000000001",issueDate:"2026-11-25",ettn:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",xmlSha256:"a".repeat(64),allocations:[{lineIndex:0,...ref,sourceUblLineId:"7",unit:"C62",quantity:"4000.000"}],canonicalLines:[{id:"line",lineNo:1,description:"Emprime baskı",unit:"C62",quantityMilli:5000000}]}];
 const input={...dispatch,environment:"PROD" as const,draft:{...dispatch.draft,note:"",lines:[{...line("Emprime baskı","4000","0","0"),...ref}]}};
 const r=buildSourceLinkedProdUbl(input,proof);
 assert.equal(r.sendAllowed,false);assert.match(r.xml,/<cbc:DeliveredQuantity unitCode="C62">4000.000/);assert.match(r.xml,/<cac:AdditionalDocumentReference><cbc:ID>SRC2026000000001/);
 assert.throws(()=>buildSourceLinkedProdUbl({...input,draft:{...input.draft,lines:[{...input.draft.lines[0],quantity:"4001"}]}},proof),/PROOF_CHANGED/);
 assert.throws(()=>buildProdUblFromOperatorDraft(input),/SOURCE_RECONCILIATION_REQUIRED/);
});


test("unverified special tax review never silently becomes standard sales UBL",()=>{
 for(const special of [{withholdingTenths:7},{taxReviewCode:"601"},{taxReviewNote:"Review only"}]){
  const draft={...invoice.draft,note:"",lines:[{...line("Baskı","100","10","20"),...special}]};
  assert.throws(()=>buildProdUblFromOperatorDraft({...invoice,environment:"PROD",exemptions:[],draft}),/UBL_SPECIAL_TAX_REVIEW_REQUIRED/);
  assert.throws(()=>buildTestUblFromOperatorDraft({...invoice,exemptions:[],draft}),/UBL_SPECIAL_TAX_REVIEW_REQUIRED/);
 }
});

test("selected due date is bound in unsigned invoice XML before tax totals",()=>{const r=buildTestUblFromOperatorDraft({...invoice,draft:{...invoice.draft,dueDate:"2026-12-26"}});assert.match(r.xml,/<cac:PaymentTerms><cbc:PaymentDueDate>2026-12-26<\/cbc:PaymentDueDate><\/cac:PaymentTerms>/);assert.ok(r.xml.indexOf("<cac:PaymentTerms>")<r.xml.indexOf("<cac:TaxTotal>"));assert.equal(r.total,"1200.00");assert.equal(r.sendAllowed,false);});
