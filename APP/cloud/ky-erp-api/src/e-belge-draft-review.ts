// Read-only operator queue. No new status or stored data; source is current canonical payload.
export const draftReviewPredicate=`state='DRAFT' AND CASE WHEN NOT json_valid(payload) THEN 1
 WHEN COALESCE(json_type(payload,'$.blockingWarnings'),'')<>'array' THEN 1
 ELSE json_array_length(payload,'$.blockingWarnings')>0 END`;

export function draftFamilyPredicate(family:string){
 if(family==="ALL")return "";
 // Unreadable family cannot be assigned to either normal or archive: show a disabled review row, never a guessed family.
 const value="CASE WHEN json_valid(payload) THEN json_extract(payload,'$.scenario') END";
 return family==="ARCHIVE"?" AND ("+value+"='EARSIVFATURA' OR "+value+" IS NULL)":" AND ("+value+"<>'EARSIVFATURA' OR "+value+" IS NULL)";
}
type Row=Record<string,any>;
export function safeDraftListRow(row:Row){
 try{
  const payload=JSON.parse(row.payload),creation_context=JSON.parse(row.creation_context||"{}");
  if(!payload||typeof payload!=="object"||Array.isArray(payload)||!Array.isArray(payload.lines)||!payload.lines.length||payload.lines.some((l:unknown)=>!l||typeof l!=="object"||Array.isArray(l))||typeof payload.issueDate!=="string"||typeof payload.partyName!=="string"||typeof payload.scenario!=="string"||!["TEMELFATURA","TICARIFATURA","EARSIVFATURA","TEMELIRSALIYE"].includes(payload.scenario)||!creation_context||typeof creation_context!=="object"||Array.isArray(creation_context))throw Error("DRAFT_UNREADABLE");
  return {...row,payload,creation_context,unreadable:false};
 }catch{
  // Never expose malformed payload or creation context, nor generate a financial total.
  return {id:row.id,kind:row.kind,provider_key:row.provider_key,state:row.state,version:row.version,created_at:row.created_at,updated_at:row.updated_at,unreadable:true};
 }
}
