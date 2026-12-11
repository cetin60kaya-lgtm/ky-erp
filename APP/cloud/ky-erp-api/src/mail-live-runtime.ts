import { normalizeMailObservation, type MailAccount, type VerifiedMailObservation } from "./mail-live-contract.ts";
import { MAIL_LIVE_SQL } from "./mail-live-outbox.ts";

// Called only after provider authentication and explicit account-policy validation.
// The provider webhook cannot supply tenant, account, or notification label directly.
export interface MailLiveDatabase {
  prepare(sql: string): { bind(...values: unknown[]): { run(): Promise<{meta?: {changes?: number}}> } };
}

export async function persistVerifiedMailEvent(db: MailLiveDatabase, account: MailAccount, observation: VerifiedMailObservation, now=Date.now()) {
  const event=await normalizeMailObservation(account,observation,now);
  if(!event)return {state:"IGNORED" as const};
  const provider=event.provider==="MICROSOFT"?"MICROSOFT_365":"GMAIL";
  const result=await db.prepare(MAIL_LIVE_SQL.enqueue).bind(event.eventId,event.provider,event.label,event.receivedAt,new Date(now).toISOString(),event.tenantId,event.accountId,provider).run();
  // Zero rows means duplicate OR current account/policy no longer eligible.
  // Never claim transport acceptance from an insertion.
  return {state:Number(result.meta?.changes)===1?"PENDING" as const:"NOT_ENQUEUED" as const,eventId:event.eventId};
}

// Gmail history notifications are wake signals, not mail content.
// Only messagesAdded records may become a new mail candidate; label-only events cannot.
export function gmailNewMessageCandidates(history: unknown): string[] {
  if(!Array.isArray(history))return [];
  const ids=new Set<string>();
  for(const row of history){
    if(!row||typeof row!=="object"||!Array.isArray(row.messagesAdded))continue;
    for(const item of row.messagesAdded){
      const id=item?.message?.id;
      if(typeof id==="string"&&id.length>0&&id.length<=2048&&id===id.trim())ids.add(id);
    }
  }
  return [...ids];
}

export function gmailDeliveryObservation(providerAccountId:string,message:unknown): VerifiedMailObservation | null {
  if(!message||typeof message!=="object")return null;
  const value=message as Record<string,unknown>;
  const labels=Array.isArray(value.labelIds)?value.labelIds:[];
  if(!labels.includes("INBOX")||labels.some(label=>["SENT","DRAFT","TRASH","SPAM"].includes(String(label))))return null;
  if(typeof value.id!=="string"||!value.id.trim()||typeof value.internalDate!=="string"||!/^\d{1,16}$/.test(value.internalDate))return null;
  const time=Number(value.internalDate);
  if(!Number.isSafeInteger(time)||time<=0||time>8640000000000000)return null;
  return {provider:"GMAIL",providerAccountId,messageId:value.id,receivedAt:new Date(time).toISOString(),folder:"INBOX",change:"NEW_MESSAGE",isNewDelivery:true};
}

// Graph Inbox-created can also mean a move. Never equate created with confirmed delivery.
// A previously seen immutable ID or lack of independent delivery evidence is held for review.
export function graphDeliveryObservation(providerAccountId:string,message:unknown,independentDeliveryConfirmed:boolean): VerifiedMailObservation | null {
  if(independentDeliveryConfirmed!==true||!message||typeof message!=="object")return null;
  const value=message as Record<string,unknown>;
  if(typeof value.id!=="string"||!value.id.trim()||typeof value.receivedDateTime!=="string"||!Number.isFinite(Date.parse(value.receivedDateTime)))return null;
  return {provider:"MICROSOFT",providerAccountId,messageId:value.id,receivedAt:value.receivedDateTime,folder:"INBOX",change:"NEW_MESSAGE",isNewDelivery:true};
}
