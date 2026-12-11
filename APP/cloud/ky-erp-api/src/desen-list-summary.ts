type Row=Record<string,any>;
// A card list has no reason to serialize original source metadata, channel arrays or logs.
export function compactDesenModel(row:Row):Row {
 const pick=(obj:Row,keys:string[])=>Object.fromEntries(keys.filter(k=>obj[k]!==undefined).map(k=>[k,obj[k]]));
 const fields=["id","modelName","modelCode","companyId","companyName","status","sourceType","modelSourceCreatedAt","createdAt","updatedAt","sourceModifiedAt","lastFileAddedAt","lastFileName","lastFileRole","aiReviewStatus","technicalEvidence","totals","printJobTypes"];
 const analysis=row.metadata?.analysis||{};
 return {...pick(row,fields),
  mainImage:row.mainImage?pick(row.mainImage,["id","role","fileHubAssetId","fileName","previewUrl","thumbnailUrl"]):null,
  dtfImage:row.dtfImage?pick(row.dtfImage,["id","role","fileHubAssetId","fileName","previewUrl","thumbnailUrl"]):null,
  metadata:{analysis:pick(analysis,["pantoneCodes","characters","themes","shapes","analyzedAt"])},
  files:(row.files||[]).map((f:Row)=>({role:f.role||f.fileRole,isDtf:f.isDtf===true,printType:f.printType,printTypeConfirmation:f.printTypeConfirmation})),
  operations:(row.operations||[]).map((op:Row)=>pick(op,["id","printAreaCode","printAreaName","placementEvidence","dyehouseStatus"]))};
}
