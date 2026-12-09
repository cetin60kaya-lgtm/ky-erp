import {readMcpOAuthConfig,introspectMcpRequest,MCP_RESOURCE,MCP_SCOPES,type McpOAuthEnv} from './mcp-external-oauth.ts';
import {handleMcpHttp} from './mcp-http-pilot.ts';
import {createPilotService,type CurrentPrincipal,type VerifiedGrant} from './mcp-pilot-service.ts';
import {readMcpBoundUser} from './auth-cloud.ts';
import {readExplicitMcpPlatformAccess} from './ai-platform-access.ts';
import {readFileHubOverviewCounts} from './file-hub-overview-counts.ts';
import {readCanonicalPlatformHealth} from './platform-health-live.ts';
import {readCanonicalReleaseRuns} from './platform-mcp-projection.ts';
import {readMcpJson} from './mcp-bounded-json.ts';

type LimitBinding={limit(input:{key:string}):Promise<{success:boolean}>};
type Env=Cloudflare.Env&McpOAuthEnv&{KYERP_MCP_RATE_LIMITER?:LimitBinding};
type BaseRead=(request:Request)=>Promise<Response>;
export const isMcpPath=(path:string)=>path==='/mcp'||path==='/.well-known/oauth-protected-resource/mcp';

export async function handleCanonicalMcp(request:Request,env:Env,readBase:BaseRead){
  const config=readMcpOAuthConfig(env),limiter=env.KYERP_MCP_RATE_LIMITER;
  // No new AS or secrets are silently created. Missing any trusted config = disabled.
  if(!config||!limiter||typeof limiter.limit!=='function')return Response.json({error:'MCP_DISABLED_OR_NOT_CONFIGURED'},{status:503,headers:{'Cache-Control':'no-store'}});
  let current:CurrentPrincipal|null=null;
  const gate=async(key:string)=>{
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
    const safe=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
    return (await limiter.limit({key:safe})).success===true;
  };
  const service=createPilotService({
    verifyOAuth:(req,signal)=>introspectMcpRequest(req,config,signal),
    currentPrincipal:async(grant)=>{
      // The issuer attests consent; existing ERP session, company, role and explicit AI policy are rechecked.
      const user=await readMcpBoundUser(env,grant.subject,grant.sessionId,grant.tenant);
      if(!user||!await readExplicitMcpPlatformAccess(env,user.id,grant.tenant))return null;
      const owner=user.role==='SUPER_ADMIN'||user.role==='ADMIN';
      const storage=owner||user.permissions.some((row:{moduleKey:string;canView:boolean})=>row.moduleKey==='STORAGE_ADMIN'&&row.canView===true);
      current={subject:user.id,sessionId:grant.sessionId,active:true,role:user.role,mainCompanySlug:grant.tenant,scopes:MCP_SCOPES,platformReadAllowed:true,systemViewAllowed:true,storageViewAllowed:storage,releaseViewAllowed:owner};
      return current;
    },
    allowRequest:grant=>gate('subject:'+grant.subject),
    readSystem:async()=>{
      const res=await readBase(new Request('https://api.kyerp.net/api/health',{method:'GET'}));
      if(!res.ok)throw Error('SYSTEM_HEALTH_UNAVAILABLE');
      return readMcpJson(res,65536);
    },
    readFileHub:async(grant)=>({ok:true,data:await readFileHubOverviewCounts(env.DB,grant.tenant)}),
    readPlatformHealth:async(grant)=>{
      if(!current||current.subject!==grant.subject||current.mainCompanySlug!==grant.tenant)throw Error('PRINCIPAL_MISMATCH');
      return {ok:true,data:await readCanonicalPlatformHealth(env,{role:current.role,tenant:grant.tenant})};
    },
    readReleaseRuns:(_grant:VerifiedGrant,signal)=>readCanonicalReleaseRuns(signal),
    audit:event=>console.info(JSON.stringify({code:'KYERP_MCP',...event})),
  },{issuer:config.issuer,audience:MCP_RESOURCE,timeoutMs:9000});
  return handleMcpHttp(request,config,service,()=>gate('ingress:'+(request.headers.get('CF-Connecting-IP')||'unknown')));
}
