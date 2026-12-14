// D1 persistence adapter. No route registration, migrations, mail or invoice writes here.
// Caller must derive tenant and actor from authenticated session, never request JSON.
import {validScope,readPriceAmount,type PriceScope} from "./pricing-domain.ts";
type SqlValue=string|number|null;
type Row=Record<string,unknown>;
type Statement={bind(...args:SqlValue[]):Statement;first<T=Row>():Promise<T|null>;all<T=Row>():Promise<{results:T[]}>;run():Promise<unknown>};
export type PricingDb={prepare(sql:string):Statement};
export class PricingStoreError extends Error{
  readonly code:string;
  constructor(code:string){super(code);this.code=code;}
}
const fail=(code:string):never=>{throw new PricingStoreError(code);};
const id=(v:unknown):v is string=>typeof v==="string"&&v.length>0&&v.length<=200&&v.trim()===v&&!/[\u0000-\u001f\u007f]/.test(v);
async function digest(v:unknown){return [...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(v))))].map(b=>b.toString(16).padStart(2,"0")).join("");}
export type CaseInput={customerId:string;modelId:string;variantKey:string;workKey:string;operationKey:string;previousCaseId?:string|null};
type CaseRow={id:string;main_company_slug:string;customer_id:string;model_id:string;variant_key:string;work_key:string;operation_key:string;previous_case_id:string|null;created_at:string};
export function pricingStore(db:PricingDb,tenant:string,actor:string){
  if(!id(tenant)||!id(actor))fail("PRICING_AUTH_REQUIRED");
  const getCase=(caseId:string)=>db.prepare("SELECT * FROM pricing_cases WHERE main_company_slug=? AND id=?").bind(tenant,caseId).first<CaseRow>();
  async function validateCanonical(customerId:string,modelId:string){
    const customer=await db.prepare("SELECT id FROM companies WHERE main_company_slug=? AND id=? AND deleted_at IS NULL").bind(tenant,customerId).first();
    const model=await db.prepare("SELECT * FROM model_records WHERE main_company_slug=? AND id=?").bind(tenant,modelId).first();
    const associations=model?[model.company_id,model.customer_id].filter(v=>typeof v==="string"&&v.trim()):[];
    if(!customer||!model||model.deleted_at||!associations.length||associations.some(v=>v!==customerId))fail("PRICING_CANONICAL_LINK_UNCONFIRMED");
  }
  return {
    async createCase(input:CaseInput){
      const values=[input.customerId,input.modelId,input.variantKey,input.workKey,input.operationKey];
      if(!values.every(id)||(input.previousCaseId!=null&&!id(input.previousCaseId)))fail("PRICING_CASE_INVALID");
      await validateCanonical(input.customerId,input.modelId);
      const previous=input.previousCaseId??null;
      if(previous){
        const p=await getCase(previous);
        if(!p||p.customer_id!==input.customerId||p.model_id!==input.modelId||p.variant_key!==input.variantKey||p.work_key===input.workKey)fail("PRICING_REPEAT_LINK_INVALID");
      }
      const key="pc_"+await digest([tenant,...values]);
      await db.prepare("INSERT INTO pricing_cases(main_company_slug,id,customer_id,model_id,variant_key,work_key,operation_key,previous_case_id,created_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(main_company_slug,customer_id,model_id,variant_key,work_key,operation_key) DO NOTHING")
        .bind(tenant,key,...values,previous,new Date().toISOString()).run();
      const row=await db.prepare("SELECT * FROM pricing_cases WHERE main_company_slug=? AND customer_id=? AND model_id=? AND variant_key=? AND work_key=? AND operation_key=?").bind(tenant,...values).first<CaseRow>();
      if(!row||row.previous_case_id!==previous)throw new PricingStoreError("PRICING_CASE_CONFLICT");
      return row;
    },
    async appendDraft(caseId:string,input:{requestId:string;scope:PriceScope;round:number;amount:string}){
      if(!id(caseId)||!id(input.requestId)||!validScope(input.scope)||!Number.isSafeInteger(input.round)||input.round<=0||readPriceAmount(input.amount)<=0n)fail("PRICING_DRAFT_INVALID");
      const row=await getCase(caseId);
      if(!row)throw new PricingStoreError("PRICING_CASE_NOT_FOUND");
      const s=input.scope;
      if(s.tenant!==tenant||s.customer!==row.customer_id||s.model!==row.model_id||s.variant!==row.variant_key||s.technique!==row.operation_key)fail("PRICING_SCOPE_MISMATCH");
      await validateCanonical(row.customer_id,row.model_id);
      const scopeKey=JSON.stringify([s.tenant,s.customer,s.model,s.variant,s.technique,s.specification,s.season,s.productionYear,s.unit,s.currency,s.tax,s.minQty,s.maxQty]);
      const key="pe_"+await digest([tenant,caseId,"USER",actor,input.requestId]);
      const hash=await digest([caseId,scopeKey,input.round,input.amount,actor]);
      await db.prepare("INSERT INTO pricing_events(main_company_slug,id,case_id,kind,round_number,amount_scaled,currency,unit,tax,min_qty,max_qty,scope_key,source_kind,source_account_key,source_id,source_row_key,evidence_digest,actor_id,occurred_at) VALUES(?,?,?,'DRAFT',?,?,?,?,?,?,?,?,'USER',?,?,'1',?,?,?) ON CONFLICT(main_company_slug,case_id,source_kind,source_account_key,source_id,source_row_key,kind) DO NOTHING")
        .bind(tenant,key,caseId,input.round,input.amount,s.currency,s.unit,s.tax,s.minQty,s.maxQty,scopeKey,actor,input.requestId,hash,actor,new Date().toISOString()).run();
      const event=await db.prepare("SELECT * FROM pricing_events WHERE main_company_slug=? AND case_id=? AND source_kind='USER' AND source_account_key=? AND source_id=? AND source_row_key='1' AND kind='DRAFT'").bind(tenant,caseId,actor,input.requestId).first();
      if(!event||event.evidence_digest!==hash)throw new PricingStoreError("PRICING_SOURCE_CONFLICT");
      return event;
    },
    async history(caseId:string,limit=100){
      if(!id(caseId)||!Number.isSafeInteger(limit)||limit<1||limit>200)fail("PRICING_HISTORY_QUERY_INVALID");
      if(!await getCase(caseId))fail("PRICING_CASE_NOT_FOUND");
      const result=await db.prepare("SELECT * FROM pricing_events WHERE main_company_slug=? AND case_id=? ORDER BY occurred_at DESC,id DESC LIMIT ?").bind(tenant,caseId,limit).all();
      return result.results;
    }
  };
}
