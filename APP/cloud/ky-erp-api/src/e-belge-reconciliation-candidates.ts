// Bound D1 subrequests; only same-tenant/direction and plausible legal party.
// All candidate lines are loaded in groups below the SQLite bind limit.
type Row=Record<string,any>;
type DB=Cloudflare.Env["DB"];
const tax=(v:unknown)=>String(v??"").replace(/\D/g,"");
export async function readReconciliationCandidates(db:DB,slug:string,invoice:Row,start:string,end:string){
 const company=String(invoice.party_company_id??"").trim(),vkn=tax(invoice.party_tax_no);
 if(!company&&!/^\d{10,11}$/.test(vkn))return [];
 const candidates=(await db.prepare(`SELECT * FROM accounting_documents WHERE main_company_slug=? AND direction=? AND document_type LIKE '%IRSALIYE%' AND deleted_at IS NULL AND COALESCE(issue_date,created_at)>=? AND COALESCE(issue_date,created_at)<=?
 AND ((?<>'' AND party_company_id=?) OR (?<>'' AND REPLACE(REPLACE(REPLACE(COALESCE(party_tax_no,''),' ',''),'-',''),'.','')=?))
 ORDER BY COALESCE(issue_date,created_at) DESC,id LIMIT 501`).bind(slug,invoice.direction,start,end,company,company,vkn,vkn).all<Row>()).results;
 // Never silently match on a truncated candidate set.
 if(candidates.length>500)throw Object.assign(Error("İrsaliye aday sınırı aşıldı; kapsamı daraltıp belgeyi kontrol edin."),{code:"DISPATCH_CANDIDATE_LIMIT"});
 const byId=new Map(candidates.map(doc=>[String(doc.id),{doc,lines:[] as Row[]}]));
 for(let i=0;i<candidates.length;i+=80){
  const ids=candidates.slice(i,i+80).map(doc=>String(doc.id));
  const lines=(await db.prepare("SELECT * FROM accounting_document_lines WHERE main_company_slug=? AND document_id IN ("+ids.map(()=>"?").join(",")+") ORDER BY document_id,line_no").bind(slug,...ids).all<Row>()).results;
  for(const line of lines)byId.get(String(line.document_id))?.lines.push(line);
 }
 return Array.from(byId.values());
}
