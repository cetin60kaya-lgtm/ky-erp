// Internal contract. Only call with independently authenticated provider metadata.
export type MailProvider = 'GMAIL' | 'MICROSOFT';
export type MailAccount = { tenantId: string; accountId: string; provider: MailProvider; providerAccountId: string; enabled: boolean; enabledAt: string; label: string };
export type VerifiedMailObservation = { provider: MailProvider; providerAccountId: string; messageId: string; receivedAt: string; folder: string; change: 'NEW_MESSAGE' | 'LABEL_CHANGE' | 'UPDATE' | 'DELETE' | 'UNKNOWN'; isNewDelivery: boolean };
export type MailLiveEvent = { eventId: string; tenantId: string; accountId: string; provider: MailProvider; label: string; receivedAt: string; type: 'MAIL_RECEIVED' };
const validText = (v: string, max = 512) => typeof v === 'string' && v.length > 0 && v.length <= max && v === v.trim();
export async function normalizeMailObservation(account: MailAccount, observation: VerifiedMailObservation, now = Date.now()): Promise<MailLiveEvent | null> {
  if (!account.enabled || !validText(account.tenantId) || !validText(account.accountId) || !validText(account.providerAccountId) || !validText(account.label, 64)) return null;
  if (!['GMAIL', 'MICROSOFT'].includes(account.provider) || account.provider !== observation.provider || account.providerAccountId !== observation.providerAccountId) return null;
  if (observation.folder !== 'INBOX' || observation.change !== 'NEW_MESSAGE' || observation.isNewDelivery !== true || !validText(observation.messageId, 2048)) return null;
  const received = Date.parse(observation.receivedAt), enabled = Date.parse(account.enabledAt);
  if (!Number.isFinite(received) || !Number.isFinite(enabled) || !Number.isFinite(now) || received < enabled || received > now) return null;
  const input = JSON.stringify(['ky-mail-live/v1', account.tenantId, account.accountId, account.provider, observation.messageId]);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input)));
  const eventId = Array.from(digest, x => x.toString(16).padStart(2, '0')).join('');
  return { eventId, tenantId: account.tenantId, accountId: account.accountId, provider: account.provider, label: account.label, receivedAt: new Date(received).toISOString(), type: 'MAIL_RECEIVED' };
}
// External delivery has no subject, sender, body, attachment or provider message id.
// The label must come from approved configuration, never from message contents.
export function dotSignal(event: MailLiveEvent) {
  return { version: 1, deliveryId: event.eventId, type: event.type, accountLabel: event.label, receivedAt: event.receivedAt } as const;
}
export type StorageBinding = { tenantId: string; accountId: string; bindingId: string; provider: 'GOOGLE_DRIVE' | 'ONEDRIVE' | 'SHAREPOINT'; purpose: string; enabled: boolean; writeAllowed: boolean };
// Resolve an explicitly selected File Hub binding; no provider/email/path guessing.
export function selectMailStorageBinding(bindings: StorageBinding[], account: MailAccount, bindingId: string, purpose: string): StorageBinding | null {
  if (!account.enabled || !validText(bindingId) || !validText(purpose)) return null;
  const matches = bindings.filter(b => b.bindingId === bindingId && b.tenantId === account.tenantId && b.accountId === account.accountId && b.purpose === purpose && b.enabled && b.writeAllowed && ['GOOGLE_DRIVE', 'ONEDRIVE', 'SHAREPOINT'].includes(b.provider));
  return matches.length === 1 ? matches[0] : null;
}
