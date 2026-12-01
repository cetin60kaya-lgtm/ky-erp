import {canonicalModelKey} from "./canonical-model-identity.ts";
import {model360QrUrl} from "./model-360-identity-core.ts";
type Row=Record<string,any>;
const text=(v:unknown)=>v==null?"":String(v).trim();
export const std02Id=(v:unknown)=>/^[A-Za-z0-9_-]{8,160}$/.test(text(v));
export const std02Customer=(row:Row)=>[row.company_type,row.type].some(value=>["CUSTOMER","BOTH","MUSTERI","ALICI"].includes(text(value).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase()));
export function std02Match(rows:Row[],companyId:string,modelName:string,requestedId:string){
  const key=canonicalModelKey(modelName), firm=(row:Row)=>text(row.company_id||row.customer_id);
  if(requestedId){
    const direct=rows.filter(row=>text(row.id)===requestedId);
    if(direct.length!==1)return {row:null,error:"MODEL_ID_NOT_FOUND"};
    const row=direct[0];
    if(firm(row)!==companyId||key&&canonicalModelKey(row.model_name)!==key)return {row:null,error:"MODEL_ID_CONFLICT"};
    if(text(row.status).toUpperCase()==="ARCHIVE")return {row:null,error:"MODEL_ARCHIVED_REVIEW"};
    return {row,error:""};
  }
  if(!key)return {row:null,error:"MODEL_NAME_REQUIRED"};
  const candidates=rows.filter(row=>canonicalModelKey(row.model_name)===key||canonicalModelKey(row.model_code)===key);
  const own=candidates.filter(row=>firm(row)===companyId);
  if(own.length>1||candidates.some(row=>!firm(row)))return {row:null,error:"MODEL_DUPLICATE_REVIEW"};
  if(own.length===1){
    if(canonicalModelKey(own[0].model_name)!==key)return {row:null,error:"MODEL_CODE_CONFLICT"};
    if(text(own[0].status).toUpperCase()==="ARCHIVE")return {row:null,error:"MODEL_ARCHIVED_REVIEW"};
    return {row:own[0],error:""};
  }
  return {row:null,error:""};
}
export function std02Result(input:Row={}){
  const modelId=text(input.modelId)||null;
  return {requestId:text(input.requestId)||null,companyId:text(input.companyId)||null,companyName:text(input.companyName)||null,
    modelId,modelName:text(input.modelName)||null,qrUrl:modelId?model360QrUrl(modelId)||null:null,
    modelFolderId:input.modelFolderId||null,imageFileId:input.imageFileId||null,
    imageIndexStatus:input.imageIndexStatus||"PENDING",status:input.status||"REVIEW_REQUIRED",errors:Array.isArray(input.errors)?input.errors:[],
    ...(input.files?{files:input.files}:{})};
}
