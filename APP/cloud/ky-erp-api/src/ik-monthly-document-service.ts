import type { Context } from "hono";
import { readIkPersonnelBinding } from "./ik-monthly-file-hub.ts";
import { IK_ARCHIVE_PREFIX, encodeIkArchiveLocator, decodeIkArchiveLocator, ikArchiveSha256 } from "./ik-private-archive-core.ts";
type AppEnv={Bindings:Cloudflare.Env;Variables:{requestId:string}};
type Ctx=Context<AppEnv>;
type Row=Record<string,unknown>;
type Provider=Pick<typeof import("./file-hub-cloud-oauth.ts"),"verifyIkPrivateGoogleFolder"|"archiveIkPrivateDocument"|"readIkPrivateDocument">;
type Dependencies={
 companyIdOf:(c:Ctx,body?:Row)=>string;
 hrDateOnly:(value:unknown)=>string;
 hrTodayIstanbul:()=>string;
 employeeBelongsToCompany:(c:Ctx,id:string,company:string)=>Promise<boolean>;
 first:(c:Ctx,sql:string,values?:unknown[])=>Promise<Row|null>;
 ikAuditStatement:(c:Ctx,input:Row)=>D1PreparedStatement;
 readBinding?:typeof readIkPersonnelBinding;
 provider?:()=>Promise<Provider>;
};
const text=(value:unknown)=>value==null?"":String(value).trim();
const okData=(c:Ctx,data:unknown,status:200|201=200)=>c.json({ok:true,success:true,data},status);
const error=(c:Ctx,status:400|404|409|413|500,code:string,message:string)=>c.json({ok:false,success:false,error:{code,message}},status);
function safeIkDocumentName(value: unknown) {
  return text(value).replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "evrak.bin";
}
function privateDocumentStorageKey(companyId:string,employeeId:string,date:string,id:string,fileName:string){
  return `ik/documents/${companyId}/${employeeId}/${date.slice(0,7)}/${id}-${safeIkDocumentName(fileName)}`;
}

