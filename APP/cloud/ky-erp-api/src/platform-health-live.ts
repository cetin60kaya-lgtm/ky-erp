import {collectUnifiedHealth,SCHEMA_TABLES} from './platform-health-readiness.ts';
import {isPlatformHealthOwner} from './platform-health-control.ts';
import {readPlatformSentinelHeartbeatForOwner} from './system-sentinel-cloud.ts';
import {inspectMcpRuntime,type McpRuntimeEnv} from './mcp-runtime-readiness.ts';

/** Website and MCP use the same readers. Tenant and role come from a server-verified principal. */
export async function readCanonicalPlatformHealth(env:Cloudflare.Env&McpRuntimeEnv,principal:{role:string;tenant:string}){
  if(!isPlatformHealthOwner(principal.role))throw Error('OWNER_ONLY');
  const tenant=principal.tenant;
  const report=await collectUnifiedHealth({
    d1:async()=> (await env.DB.prepare('SELECT 1 AS ready').first<{ready:number}>())?.ready===1,
    r2:async()=>Array.isArray((await env.FILES.list({limit:1})).objects),
    schema:async()=>{
      const rows=await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ("+SCHEMA_TABLES.map(()=>'?').join(',')+")").bind(...SCHEMA_TABLES).all<{name:string}>();
      if(!rows.success||!Array.isArray(rows.results))throw Error('SCHEMA_READ_FAILED');
      return rows.results.map(row=>row.name);
    },
    fileHub:async()=>{
      if(!/^[a-z0-9][a-z0-9_-]{0,127}$/.test(tenant))throw Error('SESSION_COMPANY_REQUIRED');
      const rows=await env.DB.prepare('SELECT connection_status,sync_mode,last_sync_at FROM file_hub_connections WHERE main_company_slug=? AND is_active=1 LIMIT 101').bind(tenant).all<Record<string,unknown>>();
      if(!rows.success||!Array.isArray(rows.results))throw Error('FILEHUB_READ_FAILED');
      return rows.results;
    },
    sentinel:()=>readPlatformSentinelHeartbeatForOwner(env,principal.role),
  });
  return {...report,mcp:inspectMcpRuntime(env)};
}
