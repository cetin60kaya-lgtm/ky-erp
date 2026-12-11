// Bounded, inert HTML extraction. Never interpret links, remote images or scripts.
// All extracted segments are UNVERIFIED; quoted history is not a current offer.
export type MailTable = {index:number;header:string[];rows:string[][]};
const maxHtml=350000,maxRows=150,maxColumns=48,maxTables=12,maxCell=2000;
const cleanCell=(raw:string)=>raw.replace(/<br\s*\/?\s*>/gi," ").replace(/<[^>]*>/g," ").replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(_,code:string)=>{
  const k=code.toLowerCase();if(k.startsWith("#")){const n=k.startsWith("#x")?parseInt(k.slice(2),16):parseInt(k.slice(1),10);return n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):" ";}
  return ({amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:" "} as Record<string,string>)[k]??" ";
}).replace(/\s+/g," ").trim();
export function extractPricingMailTables(input:unknown):{tables:MailTable[];issues:string[];segment:"UNVERIFIED"}{
  const fail=(issue:string)=>({tables:[],issues:[issue],segment:"UNVERIFIED" as const});
  if(typeof input!=="string"||!input.trim())return fail("HTML_TABLE_SOURCE_MISSING");
  if(input.length>maxHtml)return fail("HTML_TABLE_SOURCE_TOO_LARGE");
  // Remove comments and non-content blocks; reject malformed leftovers.
  const html=input.replace(/<!--[\s\S]*?-->/g,"").replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,"");
  if(/<!--|<(?:script|style)\b/i.test(html))return fail("HTML_NON_CONTENT_UNCLOSED");
  const issues=["MAIL_SEGMENT_UNVERIFIED"];
  if(/<blockquote\b|divRplyFwdMsg|gmail_quote|Original Message|Orijinal İleti|Özgün İleti/i.test(html))issues.push("QUOTED_HISTORY_POSSIBLE");
  const tables:MailTable[]=[];let table:string[][]|null=null,row:string[]|null=null,cell:{start:number;tag:string}|null=null,index=0;
  for(const m of html.matchAll(/<(\/?)\s*(table|tr|td|th)\b([^>]*)>/gi)){
    const close=m[1]==="/",tag=m[2].toLowerCase(),attrs=m[3];
    if(tag==="table"){
      if(!close){if(table!==null)return fail("HTML_NESTED_TABLE_REVIEW");if(++index>maxTables)return fail("HTML_TABLE_LIMIT");table=[];}
      else{if(!table||row||cell)return fail("HTML_TABLE_STRUCTURE_REVIEW");if(table.length>1)tables.push({index,header:table[0],rows:table.slice(1)});table=null;}
      continue;
    }
    if(!table)return fail("HTML_TABLE_STRUCTURE_REVIEW");
    if(tag==="tr"){
      if(!close){if(row||cell||table.length>=maxRows)return fail("HTML_ROW_STRUCTURE_OR_LIMIT");row=[];}
      else{if(!row||cell)return fail("HTML_ROW_STRUCTURE_OR_LIMIT");table.push(row);row=null;}
      continue;
    }
    if(!row)return fail("HTML_CELL_STRUCTURE_REVIEW");
    if(!close){
      if(cell||row.length>=maxColumns||/\b(?:colspan|rowspan)\s*=/i.test(attrs))return fail("HTML_CELL_MERGE_OR_LIMIT_REVIEW");
      cell={start:m.index!+m[0].length,tag};
    }else{
      if(!cell||cell.tag!==tag)return fail("HTML_CELL_STRUCTURE_REVIEW");
      const value=cleanCell(html.slice(cell.start,m.index));if(value.length>maxCell)return fail("HTML_CELL_TOO_LARGE");row.push(value);cell=null;
    }
  }
  if(table||row||cell)return fail("HTML_TABLE_UNCLOSED");
  if(!tables.length)issues.push("HTML_TABLE_NOT_FOUND");
  return {tables,issues,segment:"UNVERIFIED"};
}
