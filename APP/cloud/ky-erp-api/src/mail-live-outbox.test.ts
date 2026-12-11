import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { MAIL_LIVE_OUTBOX_SCHEMA, MAIL_LIVE_SQL as q } from './mail-live-outbox.ts';
const t = '2026-12-11T07:00:00Z', later = '2026-12-11T07:01:00Z', deadline = '2026-12-11T07:05:00Z';
function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE mail_accounts(id TEXT,main_company_slug TEXT,status TEXT,approval_status TEXT,provider_connected INTEGER,provider_type TEXT); CREATE TABLE mail_account_scopes(main_company_slug TEXT,account_id TEXT,scope_code TEXT); INSERT INTO mail_accounts VALUES('a','t','ACTIVE','APPROVED',1,'GMAIL'),('a','other','ACTIVE','APPROVED',1,'GMAIL'); INSERT INTO mail_account_scopes VALUES('t','a','MAIL_LIVE_DOT_NOTIFY');`);
  db.exec(MAIL_LIVE_OUTBOX_SCHEMA);
  const enqueue = (id='event', tenant='t', provider='GMAIL') => db.prepare(q.enqueue).run(id,provider,'TEST',t,t,tenant,'a',provider==='MICROSOFT'?'MICROSOFT_365':provider).changes;
  const claim = (lease='lease',tenant='t') => db.prepare(q.claim).get(lease,deadline,t,tenant,'a');
  const state = () => db.prepare('SELECT state FROM mail_live_outbox WHERE event_id=?').get('event')?.state;
  return {db,enqueue,claim,state};
}
test('persistent unique insert is scoped to approved account and policy', () => { const {db,enqueue}=fixture(); assert.equal(enqueue(),1); assert.equal(enqueue(),0); assert.equal(enqueue('wrong','other'),0); assert.equal(enqueue('wrong-provider','t','MICROSOFT'),0); db.close(); });
test('only one claim; transport receipt never counts as Dot acknowledgement', () => { const {db,enqueue,claim,state}=fixture(); enqueue(); assert.ok(claim()); assert.equal(claim('second'),undefined); assert.equal(db.prepare(q.acknowledge).run(t,t,'t','a','event','lease',t).changes,0); assert.equal(db.prepare(q.transportAccepted).run('receipt',deadline,later,'t','a','event','lease',later).changes,1); assert.equal(state(),'AWAITING_ACK'); assert.equal(db.prepare(q.acknowledge).run(later,later,'other','a','event','lease',later).changes,0); assert.equal(db.prepare(q.acknowledge).run(later,later,'t','a','event','wrong',later).changes,0); assert.equal(db.prepare(q.acknowledge).run(later,later,'t','a','event','lease',later).changes,1); assert.equal(state(),'ACKNOWLEDGED'); assert.equal(db.prepare(q.acknowledge).run(later,later,'t','a','event','lease',later).changes,0); db.close(); });
test('expired uncertain delivery is held for review, not requeued',()=>{const {db,enqueue,claim,state}=fixture(); enqueue(); claim(); assert.equal(db.prepare(q.transportAccepted).run('receipt',deadline,deadline,'t','a','event','lease',deadline).changes,0); assert.equal(db.prepare(q.expire).run(deadline,'t','a',deadline).changes,1); assert.equal(state(),'REVIEW'); assert.equal(claim('retry'),undefined); db.close();});
test('revoked account policy prevents claim and acknowledgement',()=>{const {db,enqueue,claim}=fixture(); enqueue(); db.exec("DELETE FROM mail_account_scopes WHERE main_company_slug='t'"); assert.equal(claim(),undefined); db.exec("INSERT INTO mail_account_scopes VALUES('t','a','MAIL_LIVE_DOT_NOTIFY')"); claim(); db.exec("UPDATE mail_accounts SET provider_connected=0 WHERE main_company_slug='t'"); assert.equal(db.prepare(q.transportAccepted).run('receipt',deadline,later,'t','a','event','lease',later).changes,0); db.close();});
