// Existing #848 reviewed price projection; no independent price authority.
import type {PriceScope} from "./pricing-domain.ts";
import {persistedPriceReferences} from "./pricing-persisted-reference.ts";
type Projection=ReturnType<typeof persistedPriceReferences>;
export type DraftSourceBinding={caseId:string;documentId:string;lineId:string;documentVersion:string;lineVersion:string;xmlSha256:string;verified:boolean;scope:PriceScope;quantity:number;unitCode:string;currency:string;asOf:string};
const exact=(s:unknown):s is string=>typeof s==="string"&&s.length>0&&s===s.trim();
const utc=(s:string)=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s.replace(/Z$/,s.includes(".")?"Z":".000Z");
const key=(s:PriceScope)=>JSON.stringify([s.tenant,s.customer,s.model,s.variant,s.technique,s.specification,s.season,s.productionYear,s.unit,s.currency,s.tax,s.minQty,s.maxQty]);
const blocked=(reason:string)=>({status:"REVIEW_REQUIRED" as const,reason,reference:null,sendAllowed:false as const});
function draftApprovedPriceReference(b:DraftSourceBinding,p:Projection){
 const s=b.scope,q=b.quantity;
 if(b.verified!==true||![b.caseId,b.documentId,b.lineId,b.documentVersion,b.lineVersion,s.tenant,s.customer,s.model,s.variant,s.technique,s.specification,s.season].every(exact)||!/^([a-f0-9]{64})$/.test(b.xmlSha256)||!utc(b.asOf)||!Number.isInteger(s.productionYear)||s.productionYear<1900||s.productionYear>2200||!Number.isSafeInteger(q)||q<=0||q>9999999||s.minQty!==q||s.maxQty!==q)return blocked("SOURCE_SCOPE_REVIEW");
 if(s.unit!=="PIECE"||!["C62","ADET","AD","PCS","PCE"].includes(b.unitCode)||s.tax!=="EXCLUDED"||s.currency!==b.currency||!["TRY","USD","EUR","GBP"].includes(s.currency))return blocked("UNIT_CURRENCY_TAX_REVIEW");
 if(p.source!=="REVIEWED_PRICE_REFERENCE"||p.asOf!==b.asOf||!Array.isArray(p.issues)||p.issues.length||!Array.isArray(p.references))return blocked("PRICE_PROJECTION_REVIEW");
 const same=p.references.filter(r=>key(r.scope)===key(s));if(same.length!==1)return blocked("PRICE_SCOPE_AMBIGUOUS_OR_MISSING");
 const r=same[0],v=r.reference;if(!v||r.issues.length||!["PRICE_APPROVED","ASSIGNED"].includes(r.state)||!exact(v.evidenceId)||!exact(v.priceApprovedBy)||!utc(v.at)||Date.parse(v.at)>Date.parse(b.asOf)||!(/^[1-9]\d{0,10}$/).test(v.amount))return blocked("PRICE_APPROVAL_REVIEW");
 const amount=v.amount.padStart(5,"0");
 return {status:"REFERENCE_READY" as const,reference:{caseId:b.caseId,price:amount.slice(0,-4)+"."+amount.slice(-4),evidenceId:v.evidenceId,approvedAt:v.at,asOf:b.asOf,documentId:b.documentId,lineId:b.lineId,documentVersion:b.documentVersion,lineVersion:b.lineVersion,xmlSha256:b.xmlSha256},requiresOperatorConfirmation:true as const,sendAllowed:false as const};
}
export function draftApprovedPriceFromEvidence(b:DraftSourceBinding,input:{job:Record<string,unknown>;rows:readonly Record<string,unknown>[];confirmed:ReadonlySet<string>;canonical:boolean;complete:boolean;uniqueCase:boolean}){
 const s=b.scope,j=input.job;
 if(!input.complete||!input.canonical||!input.uniqueCase||j.id!==b.caseId||j.main_company_slug!==s.tenant||j.customer_id!==s.customer||j.model_id!==s.model||j.variant_key!==s.variant||j.operation_key!==s.technique)return blocked("PRICE_CASE_BINDING_REVIEW");
 try{return draftApprovedPriceReference(b,persistedPriceReferences(j,input.rows,input.confirmed,b.asOf,true))}catch{return blocked("PRICE_PROJECTION_REVIEW")}
}
// A canonical model link alone does not bind variant, operation, specification, season or work.
// Show reviewed candidates only; never use them to modify a draft or certify scope.
export function reviewDraftPriceCandidates(source:{tenant:string;customer:string;model:string;quantity:number;unitCode:string;currency:string;asOf:string},p:Pick<Projection,"references"|"issues"|"asOf">){
 if(!utc(source.asOf)||p.asOf!==source.asOf||p.issues.length||!Number.isSafeInteger(source.quantity)||source.quantity<=0||!["C62","ADET","AD","PCS","PCE"].includes(source.unitCode))return [];
 return p.references.flatMap(r=>{
  const s=r.scope,v=r.reference;
  if(!v||r.issues.length||!["PRICE_APPROVED","ASSIGNED"].includes(r.state)||s.tenant!==source.tenant||s.customer!==source.customer||s.model!==source.model||s.minQty!==source.quantity||s.maxQty!==source.quantity||s.unit!=="PIECE"||s.currency!==source.currency||s.tax!=="EXCLUDED"||!exact(v.evidenceId)||!exact(v.priceApprovedBy)||!utc(v.at)||Date.parse(v.at)>Date.parse(source.asOf)||!(/^[1-9]\d{0,10}$/).test(v.amount))return [];
  const a=v.amount.padStart(5,"0");return [{scope:s,price:a.slice(0,-4)+"."+a.slice(-4),evidenceId:v.evidenceId,approvedAt:v.at,transferAllowed:false as const}];
 });
}
