import { gmailDeliveryObservation, gmailNewMessageCandidates, graphDeliveryObservation } from "./mail-live-runtime.ts";
import type { VerifiedMailObservation } from "./mail-live-contract.ts";

type Row=Record<string,unknown>;
const obj=(v:unknown):Row=>v&&typeof v==="object"&&!Array.isArray(v)?v as Row:{};
const str=(v:unknown)=>typeof v==="string"?v:"";
const idOk=(v:unknown)=>typeof v==="string"&&v.length>0&&v.length<=2048&&v===v.trim()&&!/[\u0000-\u001f]/.test(v);
const numericId=(v:unknown)=>typeof v==="string"&&/^[0-9]{1,30}$/.test(v);
export type ProviderRequest=(path:string,init?:RequestInit)=>Promise<Row>;
export type ProviderIdentity={provider:"GMAIL"|"MICROSOFT";providerAccountId:string;mailboxKey:string;baselineAt:string};
export type EventPlan={status:"COMPLETE"|"CONTINUE"|"REVIEW";cursor:string;observations:VerifiedMailObservation[];reason:string;targetCursor?:string};
const review=(cursor:string,reason:string):EventPlan=>({status:"REVIEW",cursor,observations:[],reason});
const complete=(cursor:string,observations:VerifiedMailObservation[]=[]):EventPlan=>({status:"COMPLETE",cursor,observations,reason:""});
export function liveProviderRequest(provider:ProviderIdentity["provider"],token:string,fetcher=fetch):ProviderRequest{
 const base=provider==="GMAIL"?"https://gmail.googleapis.com/gmail/v1/users/me":"https://graph.microsoft.com/v1.0";
 if(!token||/[\r\n]/.test(token))throw Error("LIVE_TOKEN_UNAVAILABLE");
 return async(path,init={})=>{
  // Caller constructs fixed provider paths only; a provider response cannot redirect the OAuth token.
  if(!path.startsWith("/")||path.startsWith("//")||path.includes("\\")||path.includes("#")||/(?:^|\/)\.\.?(?:\/|$)/.test(path.split("?")[0]))throw Error("LIVE_PROVIDER_PATH_INVALID");
  const url=new URL(base+path);
  if(url.origin!==new URL(base).origin||!url.pathname.startsWith(new URL(base).pathname+"/"))throw Error("LIVE_PROVIDER_PATH_INVALID");
  const headers=new Headers(init.headers);headers.set("Authorization","Bearer "+token);headers.set("Accept","application/json");
  if(init.body)headers.set("Content-Type","application/json");
  if(provider==="MICROSOFT")headers.set("Prefer",'IdType="ImmutableId"');
  const response=await fetcher(url.toString(),{...init,headers,redirect:"manual"});
  if(!response.ok)throw Object.assign(Error("LIVE_PROVIDER_HTTP"),{status:response.status});
  if(response.status===204)return {};
  const value=await response.json();
  if(!value||typeof value!=="object"||Array.isArray(value))throw Error("LIVE_PROVIDER_RESPONSE_INVALID");
  return value as Row;
 };
}

