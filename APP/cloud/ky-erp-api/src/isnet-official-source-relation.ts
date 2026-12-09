// Canonical relation after independently verified provider readback only.
// Existing locked draft + private send task is the exact allocation ledger.
import {officialSourceAtomicGuard,type OfficialSourceProof} from "./isnet-official-source-proof.ts";
import {officeFenceCondition,type OfficeFence} from "./isnet-office-coordinator.ts";
type DB=Cloudflare.Env["DB"];
type Input={tenant:string;draftId:string;claimId:string;version:string;kind:"E_FATURA"|"E_IRSALIYE"|"E_ARSIV";storedPayload:string;proof:OfficialSourceProof;childId:string;providerEttn:string;documentNo:string;sourceProofSha256:string;attemptId:string};
export async function recordOfficialSourceRelation(db:DB,f:OfficeFence,t:Input,now=Date.now()){
 if(!t.childId||t.proof.length!==1||t.tenant!==f.tenant||t.childId===t.proof[0]!.sourceDocumentId)throw Error("LIVE_SOURCE_RELATION_IDENTITY");
 const p=t.proof[0]!,kind=t.kind==="E_IRSALIYE"?"DISPATCH":"INVOICE",relation=kind==="INVOICE"?"INVOICE_OF":"DISPATCH_OF";
 const payload=JSON.parse(t.storedPayload),party=payload.partyId;
 const archive=t.kind==="E_ARSIV";
 if(archive!==(payload.scenario==="EARSIVFATURA"))throw Error("LIVE_ARCHIVE_SEPARATE_CONTRACT_REQUIRED");
 const childType=archive?"GIDEN_E_ARSIV":kind==="INVOICE"?"GIDEN_FATURA":"GIDEN_IRSALIYE";
 const finalProof=archive?" AND json_extract(data,'$.reconcile.archiveFinalReported')=1 AND json_extract(data,'$.reconcile.archiveCanceled')=0 AND json_extract(data,'$.reconcile.archiveContested')=0":" AND json_extract(data,'$.reconcile.provider1300Reported')=1";
 const gate=officialSourceAtomicGuard(t.tenant,t.draftId,kind,t.storedPayload,t.proof,true),lease=officeFenceCondition(f,t.tenant,now);
 // Do not infer allocation from a matching name. Verify every returned
 // canonical line in approved order, including quantity and unit.
 const exact=JSON.stringify(p.allocations.map(a=>({lineNo:a.lineIndex+1,unit:a.unit,quantityMilli:Math.round(Number(a.quantity)*1000),description:p.canonicalLines.find(l=>l.id===a.sourceLineId)!.description})));
 const predicate=" WHERE EXISTS (SELECT 1 FROM accounting_document_drafts WHERE main_company_slug=? AND id=? AND version=? AND payload=? AND state='CHECKED' AND provider_key='ISNET')"+
 " AND EXISTS (SELECT 1 FROM json_store WHERE scope='ISNET_PROD_SEND_CLAIM_V1' AND main_company_slug=? AND json_extract(data,'$.draftId')=? AND json_extract(data,'$.claimId')=? AND json_extract(data,'$.sourceProofSha256')=? AND json_extract(data,'$.providerEttn')=? AND json_extract(data,'$.documentNo')=? AND json_extract(data,'$.status')='PROVIDER_ACCEPTED' AND json_extract(data,'$.reconcile.state')='INTAKING' AND json_extract(data,'$.reconcile.attemptId')=? AND json_extract(data,'$.kind')=? AND json_extract(data,'$.reconcile.xmlVerified')=1"+finalProof+")"+
 " AND EXISTS (SELECT 1 FROM accounting_documents d WHERE d.main_company_slug=? AND d.id=? AND lower(d.uuid)=lower(?) AND d.document_no=? AND d.direction='OUTGOING' AND d.document_type=? AND d.party_company_id=? AND d.deleted_at IS NULL AND COALESCE(d.record_scope,'OFFICIAL')='OFFICIAL' AND d.xml_file_asset_id IS NOT NULL AND CASE WHEN json_valid(d.raw_metadata) THEN json_extract(d.raw_metadata,'$.ublVerified') ELSE 0 END=1 AND UPPER(COALESCE(d.status,'')) NOT IN ('CANCELLED','CANCELED','REJECTED','IPTAL','REDDEDILDI') AND (SELECT COUNT(*) FROM accounting_document_lines l WHERE l.main_company_slug=d.main_company_slug AND l.document_id=d.id)=? AND NOT EXISTS (SELECT 1 FROM json_each(?) a WHERE NOT EXISTS (SELECT 1 FROM accounting_document_lines l WHERE l.main_company_slug=d.main_company_slug AND l.document_id=d.id AND l.line_no=json_extract(a.value,'$.lineNo') AND l.description=json_extract(a.value,'$.description') AND l.unit_code=json_extract(a.value,'$.unit') AND ABS(l.quantity*1000-json_extract(a.value,'$.quantityMilli'))<0.00001)))"+
 // A child may have only the expected source. A dispatch can be linked to
 // its own invoice later, so do not reject that downstream relationship.
 " AND NOT EXISTS (SELECT 1 FROM accounting_document_relations r JOIN accounting_documents peer ON peer.main_company_slug=r.main_company_slug AND peer.id=CASE WHEN r.document_id=? THEN r.related_document_id ELSE r.document_id END WHERE r.main_company_slug=? AND (r.document_id=? OR r.related_document_id=?) AND peer.id<>? AND peer.deleted_at IS NULL AND r.relation_type IN ('INVOICE_OF','DISPATCH_OF','DESPATCH_OF') AND "+(kind==="INVOICE"?"peer.document_type LIKE '%IRSALIYE%'":"peer.direction='INCOMING' AND peer.document_type LIKE '%IRSALIYE%'")+")"+
 (kind==="INVOICE"?" AND NOT EXISTS (SELECT 1 FROM accounting_document_relations r JOIN accounting_documents peer ON peer.main_company_slug=r.main_company_slug AND peer.id=CASE WHEN r.document_id=? THEN r.related_document_id ELSE r.document_id END WHERE r.main_company_slug=? AND (r.document_id=? OR r.related_document_id=?) AND peer.id<>? AND peer.direction='OUTGOING' AND peer.deleted_at IS NULL AND r.relation_type IN ('INVOICE_OF','DISPATCH_OF','DESPATCH_OF') AND (peer.document_type LIKE '%FATURA%' OR peer.document_type LIKE '%ARSIV%'))":"")+gate.sql+lease.sql;
 const args=[t.tenant,t.draftId,Number(t.version),t.storedPayload,t.tenant,t.draftId,t.claimId,t.sourceProofSha256,t.providerEttn,t.documentNo,t.attemptId,t.kind,t.tenant,t.childId,t.providerEttn,t.documentNo,childType,party,p.allocations.length,exact,t.childId,t.tenant,t.childId,t.childId,p.sourceDocumentId,...(kind==="INVOICE"?[p.sourceDocumentId,t.tenant,p.sourceDocumentId,p.sourceDocumentId,t.childId]:[]),...gate.args,...lease.args];
 const exists="EXISTS (SELECT 1 FROM accounting_document_relations WHERE main_company_slug=? AND ((document_id=? AND related_document_id=?) OR (document_id=? AND related_document_id=?)) AND relation_type "+(kind==="INVOICE"?"IN ('INVOICE_OF','DISPATCH_OF','DESPATCH_OF')":"IN ('DISPATCH_OF','DESPATCH_OF')")+")";
 const rel=[t.tenant,t.childId,p.sourceDocumentId,p.sourceDocumentId,t.childId];
 await db.prepare("INSERT INTO accounting_document_relations(id,main_company_slug,document_id,related_document_id,relation_type,created_at) SELECT ?,?,?,?,?,?"+predicate+" AND NOT "+exists).bind(crypto.randomUUID(),t.tenant,t.childId,p.sourceDocumentId,relation,new Date(now).toISOString(),...args,...rel).run();
 const readback=await db.prepare("SELECT 1 ok"+predicate+" AND "+exists).bind(...args,...rel).first<{ok:number}>();
 if(!readback?.ok)throw Error("LIVE_SOURCE_RELATION_REVIEW_REQUIRED");
 return true as const;
}
