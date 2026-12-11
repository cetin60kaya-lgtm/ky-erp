import {MCP_RESOURCE,MCP_METADATA,MCP_SCOPES,type McpOAuthConfig} from './mcp-external-oauth.ts';
import {readMcpJson} from './mcp-bounded-json.ts';
import type {PilotResult,PilotToolName} from './mcp-pilot-service.ts';

const MODERN='2026-07-28';
const LEGACY=['2025-11-25','2025-06-18','2025-03-26'];
const versions=[MODERN,...LEGACY];
const serverInfo={name:'KYERP',version:'R006'};
const capabilities={tools:{}};
const descriptions:Record<PilotToolName,string>={
  erp_system_status:'Read KYERP API health and, for an explicitly authorized application owner, the unified platform health summary. Never changes data.',
  filehub_health:'Read index health counts for the authenticated company only. Physical provider access is a separate check.',
  release_history:'Read successful canonical release workflow evidence. A workflow result alone does not prove current deployment.',
};
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const empty=(v:Record<string,unknown>)=>Object.keys(v).every(k=>k==='_meta');
type RpcId=string|number|null;
type Service={list(r:Request):Promise<PilotResult>;call(r:Request,name:unknown,args:unknown):Promise<PilotResult>};
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const json=(v:unknown,status=200,extra:Record<string,string>={})=>Response.json(v,{status,headers:{...headers,...extra}});
const error=(id:RpcId,code:number,message:string,status=400,data?:unknown)=>json({jsonrpc:'2.0',id,error:{code,message,...(data===undefined?{}:{data})}},status);
function authFailure(result:Extract<PilotResult,{ok:false}>){
  const status=result.code==='UNAUTHORIZED'?401:result.code==='FORBIDDEN'?403:result.code==='RATE_LIMITED'?429:503;
  return json({error:status===401?'invalid_token':status===403?'insufficient_scope':status===429?'rate_limited':'temporarily_unavailable',correlationId:result.correlationId},status,
    status===401||status===403?{'WWW-Authenticate':'Bearer resource_metadata="'+MCP_METADATA+'", error="'+(status===401?'invalid_token':'insufficient_scope')+'"'}:status===429?{'Retry-After':'60'}:{});
}
function decodeName(value:string|null):string|null{
  if(value===null)return null;
  if(!value.startsWith('=?base64?')||!value.endsWith('?='))return value;
  try{return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(value.slice(9,-2)),c=>c.charCodeAt(0)));}catch{return null;}
}
const corsRequestHeaders=['accept','authorization','content-type','mcp-protocol-version','mcp-method','mcp-name'];
const corsExposeHeaders='WWW-Authenticate, Retry-After, Allow';

function withMcpCors(response:Response,origin:string|null):Response{
  const h=new Headers(response.headers);
  h.append('Vary','Origin');
  if(origin!==null){
    h.set('Access-Control-Allow-Origin',origin);
    h.set('Access-Control-Expose-Headers',corsExposeHeaders);
  }
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers:h});
}

/** Narrow JSON-response Streamable HTTP pilot; no sessions, writes, SSE subscriptions or dynamic tools.
 * Browser admission never authenticates: preflight only negotiates the exact configured origin,
 * canonical paths, methods and headers. Every real RPC still passes the bearer and limiter gates.
 */
export async function handleMcpHttp(request:Request,config:McpOAuthConfig,service:Service,allowIngress:()=>Promise<boolean>):Promise<Response>{
  const url=new URL(request.url);
  if(url.origin!==new URL(MCP_RESOURCE).origin||url.search||url.hash)return json({error:'not_found'},404);
  const origin=request.headers.get('Origin');
  if(origin!==null&&origin!==url.origin&&origin!==config.allowedOrigin)return withMcpCors(json({error:'origin_forbidden'},403),null);
  const metadata=url.pathname===new URL(MCP_METADATA).pathname;
  if(!metadata&&url.pathname!==new URL(MCP_RESOURCE).pathname)return withMcpCors(json({error:'not_found'},404),origin);
  if(request.method==='OPTIONS'){
    const requestedMethod=request.headers.get('Access-Control-Request-Method');
    const allowedMethod=metadata?'GET':'POST';
    const requestedHeaders=(request.headers.get('Access-Control-Request-Headers')||'').split(',').map(h=>h.trim().toLowerCase()).filter(Boolean);
    if(origin===null||requestedMethod!==allowedMethod||requestedHeaders.some(h=>!corsRequestHeaders.includes(h))){
      return withMcpCors(json({error:'preflight_forbidden'},403),origin);
    }
    return withMcpCors(new Response(null,{status:204,headers:{...headers,
      'Access-Control-Allow-Methods':allowedMethod,
      'Access-Control-Allow-Headers':corsRequestHeaders.join(', '),
      'Access-Control-Max-Age':'300',
      'Vary':'Access-Control-Request-Method, Access-Control-Request-Headers',
    }}),origin);
  }
  try{return withMcpCors(await handleMcpRpc(request,config,service,allowIngress),origin);}
  catch{return withMcpCors(json({error:'temporarily_unavailable'},503),origin);}
}

