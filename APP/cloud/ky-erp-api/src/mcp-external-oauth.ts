import {readMcpJson} from './mcp-bounded-json.ts';
import type {VerifiedGrant} from './mcp-pilot-service.ts';

export const MCP_RESOURCE='https://api.kyerp.net/mcp';
export const MCP_METADATA='https://api.kyerp.net/.well-known/oauth-protected-resource/mcp';
export const MCP_SCOPES=['erp:system:read','erp:filehub:read','erp:release:read','erp:platform:read'] as const;
export interface McpOAuthConfig {issuer:string;introspection:string;clientId:string;introspectionClientId:string;introspectionSecret:string;allowedOrigin:string|null}
export interface McpOAuthEnv {KYERP_MCP_ENABLED?:string;KYERP_MCP_ISSUER?:string;KYERP_MCP_INTROSPECTION?:string;KYERP_MCP_CLIENT_ID?:string;KYERP_MCP_INTROSPECTION_ID?:string;KYERP_MCP_INTROSPECTION_SECRET?:string;KYERP_MCP_ALLOWED_ORIGIN?:string}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_.:@-]{1,200}$/.test(v);
function httpsUrl(v:unknown):URL|null{
  if(typeof v!=='string'||!v||v.length>1024)return null;
  try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&!u.hash&&!u.search&&u.port===''?u:null;}catch{return null;}
}
export function readMcpOAuthConfig(env:McpOAuthEnv):McpOAuthConfig|null{
  if(env.KYERP_MCP_ENABLED!=='1')return null;
  const issuer=httpsUrl(env.KYERP_MCP_ISSUER),endpoint=httpsUrl(env.KYERP_MCP_INTROSPECTION);
  if(!issuer||!endpoint||issuer.origin!==endpoint.origin||issuer.origin===new URL(MCP_RESOURCE).origin||
     !id(env.KYERP_MCP_CLIENT_ID)||!id(env.KYERP_MCP_INTROSPECTION_ID)||
     typeof env.KYERP_MCP_INTROSPECTION_SECRET!=='string'||env.KYERP_MCP_INTROSPECTION_SECRET.length<24||env.KYERP_MCP_INTROSPECTION_SECRET.length>1024)return null;
  const origin=env.KYERP_MCP_ALLOWED_ORIGIN?httpsUrl(env.KYERP_MCP_ALLOWED_ORIGIN):null;
  if(env.KYERP_MCP_ALLOWED_ORIGIN&&(!origin||origin.origin!==env.KYERP_MCP_ALLOWED_ORIGIN))return null;
  return {issuer:env.KYERP_MCP_ISSUER!,introspection:env.KYERP_MCP_INTROSPECTION!,clientId:env.KYERP_MCP_CLIENT_ID,introspectionClientId:env.KYERP_MCP_INTROSPECTION_ID,introspectionSecret:env.KYERP_MCP_INTROSPECTION_SECRET,allowedOrigin:origin?.origin??null};
}
/** Dedicated trusted issuer contract, never a Google/Microsoft ID token or an ERP bearer.
 * The authorization server must obtain the actual user's MFA-backed consent and
 * attest its ERP subject/session/tenant binding. Resource audience and client are exact.
 */
export function projectIntrospectedGrant(raw:unknown,config:McpOAuthConfig,now=Date.now()):VerifiedGrant|null{
  if(!object(raw)||raw.active!==true||raw.iss!==config.issuer||raw.client_id!==config.clientId||
      raw.kyerp_mfa!==true||raw.kyerp_consent!==true||!id(raw.sub)||raw.sub!==raw.kyerp_user_id||
      !id(raw.kyerp_session_id)||typeof raw.kyerp_tenant!=='string'||!/^[a-z0-9][a-z0-9_-]{0,127}$/.test(raw.kyerp_tenant))return null;
  const aud=Array.isArray(raw.aud)?raw.aud:[raw.aud];
  if(aud.length!==1||aud[0]!==MCP_RESOURCE||typeof raw.exp!=='number'||!Number.isSafeInteger(raw.exp)||
     typeof raw.iat!=='number'||!Number.isSafeInteger(raw.iat)||raw.iat*1000>now+30000||
     raw.exp*1000<=now||raw.exp<=raw.iat||raw.exp-raw.iat>900||
     (raw.nbf!==undefined&&(typeof raw.nbf!=='number'||!Number.isSafeInteger(raw.nbf)||raw.nbf*1000>now)))return null;
  if(typeof raw.scope!=='string'||raw.scope.length>256)return null;
  const scopes=[...new Set(raw.scope.split(' ').filter(Boolean))];
  if(!scopes.length||scopes.some(s=>!(MCP_SCOPES as readonly string[]).includes(s)))return null;
  return {issuer:config.issuer,audience:MCP_RESOURCE,subject:raw.sub,sessionId:raw.kyerp_session_id,tenant:raw.kyerp_tenant,expiresAt:raw.exp*1000,scopes};
}
export async function introspectMcpRequest(request:Request,config:McpOAuthConfig,signal:AbortSignal,fetcher:typeof fetch=fetch):Promise<VerifiedGrant|null>{
  const token=request.headers.get('Authorization')?.match(/^Bearer ([A-Za-z0-9._~+\/=-]{1,8192})$/i)?.[1];
  if(!token)return null;
  // RFC 7662 confidential resource server introspection. Never forward token to ERP/provider/GitHub.
  const form=new URLSearchParams({token,token_type_hint:'access_token'});
  const encoded=(v:string)=>new URLSearchParams({v}).toString().slice(2);
  const credentials=btoa(encoded(config.introspectionClientId)+':'+encoded(config.introspectionSecret));
  const res=await fetcher(config.introspection,{method:'POST',headers:{Authorization:'Basic '+credentials,'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:form,redirect:'error',signal});
  if(!res.ok)throw Error('OAUTH_INTROSPECTION_UNAVAILABLE');
  return projectIntrospectedGrant(await readMcpJson(res,16384),config);
}
