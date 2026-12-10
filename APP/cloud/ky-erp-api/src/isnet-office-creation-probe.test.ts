import test from "node:test";import assert from "node:assert/strict";
// @ts-expect-error native mjs has no declaration file
import {probeOfficeCreationWindow} from "../../../../TOOLS/isnet/office-live-read.mjs";
const W="http://schemas.xmlsoap.org/wsdl/",X="http://www.w3.org/2001/XMLSchema",B="http://schemas.xmlsoap.org/wsdl/soap/",T="http://tempuri.org/",M="http://schemas.datacontract.org/2004/07/EInvoice.Service.Model",S="http://schemas.xmlsoap.org/soap/envelope/";
const tax="1234567890",id="11111111-2222-3333-4444-555555555555",fromUtc="2026-11-28T08:00:00.000Z",toUtc="2026-11-28T09:00:00.000Z";
const fields=(a:string[])=>a.map(n=>'<x:element name="'+n+'" minOccurs="0" type="x:string"/>').join("");
const ops=["GetCompany","SearchInvoice","SearchDespatchAdvice"];
const wsdl='<w:definitions xmlns:w="'+W+'" xmlns:x="'+X+'" xmlns:b="'+B+'" xmlns:t="'+T+'" xmlns:m="'+M+'"><w:types><x:schema targetNamespace="'+T+'">'+ops.map(op=>'<x:element name="'+op+'"><x:complexType><x:sequence><x:element name="request" type="m:'+op+'Request"/></x:sequence></x:complexType></x:element>').join("")+'</x:schema><x:schema targetNamespace="'+M+'">'+ops.map(op=>{const base=op==="SearchInvoice"?"Invoice":"DespatchAdvice";return '<x:complexType name="'+op+'Request"><x:sequence>'+fields(op==="GetCompany"?["CompanyTaxCode"]:["CompanyTaxCode",base+"Direction","Max"+base+"CreationDate","Max"+base+"Date","Min"+base+"CreationDate","Min"+base+"Date","PagingRequest","ResultSet"])+'</x:sequence></x:complexType>'}).join("")+'</x:schema></w:types><w:binding>'+ops.map(op=>'<w:operation name="'+op+'"><b:operation soapAction="'+T+'IInvoiceService/'+op+'"/></w:operation>').join("")+'</w:binding></w:definitions>';
const env=(op:string,body:string)=>'<s:Envelope xmlns:s="'+S+'"><s:Body><'+op+'Response xmlns="'+T+'"><'+op+'Result xmlns:a="'+M+'"><a:Result>Success</a:Result>'+body+'</'+op+'Result></'+op+'Response></s:Body></s:Envelope>';
function fixture(source:string,created:string,options:{wrongCompany?:boolean;missingField?:boolean;empty?:boolean}={}){
 let calls=0;const base=source==="INVOICE_IN"?"Invoice":"DespatchAdvice",op="Search"+base,list=base==="Invoice"?"Invoices":"DespatchAdvices";
 const fetcher=async(_url:string,init:any)=>{calls++;
  if(init.method==="GET")return new Response(options.missingField?wsdl.replace('name="Min'+base+'CreationDate"','name="UnexpectedOptional"'):wsdl);
  if(init.body.includes("<GetCompany"))return new Response(env("GetCompany","<a:VknTckn>"+(options.wrongCompany?"9999999999":tax)+"</a:VknTckn>"));
  assert.match(init.body,new RegExp("<"+op+" "));assert.ok(init.body.includes("<a:"+base+"Direction>Incoming</a:"+base+"Direction>"));assert.ok(init.body.includes("<a:Min"+base+"CreationDate>"+fromUtc));assert.ok(init.body.includes("<a:Max"+base+"CreationDate>"+toUtc));assert.doesNotMatch(init.body,new RegExp("<a:(Min|Max)"+base+"Date>"));assert.doesNotMatch(init.body,/SendInvoice|SendDespatch/);assert.match(init.body,/<a:IsXMLIncluded>false/);
  const n=options.empty?0:1;
  return new Response(env(op,'<a:'+list+'>'+(n?'<a:'+base+'><a:ETTN>'+id+'</a:ETTN><a:'+base+'Date>2026-10-01T00:00:00</a:'+base+'Date><a:'+base+'CreationDate>'+created+'</a:'+base+'CreationDate></a:'+base+'>':'')+'</a:'+list+'><a:PagingResponse><a:PageNumber>1</a:PageNumber><a:RecordsPerPage>20</a:RecordsPerPage><a:TotalNumberOfPages>'+n+'</a:TotalNumberOfPages><a:TotalNumberOfRecords>'+n+'</a:TotalNumberOfRecords></a:PagingResponse>'));
 };return {fetcher,calls:()=>calls};
}
test("creation window detects late older-issued invoices and dispatches without returning identifiers",async()=>{
 for(const source of ["INVOICE_IN","DISPATCH_IN"]){const f=fixture(source,"2026-11-28T11:30:00+03:00");const r=await probeOfficeCreationWindow({source,taxCode:tax,fromUtc,toUtc},f.fetcher);assert.equal(r.ok,true);assert.equal(r.total,1);assert.equal(r.olderIssueDates,1);assert.equal(r.companyVerified,true);assert.doesNotMatch(JSON.stringify(r),new RegExp(tax+"|"+id));assert.equal(f.calls(),3)}
});
test("unknown timezone and provider ignoring creation window fail closed",async()=>{
 for(const [date,error] of [["2026-11-28T11:30:00","DATE_CREATION_TIMEZONE_REQUIRED"],["2026-11-28T12:30:00+03:00","DATE_CREATION_OUTSIDE_WINDOW"]]){const f=fixture("INVOICE_IN",date!);const r=await probeOfficeCreationWindow({source:"INVOICE_IN",taxCode:tax,fromUtc,toUtc},f.fetcher);assert.equal(r.ok,false);assert.equal(r.error,error)}
});
test("wrong company or changed WSDL blocks creation query",async()=>{
 const f=fixture("INVOICE_IN","2026-11-28T08:30:00Z",{wrongCompany:true});const r=await probeOfficeCreationWindow({source:"INVOICE_IN",taxCode:tax,fromUtc,toUtc},f.fetcher);assert.equal(r.ok,false);assert.equal(r.error,"COMPANY_IDENTITY_UNVERIFIED");assert.equal(f.calls(),2);
 const changed=fixture("DISPATCH_IN","2026-11-28T08:30:00Z",{missingField:true});const c=await probeOfficeCreationWindow({source:"DISPATCH_IN",taxCode:tax,fromUtc,toUtc},changed.fetcher);assert.equal(c.ok,false);assert.equal(c.error,"WSDL_FIELD_ORDER_CHANGED");assert.equal(changed.calls(),2);
});
test("bounded window and incoming-only policy reject before network; explicit empty page is not evidence of arrivals",async()=>{
 const f=fixture("INVOICE_IN","2026-11-28T08:30:00Z",{empty:true});for(const input of [{source:"INVOICE_OUT",fromUtc,toUtc},{source:"INVOICE_IN",fromUtc,toUtc:"2026-11-30T09:00:00.000Z"}])assert.equal((await probeOfficeCreationWindow({...input,taxCode:tax},f.fetcher)).ok,false);assert.equal(f.calls(),0);
 const empty=await probeOfficeCreationWindow({source:"INVOICE_IN",taxCode:tax,fromUtc,toUtc},f.fetcher);assert.equal(empty.ok,true);assert.equal(empty.total,0);assert.equal(empty.olderIssueDates,0);
});
