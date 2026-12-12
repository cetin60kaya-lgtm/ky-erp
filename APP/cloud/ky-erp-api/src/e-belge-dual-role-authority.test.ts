import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {readDocumentRole,approveDocumentRole} from './e-belge-dual-role-authority.ts';
import {incomingReviewedSourceBrowseSql,incomingSourceBrowseSql,sourceReservationGuard} from './e-belge-source-reservation.ts';
const note='Synthetic document and work order reviewed';
function fixture(migration=true){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE companies(id TEXT,main_company_slug TEXT,company_type TEXT,type TEXT,is_active INTEGER,deleted_at TEXT,tax_no TEXT,PRIMARY KEY(main_company_slug,id));
 CREATE TABLE accounting_documents(id TEXT,main_company_slug TEXT,party_company_id TEXT,document_no TEXT,direction TEXT,document_type TEXT,deleted_at TEXT,record_scope TEXT,xml_file_asset_id TEXT,raw_metadata TEXT,status TEXT,uuid TEXT,issue_date TEXT,updated_at TEXT,duplicate_of_id TEXT,party_tax_no TEXT,PRIMARY KEY(main_company_slug,id));
 CREATE TABLE accounting_document_lines(id TEXT,main_company_slug TEXT,document_id TEXT,line_no INTEGER,description TEXT,unit_code TEXT,quantity REAL,updated_at TEXT,PRIMARY KEY(main_company_slug,id));
 CREATE TABLE file_hub_assets(id TEXT,main_company_slug TEXT,status TEXT,sha256 TEXT,PRIMARY KEY(main_company_slug,id));
 CREATE TABLE accounting_document_relations(main_company_slug TEXT,document_id TEXT,related_document_id TEXT,relation_type TEXT);
 CREATE TABLE accounting_document_drafts(id TEXT,main_company_slug TEXT,kind TEXT,state TEXT,payload TEXT,version INTEGER,party_company_id TEXT,PRIMARY KEY(main_company_slug,id));
 CREATE TABLE json_store(id TEXT,main_company_slug TEXT,scope TEXT,data TEXT);
 INSERT INTO companies VALUES('c','t','BOTH','BOTH',1,NULL,'1234567890'),('c','other','BOTH','BOTH',1,NULL,'1234567890'),('legacy','t','CUSTOMER','CUSTOMER',1,NULL,'1234567890');`);
 for(const [tenant,id,party] of [['t','work','c'],['t','buy','c'],['t','legacy-doc','legacy'],['t','untouched','c'],['other','work','c']]){
  db.prepare('INSERT INTO file_hub_assets VALUES(?,?,?,?)').run('xml-'+id,tenant,'AVAILABLE','a'.repeat(64));
  db.prepare('INSERT INTO accounting_documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,tenant,party,id,'INCOMING','GELEN_IRSALIYE',null,'OFFICIAL','xml-'+id,'{"ublVerified":true}','POSTED','uuid','2026-12-10','v1',null,'1234567890');
  db.prepare('INSERT INTO accounting_document_lines VALUES(?,?,?,?,?,?,?,?)').run('line-'+id,tenant,id,1,'Print','C62',100,'lv1');
 }
 if(migration)db.exec(readFileSync(new URL('../migrations/0071_ebelge_document_role_reviews.sql',import.meta.url),'utf8'));
 const d1={prepare(sql:string){const st=db.prepare(sql);let args:any[]=[];const q={bind(...a:any[]){args=a;return q},async first(){return st.get(...args)||null},async all(){return {success:true,results:st.all(...args)}},async run(){return {success:true,meta:st.run(...args)}}};return q},async batch(statements:any[]){return Promise.all(statements.map(s=>s.all()))}} as unknown as D1Database;
 const read=(id='work',tenant='t',party='c')=>readDocumentRole(d1,tenant,id,party);
 const approve=(token:string,id='work',role='CUSTOMER_WORK',tenant='t',party='c')=>approveDocumentRole(d1,tenant,id,party,'reviewer',role,note,token);
 const browse=(id='work',tenant='t',party='c',reviewed=true)=>db.prepare(reviewed?incomingReviewedSourceBrowseSql:incomingSourceBrowseSql).all(tenant,party,'','',id,id,201,0);
 const payload=(qty:string,id='work')=>JSON.stringify({lines:[{sourceDocumentId:id,sourceLineId:'line-'+id,description:'Print',unit:'C62',quantity:qty}]});
 const insert=(draft:string,qty:string,id='work',allow=true,tenant='t',party='c')=>{const p=payload(qty,id),g=sourceReservationGuard(tenant,draft,party,p,'DISPATCH',allow);return Number(db.prepare("INSERT INTO accounting_document_drafts SELECT ?,?,'DISPATCH','DRAFT',?,1,? WHERE 1=1"+g.sql).run(draft,tenant,p,party,...g.args).changes)};
 return {db,read,approve,browse,insert};
}
test('missing schema stays closed; legacy customer still browses',async()=>{const f=fixture(false);try{assert.equal((await f.read()).schemaReady,false);assert.equal(f.browse('work','t','c',false).length,0);assert.equal(f.browse('legacy-doc','t','legacy',false).length,1)}finally{f.db.close()}});
test('exact approval opens only this customer work, original official guard remains closed',async()=>{const f=fixture();try{assert.equal(f.browse().length,0);const r=await f.read();assert.equal(r.canReview,true);assert.equal(await f.approve(r.reviewToken!),true);assert.equal((await f.read()).state,'CUSTOMER_WORK');assert.equal(f.browse().length,1);assert.equal(f.browse('untouched').length,0);assert.equal(f.browse('work','other').length,0);assert.equal(f.browse('work','t','c',false).length,0);assert.equal(f.insert('legacy-block','1','work',false),0);assert.equal(f.db.prepare("SELECT company_type FROM companies WHERE main_company_slug='t' AND id='c'").get()?.company_type,'BOTH')}finally{f.db.close()}});
test('supplier purchase cannot reserve; conflicting attestation cannot overwrite',async()=>{const f=fixture();try{const r=await f.read('buy');assert.equal(await f.approve(r.reviewToken!,'buy','SUPPLIER_PURCHASE'),true);assert.equal((await f.read('buy')).canPrepare,false);assert.equal(f.browse('buy').length,0);assert.equal(f.insert('supplier','1','buy'),0);assert.equal(await f.approve(r.reviewToken!,'buy','CUSTOMER_WORK'),false);assert.throws(()=>f.db.exec("UPDATE ebelge_document_role_reviews SET role='CUSTOMER_WORK'"));assert.throws(()=>f.db.exec('DELETE FROM ebelge_document_role_reviews'))}finally{f.db.close()}});
test('snapshot cannot be replayed after XML, source line or tenant changes',async()=>{const f=fixture();try{const r=await f.read();assert.equal(await f.approve(r.reviewToken!,'work','CUSTOMER_WORK','other'),false);f.db.exec("UPDATE accounting_document_lines SET quantity=101 WHERE main_company_slug='t' AND document_id='work'");assert.equal(await f.approve(r.reviewToken!),false);const fresh=await f.read();assert.notEqual(fresh.reviewToken,r.reviewToken);assert.equal(await f.approve(fresh.reviewToken!),true);f.db.exec("UPDATE file_hub_assets SET sha256='"+'b'.repeat(64)+"' WHERE main_company_slug='t' AND id='xml-work'");assert.equal((await f.read()).state,'STALE_REVIEW');assert.equal(f.browse().length,0);assert.equal(f.insert('stale','1'),0)}finally{f.db.close()}});
test('atomic remaining quantity, same draft cannot exceed source, cancellation releases',async()=>{const f=fixture();try{assert.equal(await f.approve((await f.read()).reviewToken!),true);assert.equal(f.insert('first','60'),1);assert.equal(f.browse()[0].reservedMilli,60000);assert.equal(f.insert('excess','41'),0);assert.equal(f.insert('second','40'),1);assert.equal(f.insert('third','0.001'),0);f.db.exec("UPDATE accounting_document_drafts SET state='CANCELLED' WHERE id='first'");assert.equal(f.insert('third','60'),1);assert.equal(f.browse()[0].reservedMilli,100000)}finally{f.db.close()}});
test('official links, tax mismatch, inactive company and invalid source fail closed',async()=>{for(const sql of ["INSERT INTO accounting_document_relations VALUES('t','work','peer','DISPATCH_OF')","UPDATE companies SET tax_no='9876543210' WHERE main_company_slug='t' AND id='c'","UPDATE companies SET is_active=0 WHERE main_company_slug='t' AND id='c'","UPDATE accounting_document_lines SET quantity=0 WHERE main_company_slug='t' AND document_id='work'"]){const f=fixture();try{const r=await f.read();f.db.exec(sql);assert.equal(await f.approve(r.reviewToken!),false);assert.equal(f.browse().length,0)}finally{f.db.close()}}});
test('malformed same-tenant active reservation blocks dual-role capacity, foreign tenant does not',async()=>{const f=fixture();try{
 assert.equal(await f.approve((await f.read()).reviewToken!),true);
 const stmt=f.db.prepare("INSERT INTO accounting_document_drafts VALUES(?,?,'DISPATCH','DRAFT',?,1,'c')");
 const malformed=JSON.stringify({lines:[{sourceDocumentId:'work',sourceLineId:'line-work',quantity:'-60'}]});
 stmt.run('foreign-bad','other',malformed);assert.equal(f.browse().length,1);
 for(const [i,p] of ['not-json',JSON.stringify({lines:[null]}),JSON.stringify({lines:[{sourceDocumentId:'work',sourceLineId:'line-work',quantity:'12junk'}]}),malformed].entries()){
  stmt.run('bad'+i,'t',p);
  assert.equal((await f.read()).canPrepare,false);
  // Old browse may reject malformed JSON before evaluating the eligibility predicate: either rejection or no rows is fail-closed.
  try{assert.equal(f.browse().length,0)}catch(e){if(e instanceof assert.AssertionError)throw e}
  try{assert.equal(f.insert('blocked'+i,'100'),0)}catch(e){if(e instanceof assert.AssertionError)throw e}
  f.db.prepare("UPDATE accounting_document_drafts SET state='CANCELLED' WHERE id=? AND main_company_slug='t'").run('bad'+i);
 }
 assert.equal(f.browse().length,1);assert.equal(f.insert('valid','100'),1);
}finally{f.db.close()}});

test('reviewed browse path is BOTH-only; legacy CUSTOMER uses original path',()=>{const f=fixture();try{assert.equal(f.browse('legacy-doc','t','legacy',true).length,0);assert.equal(f.browse('legacy-doc','t','legacy',false).length,1)}finally{f.db.close()}});

test("dual reservation rejects malformed, mixed-source and duplicate lines before SQL",()=>{const l={sourceDocumentId:"work",sourceLineId:"line-work",description:"Print",unit:"C62",quantity:"60"};for(const lines of [[l,l],[l,{...l,sourceDocumentId:"buy",sourceLineId:"line-buy"}],[{...l,quantity:"-60"}],[{...l,quantity:"2.0001"}],[]]){const g=sourceReservationGuard("t","d","c",JSON.stringify({lines}),"DISPATCH",true);assert.equal(g.sql," AND 0");assert.deepEqual(g.args,[])}});
