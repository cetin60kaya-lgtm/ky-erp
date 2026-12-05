import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {ERP_ASSISTANT_DOCUMENT_RULES,isErpAssistantShortcut,resolveErpAssistantGuidance} from "./ai-erp-guidance.ts";
const all=()=>true,deny=()=>false;
test("existing invoice, dispatch, exact manual-source, and DESEN guidance are bounded and use module permissions",()=>{
 for(const [text,id,area] of [
  ["Fatura taslağı", "INVOICE_DRAFT","MUHASEBE"],
  ["İrsaliye taslağı oluştur", "DISPATCH_DRAFT","MUHASEBE"],
  ["İrsaliyeden fatura", "INVOICE_FROM_DISPATCH","MUHASEBE"],
  ["Fatura kes", "INVOICE_DRAFT","MUHASEBE"],
  ["İrsaliye kes", "DISPATCH_DRAFT","MUHASEBE"],
  ["Şu irsaliyeden fatura kes", "INVOICE_FROM_DISPATCH","MUHASEBE"],
  ["Desen modeli bul", "DESIGN_LOOKUP","DESEN"],
  ["Model 360 aç", "DESIGN_LOOKUP","DESEN"],
 ]){
  const calls:string[]=[];
  const result=resolveErpAssistantGuidance(text!,a=>{calls.push(a);return true;});
  assert.deepEqual(calls,[area]);assert.equal(result?.shortcut,id);
  assert.doesNotMatch(result?.answer??"",/Resmî belgeyi sohbetten kesemem/);
  assert.equal(resolveErpAssistantGuidance(text!,deny)?.shortcut,null);
  assert.doesNotMatch(JSON.stringify(result),/https?:|documentId|partyId|\/api\//);
 }
});
test("official document commands refuse, even with all permissions; ordinary read/finance intents are not remapped",()=>{
 for(const message of ["Resmî fatura gönder","İrsaliyeyi onayla","İrsaliyeden resmî olarak fatura kes","Faturayı resmî olarak kes","E-fatura GİB'e ilet","Faturayı GİB'e gönder"]){
  const result=resolveErpAssistantGuidance(message,all);assert.match(result?.answer||"",/Resmî belgeyi sohbetten kesemem, onaylayamam veya gönderemem/);
 }
 for(const message of ["İrsaliye ve faturaları karşılaştır","Cari tahsilata bak","Fatura durumunu getir","Giden irsaliyeleri bul"]){
  assert.equal(resolveErpAssistantGuidance(message,all),null);
 }
 assert.equal(isErpAssistantShortcut("https://example.invalid"),false);
 assert.match(ERP_ASSISTANT_DOCUMENT_RULES,/Kullanıcı açıkça istese bile resmî gönderim ya da belge onayı yoktur/);
 assert.match(ERP_ASSISTANT_DOCUMENT_RULES,/Doğrulanmış kayıt makbuzu yoksa/);
});
test("active chat handles deterministic guidance before AI/financial actions and emits no executable action",()=>{
 const s=readFileSync(new URL("./ai-cloud.ts",import.meta.url),"utf8");
 assert.match(s,/\$\{ERP_ASSISTANT_DOCUMENT_RULES\}/);
 const i=s.indexOf("const guidance=resolveErpAssistantGuidance"),j=s.indexOf('if(!c.env.AI)',i);
 assert.ok(i>0&&j>i);
 const branch=s.slice(i,j);
 assert.match(branch,/actions:\[\]/);
 assert.doesNotMatch(branch,/proposeAccountingAction|confirmAccountingAction|apiPost|operator-drafts|c.env.AI.run/);
 assert.match(branch,/saveOwnAiConversation/); // personal history only
});