export async function verifyLiveMailbox(identity:ProviderIdentity,request:ProviderRequest){
 if(!idOk(identity.providerAccountId)||!idOk(identity.mailboxKey)||!Number.isFinite(Date.parse(identity.baselineAt)))throw Error("LIVE_IDENTITY_INVALID");
 if(identity.provider==="GMAIL"){
  const profile=await request("/profile");
  // The adapter separately verifies the Google OpenID subject against the stored credential.
  if(str(profile.emailAddress).toLowerCase()!==identity.mailboxKey.toLowerCase())throw Error("LIVE_MAILBOX_MISMATCH");
 }else{
  const profile=await request("/me?$select=id,mail,userPrincipalName");
  if(profile.id!==identity.providerAccountId||![profile.mail,profile.userPrincipalName].some(x=>str(x).toLowerCase()===identity.mailboxKey.toLowerCase()))throw Error("LIVE_MAILBOX_MISMATCH");
 }
}
export async function gmailHistoryPlan(identity:ProviderIdentity,cursor:string,wakeHistoryId:string,request:ProviderRequest):Promise<EventPlan>{
 if(identity.provider!=="GMAIL"||!numericId(cursor)||!numericId(wakeHistoryId))return review(cursor,"GMAIL_CURSOR_INVALID");
 if(BigInt(wakeHistoryId)<=BigInt(cursor))return complete(cursor);
 await verifyLiveMailbox(identity,request);
 const candidates=new Set<string>();let page="",high=cursor,processed=cursor;const visited=new Set<string>();
 const resolve=async(nextCursor:string,more:boolean):Promise<EventPlan>=>{
  const observations:VerifiedMailObservation[]=[];
  for(const id of candidates){
   let message:Row;
   try{message=await request("/messages/"+encodeURIComponent(id)+"?format=metadata&fields=id%2ClabelIds%2CinternalDate");}catch(error){if((error as {status?:number})?.status===404)return review(cursor,"GMAIL_MESSAGE_NO_LONGER_AVAILABLE");throw error;}
   if(message.id!==id||!Array.isArray(message.labelIds))return review(cursor,"GMAIL_METADATA_MISMATCH");
   const observation=gmailDeliveryObservation(identity.providerAccountId,message);
   if(observation)observations.push(observation);
   else if(message.labelIds.includes("INBOX")&&!message.labelIds.some(x=>["SENT","DRAFT","SPAM","TRASH"].includes(str(x))))return review(cursor,"GMAIL_INBOX_METADATA_INVALID");
  }
  return {status:more?"CONTINUE":"COMPLETE",cursor:nextCursor,observations,reason:"",...(more?{targetCursor:high}:{})};
 };
 // Process whole history records only. Persist a prefix cursor and queue the same
 // wake again when necessary; never issue a periodic mailbox scan.
 for(let i=0;i<5;i++){
  const q=new URLSearchParams({startHistoryId:cursor,historyTypes:"messageAdded",maxResults:"100"});
  if(page)q.set("pageToken",page);
  let result:Row;
  try{result=await request("/history?"+q.toString());}catch(error){if((error as {status?:number})?.status===404)return review(cursor,"GMAIL_HISTORY_GAP");throw error;}
  if(!numericId(result.historyId)||BigInt(str(result.historyId))<BigInt(high))return review(cursor,"GMAIL_HISTORY_REGRESSION");
  high=str(result.historyId);
  if(result.history!==undefined&&!Array.isArray(result.history))return review(cursor,"GMAIL_HISTORY_INVALID");
  for(const entry of Array.isArray(result.history)?result.history:[]){
   const record=obj(entry);
   if(!numericId(record.id)||BigInt(str(record.id))<=BigInt(processed)||BigInt(str(record.id))>BigInt(high))return review(cursor,"GMAIL_HISTORY_RECORD_INVALID");
   const next=new Set([...candidates,...gmailNewMessageCandidates([record])]);
   if(next.size>20){
    if(processed===cursor)return review(cursor,"GMAIL_SINGLE_HISTORY_RECORD_TOO_LARGE");
    return resolve(processed,true);
   }
   for(const id of next)candidates.add(id);
   processed=str(record.id);
  }
  page=str(result.nextPageToken);
  if(!page){
   if(BigInt(high)<BigInt(wakeHistoryId))throw Error("GMAIL_HISTORY_NOT_VISIBLE");
   return resolve(high,false);
  }
  if(!idOk(page)||visited.has(page))return review(cursor,"GMAIL_HISTORY_PAGE_INVALID");
  visited.add(page);
 }
 return processed!==cursor?resolve(processed,true):review(cursor,"GMAIL_HISTORY_PAGE_LIMIT");
}

