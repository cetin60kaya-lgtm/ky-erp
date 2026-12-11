// Read-only document level classification; never grants write or changes company card.
export type RoleDocument={tenant:string;id:string;partyId:string;tax:string;direction:'INCOMING'|'OUTGOING';kind:'DISPATCH'|'INVOICE';official:boolean;xmlVerified:boolean;valid:boolean};
export type RoleEdge={a:string;b:string;type:string};
const exact=(v:string)=>typeof v==='string'&&v.length>0&&v===v.trim();
const verified=(d:RoleDocument)=>[d.tenant,d.id,d.partyId].every(exact)&&/^\d{10,11}$/.test(d.tax)&&d.official===true&&d.xmlVerified===true&&d.valid===true;
export function dualRoleDocumentReview(source:RoleDocument,documents:readonly RoleDocument[],edges:readonly RoleEdge[],complete:boolean){
 const out=(state:string,issues:string[],evidenceIds:string[]=[])=>({state,issues,evidenceIds,canPrepareDispatch:false as const,canPrepareInvoice:false as const,companyRoleChange:false as const});
 if(!complete||!verified(source)||source.direction!=='INCOMING'||source.kind!=='DISPATCH')return out('REVIEW_REQUIRED',['SOURCE_NOT_VERIFIED']);
 const peers=new Map<string,RoleDocument>(),issues=new Set<string>();
 for(const d of documents){if(peers.has(d.id)){issues.add('DUPLICATE_DOCUMENT_ID');continue;}peers.set(d.id,d);}
 const sales=new Set<string>(),purchases=new Set<string>();
 for(const e of edges){
  if(e.a!==source.id&&e.b!==source.id)continue;
  const id=e.a===source.id?e.b:e.a,d=peers.get(id);
  if(!d||id===source.id||!verified(d)||d.tenant!==source.tenant||d.partyId!==source.partyId||d.tax!==source.tax){issues.add('RELATION_IDENTITY_REVIEW');continue;}
  if(d.direction==='OUTGOING'&&d.kind==='DISPATCH'&&['DESPATCH_OF','DISPATCH_OF'].includes(e.type))sales.add(id);
  else if(d.direction==='OUTGOING'&&d.kind==='INVOICE'&&e.type==='INVOICE_OF')sales.add(id);
  else if(d.direction==='INCOMING'&&d.kind==='INVOICE'&&e.type==='INVOICE_OF')purchases.add(id);
  else issues.add('RELATION_TYPE_REVIEW');
 }
 if(sales.size&&purchases.size)issues.add('CONFLICTING_DOCUMENT_ROLE');
 if(issues.size)return out('REVIEW_REQUIRED',[...issues].sort());
 if(sales.size)return out('CUSTOMER_WORK_EVIDENCE',['QUANTITY_AND_ROLE_APPROVAL_REQUIRED'],[...sales].sort());
 if(purchases.size)return out('SUPPLIER_PURCHASE_EVIDENCE',['DOCUMENT_ROLE_APPROVAL_REQUIRED'],[...purchases].sort());
 return out('REVIEW_REQUIRED',['NO_DOCUMENT_LEVEL_EVIDENCE']);
}
