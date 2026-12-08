import {createHash} from "node:crypto";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
const run=promisify(execFile);
export async function appendVerifiedPdfQr(form){
 if(process.platform!=="win32"||!process.env.LOCALAPPDATA||form.get("result")!=="OK")return;
 const pdf=form.get("pdf");if(!(pdf instanceof Blob)||pdf.size<20||pdf.size>8*1024*1024)return;
 const base=join(process.env.LOCALAPPDATA,"KYERP","IsNetOffice","validator");
 let dir;
 try{
  dir=await mkdtemp(join(base,"qr-"));const path=join(dir,"original.pdf"),bytes=Buffer.from(await pdf.arrayBuffer());
  const sha=createHash("sha256").update(bytes).digest("hex");
  await writeFile(path,bytes,{flag:"wx",mode:0o600});
  const {stdout}=await run(join(base,"venv","Scripts","python.exe"),[fileURLToPath(new URL("./verify_provider_pdf_qr.py",import.meta.url)),path],{windowsHide:true,shell:false,timeout:25000,maxBuffer:40000});
  const r=JSON.parse(stdout);
  if(r.ok===true&&r.pdfSha256===sha&&typeof r.qrText==="string"&&r.qrText.length<=8192){
   form.set("qrText",r.qrText);form.set("qrPdfSha256",sha);
  }
 }catch{/* PDF/QR remains unverified, never guess or log content. */}
 finally{if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{})}
}
