import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMailObservation, dotSignal, selectMailStorageBinding, type MailAccount, type VerifiedMailObservation, type StorageBinding } from './mail-live-contract.ts';
const now = Date.parse('2026-12-11T07:00:00Z');
const account: MailAccount = { tenantId: 'test-tenant', accountId: 'test-account', provider: 'GMAIL', providerAccountId: 'test-provider', enabled: true, enabledAt: '2026-12-11T06:00:00Z', label: 'TEST' };
const observation: VerifiedMailObservation = { provider: 'GMAIL', providerAccountId: 'test-provider', messageId: 'test-message', receivedAt: '2026-12-11T06:30:00Z', folder: 'INBOX', change: 'NEW_MESSAGE', isNewDelivery: true };
const normalize = (a = account, o = observation) => normalizeMailObservation(a, o, now);
test('same provider message yields same event; tenant/account/provider isolated', async () => {
  const a = await normalize(); assert.ok(a); assert.deepEqual(a, await normalize());
  assert.notEqual(a.eventId, (await normalize({ ...account, tenantId: 'other' }))?.eventId);
  assert.notEqual(a.eventId, (await normalize({ ...account, accountId: 'other' }))?.eventId);
  assert.notEqual(a.eventId, (await normalize({ ...account, provider: 'MICROSOFT' }, { ...observation, provider: 'MICROSOFT' }))?.eventId);
});
test('wrong account/provider and disabled account rejected', async () => {
  assert.equal(await normalize(account, { ...observation, providerAccountId: 'other' }), null);
  assert.equal(await normalize(account, { ...observation, provider: 'MICROSOFT' }), null);
  assert.equal(await normalize({ ...account, enabled: false }), null);
});
test('non-inbox, update, delete, label, unknown and moved old mail rejected', async () => {
  assert.equal(await normalize(account, { ...observation, folder: 'SENT' }), null);
  for (const change of ['UPDATE', 'DELETE', 'LABEL_CHANGE', 'UNKNOWN'] as const) assert.equal(await normalize(account, { ...observation, change }), null);
  assert.equal(await normalize(account, { ...observation, isNewDelivery: false }), null);
});
test('old, future, malformed times and empty message id rejected', async () => {
  for (const receivedAt of ['2026-12-10T06:00:00Z', '2026-12-11T08:00:00Z', 'invalid']) assert.equal(await normalize(account, { ...observation, receivedAt }), null);
  assert.equal(await normalize(account, { ...observation, messageId: '' }), null);
});
test('Dot signal is allowlisted and contains no raw provider message ID', async () => {
  const event = await normalize(); assert.ok(event);
  const signal = dotSignal(event);
  assert.deepEqual(Object.keys(signal).sort(), ['accountLabel', 'deliveryId', 'receivedAt', 'type', 'version']);
  assert.equal(JSON.stringify(signal).includes(observation.messageId), false);
});
test('1/10/100 unique events remain unique with repeat delivery', async () => {
  for (const n of [1, 10, 100]) {
    const events = await Promise.all(Array.from({ length: n }, (_, i) => normalize(account, { ...observation, messageId: `test-${i}` })));
    assert.ok(events.every(Boolean)); assert.equal(new Set([...events, ...events].map(e => e?.eventId)).size, n);
  }
});
const binding: StorageBinding = { tenantId: account.tenantId, accountId: account.accountId, bindingId: 'test-binding', provider: 'GOOGLE_DRIVE', purpose: 'DESEN_SOURCE', enabled: true, writeAllowed: true };
test('Drive/OneDrive/SharePoint explicit binding works; no implicit provider restriction', () => {
  for (const provider of ['GOOGLE_DRIVE', 'ONEDRIVE', 'SHAREPOINT'] as const) assert.equal(selectMailStorageBinding([{ ...binding, provider }], account, binding.bindingId, binding.purpose)?.provider, provider);
});
test('cross-tenant, wrong account, purpose, disabled, read-only, duplicate binding denied', () => {
  for (const b of [{ ...binding, tenantId: 'other' }, { ...binding, accountId: 'other' }, { ...binding, purpose: 'other' }, { ...binding, enabled: false }, { ...binding, writeAllowed: false }]) assert.equal(selectMailStorageBinding([b], account, binding.bindingId, binding.purpose), null);
  assert.equal(selectMailStorageBinding([binding, binding], account, binding.bindingId, binding.purpose), null);
});
