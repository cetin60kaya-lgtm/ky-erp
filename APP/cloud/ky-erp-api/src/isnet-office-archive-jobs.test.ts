import test from "node:test";import assert from "node:assert/strict";import {readFileSync} from "node:fs";
// Runtime validation is covered by the shared strict XML parser and live agent fixtures.
// This contract test avoids loading Worker cloud OAuth bindings in Node.
const s=readFileSync(new URL("./isnet-office-archive-jobs.ts",import.meta.url),"utf8"),r=readFileSync(new URL("./isnet-office-routes.ts",import.meta.url),"utf8"),f=readFileSync(new URL("./file-hub-cloud-oauth.ts",import.meta.url),"utf8");
test("archive requires completed manifest, unique write-enabled binding, no financial posting",()=>{assert.match(s,/completedOfficeReadManifest/);assert.match(s,/write_enabled/);assert.match(s,/DRIVE_INDEX_NOT_READY/);assert.match(s,/j\.claim=\{id:crypto\.randomUUID/);assert.doesNotMatch(s,/ingestIndexedFileHubEBelge/);assert.match(s,/archiveOnly:true,pendingIntake:0/);assert.match(s,/ARCHIVE_REQUERY_REQUIRED/);assert.match(s,/XML_ARCHIVE_INDEX/);assert.match(s,/PDF_ARCHIVE_INDEX/);assert.doesNotMatch(s,/ingestProviderEBelgeXml|FILES\.put|finalizeDocument|SendInvoice/);assert.match(r,/OFFICE_ARCHIVE_MAX_BYTES\+65536/);assert.match(f,/if\(await h\(actual\.buffer\)!==await h\(bytes\)\)/);});

test("one-click auto archive remains authorized, durable and checksum verified",()=>{assert.match(r,/accountingAccess\(user,"POST","\/api\/isnet\/office\/archive-job"\)/);assert.match(r,/await maybeQueueOfficeAutoArchive/);assert.match(s,/prior\?\.job\.queryId===candidate\.id/);assert.match(s,/candidate\.expired/);assert.match(f,/sha256Checksum/);assert.match(f,/providerSha!==expectedSha/);assert.match(f,/ARCHIVE_INDEX_WRITE_FAILED/);});

// Regression contract: an uncertain archive cannot be replaced by manual queue or a race.
test("uncertain archive is locked; existing ERP XML verification has no write path",()=>{
 assert.match(s,/previous\?\.job\.state==="REVIEW_REQUIRED"&&previous\.job\.error==="ARCHIVE_RESULT_UNCERTAIN"/);
 assert.match(s,/AND NOT \(json_extract\(data,\x27\$\.state\x27\)=\x27REVIEW_REQUIRED\x27 AND COALESCE\(json_extract\(data,\x27\$\.error\x27\),\x27\x27\)=\x27ARCHIVE_RESULT_UNCERTAIN\x27\)/);
 assert.match(s,/prior\?\{assetId:txt\(prior\.xml_file_asset_id\),providerFileId:existingXmlProviderId\}/);
 assert.match(f,/if\(!found&&existingOriginal\)throw Error\("ARCHIVE_EXISTING_XML_MISSING"\)/);
 assert.match(f,/if\(existingOriginal&&\(!found\|\|text\(found\.id\)!==existingOriginal\.providerFileId\)\)/);
 assert.match(f,/return existingOriginal\.assetId;\s*\}\s*indexStage="ARCHIVE_INDEX_WRITE_FAILED"/);
});

