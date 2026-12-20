import { exactProductKey } from "./e-belge-exact-product.ts";
import { resolveProductLotPolicy,type LotPolicy } from "./accounting-lot-reconciliation-core.ts";

export const SUPPLIER_LOT_SCOPE="MUHASEBE_CHEMICAL_SUPPLIER";
export const supplierLotName=(companyId:string)=>"SUPPLIER_LOT_V1:"+companyId;
export const supplierLotId=(slug:string,companyId:string)=>"SUPPLIER_LOT_V1:"+slug+":"+companyId;
export type SupplierLotMode="DEFAULT"|"TRACK"|"NO_TRACK";
type Row=Record<string,any>;
const read=(v:unknown)=>String(v??"").trim().toUpperCase();
export const readSupplierLotMode=(v:unknown):SupplierLotMode=>v==="TRACK"||v==="NO_TRACK"?v:"DEFAULT";
export function activeSupplierRole(row:Row|null|undefined){
 return Boolean(row&&row.deleted_at==null&&Number(row.is_active)===1&&["SUPPLIER","BOTH","TEDARIKCI","TEDARİKÇİ"].includes(read(row.company_type||row.type)));
}
export function lotDecisionForIncoming(product:Row|null,line:Row,profile:Row,classification:Row){
 const mode=readSupplierLotMode(profile.lotTrackingPreference);
 if(mode==="DEFAULT"||line.documentDirection!=="INCOMING"||profile.kozbeyNoLotVerified||profile.lotEligibleSupplier!==true)return null;
 // A service cannot turn into stock just because the supplier tracks LOT.
 const normalized=exactProductKey(line.description);
 if(/^(?:NAKLIYE|KARGO|ISCIK|ISCILIK|HIZMET|KOMISYON|GECIKME|FAIZ|ISKONTO|INDIRIM)(?: |$)/.test(normalized))return null;
 const seller=text(line.supplierProductCode||line.supplier_product_code),unit=read(line.unitCode||line.unit_code);
 const material=classification.chemical===true||["BOYAHANE","STOCK","CONSUMABLE"].includes(classification.routing)||
  Boolean(seller)&&/^(C62|NIU|ADET|KGM|KG|LTR|L|MTR|MT|GRM|G)$/.test(unit);
 if(!material)return null;
 const productPolicy=resolveProductLotPolicy(product,"EXPENSE");
 if(mode==="TRACK")return {mode,lotPolicy:"REQUIRED" as LotPolicy,routing:classification.chemical?"BOYAHANE":"STOCK",requireExact:true,chemicalComplianceReview:false};
 // Do not neutralize product-level mandatory regulatory/chemical tracking.
 if(productPolicy==="REQUIRED")return {mode,lotPolicy:"REQUIRED" as LotPolicy,routing:classification.chemical?"BOYAHANE":"STOCK",requireExact:true,chemicalComplianceReview:true};
 const activeProduct=Boolean(product?.id&&product.is_active!==0&&product.isActive!==false);
 const sameSeller=Boolean(activeProduct&&seller&&[product?.code,product?.legacy_id,product?.supplierCode,product?.raw?.supplierItemCode].some(v=>text(v)===seller));
 const chemistry=classification.chemical===true||product?._source==="BOYAHANE";
 const approvedNoLot=product?._source==="BOYAHANE"&&product?.approvalStatus==="APPROVED"&&read(product?.lotPolicy||product?.raw?.lotPolicy)==="NONE";
 // A no-LOT material requires a real same-code card before ordinary stock.
 return {mode,lotPolicy:"NONE" as LotPolicy,routing:(!chemistry||approvedNoLot)&&sameSeller?"CONSUMABLE":"EXPENSE",requireExact:false,chemicalComplianceReview:chemistry&&!approvedNoLot};
}
const text=(v:unknown)=>String(v??"").trim();
export function persistedSupplierLotPolicy(product:Row|null,routing:unknown,snapshot:Row,docSnapshot:Row){
 const mode=readSupplierLotMode(docSnapshot.supplierLotMode);
 const applied=snapshot.supplierLotMode===mode&&mode!=="DEFAULT"&&snapshot.supplierLotScope==="FIRMA_KARTI_V1";
 if(!applied)return resolveProductLotPolicy(product,routing);
 if(mode==="TRACK"||resolveProductLotPolicy(product,"EXPENSE")==="REQUIRED")return "REQUIRED";
 return "NONE";
}

export function supplierBoyahaneRouteFromSnapshot(line:Row,doc:Row,existingApproval:boolean){
 const mode=readSupplierLotMode(doc.supplierLotMode);
 if(mode==="DEFAULT"||line.supplierLotScope!=="FIRMA_KARTI_V1"||line.supplierLotMode!==mode)return existingApproval;
 const required=line.lotRequired===true||line.lotPolicy==="REQUIRED";
 return mode==="TRACK"?required:required&&existingApproval;
}
