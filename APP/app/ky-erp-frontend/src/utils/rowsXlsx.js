// Native, dependency-free XLSX (OOXML ZIP, stored entries). Numeric values stay numeric;
// text including account/identity codes and formula-like strings stays literal.
const enc = new TextEncoder();
const xml = value => String(value ?? "").split("").filter(c=>{const n=c.charCodeAt(0);return n>=32||n===9||n===10||n===13;}).join("").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[c]));
const crcTable = Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crc32(bytes){let n=0xffffffff;for(const b of bytes)n=crcTable[(n^b)&255]^(n>>>8);return (n^0xffffffff)>>>0;}
function zipStore(files){
  const locals=[],central=[];let offset=0,centralSize=0;
  const u16=(a,o,n)=>new DataView(a.buffer).setUint16(o,n,true);
  const u32=(a,o,n)=>new DataView(a.buffer).setUint32(o,n,true);
  for(const [name,content] of Object.entries(files)){
    const key=enc.encode(name),bytes=enc.encode(content),crc=crc32(bytes);
    const l=new Uint8Array(30+key.length);u32(l,0,0x04034b50);u16(l,4,20);u16(l,12,33);u32(l,14,crc);u32(l,18,bytes.length);u32(l,22,bytes.length);u16(l,26,key.length);l.set(key,30);
    const c=new Uint8Array(46+key.length);u32(c,0,0x02014b50);u16(c,4,20);u16(c,6,20);u16(c,14,33);u32(c,16,crc);u32(c,20,bytes.length);u32(c,24,bytes.length);u16(c,28,key.length);u32(c,42,offset);c.set(key,46);
    locals.push(l,bytes);central.push(c);offset+=l.length+bytes.length;centralSize+=c.length;
  }
  const e=new Uint8Array(22);u32(e,0,0x06054b50);u16(e,8,central.length);u16(e,10,central.length);u32(e,12,centralSize);u32(e,16,offset);
  const result=new Uint8Array(offset+centralSize+22);let pos=0;for(const part of [...locals,...central,e]){result.set(part,pos);pos+=part.length;}return result;
}
export function buildRowsXlsx(rows,sheetTitle="İK"){
  if(!Array.isArray(rows)||!rows.length)throw Error("Excel için kayıt bulunamadı.");
  const headers=[...new Set(rows.flatMap(row=>Object.keys(row)))];
  if(!headers.length)throw Error("Excel sütunu bulunamadı.");
  const colName=i=>{let s="";for(i++;i>0;i=Math.floor((i-1)/26))s=String.fromCharCode(65+(i-1)%26)+s;return s;};
  const cell=(value,i,r)=>{const ref=colName(i)+r;return typeof value==="number"&&Number.isFinite(value)?'<c r="'+ref+'"><v>'+value+'</v></c>':'<c r="'+ref+'" t="inlineStr"><is><t xml:space="preserve">'+xml(value)+'</t></is></c>';};
  const cells=(values,r)=>'<row r="'+r+'">'+values.map((v,i)=>cell(v,i,r)).join("")+'</row>';
  const ns="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const title=xml(String(sheetTitle).replace(/[\\/?*[\]:]/g," ").slice(0,31)||"İK");
  const rel="http://schemas.openxmlformats.org/package/2006/relationships";
  const od="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  return zipStore({
    "[Content_Types].xml":'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    "_rels/.rels":'<Relationships xmlns="'+rel+'"><Relationship Id="rId1" Type="'+od+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml":'<workbook xmlns="'+ns+'" xmlns:r="'+od+'"><sheets><sheet name="'+title+'" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":'<Relationships xmlns="'+rel+'"><Relationship Id="rId1" Type="'+od+'/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml":'<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>'+cells(headers,1)+rows.map((row,i)=>cells(headers.map(h=>row[h]),i+2)).join("")+'</sheetData><autoFilter ref="A1:'+colName(headers.length-1)+(rows.length+1)+'"/></worksheet>'
  });
}
