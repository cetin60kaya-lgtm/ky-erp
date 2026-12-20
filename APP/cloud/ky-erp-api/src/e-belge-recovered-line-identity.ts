const documentUuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const opaque=/^[A-Za-z0-9_-]{1,160}$/;
const lineNumber=/^(?:[1-9]|[12][0-9]|30)$/;
const scope="E_BELGE_OFFICIAL_ZERO_LINE_REPAIR";
export function recoveredOfficialLineId(documentId:string,lineNo:string){
 if((!opaque.test(documentId)||documentId.length>120)||!lineNumber.test(lineNo))throw Error("SOURCE_LINE_IDENTITY_CONFLICT");
 return "xml-repair-"+documentId+"-"+lineNo;
}
export function validDocumentModelLineId(documentId:string,lineId:string){
 if(!opaque.test(documentId))return false;
 return opaque.test(lineId)||(documentUuid.test(documentId)&&lineId.startsWith("xml-repair:"+documentId+":")&&lineNumber.test(lineId.slice(documentId.length+12)));
}
export const recoveredOfficialModelLineGuard = `((l.id NOT LIKE 'xml-repair:%' AND l.id NOT LIKE 'xml-repair-%')
 OR ((l.id='xml-repair:'||d.id||':'||l.line_no OR l.id='xml-repair-'||d.id||'-'||l.line_no)
 AND json_extract(CASE WHEN json_valid(l.raw_metadata) THEN l.raw_metadata ELSE '{}' END,'$.sourceRepair')='OFFICIAL_ZERO_LINE_XML_V1'
 AND EXISTS(SELECT 1 FROM json_store r, json_each(CASE WHEN json_valid(r.data) THEN r.data ELSE '{}' END,'$.lines') e
 WHERE r.id='${scope}:'||d.main_company_slug||':'||d.id AND r.scope='${scope}' AND r.main_company_slug=d.main_company_slug
 AND r.file_name=d.id AND json_extract(r.data,'$.documentId')=d.id AND json_extract(e.value,'$.id')=l.id
 AND json_extract(e.value,'$.lineNo')=l.line_no AND json_extract(e.value,'$.quantity')=l.quantity
 AND json_extract(e.value,'$.unitCode')=l.unit_code AND json_extract(e.value,'$.description')=l.description
 AND json_extract(r.data,'$.xmlSha256')=json_extract(l.raw_metadata,'$.sourceXmlSha256')
 AND json_extract(r.data,'$.pdfSha256')=json_extract(l.raw_metadata,'$.sourcePdfSha256'))))`;
