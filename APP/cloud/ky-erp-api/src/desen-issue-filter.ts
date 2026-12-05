type Row=Record<string,any>;
export function matchesDesenIssue(row:Row,issue:string){
 const t=row.technicalEvidence||{},arch=t.placement==="ARCHIVE_CLOSED";
 switch(issue){
 case "MISSING_COMPANY":return !row.companyId;
 case "NO_IMAGE":return !row.mainImage;
 case "AI_PENDING":return !arch&&!!row.mainImage&&row.aiReviewStatus==="PENDING";
 case "AI_REVIEW":return !arch&&!!row.mainImage&&row.aiReviewStatus==="REVIEW";
 case "NO_CHANNELS":return !arch&&!t.hasChannels;
 case "TECH_REVIEW":return t.placement==="REVIEW";
 case "TECH_WAITING":return t.placement==="WAITING";
 case "PLACEMENT_READY":return t.placement==="READY";
 case "ARCHIVE":return arch;
 case "REVISION":return t.placement==="REVISION_PENDING";
 case "DYE_READY":return t.dyehouseReady===true;
 case "PRODUCTION_READY":return t.productionPrepared===true;
 default:return !issue;
 }
}
