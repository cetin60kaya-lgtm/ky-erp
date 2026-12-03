/** Only normalized machine codes, never provider raw messages, URLs or document data. */
export function officeArchiveFailureCode(error:unknown,stage:string){
 const e=error as {code?:unknown;message?:unknown}|null;
 const allowed=/^(?:PROVIDER|SOAP|WSDL|PAGING|XML|UBL|DATE|COMPANY|DOCUMENT|NETWORK|SIZE|SOURCE|IDENTITY|RESPONSE|ARCHIVE|FILE|PDF|GOOGLE|DRIVE|CLOUD|ACCOUNT|MAIL)_[A-Z0-9_]{1,60}$/;
 for(const raw of [e?.code,typeof error==="string"?error:e?.message])if(typeof raw==="string"&&allowed.test(raw))return raw;
 return stage==="XML_ARCHIVE_INDEX"?"ARCHIVE_XML_STORAGE_UNCLASSIFIED":stage==="PDF_ARCHIVE_INDEX"?"ARCHIVE_PDF_STORAGE_UNCLASSIFIED":/^PDF_[A-Z0-9_]{1,48}$/.test(stage)?stage+"_FAILED":"DOCUMENT_REVIEW_REQUIRED";
}
