import { parseSoapXml } from "./isnet-soap-read.ts";

// Keep the original root-level UBL notes separately from line or party notes.
// This is read-only metadata; never alters the official XML/PDF.
export function readCanonicalDocumentNotes(xml: string): string[] {
  try {
    type XmlNoteNode = {local:string;uri:string;text:string;children:XmlNoteNode[]};
    const root = parseSoapXml(xml) as unknown as XmlNoteNode;
    const ns = "urn:oasis:names:specification:ubl:schema:xsd:";
    if (!["Invoice", "DespatchAdvice"].includes(root.local) || root.uri !== ns + root.local + "-2") return [];
    return root.children.filter((node: {local:string;uri:string;children:unknown[]}) =>
      node.local === "Note" && node.uri === ns + "CommonBasicComponents-2" && node.children.length === 0)
      .map((node: {text:string}) => node.text.trim()).filter(Boolean);
  } catch {
    // Historical importer accepted some noncanonical XML. Do not invent notes
    // or make those historical imports fail solely because of note extraction.
    return [];
  }
}

type Row = Record<string, unknown>;
const field = (v:unknown) => typeof v === "string" ? v.trim() : "";
export function resolveDocumentResponsible(input: {
  companyId:string; modelIds:string[]; mappings:Row[]; contacts:Row[];
}) {
  const modelIds = [...new Set(input.modelIds.filter(Boolean))];
  if (!input.companyId || !modelIds.length) return null;
  const people:Row[]=[];
  for(const modelId of modelIds){
    const matches=input.mappings.filter(m=>m.active!==false && field(m.companyId)===input.companyId && field(m.modelId)===modelId);
    if(matches.length!==1) return null;
    const m=matches[0], id=field(m.responsibleContactId), department=field(m.departmentCode);
    if(!id||!department) return null;
    const found=input.contacts.filter(c=>c.isActive!==false && field(c.firmId)===input.companyId &&
      field(c.departmentCode)===department && field(c.id||c.fileName)===id);
    if(found.length!==1) return null;
    people.push(found[0]);
  }
  if(people.some(c=>field(c.id||c.fileName)!==field(people[0].id||people[0].fileName)))return null;
  const person=people[0], fullName=field(person.fullName)||[field(person.firstName),field(person.lastName)].filter(Boolean).join(" "),
    employeeNo=field(person.employeeNo), businessCenter=field(person.businessCenter);
  if(!fullName||!employeeNo||!businessCenter||[fullName,employeeNo,businessCenter].some(v=>/[\r\n;]/.test(v)))return null;
  return {fullName,employeeNo,businessCenter};
}

// Keep the already-issued outgoing dispatch's identity in a derived invoice.
// Conflicting recipient notes are never silently combined into one document.
export function mergeVerifiedDispatchNotes(sourceNotes:string[],currentNote:string) {
  const normalizeLabel=(v:string)=>v.toLocaleUpperCase("tr-TR").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/\s+/g," ").trim();
  const identity=new Map<string,string>(), lines:string[]=[], seen=new Set<string>();
  const fields=new Set(["TESLIM EDEN","SICIL NO","ISLETME MERKEZI"]);
  for(const note of [...sourceNotes,currentNote]){
    for(const raw of note.split(/\r?\n/)){
      const line=raw.trim();if(!line)continue;
      const m=line.match(/^([^:]+):\s*(.*)$/),key=m?normalizeLabel(m[1]):"";
      if(m&&fields.has(key)){
        const value=m[2].trim();
        if(identity.has(key)&&identity.get(key)!==value)throw Error("İrsaliye ve fatura sorumlu notları uyuşmuyor; kaynak belgeyi kontrol edin.");
        if(identity.has(key))continue;
        identity.set(key,value);
      }
      if(!seen.has(line)){seen.add(line);lines.push(line);}
    }
  }
  const note=lines.join("\n");
  if(note.length>2000)throw Error("Kaynak irsaliye notları belge sınırını aşıyor; notlar kesilmedi.");
  return note;
}

// Only the three explicit identity labels may be changed. Unknown or ambiguous
// inline layouts are rejected instead of removing arbitrary commercial notes.
export function replaceDocumentResponsibleNote(note:string, person:{fullName:string;employeeNo:string;businessCenter:string}){
  const fields:Record<string,string>={"TESLIM EDEN":person.fullName,"SICIL NO":person.employeeNo,"ISLETME MERKEZI":person.businessCenter};
  const label=(s:string)=>s.toLocaleUpperCase("tr-TR").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/\s+/g," ").trim();
  const seen=new Set<string>(), lines=note.split(/\r?\n/);
  const output=lines.map(line=>{
    const match=line.match(/^\s*([^:]+):\s*(.*)$/);
    if(!match) return line;
    const key=label(match[1]);
    if(!Object.hasOwn(fields,key))return line;
    if(seen.has(key)||/\b(?:PO|SAS|Sicil|Teslim|İşletme|Isletme)\s*(?:No|Eden|Merkezi)?\s*:/iu.test(match[2]))throw Error("Belge kişi notu belirsiz; orijinal not korunmalıdır.");
    seen.add(key);
    return match[1].trim()+": "+fields[key];
  });
  for(const [key,caption] of [["TESLIM EDEN","Teslim Eden"],["SICIL NO","Sicil No"],["ISLETME MERKEZI","İşletme Merkezi"]]) if(!seen.has(key)) output.push(caption+": "+fields[key]);
  const value=output.filter((line,i)=>line!==""||i>0).join("\n").trim();
  if(value.length>2000)throw Error("Belge notu sınırı aşıldı; not kesilmedi.");
  return value;
}