export async function graphCreatedPlan(identity:ProviderIdentity,messageId:string,request:ProviderRequest,mailboxWideCreatedAccepted:boolean,now=Date.now()):Promise<EventPlan>{
 if(identity.provider!=="MICROSOFT"||!idOk(messageId))return review("","GRAPH_MESSAGE_ID_INVALID");
 await verifyLiveMailbox(identity,request);
 const inbox=await request("/me/mailFolders/inbox?$select=id");
 if(!idOk(inbox.id))return review("","GRAPH_INBOX_UNVERIFIED");
 let item:Row;
 try{item=await request("/me/messages/"+encodeURIComponent(messageId)+"?$select=id,parentFolderId,isDraft,createdDateTime,receivedDateTime,sentDateTime");}
 catch(error){if((error as {status?:number})?.status===404)return review("","GRAPH_MESSAGE_NO_LONGER_AVAILABLE");throw error;}
 if(item.id!==messageId||!idOk(item.parentFolderId)||typeof item.isDraft!=="boolean")return review("","GRAPH_METADATA_MISMATCH");
 if(item.parentFolderId!==inbox.id||item.isDraft)return complete("");
 const received=Date.parse(str(item.receivedDateTime)),created=Date.parse(str(item.createdDateTime)),sent=Date.parse(str(item.sentDateTime)),baseline=Date.parse(identity.baselineAt);
 if(![received,created,sent,baseline,now].every(Number.isFinite))return review("","GRAPH_DELIVERY_TIME_UNVERIFIED");
 if(received<baseline||created<baseline)return complete("");
 if(received>now||created>now||sent>received+60000||Math.abs(created-received)>120000)return review("","GRAPH_DELIVERY_TIME_AMBIGUOUS");
 // Only mailbox-wide immutable created subscriptions that passed actual move/read/delete
 // negative acceptance may use this evidence. An Inbox-only created notification cannot.
 if(!mailboxWideCreatedAccepted)return review("","GRAPH_REAL_DELIVERY_ACCEPTANCE_REQUIRED");
 const observation=graphDeliveryObservation(identity.providerAccountId,item,true);
 return observation?complete("",[observation]):review("","GRAPH_DELIVERY_UNVERIFIED");
}

export async function requestGmailWatch(identity:ProviderIdentity,request:ProviderRequest,topic:string,now=Date.now()){
 if(identity.provider!=="GMAIL"||!/^projects\/[A-Za-z0-9_-]+\/topics\/[A-Za-z0-9_.~-]+$/.test(topic))throw Error("GMAIL_TOPIC_INVALID");
 await verifyLiveMailbox(identity,request);
 const result=await request("/watch",{method:"POST",body:JSON.stringify({topicName:topic,labelIds:["INBOX"],labelFilterBehavior:"include"})});
 const expiry=Number(result.expiration);
 if(!numericId(result.historyId)||!Number.isSafeInteger(expiry)||expiry<=now||expiry>now+8*86400000)throw Error("GMAIL_WATCH_UNVERIFIED");
 return {historyId:str(result.historyId),expiresAt:new Date(expiry).toISOString()};
}
const callback="https://api.kyerp.net/api/mail-live/webhooks/microsoft";
function graphExpiry(result:Row,now:number){
 const expiry=Date.parse(str(result.expirationDateTime));
 if(!Number.isFinite(expiry)||expiry<=now||expiry>now+7*86400000)throw Error("GRAPH_EXPIRY_UNVERIFIED");
 return new Date(expiry).toISOString();
}
export async function requestGraphSubscription(identity:ProviderIdentity,request:ProviderRequest,clientState:string,now=Date.now()){
 if(identity.provider!=="MICROSOFT"||!/^[a-f0-9]{64}$/.test(clientState))throw Error("GRAPH_CLIENT_STATE_INVALID");
 await verifyLiveMailbox(identity,request);
 const resource="me/messages",expirationDateTime=new Date(now+6*86400000).toISOString();
 const result=await request("/subscriptions",{method:"POST",body:JSON.stringify({resource,changeType:"created",notificationUrl:callback,lifecycleNotificationUrl:callback,expirationDateTime,clientState,includeResourceData:false})});
 if(!idOk(result.id)||result.resource!==resource||result.changeType!=="created"||result.notificationUrl!==callback||result.clientState!==clientState)throw Error("GRAPH_SUBSCRIPTION_UNVERIFIED");
 return {externalId:str(result.id),expiresAt:graphExpiry(result,now)};
}
export async function renewGraphSubscription(identity:ProviderIdentity,request:ProviderRequest,externalId:string,now=Date.now()){
 if(identity.provider!=="MICROSOFT"||!idOk(externalId))throw Error("GRAPH_SUBSCRIPTION_INVALID");
 await verifyLiveMailbox(identity,request);
 const result=await request("/subscriptions/"+encodeURIComponent(externalId),{method:"PATCH",body:JSON.stringify({expirationDateTime:new Date(now+6*86400000).toISOString()})});
 if(result.id!==externalId||result.resource!=="me/messages"||result.changeType!=="created"||result.notificationUrl!==callback)throw Error("GRAPH_SUBSCRIPTION_UNVERIFIED");
 return {externalId,expiresAt:graphExpiry(result,now)};
}