async function handleMcpRpc(request:Request,config:McpOAuthConfig,service:Service,allowIngress:()=>Promise<boolean>):Promise<Response>{
  const url=new URL(request.url);
  if(url.pathname===new URL(MCP_METADATA).pathname){
    if(request.method!=='GET')return json({error:'method_not_allowed'},405,{Allow:'GET'});
    return json({resource:MCP_RESOURCE,authorization_servers:[config.issuer],scopes_supported:[...MCP_SCOPES],bearer_methods_supported:['header']});
  }
  if(url.pathname!==new URL(MCP_RESOURCE).pathname)return json({error:'not_found'},404);
  if(request.method!=='POST')return json({error:'method_not_allowed'},405,{Allow:'POST'});
  try{if(!await allowIngress())return json({error:'rate_limited'},429,{'Retry-After':'60'});}catch{return json({error:'temporarily_unavailable'},503);}
  if(!/^Bearer [^\s]+$/i.test(request.headers.get('Authorization')||''))return json({error:'invalid_token'},401,{'WWW-Authenticate':'Bearer resource_metadata="'+MCP_METADATA+'", scope="erp:system:read"'});
  const accept=(request.headers.get('Accept')||'').toLowerCase();
  if(!accept.includes('application/json')||!accept.includes('text/event-stream'))return json({error:'not_acceptable'},406);
  if((request.headers.get('Content-Type')||'').split(';')[0].trim().toLowerCase()!=='application/json'||request.headers.has('Content-Encoding'))return json({error:'unsupported_media_type'},415);
  let message:unknown;
  try{message=await readMcpJson(request,16384);}catch(e){return error(null,-32700,'Invalid JSON',e instanceof Error&&e.message==='BODY_TOO_LARGE'?413:400);}
  if(!obj(message)||message.jsonrpc!=='2.0'||typeof message.method!=='string'||message.method.length>80)return error(null,-32600,'Invalid Request');
  const hasId=Object.prototype.hasOwnProperty.call(message,'id');
  const id:RpcId=typeof message.id==='string'&&message.id.length<=128?message.id:typeof message.id==='number'&&Number.isSafeInteger(message.id)?message.id:null;
  if(hasId&&id===null)return error(null,-32600,'Invalid Request');
  if(message.params!==undefined&&!obj(message.params))return error(id,-32602,'Invalid params');
  const params=obj(message.params)?message.params:{};
  const meta=obj(params._meta)?params._meta:{};
  const method=message.method;
  const headerVersion=request.headers.get('MCP-Protocol-Version');
  const bodyVersion=meta['io.modelcontextprotocol/protocolVersion'];
  const modern=typeof bodyVersion==='string'||headerVersion===MODERN||method==='server/discover';
  if(modern){
    if(typeof bodyVersion!=='string'||!obj(meta['io.modelcontextprotocol/clientCapabilities']))return error(id,-32602,'Invalid params');
    if(headerVersion!==bodyVersion||request.headers.get('Mcp-Method')!==method||
       (['tools/call','resources/read','prompts/get'].includes(method)&&decodeName(request.headers.get('Mcp-Name'))!==(params.name??params.uri)))return error(id,-32020,'HeaderMismatch');
    if(bodyVersion!==MODERN)return error(id,-32022,'Unsupported protocol version',400,{supported:versions,requested:bodyVersion.slice(0,32)});
  }else if(headerVersion&&!LEGACY.includes(headerVersion)){
    return error(id,-32022,'Unsupported protocol version',400,{supported:versions,requested:headerVersion.slice(0,32)});
  }
  if(!hasId){
    if(modern||method!=='notifications/initialized')return error(null,-32600,'Unsupported notification');
    const authorized=await service.list(request);
    return authorized.ok?new Response(null,{status:202,headers}):authFailure(authorized);
  }
  const result=(data:Record<string,unknown>)=>json({jsonrpc:'2.0',id,result:modern?{...data,resultType:'complete',_meta:{'io.modelcontextprotocol/serverInfo':serverInfo}}:data});
  if(method==='tools/call'){
    if(typeof params.name!=='string'||Object.keys(params).some(k=>!['name','arguments','_meta'].includes(k)))return error(id,-32602,'Invalid params');
    const out=await service.call(request,params.name,params.arguments===undefined?{}:params.arguments);
    if(!out.ok){
      if(out.code==='TOOL_NOT_ALLOWED')return error(id,-32602,'Tool not available',200);
      if(out.code==='INVALID_TOOL_INPUT')return error(id,-32602,'Invalid params',200);
      return authFailure(out);
    }
    return result({content:[{type:'text',text:JSON.stringify(out.data)}],structuredContent:out.data});
  }
  const allowed=await service.list(request);
  if(!allowed.ok)return authFailure(allowed);
  if(method==='server/discover'&&modern&&empty(params))return result({supportedVersions:versions,capabilities,instructions:'Read-only KYERP system diagnostics. No payment, production or release mutations.'});
  if(method==='initialize'&&!modern){
    const proposed=params.protocolVersion;
    return result({protocolVersion:typeof proposed==='string'&&LEGACY.includes(proposed)?proposed:LEGACY[0],capabilities,serverInfo,instructions:'Read-only KYERP diagnostics.'});
  }
  if(method==='ping'&&empty(params))return result({});
  if(method==='tools/list'&&empty(params)){
    const names=Array.isArray(allowed.data)?allowed.data.filter((n):n is PilotToolName=>typeof n==='string'&&Object.prototype.hasOwnProperty.call(descriptions,n)):[];
    return result({tools:names.map(name=>({name,description:descriptions[name],inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}}))});
  }
  return error(id,-32601,'Method not found',modern?404:200);
}
