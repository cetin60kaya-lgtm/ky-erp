// Pricing worklist operates only on cached mail. No Graph, credential, or mail mutation.
const DAY=86400000,OFFSET=3*3600000;
const date=(s:unknown):number=>{
  if(typeof s!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(s))throw Error("PRICING_MAIL_DATE_INVALID");
  const n=Date.parse(s+"T00:00:00Z");
  if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,10)!==s)throw Error("PRICING_MAIL_DATE_INVALID");
  return n;
};
export function pricingMailWindow(now:number,from?:string,to?:string){
  if(!Number.isFinite(now))throw Error("PRICING_MAIL_DATE_INVALID");
  const today=Math.floor((now+OFFSET)/DAY)*DAY;
  let start=today,end=today;
  if(from!==undefined||to!==undefined){
    if(!from||!to)throw Error("PRICING_MAIL_DATE_INVALID");
    start=date(from);end=date(to);
    if(start>end||end>today||end-start>30*DAY)throw Error("PRICING_MAIL_DATE_INVALID");
  }else{
    let remaining=3;
    while(remaining>0){
      const weekday=new Date(start).getUTCDay();
      if(weekday!==0&&weekday!==6)remaining--;
      if(remaining)start-=DAY;
    }
  }
  return {from:new Date(start).toISOString().slice(0,10),to:new Date(end).toISOString().slice(0,10),start:new Date(start-OFFSET).toISOString(),end:new Date(Math.min(end+DAY-OFFSET,now+1)).toISOString()};
}
export function pricingMailFolderAllowed(type:unknown,name:unknown){
  const t=String(type??"").trim().toUpperCase(),n=String(name??"").trim().toLocaleLowerCase("tr-TR");
  return t==="INBOX"||t==="SENT"||(t==="CUSTOM"&&n==="fiyat verilmeyenler");
}
export function pricingMailCursor(at:unknown,id:unknown){
  if(at===undefined&&id===undefined)return null;
  if(typeof at!=="string"||typeof id!=="string"||!id||id.length>200||!Number.isFinite(Date.parse(at))||new Date(Date.parse(at)).toISOString()!==at)throw Error("PRICING_MAIL_CURSOR_INVALID");
  return {at,id};
}
export function pricingMailReviewKind(rows:number,attachments:boolean,subject:string,body:string,issues:readonly string[]){
  if(rows>0)return "TABLE_CANDIDATE";
  if(attachments)return "ATTACHMENT_REVIEW";
  if(/fiyat|turlama|tur\s*[123]|atama|repeat|repete|price|quotation|teklif/i.test(subject+" "+body)||issues.some(x=>x!=="HTML_TABLE_NOT_FOUND"&&x!=="HTML_TABLE_SOURCE_MISSING"&&x!=="MAIL_SEGMENT_UNVERIFIED"))return "TEXT_REVIEW";
  return "NO_SIGNAL_REVIEW";
}
