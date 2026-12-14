import {selectOriginalEBelgeFiles} from "./eBelgeOriginalFiles.js";
import {verifiedBrowserDetail,verifiedOriginalBytes} from "./companyDocumentBrowserAdapter.js";
import {printOriginalPdf} from "./companyDocumentPrint.js";

// Only canonical original bytes. No output-status, accounting or provider mutation.
export async function printVerifiedDocumentRow({row,tenant,isCurrent,readDetail,readFile}){
 if(!row?.id||!tenant||!isCurrent())return false;
 const family=/IRSALIYE|İRSALİYE|DISPATCH|DESPATCH/i.test(row.document_type)?"DISPATCH":"INVOICE";
 const scope={tenant,direction:row.direction,family};
 const detail=verifiedBrowserDetail(await readDetail(row.id,tenant),scope,row.id);
 if(!isCurrent())return false;
 const {pdf}=selectOriginalEBelgeFiles(detail.files,detail);
 if(!pdf)throw Error("Doğrulanmış orijinal PDF bulunamadı. Kontrol çıktısı yazdırılmadı.");
 const blob=await verifiedOriginalBytes(detail,scope,row.id,pdf.id,readFile);
 if(!isCurrent())return false;
 return printOriginalPdf(blob,isCurrent);
}
