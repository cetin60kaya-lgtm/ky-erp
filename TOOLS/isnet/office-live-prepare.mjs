// Run the existing isolated, pinned GIB validator on a private temp XML.
// Never shell interpolation, raw XML/log disclosure or a network send.
import {createHash} from "node:crypto";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {queryLiveSendEvidence} from "./office-live-evidence.mjs";
const run=promisify(execFile),sha=x=>createHash("sha256").update(x).digest("hex");
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const UBL="cb583941b8a8a239c59902c6bc455c0f75d48f2bb81d7d3fbe1ae827f981f7db",GIB="e0fd9136cadbb79bd29f286c7ff80c6f2202ce1a0354338d0bf0739dd88dc29e";
export async function validateUnsignedOfficeXml(xml,expectedHash,mode="efatura"){
 if(!["efatura","earchive"].includes(mode))throw Error("LIVE_VALIDATOR_MODE");
 if(process.platform!=="win32"||!process.env.LOCALAPPDATA)throw Error("LIVE_VALIDATOR_PLATFORM");
 if(typeof xml!=="string"||Buffer.byteLength(xml)>10000000||sha(xml)!==expectedHash)throw Error("LIVE_VALIDATOR_HASH");
 const base=join(process.env.LOCALAPPDATA,"KYERP","IsNetOffice","validator");
 let dir;
 try{
  dir=await mkdtemp(join(base,"prep-"));const path=join(dir,"input.xml");
  await writeFile(path,xml,{encoding:"utf8",flag:"wx",mode:0o600});
  const python=join(base,"venv","Scripts","python.exe"),script=fileURLToPath(new URL("./validate_gib_xml.py",import.meta.url));
  let result;
  try{result=await run(python,[script,path,"--ubl",join(base,"UBL-TR1.2.1_Paketi.zip"),"--gib",join(base,"e-FaturaPaketi.zip"),"--iso-compiler",join(base,"iso"),"--provider-unsigned","--mode",mode],{windowsHide:true,shell:false,timeout:45000,maxBuffer:1000000})}
  catch(e){if(e.killed||typeof e.stdout!=="string")throw Error("LIVE_VALIDATOR_UNAVAILABLE");result={stdout:e.stdout}}
  let v;try{v=JSON.parse(result.stdout)}catch{throw Error("LIVE_VALIDATOR_RESULT_INVALID")}
  if((mode==="earchive"&&v?.validationMode!==mode)||v?.contentSha256!==expectedHash||v.ublPackageSha256!==UBL||v.gibPackageSha256!==GIB||v.providerUnsignedInputVerified!==true||v.validationCopySchemaVerified!==true||v.validationCopySchematronVerified!==true||v.localValidationPassed!==true||v.schematronFailureCount!==0||!Number.isInteger(v.schematronRuleFirings)||v.schematronRuleFirings<1||!(/^[a-f0-9]{64}$/).test(v.validationCopySha256||"")||v.validationCopySha256===expectedHash)throw Error("LIVE_VALIDATOR_REVIEW_REQUIRED");
  return {...v,verifiedAt:new Date().toISOString()};
 }finally{if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{})}
}
export async function prepareOfficeDocument(task,scope,{validator=validateUnsignedOfficeXml,query=queryLiveSendEvidence,clock=Date.now}={}){
 const out={draftId:task?.draftId,preparationId:task?.preparationId,attemptId:task?.attemptId,fence:task?.fence,report:{ok:false}};
 try{
  if(!task||task.tenant!==scope.tenant||task.deviceId!==scope.deviceId||task.instanceId!==scope.instanceId||task.fence!==scope.fence||!UUID.test(task.preparationId||"")||!UUID.test(task.draftId||"")||!UUID.test(task.attemptId||"")||!UUID.test(task.fence||"")||!Number.isSafeInteger(task.expiresAt)||task.expiresAt<=clock()||typeof task.xml!=="string"||Buffer.byteLength(task.xml)>10000000||sha(task.xml)!==task.contentSha256||!/^\d{10,11}$/.test(task.senderTax||"")||!/^\d{10,11}$/.test(task.receiverTax||"")||task.senderTax===task.receiverTax||!["E_FATURA","E_IRSALIYE","E_ARSIV"].includes(task.kind))throw Error("LIVE_PREP_TASK_INVALID");
  const mode=task.kind==="E_ARSIV"?"earchive":"efatura";
  const validation=await validator(task.xml,task.contentSha256,mode);
  if(task.expiresAt<=clock()||(mode==="earchive"&&validation?.validationMode!==mode)||validation?.localValidationPassed!==true||validation?.contentSha256!==task.contentSha256)throw Error("LIVE_VALIDATOR_REVIEW_REQUIRED");
  const evidence=await query({kind:task.kind,senderTax:task.senderTax,receiverTax:task.receiverTax,preferredTag:task.preferredTag});
  if(task.expiresAt<=clock())throw Error("LIVE_PREP_TASK_EXPIRED");
  return {...out,report:{ok:true,evidence,validation}};
 }catch(e){return {...out,report:{ok:false,error:/^LIVE_[A-Z0-9_]{1,65}$/.test(String(e?.message||""))?e.message:"LIVE_PREPARATION_UNAVAILABLE"}}}
}
