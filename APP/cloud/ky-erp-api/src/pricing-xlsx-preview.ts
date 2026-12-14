// Bounded, inert XLSX staging. Never execute workbook formulas or follow relationships.
import * as XLSX from "xlsx";
import {stagePricingTable} from "./pricing-table-intake.ts";
export const PRICING_XLSX_LIMIT=2*1024*1024;
const expandedLimit=12*1024*1024;
const fail=()=>{throw Error("PRICING_XLSX_PACKAGE_REVIEW");};
export async function checkPricingXlsxPackage(bytes:Uint8Array){
 if(bytes.length<22||bytes.length>PRICING_XLSX_LIMIT)fail();
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),u16=(p:number)=>v.getUint16(p,true),u32=(p:number)=>v.getUint32(p,true);
 let e=-1;
 for(let p=bytes.length-22;p>=Math.max(0,bytes.length-65557);p--)if(u32(p)===0x06054b50&&p+22+u16(p+20)===bytes.length){e=p;break;}
 if(e<0||u16(e+4)!==0||u16(e+6)!==0||u16(e+8)!==u16(e+10))fail();
 const count=u16(e+10),start=u32(e+16),size=u32(e+12);
 if(count<1||count>200||start+size!==e)fail();
 let p=start,total=0;
 const names=new Set<string>(),ranges:[number,number][]=[];
 const decoder=new TextDecoder("utf-8",{fatal:true});
 for(let i=0;i<count;i++){
  if(p+46>e||u32(p)!==0x02014b50)fail();
  const flags=u16(p+8),method=u16(p+10),compressed=u32(p+20),expanded=u32(p+24),n=u16(p+28),extra=u16(p+30),comment=u16(p+32),offset=u32(p+42);
  if(p+46+n+extra+comment>e||!n||flags&1||![0,8].includes(method)||u16(p+34)!==0||expanded>expandedLimit||offset+30>start)fail();
  const name=decoder.decode(bytes.subarray(p+46,p+46+n)),lower=name.toLowerCase();
  if(!/^[A-Za-z0-9_./\[\]-]+$/.test(name)||name.startsWith("/")||name.split("/").includes("..")||names.has(lower)||/vba|externallinks|embeddings|activex|macrosheets|connections\.xml/i.test(name))fail();
  names.add(lower);total+=expanded;if(total>expandedLimit)fail();
  if(u32(offset)!==0x04034b50||u16(offset+6)!==flags||u16(offset+8)!==method)fail();
  const localName=u16(offset+26),localExtra=u16(offset+28),data=offset+30+localName+localExtra;
  if(data+compressed>start||decoder.decode(bytes.subarray(offset+30,offset+30+localName))!==name)fail();
  if(!(flags&8)&&(u32(offset+18)!==compressed||u32(offset+22)!==expanded))fail();
  if(ranges.some(([a,b])=>offset<b&&data+compressed>a))fail();
  ranges.push([offset,data+compressed]);
  const chunk=bytes.subarray(data,data+compressed);
  let content:Uint8Array;
  if(method===0){if(compressed!==expanded)fail();content=chunk;}
  else{
   const reader=new Blob([chunk.slice().buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
   const parts:Uint8Array[]=[];let length=0;
   try{while(true){const part=await reader.read();if(part.done)break;length+=part.value.length;if(length>expanded||length>expandedLimit){await reader.cancel();fail();}parts.push(part.value);}}finally{reader.releaseLock();}
   if(length!==expanded)fail();content=new Uint8Array(length);let pos=0;for(const x of parts){content.set(x,pos);pos+=x.length;}
  }
  if(lower.endsWith(".rels")&&/TargetMode\s*=\s*["']External["']/i.test(decoder.decode(content)))fail();
  if(lower.endsWith(".xml")&&/<!DOCTYPE|<!ENTITY/i.test(decoder.decode(content)))fail();
  p+=46+n+extra+comment;
 }
 if(p!==e||!names.has("[content_types].xml")||!names.has("xl/workbook.xml"))fail();
}
export async function previewPricingXlsx(bytes:Uint8Array){
 await checkPricingXlsxPackage(bytes);
 const wb=XLSX.read(bytes,{type:"array",cellFormula:true,cellDates:false,cellText:false,bookVBA:true});
 if(wb.vbaraw||wb.SheetNames.length>10)fail();
 const tables=[],issues:string[]=[];
 for(let i=0;i<wb.SheetNames.length;i++){
  const name=wb.SheetNames[i],ws=wb.Sheets[name],ref=ws?.["!ref"];
  if(wb.Workbook?.Sheets?.[i]?.Hidden){issues.push("HIDDEN_SHEET:"+name);continue;}
  if(!ref)continue;
  const range=XLSX.utils.decode_range(ref),height=range.e.r-range.s.r+1,width=range.e.c-range.s.c+1;
  if(height>501||width>50||height*width>15000||range.s.r>10||range.s.c>10||ws["!merges"]?.length){issues.push("SHEET_LAYOUT_REVIEW:"+name);continue;}
  const rows:string[][]=[];let unsafe=false;
  for(let r=range.s.r;r<=range.e.r;r++){
   const values:string[]=[];
   for(let c=range.s.c;c<=range.e.c;c++){
    const cell=ws[XLSX.utils.encode_cell({r,c})];
    if(cell&&(cell.f||cell.F||cell.l||cell.t==="e"||cell.t==="d"))unsafe=true;
    const value=cell?.v;
    if(typeof value==="number"){
      if(!Number.isFinite(value)||Math.abs(value)>1e15||String(value).includes("e"))unsafe=true;
      values.push(String(value).replace(".",","));
    }else if(value==null)values.push("");
    else if(typeof value==="string"&&value.length<=1000)values.push(value);
    else {unsafe=true;values.push("");}
   }
   rows.push(values);
  }
  if(unsafe){issues.push("SHEET_FORMULA_OR_VALUE_REVIEW:"+name);continue;}
  let found=false;
  for(let h=0;h<Math.min(rows.length,10);h++){
   const staged=stagePricingTable(rows[h],rows.slice(h+1),"UNKNOWN");
   if(staged.issues.some(x=>x==="TABLE_HEADER_UNRECOGNIZED"||x==="TABLE_MODEL_COLUMN_AMBIGUOUS"))continue;
   tables.push({sheet:name,headerRow:range.s.r+h+1,header:rows[h],...staged,authoritative:false as const});found=true;break;
  }
  if(!found)issues.push("SHEET_HEADER_REVIEW:"+name);
 }
 return {tables,issues,authoritative:false as const};
}

export function selectPricingXlsxCell(preview:Awaited<ReturnType<typeof previewPricingXlsx>>,sheet:string,row:number,column:number){
 if(!sheet||sheet.length>31||!Number.isSafeInteger(row)||!Number.isSafeInteger(column)||row<1||column<0)throw Error("PRICING_XLSX_CELL_REVIEW");
 const table=preview.tables.find(t=>t.sheet===sheet),r=table?.rows.find(x=>x.sourceRow===row),cell=r?.cells.find(x=>x.column===column);
 if(!table||!r||!r.variant||!r.quantity||!cell||cell.operation==="UNSPECIFIED")throw Error("PRICING_XLSX_CELL_REVIEW");
 return {sheet,row,column,actualRow:table.headerRow+row,model:r.model,plm:r.plm,variant:r.variant,quantity:r.quantity,detail:r.detail,technique:r.technique,cell,authoritative:false as const};
}