export function createIkMonthlyDocumentService(deps:Dependencies){
 const {companyIdOf,hrDateOnly,hrTodayIstanbul,employeeBelongsToCompany,first,ikAuditStatement}=deps;
 const readBinding=deps.readBinding||readIkPersonnelBinding;
 const provider=deps.provider||(()=>import("./file-hub-cloud-oauth.ts"));
function mapPrivateDocument(row:Row){
  const isFileHub=text(row.file_path).startsWith(IK_ARCHIVE_PREFIX);
  return {id:text(row.id),employeeId:text(row.employee_id),documentType:text(row.document_type),fileName:text(row.file_name),date:hrDateOnly(row.date),status:text(row.status),note:text(row.note),storageType:isFileHub?"FILE_HUB_PRIVATE":"R2_PRIVATE",storagePath:isFileHub?"Özel File Hub":"Özel ERP arşivi"};
}
async function verifyAdvancedDocumentStorage(c:Context<AppEnv>){
  const companyId=companyIdOf(c);
  try{const {verifyIkPrivateGoogleFolder}=await provider();return okData(c,await verifyIkPrivateGoogleFolder(c,companyId))}
  catch{return error(c,409,"IK_ARCHIVE_FOLDER_UNVERIFIED","Özel File Hub klasörü doğrulanamadı. Atama, bulut oturumu ve klasör erişimini kontrol edin. Dosya yazılmadı.")}
}
async function uploadAdvancedDocument(c: Context<AppEnv>) {
  const form = await c.req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return error(c, 400, "FILE_REQUIRED", "Yüklenecek evrak seçilmelidir.");
  if (file.size <= 0) return error(c, 400, "FILE_EMPTY", "Seçilen evrak boş.");
  if (file.size > 25 * 1024 * 1024) return error(c, 413, "FILE_TOO_LARGE", "İK evrakı en fazla 25 MB olabilir.");
  const body: Row = {};
  for (const [key, value] of form.entries()) if (!(value instanceof File)) body[key] = value;
  const companyId = companyIdOf(c, body);
  const employeeId = text(body.employeeId);
  if (!(await employeeBelongsToCompany(c, employeeId, companyId))) return error(c,400,"INVALID_EMPLOYEE","Evrak için geçerli personel seçilmelidir.");
  const binding=await readBinding(c.env.DB,companyId);
  if(binding.state!=="BINDING_MISSING"&&binding.state!=="CONFIGURED_UNVERIFIED")return error(c,409,"IK_ARCHIVE_BINDING_INVALID","Özel File Hub ataması eksik veya desteklenmiyor. Yanlış depolamaya kayıt yapılmadı.");
  const id = crypto.randomUUID();
  const documentDate = hrDateOnly(body.date) || hrTodayIstanbul();
  const fileName = text(file.name) || "evrak.bin";
  const storageKey = privateDocumentStorageKey(companyId,employeeId,documentDate,id,fileName);
  const documentType=text(body.documentType || "Personel evrağı");
  const status=text(body.status || "KAYITLI");
  let path=storageKey,storageType="R2_PRIVATE";
  // Preserve a private recovery original: provider/key outages must not destroy HR records.
  const originalBytes=await file.arrayBuffer();
  const originalSha256=await ikArchiveSha256(originalBytes);
  await c.env.FILES.put(storageKey, originalBytes, {
    httpMetadata: { contentType: file.type || "application/octet-stream" },
    customMetadata: { originalName: fileName.slice(0,512), employeeId, companyId, documentType:documentType.slice(0,128), sha256:originalSha256 },
  });
  try {
    if(binding.state==="CONFIGURED_UNVERIFIED"){
      try{
        const {archiveIkPrivateDocument}=await provider();
        const locator=await archiveIkPrivateDocument(c,companyId,employeeId,id,originalBytes);
        path=encodeIkArchiveLocator(locator);storageType="FILE_HUB_PRIVATE";
      }catch{
        await c.env.FILES.delete(storageKey).catch(()=>undefined);
        return error(c,409,"IK_ARCHIVE_WRITE_UNVERIFIED","File Hub yükleme ve okuma doğrulanamadı. Evrak kaydı oluşturulmadı. Sağlayıcıda belirsiz şifreli dosya kalmış olabilir; otomatik tekrar yapılmadı.");
      }
    }
    await c.env.DB.batch([
      c.env.DB.prepare(`INSERT INTO hr_employee_documents
      (id,employee_id,document_type,file_name,file_path,date,status)
      VALUES (?,?,?,?,?,?,?)`).bind(id,employeeId,documentType,fileName,path,documentDate,status),
      ikAuditStatement(c,{mainCompanyId:companyId,period:documentDate.slice(0,7),employeeId,entityType:"EVRAK",action:"UPLOAD",summary:"İK evrakı kaydedildi.",details:{id,documentType,storageType,note:text(body.note),size:file.size,providerVerified:storageType==="FILE_HUB_PRIVATE"}}),
    ]);
  } catch {
    // A network failure after D1 commits is ambiguous. Retain the recovery
    // original, and only confirm when the exact same document is read back.
    const saved=await first(c,"SELECT d.id,d.file_path FROM hr_employee_documents d JOIN hr_monthly_employees e ON e.id=d.employee_id WHERE d.id=? AND d.employee_id=? AND e.main_company_id=?",[id,employeeId,companyId]).catch(()=>null);
    if(!saved||text(saved.file_path)!==path)return error(c,409,"IK_DOCUMENT_COMMIT_UNCERTAIN","Evrak kayıt sonucu doğrulanamadı. Özel ERP kurtarma kopyası korundu; tekrar yüklemeden önce kayıt listesini kontrol edin.");
  }
  return okData(c,{id,employeeId,documentType,fileName,storageType,date:documentDate,status},201);
}

async function downloadAdvancedDocument(c: Context<AppEnv>) {
  const companyId = companyIdOf(c);
  const documentId = text(c.req.param("documentId"));
  const row = await first(c, `SELECT d.id,d.employee_id,d.file_name,d.file_path,d.document_type,d.date
      FROM hr_employee_documents d
      JOIN hr_monthly_employees e ON e.id=d.employee_id
      WHERE d.id=? AND e.main_company_id=? LIMIT 1`, [documentId, companyId]);
  if (!row) return error(c,404,"DOCUMENT_NOT_FOUND","Evrak bulunamadı.");
  const storageKey=text(row.file_path);
  if(!storageKey)return error(c,404,"DOCUMENT_FILE_MISSING","Evrak dosya bağlantısı bulunamadı.");
  const headers=new Headers({"Cache-Control":"private, no-store","Content-Disposition":`attachment; filename*=UTF-8''${encodeURIComponent(text(row.file_name)||"evrak")}`,"X-Content-Type-Options":"nosniff","Content-Type":"application/octet-stream"});
  const employeeId=text(row.employee_id);
  const fileHub=storageKey.startsWith(IK_ARCHIVE_PREFIX);
  if(fileHub&&c.req.query("source")!=="recovery"){
    try{
      const {readIkPrivateDocument}=await provider();
      const bytes=await readIkPrivateDocument(c,companyId,employeeId,documentId,decodeIkArchiveLocator(storageKey));
      return new Response(bytes,{status:200,headers});
    }catch{return error(c,409,"IK_ARCHIVE_READ_UNVERIFIED","File Hub orijinali doğrulanamadı. Özel ERP yedeğini ayrı indirme işlemiyle kullanabilirsiniz.")}
  }
  const key=fileHub?privateDocumentStorageKey(companyId,employeeId,hrDateOnly(row.date),documentId,text(row.file_name)):storageKey;
  // Never use a document row as an arbitrary R2 object reader.
  if(!key.startsWith(`ik/documents/${companyId}/${employeeId}/`)||key.split("/").some(part=>part===".."||part==="."))return error(c,404,"DOCUMENT_FILE_MISSING","Evrak depolama kapsamı doğrulanamadı.");
  const object=await c.env.FILES.get(key);
  if(!object?.body)return error(c,404,"DOCUMENT_OBJECT_MISSING","Özel ERP evrak dosyası bulunamadı.");
  const expectedHash=text(object.customMetadata?.sha256);
  if(expectedHash){
    const original=await object.arrayBuffer();
    if(await ikArchiveSha256(original)!==expectedHash)return error(c,409,"IK_RECOVERY_HASH_MISMATCH","Özel ERP kopyasının bütünlüğü doğrulanamadı.");
    return new Response(original,{status:200,headers});
  }
  // Historical R2 objects did not carry a hash. Keep their original download path.
  return new Response(object.body,{status:200,headers});
}
return {mapPrivateDocument,verifyAdvancedDocumentStorage,uploadAdvancedDocument,downloadAdvancedDocument};
}
