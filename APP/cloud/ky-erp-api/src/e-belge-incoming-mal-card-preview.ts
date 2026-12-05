type Row=Record<string, unknown>;
const text=(value:unknown)=>String(value??"").trim();
const upper=(value:unknown)=>text(value).toUpperCase();
const obj=(value:unknown):Row=>value&&typeof value==="object"&&!Array.isArray(value)?value as Row:{};
const SUPPORTED_UNITS=new Set(["C62","KGM","MTR","MTK"]);
const STOCK_ROUTES=new Set(["STOCK","CONSUMABLE","BOYAHANE"]);
const LOCKED=new Set(["POSTED","APPROVED","FINALIZING","FINALIZE_RETRY","CANCELLED","CANCELED","REJECTED","VOID"]);

/** Read-only preview: no product, stock movement or journal can be saved here. */
export function previewIncomingMalCard(doc:Row,line:Row,linkedFiles:Row[]){
  const xmlId=text(doc.xml_file_asset_id), metadata=obj(doc.raw_metadata), raw=obj(line.raw_metadata);
  if(upper(doc.direction)!=="INCOMING"||!["GELEN_FATURA","GELEN_E_ARSIV"].includes(upper(doc.document_type))||
    upper(doc.record_scope)!=="OFFICIAL"||metadata.ublVerified!==true||metadata.needsManualReview===true||
    !xmlId||!linkedFiles.some(file=>text(file.id)===xmlId&&upper(file.extension).replace(/^\./,"")==="XML")||
    !text(doc.party_company_id)||!text(doc.uuid)||doc.posted_at||LOCKED.has(upper(doc.status))||
    text(line.product_id)||upper(raw.productMatchSource)!=="NONE"||raw.productIdentityNeedsReview===true) return null;
  const name=text(line.description), buyerCode=text(line.product_code), supplierCode=text(line.supplier_product_code);
  const unit=upper(line.unit_code), vatText=text(line.tax_rate), vatPct=Number(vatText), routing=upper(raw.routingType);
  if(!name||name.length>240||(!buyerCode&&!supplierCode)||!SUPPORTED_UNITS.has(unit)||
    !/^\d{1,3}(?:\.\d{1,2})?$/.test(vatText)||vatPct>100||!STOCK_ROUTES.has(routing))return null;
  const packageKg=Number(raw.packageWeightKg);
  return {
    state:"REVIEW_ONLY" as const,
    name,buyerCode,supplierCode,unit,vatPct,routing,
    lotRequired:raw.lotRequired===true||upper(raw.lotPolicy)==="REQUIRED",
    packageWeightKg:Number.isFinite(packageKg)&&packageKg>0?packageKg:null,
    packageReviewRequired:raw.packageReviewRequired===true,
  };
}
