// Existing firm-scoped office automation start date is the common document period.
type DB=Cloudflare.Env["DB"];
export function validIssueDay(v:unknown):v is string{
 return typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+"T00:00:00Z"))&&new Date(v+"T00:00:00Z").toISOString().slice(0,10)===v;
}
export async function documentStart(db:DB,tenant:string):Promise<string>{
 const row=await db.prepare("SELECT data FROM json_store WHERE id=? AND scope='ISNET_OFFICE_AUTOMATION_V1' AND main_company_slug=?").bind("ISNET_OFFICE_AUTOMATION_V1:"+tenant,tenant).first<{data:string}>();
 if(!row)return "";
 const v=JSON.parse(row.data);if(v.startDate===undefined)return "";
 if(!validIssueDay(v.startDate))throw Error("DOCUMENT_START_INVALID");return v.startDate;
}
export function documentDateScope(v:unknown){const s=String(v??"ACTIVE");return ["ACTIVE","ARCHIVE","HISTORY","REVIEW"].includes(s)?s:null}
export function documentDateSql(column:string,start:string,scope:string="ACTIVE"){
 if(!/^(?:d\.)?issue_date$/.test(column)||start&&!validIssueDay(start))throw Error("DOCUMENT_START_INVALID");
 const valid="(COALESCE(length("+column+")=10 AND date("+column+",'+0 days')="+column+",0)=1)";
 if(scope==="REVIEW")return "NOT "+valid;
 if(scope==="ARCHIVE")return valid;
 if(scope==="HISTORY")return start?valid+" AND "+column+"<'"+start+"'":"0=1";
 return start?valid+" AND "+column+">='"+start+"'":"1=1";
}
export function enforceIntakeDay(start:string,day:unknown,verified:boolean=true){
 if(!start)return;
 if(!verified||!validIssueDay(day))throw Object.assign(Error("Belge tarihi doğrulanamadı; inceleme gerekli."),{code:"DOCUMENT_DATE_REVIEW"});
 if(day<start)throw Object.assign(Error("Belge firma başlangıç tarihinden önce; otomatik kayıt yapılmadı."),{code:"DOCUMENT_BEFORE_START"});
}

// A firm's existing IsNet start-date record establishes the provider-authoritative
// period. Drive is archive-only for that firm, not a second financial intake.
// Invalid existing settings fail closed; no date inferred from file timestamps.
// Firms without a configured start retain their existing intake policy.
export function driveArchiveAssetSql(){
 return "EXISTS(SELECT 1 FROM json_store cfg WHERE cfg.id='ISNET_OFFICE_AUTOMATION_V1:'||a.main_company_slug AND cfg.scope='ISNET_OFFICE_AUTOMATION_V1' AND cfg.main_company_slug=a.main_company_slug AND (NOT json_valid(cfg.data) OR json_extract(CASE WHEN json_valid(cfg.data) THEN cfg.data ELSE '{}' END,'$.startDate') IS NOT NULL)) AND EXISTS(SELECT 1 FROM file_hub_locations dl JOIN file_hub_connections dc ON dc.id=dl.storage_connection_id AND dc.main_company_slug=dl.main_company_slug WHERE dl.file_asset_id=a.id AND dl.main_company_slug=a.main_company_slug AND dc.provider_type='GOOGLE_DRIVE')";
}
export async function isDriveArchiveAsset(db:DB,tenant:string,assetId:string){
 const row=await db.prepare("SELECT 1 ok FROM file_hub_assets a WHERE a.id=? AND a.main_company_slug=? AND ("+driveArchiveAssetSql()+")").bind(assetId,tenant).first<{ok:number}>();
 return row?.ok===1;
}
