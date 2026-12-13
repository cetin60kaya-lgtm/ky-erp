// Same five fail-closed conditions, with fixed non-sensitive reason codes.
const reasons=["ETTN_MISMATCH","DOCUMENT_NUMBER_MISMATCH","ISSUE_DATE_MISMATCH","UBL_UNVERIFIED","LINES_MISSING"] as const;
export function officeXmlReviewReasons(identity:{no:string;date:string;ettn:string},parsed:{uuid:string;documentNo:string;issueDate:string;ublVerified:unknown;lineCount:number},expectedEttn:string){
 return [!expectedEttn||parsed.uuid!==expectedEttn?reasons[0]:null,parsed.documentNo!==identity.no?reasons[1]:null,parsed.issueDate!==identity.date?reasons[2]:null,!parsed.ublVerified?reasons[3]:null,!parsed.lineCount?reasons[4]:null].filter((x):x is typeof reasons[number]=>x!==null)
}
export function safeOfficeXmlReviewReasons(input:unknown){return Array.isArray(input)?reasons.filter(x=>input.includes(x)):[]}

// Deterministic per-document XML rejection, including the canonical parser early exit.
export function isOfficeXmlReviewCode(code:unknown){return code==="INTAKE_XML_REVIEW"||code==="UBL_TR_REQUIRED_FIELDS_MISSING"}
