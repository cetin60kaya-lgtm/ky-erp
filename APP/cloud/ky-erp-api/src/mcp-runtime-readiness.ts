import {readMcpOAuthConfig,type McpOAuthEnv,MCP_RESOURCE,MCP_SCOPES} from './mcp-external-oauth.ts';

export type McpLimitBinding={limit(input:{key:string}):Promise<{success:boolean}>};
export type McpRuntimeEnv=McpOAuthEnv&{KYERP_MCP_RATE_LIMITER?:McpLimitBinding};

/** The same prerequisite check drives HTTP admission and the owner's health display.
 * Never expose issuer credentials, client IDs, token, user/tenant IDs, or raw exceptions.
 * Configuration presence is not external OAuth, limiter, SDK or client interoperability proof.
 */
export function resolveMcpRuntime(env:McpRuntimeEnv){
  const enabled=env.KYERP_MCP_ENABLED==='1';
  const config=readMcpOAuthConfig(env);
  const limiter=env.KYERP_MCP_RATE_LIMITER;
  const limiterConfigured=!!limiter&&typeof limiter.limit==='function';
  const state=!enabled?'DISABLED':!config?'OAUTH_CONFIGURATION_REQUIRED':!limiterConfigured?'RATE_LIMIT_BINDING_REQUIRED':'CLIENT_ACCEPTANCE_REQUIRED';
  const summary={
    state,enabled,oauthConfigured:!!config,limiterConfigured,
    endpoint:MCP_RESOURCE,
    transport:'READ_ONLY_HTTP_PILOT',
    supportedScopes:[...MCP_SCOPES],
    explicitUserGrantRequired:true,
    clientAcceptance:'NOT_VERIFIED',
    lastClientReceipt:null,
    cost:'UNKNOWN',
  } as const;
  return {config,limiter:limiterConfigured?limiter:null,summary};
}
export function inspectMcpRuntime(env:McpRuntimeEnv){return resolveMcpRuntime(env).summary;}