// Single-document recovery keeps the old cursor and lock until exact original evidence.
test("recovery is explicit, fenced, and never replays the batch",()=>{assert.match(r,/body\?\.action==="RECONCILE"/);assert.match(s,/j\.error!=="ARCHIVE_RESULT_UNCERTAIN"/);assert.match(s,/form\.get\("jobId"\)!==rec\.id/);assert.match(s,/PDF_ERP_LINK_PENDING/);assert.match(s,/verifiedOfficePdfRecovery\(sameXml,asset,after\.pdfAssetId,Number\(relation\?\.n\|\|0\)\)/);assert.match(s,/form\.get\("pdfState"\)!=="MISSING"/);assert.match(s,/j\.error="ARCHIVE_RECONCILED_MANUAL_RESUME"/);assert.match(s,/\["ARCHIVE_RESULT_UNCERTAIN","ARCHIVE_RECONCILED_MANUAL_RESUME"\]/);});

test("verified PDF attachment precedes readback and lock release",()=>{assert.match(s,/await linkVerifiedOfficePdf\(db,lease,/);assert.ok(s.indexOf("await linkVerifiedOfficePdf(db,lease,")<s.indexOf("const verified=verifiedOfficePdfRecovery"));assert.match(s,/rec\.pdfAssetId&&\(!p\|\|p\.file_asset_id!==rec\.pdfAssetId\)/);});

test("regenerated PDF recovery requires durable prior receipt, immutable binding and byte readback",()=>{assert.match(s,/priorVerifiedPdf:!!rec\.pdfAssetId&&rec\.pdfAssetId===p\?\.file_asset_id/);assert.match(s,/JSON\.stringify\(binding\)!==JSON\.stringify\(rec\.binding\)/);assert.match(s,/await recoveryDocument\(db,lease\.tenant,entry,binding\)/);assert.match(f,/existingOriginal&&options\?\.priorVerifiedPdf===true&&mimeType==="application\/pdf"/);assert.match(f,/await verifyPreservedOfficePdf\(/);assert.match(f,/readBoundedGoogleOriginal\(id,accessToken,Number\(found.size\)\)/);assert.match(s,/rec\.failureStage=detail\?\.stage/);});

test("recovery reports the actual stage rather than always XML",()=>{assert.match(s,/let stage="XML_ARCHIVE_INDEX"/);assert.match(s,/stage="PDF_ARCHIVE_INDEX"/);assert.match(s,/stage="PDF_ERP_LINK"/);assert.match(s,/officeArchiveFailureCode\(e,rec\.failureStage\)/);assert.doesNotMatch(s,/rec\.code=officeArchiveFailureCode\(e,"XML_ARCHIVE_INDEX"\)/);});

test("archive transport supports current Worker compatibility; no unsupported redirect mode",()=>{const a=f.slice(f.indexOf("// Only server-owned caller paths"));assert.doesNotMatch(a,/redirect:"error"/);assert.match(a,/redirect:"manual"/);assert.match(a,/readBoundedGoogleOriginal/);});

test("recovery browser queue is durable intent only; preflight remains before agent dispatch",()=>{const q=s.slice(s.indexOf("export async function queueOfficeArchiveRecovery"),s.indexOf("async function acceptOfficeArchiveRecovery"));assert.match(q,/queueRecoveryIntent<Job>/);assert.doesNotMatch(q,/bindingOf|officeReadCompanyTax|recoveryDocument|archiveVerifiedIsnetGoogleOriginal/);assert.match(r,/trace\("D1_INTENT"\)/);assert.match(r,/D1_COMMITTED/);});

test("bulk archive readiness uses scoped proof only through existing verified binding and preserves lock",()=>{assert.match(s,/if\(scopeGate\)await scopeGate\(/);assert.match(s,/else if\(!globalReady\|\|root==="MUHASEBE\/e-Belgeler"\)throw Error\("DRIVE_INDEX_NOT_READY"\)/);assert.match(s,/scopeQueueArgs\(tenant,proofId,binding/);assert.match(r,/body\?\.action==="VERIFY_SCOPE"/);assert.match(r,/requireIsnetDriveScope\(c,tenant,binding,ready\)/);assert.match(r,/requireIsnetDriveScope\(c,d\.tenant,binding,ready\)/);});
