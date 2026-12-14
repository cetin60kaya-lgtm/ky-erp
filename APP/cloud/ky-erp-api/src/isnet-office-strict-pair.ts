import {verifyIsnetDownloadedFile} from "./isnet-file-validation.ts";
import {validateOfficeArchiveXml,OFFICE_ARCHIVE_MAX_BYTES} from "./isnet-office-archive-identity.ts";
import {parseSoapXml} from "./isnet-soap-read.ts";
import type {Source} from "./isnet-office-read-jobs.ts";
import type {OfficeFence} from "./isnet-office-coordinator.ts";

export type StrictOriginalProof={version:1;jobId:string;fence:string;source:Source;ettn:string;date:string;documentNo:string;taxHash:string;xmlSha256:string;pdfSha256:string};
export type StrictPairCommit={qrText:string;lease:OfficeFence;jobId:string;claimedRaw:string;proof:StrictOriginalProof;completedRaw:string};
export const officePairSha=async(bytes:ArrayBuffer|Uint8Array|string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",typeof bytes==="string"?new TextEncoder().encode(bytes):new Uint8Array(bytes instanceof ArrayBuffer?bytes:bytes.slice().buffer))),b=>b.toString(16).padStart(2,"0")).join("");
export async function verifyStrictOfficePair(form:FormData,scope:{jobId:string;fence:string;source:Source;ettn:string;from:string;to:string;tax:string;taxHash:string},xml:ArrayBuffer,pdf:ArrayBuffer|null):Promise<StrictOriginalProof>{
 if(!pdf||!pdf.byteLength||form.get("pdfState")!=="AVAILABLE"||xml.byteLength+pdf.byteLength>OFFICE_ARCHIVE_MAX_BYTES)throw Error("INTAKE_STRICT_PDF_REQUIRED");
 const raw=form.get("originalPairProof");
 if(typeof raw!=="string"||raw.length>2048||form.getAll("originalPairProof").length!==1)throw Error("INTAKE_STRICT_PROOF_REQUIRED");
 let p:StrictOriginalProof;
 try{p=JSON.parse(raw)}catch{throw Error("INTAKE_STRICT_PROOF_REQUIRED")}
 const i=validateOfficeArchiveXml(xml,scope,scope.tax,scope.from,scope.to);
 if(!p||p.version!==1||p.jobId!==scope.jobId||p.fence!==scope.fence||p.source!==scope.source||p.ettn!==scope.ettn||p.date!==i.date||p.documentNo!==i.no||p.taxHash!==scope.taxHash||await officePairSha(scope.tax)!==scope.taxHash)throw Error("INTAKE_STRICT_IDENTITY_CONFLICT");
 verifyIsnetDownloadedFile("pdf",pdf,"application/pdf");
 const tail=new TextDecoder().decode(new Uint8Array(pdf).slice(-2048));
 if(!/%%EOF\s*$/.test(tail))throw Error("INTAKE_STRICT_PDF_INVALID");
 if(!/^[a-f0-9]{64}$/.test(p.xmlSha256)||!/^[a-f0-9]{64}$/.test(p.pdfSha256)||await officePairSha(xml)!==p.xmlSha256||await officePairSha(pdf)!==p.pdfSha256)throw Error("INTAKE_STRICT_HASH_CONFLICT");
 // The existing local PDF decoder binds decoded QR to the exact PDF bytes.
 // Reject a different document even if a provider row supplied valid PDF bytes.
 if(form.getAll("qrText").length!==1||form.getAll("qrPdfSha256").length!==1||form.get("qrPdfSha256")!==p.pdfSha256||typeof form.get("qrText")!=="string")throw Error("INTAKE_STRICT_QR_REQUIRED");
 verifyStrictPdfIdentity(xml,scope.source,String(form.get("qrText")));
 return p;
}
type N={uri:string;local:string;text:string;attrs:Record<string,string>;children:N[]};
const U="urn:oasis:names:specification:ubl:schema:xsd:",A=U+"CommonAggregateComponents-2",B=U+"CommonBasicComponents-2";
const children=(n:N,uri:string,local:string)=>n.children.filter(x=>x.uri===uri&&x.local===local);
function one(n:N,uri:string,local:string){const matches=children(n,uri,local);if(matches.length!==1)throw Error("INTAKE_STRICT_QR_IDENTITY");return matches[0]!}
function value(n:N){if(n.children.length||!n.text.trim())throw Error("INTAKE_STRICT_QR_IDENTITY");return n.text.trim()}
function party(n:N,k:string){const p=one(one(n,A,k),A,"Party"),ids=children(p,A,"PartyIdentification").flatMap(x=>children(x,B,"ID")).filter(x=>["VKN","TCKN"].includes(x.attrs.schemeID||""));if(ids.length!==1||!/^\d{10,11}$/.test(value(ids[0]!)))throw Error("INTAKE_STRICT_QR_IDENTITY");return value(ids[0]!)}
// Identity-only comparison supports inbound and outbound invoice/dispatch
// scenarios without imposing the separate official-send VAT/profile policy.
export function verifyStrictPdfIdentity(xml:ArrayBuffer,source:Source,decoded:string){
 if(typeof decoded!=="string"||decoded.length>8192)throw Error("INTAKE_STRICT_QR_REQUIRED");
 let v:Record<string,unknown>;try{v=JSON.parse(decoded)}catch{throw Error("INTAKE_STRICT_QR_IDENTITY")}
 if(!v||typeof v!=="object"||Array.isArray(v))throw Error("INTAKE_STRICT_QR_IDENTITY");
 const keys=[...decoded.matchAll(/"((?:[^"\\]|\\.)*)"\s*:/g)].map(m=>JSON.parse('"'+m[1]+'"'));
 if(keys.length!==new Set(keys).size||keys.length!==Object.keys(v).length)throw Error("INTAKE_STRICT_QR_IDENTITY");
 const root:N=parseSoapXml(new TextDecoder("utf-8",{fatal:true}).decode(xml)),dispatch=source.startsWith("DISPATCH");
 const expected={vkntckn:party(root,dispatch?"DespatchSupplierParty":"AccountingSupplierParty"),avkntckn:party(root,dispatch?"DeliveryCustomerParty":"AccountingCustomerParty"),no:value(one(root,B,"ID")),tarih:value(one(root,B,"IssueDate")),ettn:value(one(root,B,"UUID")).toLowerCase()};
 for(const [k,x] of Object.entries(expected)){const actual=v[k];if(typeof actual!=="string"||(k==="ettn"?actual.toLowerCase():actual)!==x)throw Error("INTAKE_STRICT_QR_IDENTITY")}
}
