import test from 'node:test';
import assert from 'node:assert/strict';
import {MCP_RESOURCE,MCP_METADATA,MCP_SCOPES,readMcpOAuthConfig,projectIntrospectedGrant,introspectMcpRequest,type McpOAuthConfig} from './mcp-external-oauth.ts';
import {handleMcpHttp} from './mcp-http-pilot.ts';
import {readMcpJson} from './mcp-bounded-json.ts';
import type {PilotResult} from './mcp-pilot-service.ts';
const cfg:McpOAuthConfig={issuer:'https://issuer.invalid',introspection:'https://issuer.invalid/introspect',clientId:'test-client',introspectionClientId:'resource-client',introspectionSecret:'synthetic-not-production-secret',allowedOrigin:null};
const now=Date.now(),iat=Math.floor(now/1000)-1;
const claims=()=>({active:true,iss:cfg.issuer,aud:MCP_RESOURCE,client_id:cfg.clientId,sub:'test-user',kyerp_user_id:'test-user',kyerp_session_id:'test-session',kyerp_tenant:'tenant-a',kyerp_mfa:true,kyerp_consent:true,scope:'erp:system:read erp:filehub:read',iat,exp:iat+600});
const env={KYERP_MCP_ENABLED:'1',KYERP_MCP_ISSUER:cfg.issuer,KYERP_MCP_INTROSPECTION:cfg.introspection,KYERP_MCP_CLIENT_ID:cfg.clientId,KYERP_MCP_INTROSPECTION_ID:cfg.introspectionClientId,KYERP_MCP_INTROSPECTION_SECRET:cfg.introspectionSecret};
test('A01 default off and incomplete issuer configuration fails closed',()=>{assert.equal(readMcpOAuthConfig({}),null);assert.equal(readMcpOAuthConfig({...env,KYERP_MCP_INTROSPECTION:'https://other.invalid/introspect'}),null);assert.equal(readMcpOAuthConfig({...env,KYERP_MCP_INTROSPECTION_SECRET:undefined}),null);assert.ok(readMcpOAuthConfig(env));});
test('A02 dedicated issuer maps approved session and read scopes',()=>{const g=projectIntrospectedGrant(claims(),cfg,now);assert.equal(g?.subject,'test-user');assert.equal(g?.sessionId,'test-session');assert.deepEqual(g?.scopes,['erp:system:read','erp:filehub:read']);});
test('A03 invalid grant fields and token passthrough denied',()=>{for(const bad of [{active:false},{iss:'https://other.invalid'},{aud:'https://api.kyerp.net'},{aud:[MCP_RESOURCE,'https://other.invalid']},{client_id:'other'},{kyerp_mfa:false},{kyerp_consent:false},{sub:'other'},{kyerp_session_id:''},{kyerp_tenant:'../other'},{exp:iat-1},{exp:iat+901},{iat:Math.floor(now/1000)+60},{nbf:Math.floor(now/1000)+60},{scope:'erp:write'},{scope:''}])assert.equal(projectIntrospectedGrant({...claims(),...bad},cfg,now),null);});
test('A04 introspection is fixed endpoint and never forwards raw bearer as authorization',async()=>{const req=new Request(MCP_RESOURCE,{headers:{Authorization:'Bearer synthetic-access-token'}});const g=await introspectMcpRequest(req,cfg,new AbortController().signal,async(url,init)=>{assert.equal(url,cfg.introspection);assert.equal(init?.method,'POST');assert.equal(init?.redirect,'error');assert.match(new Headers(init?.headers).get('Authorization')||'',/^Basic /);assert.equal(new URLSearchParams(String(init?.body)).get('token'),'synthetic-access-token');return Response.json(claims());});assert.equal(g?.subject,'test-user');});
test('A05 introspection outage never becomes authenticated',async()=>{const req=new Request(MCP_RESOURCE,{headers:{Authorization:'Bearer test'}});await assert.rejects(introspectMcpRequest(req,cfg,new AbortController().signal,async()=>new Response('',{status:502})),/OAUTH_INTROSPECTION_UNAVAILABLE/);});
test('A06 oversized JSON rejected even without Content-Length',async()=>{await assert.rejects(readMcpJson(new Response('x'.repeat(17)),16),/BODY_TOO_LARGE/);});
const ok=(data:unknown):PilotResult=>({ok:true,correlationId:'test',data});
const denied=(code:string):PilotResult=>({ok:false,correlationId:'test',code});
const makeService=(list=async()=>ok(['erp_system_status','filehub_health']),call=async(_r:Request,name:unknown,args:unknown)=>ok({name,args}))=>({list,call});
const headers={Authorization:'Bearer test',Accept:'application/json, text/event-stream','Content-Type':'application/json'};
const send=(body:unknown,extra:Record<string,string>={},service=makeService(),gate=async()=>true)=>handleMcpHttp(new Request(MCP_RESOURCE,{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body)}),cfg,service,gate);
const rpc=(method:string,params:Record<string,unknown>={})=>({jsonrpc:'2.0',id:1,method,params});
const modern=(method:string,params:Record<string,unknown>={})=>rpc(method,{...params,_meta:{'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientCapabilities':{}}});
test('T01 protected resource metadata has canonical audience and issuer',async()=>{const r=await handleMcpHttp(new Request(MCP_METADATA),cfg,makeService(),async()=>true);assert.equal(r.status,200);assert.equal((await r.json()).resource,MCP_RESOURCE);});
test('T02 missing bearer provides resource metadata challenge',async()=>{const r=await handleMcpHttp(new Request(MCP_RESOURCE,{method:'POST'}),cfg,makeService(),async()=>true);assert.equal(r.status,401);assert.match(r.headers.get('WWW-Authenticate')||'',/oauth-protected-resource/);});
test('T03 legacy initialize and read-only list',async()=>{const init=await send(rpc('initialize',{protocolVersion:'2025-11-25'}));assert.equal((await init.json()).result.protocolVersion,'2025-11-25');const l=await send(rpc('tools/list'));const result=(await l.json()).result;assert.equal(result.tools.length,2);assert.equal(result.tools[0].annotations.readOnlyHint,true);assert.equal(result.tools[0].inputSchema.additionalProperties,false);});
test('T04 modern discovery and tool routing',async()=>{const d=await send(modern('server/discover'),{'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'server/discover'});assert.equal(d.status,200);assert.equal((await d.json()).result.resultType,'complete');const c=await send(modern('tools/call',{name:'filehub_health',arguments:{}}),{'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'tools/call','Mcp-Name':'filehub_health'});assert.equal((await c.json()).result.structuredContent.name,'filehub_health');});
test('T05 header mismatch stops tool execution',async()=>{let called=0;const r=await send(modern('tools/call',{name:'filehub_health'}),{'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'tools/call','Mcp-Name':'release_history'},makeService(undefined,async()=>{called++;return ok({});}));assert.equal(r.status,400);assert.equal((await r.json()).error.code,-32020);assert.equal(called,0);});
test('T06 modern protocol metadata required',async()=>{const r=await send(rpc('tools/list'),{'MCP-Protocol-Version':'2026-07-28','Mcp-Method':'tools/list'});assert.equal((await r.json()).error.code,-32602);});
test('T07 auth denied on discovery too',async()=>{const r=await send(rpc('initialize'),{},makeService(async()=>denied('UNAUTHORIZED')));assert.equal(r.status,401);});
test('T08 blocked origin, ingress rate and arbitrary method do not invoke tools',async()=>{let called=0;const svc=makeService(undefined,async()=>{called++;return ok({});});assert.equal((await send(rpc('tools/call',{name:'filehub_health'}),{Origin:'https://evil.invalid'},svc)).status,403);assert.equal((await send(rpc('tools/call',{name:'filehub_health'}),{},svc,async()=>false)).status,429);const r=await send(rpc('execute_sql'),{},svc);assert.equal((await r.json()).error.code,-32601);assert.equal(called,0);});
test('T09 unauthorized tool and invalid args never reflected',async()=>{const r=await send(rpc('tools/call',{name:'private-value',arguments:{secret:'sensitive'}}),{},makeService(undefined,async()=>denied('TOOL_NOT_ALLOWED')));assert.doesNotMatch(await r.text(),/private-value|sensitive/);});
test('T10 batch, oversized body, GET and incompatible content rejected',async()=>{assert.equal((await send([rpc('ping')])).status,400);assert.equal((await send(rpc('ping',{blob:'x'.repeat(17000)}))).status,413);assert.equal((await handleMcpHttp(new Request(MCP_RESOURCE),cfg,makeService(),async()=>true)).status,405);assert.equal((await send(rpc('ping'),{'Content-Type':'text/plain'})).status,415);});
test('T11 legacy notification auth and empty response',async()=>{const r=await send({jsonrpc:'2.0',method:'notifications/initialized'});assert.equal(r.status,202);assert.equal(await r.text(),'');});
test('T12 tool outage and rate failure are not success',async()=>{for(const [code,status] of [['TIMEOUT',503],['RATE_LIMITED',429],['FORBIDDEN',403]] as const){const r=await send(rpc('tools/call',{name:'filehub_health'}),{},makeService(undefined,async()=>denied(code)));assert.equal(r.status,status);}});

const browserOrigin='https://client.invalid';
const browserConfig={...cfg,allowedOrigin:browserOrigin};
const browserRequest=(url:string,method:string,extra:Record<string,string>={})=>new Request(url,{method,headers:{Origin:browserOrigin,...extra}});
test('T13 exact-origin browser preflight only negotiates canonical methods and headers',async()=>{
  let invoked=0;
  const svc=makeService(async()=>{invoked++;return ok([]);});
  const gate=async()=>{invoked++;return true;};
  const r=await handleMcpHttp(browserRequest(MCP_RESOURCE,'OPTIONS',{'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization, content-type, mcp-protocol-version, Mcp-Method, Mcp-Name'}),browserConfig,svc,gate);
  assert.equal(r.status,204);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'),browserOrigin);
  assert.equal(r.headers.get('Access-Control-Allow-Methods'),'POST');
  assert.equal(r.headers.get('Access-Control-Allow-Credentials'),null);
  assert.match(r.headers.get('Vary')||'',/Origin/);
  assert.equal(await r.text(),'');
  assert.equal(invoked,0);
  for(const bad of [
    {'Origin':'https://evil.invalid','Access-Control-Request-Method':'POST'},
    {'Origin':'null','Access-Control-Request-Method':'POST'},
    {'Access-Control-Request-Method':'DELETE'},
    {'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'x-kyerp-tenant-slug'},
  ]){
    const denied=await handleMcpHttp(browserRequest(MCP_RESOURCE,'OPTIONS',bad),browserConfig,svc,gate);
    assert.equal(denied.status,403);
    if(bad.Origin)assert.equal(denied.headers.get('Access-Control-Allow-Origin'),null);
  }
  assert.equal(invoked,0);
});
test('T14 allowed browser still needs bearer, receives readable challenge and exact metadata scopes',async()=>{
  let invoked=0;
  const svc=makeService(async()=>{invoked++;return ok([]);});
  const response=await handleMcpHttp(browserRequest(MCP_RESOURCE,'POST'),browserConfig,svc,async()=>true);
  assert.equal(response.status,401);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'),browserOrigin);
  assert.match(response.headers.get('Access-Control-Expose-Headers')||'',/WWW-Authenticate/);
  assert.equal(response.headers.get('Access-Control-Allow-Credentials'),null);
  assert.equal(invoked,0);
  const metadata=await handleMcpHttp(browserRequest(MCP_METADATA,'GET'),browserConfig,svc,async()=>true);
  assert.deepEqual((await metadata.json()).scopes_supported,[...MCP_SCOPES]);
  assert.equal(metadata.headers.get('Access-Control-Allow-Origin'),browserOrigin);
  const forbidden=await handleMcpHttp(browserRequest(MCP_METADATA,'OPTIONS',{'Access-Control-Request-Method':'POST'}),browserConfig,svc,async()=>true);
  assert.equal(forbidden.status,403);
});
test('T15 real browser request obeys limiter and unexpected adapter error is sanitized',async()=>{
  const req=()=>new Request(MCP_RESOURCE,{method:'POST',headers:{...headers,Origin:browserOrigin},body:JSON.stringify(rpc('tools/list'))});
  const limited=await handleMcpHttp(req(),browserConfig,makeService(),async()=>false);
  assert.equal(limited.status,429);
  assert.equal(limited.headers.get('Access-Control-Allow-Origin'),browserOrigin);
  const failed=await handleMcpHttp(req(),browserConfig,makeService(async()=>{throw Error('synthetic private detail');}),async()=>true);
  assert.equal(failed.status,503);
  assert.doesNotMatch(await failed.text(),/synthetic private detail/);
});
