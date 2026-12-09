/** REV002 isolated MCP service boundary. NOT an OAuth verifier or registered route.
 * Trusted adapters must verify OAuth signature/introspection, live ERP session and
 * permissions, and call existing domain APIs. No client-supplied tenant or URL.
 */
import { authorizePilotTool, visiblePilotTools, projectSystemHealth, projectFileHubHealth, type VerifiedPrincipal } from './mcp-pilot-read-contract.ts';
import { projectUnifiedPlatformHealth } from './platform-mcp-projection.ts';

const BRANCH = 'codex/model-uretim-kontrol-merkezi-final';
const releaseWorkflows = new Map([
  ['KY ERP Frontend Canonical Deploy', 'FRONTEND'],
  ['KY ERP Worker Canli Yayin', 'WORKER'],
  ['KY ERP Canli Yayin - Hedefli D1 + Worker + Pages', 'BOTH'],
]);
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isSha = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{40}$/.test(v);
const owners = new Set(['SUPER_ADMIN', 'ADMIN']);
const slug = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9][a-z0-9_-]{0,127}$/.test(v);
export type VerifiedGrant = Readonly<{ issuer: string; audience: string; subject: string; sessionId: string; tenant: string; expiresAt: number; scopes: readonly string[] }>;
export type CurrentPrincipal = VerifiedPrincipal & Readonly<{ subject: string; sessionId: string; active: boolean; releaseViewAllowed: boolean }>;
export type PilotToolName = 'erp_system_status' | 'filehub_health' | 'release_history';
export type PilotAudit = Readonly<{ correlationId: string; operation: 'list' | 'call'; tool: PilotToolName | 'UNKNOWN'; outcome: string }>;
export interface PilotDependencies {
  verifyOAuth(request: Request, signal: AbortSignal): Promise<VerifiedGrant | null>;
  currentPrincipal(grant: VerifiedGrant, signal: AbortSignal): Promise<CurrentPrincipal | null>;
  allowRequest(grant: VerifiedGrant, signal: AbortSignal): Promise<boolean>;
  readSystem(grant: VerifiedGrant, signal: AbortSignal): Promise<unknown>;
  // Optional same-platform server reader, never enabled without explicit scope and owner role.
  readPlatformHealth?(grant: VerifiedGrant, signal: AbortSignal): Promise<unknown>;
  readFileHub(grant: VerifiedGrant, signal: AbortSignal): Promise<unknown>;
  readReleaseRuns?(grant: VerifiedGrant, signal: AbortSignal): Promise<unknown>;
  audit(event: PilotAudit): void;
}
export type PilotResult = { ok: true; correlationId: string; data: unknown } | { ok: false; correlationId: string; code: string };
const toolNames = new Set<PilotToolName>(['erp_system_status', 'filehub_health', 'release_history']);
class PilotError extends Error {}
function deny(code: string): never { throw new PilotError(code); }

// Match existing releaseHistory.js workflow names; no CI/merge can imply live.
// The history endpoint shows run evidence ONLY, not current deployment/ancestry.
export function projectReleaseHistory(raw: unknown) {
  if (!Array.isArray(raw) || raw.length > 100) deny('INVALID_DOMAIN_RESPONSE');
  const runs: { runId: number; kind: string; commit: string; evidence: 'WORKFLOW_SUCCESS' }[] = [];
  for (const row of raw) {
    if (!object(row) || row.head_branch !== BRANCH || row.status !== 'completed' || row.conclusion !== 'success') continue;
    const kind = typeof row.name === 'string' ? releaseWorkflows.get(row.name) : undefined;
    if (!kind) continue;
    if (!Number.isSafeInteger(row.id) || Number(row.id) <= 0 || !isSha(row.head_sha)) deny('INVALID_DOMAIN_RESPONSE');
    const runId = Number(row.id);
    if (!runs.some(r => r.runId === runId)) runs.push({ runId, kind, commit: row.head_sha, evidence: 'WORKFLOW_SUCCESS' });
  }
  return { runs: runs.slice(0, 10), currentDeployment: 'NOT_VERIFIED', ancestry: 'NOT_VERIFIED' } as const;
}

export function createPilotService(deps: PilotDependencies, config: { issuer: string; audience: string; timeoutMs?: number }) {
  const issuer = config.issuer, audience = config.audience;
  if (!issuer.startsWith('https://') || !audience.startsWith('https://')) throw new Error('MCP_AUTH_CONFIG_REQUIRED');
  const timeoutMs = config.timeoutMs ?? 3000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 10000) throw new Error('INVALID_TIMEOUT');
  async function execute(request: Request, operation: 'list' | 'call', name?: unknown, args?: unknown): Promise<PilotResult> {
    const correlationId = crypto.randomUUID();
    const tool = typeof name === 'string' && toolNames.has(name as PilotToolName) ? name as PilotToolName : 'UNKNOWN';
    let outcome = 'INTERNAL_ERROR';
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const checkTime = (grant?: VerifiedGrant) => {
      if (abort.signal.aborted) deny('TIMEOUT');
      if (grant && grant.expiresAt <= Date.now()) deny('UNAUTHORIZED');
    };
    const work = async () => {
      if (!/^Bearer [^\s]+$/i.test(request.headers.get('Authorization') || '')) deny('UNAUTHORIZED');
      const grant = await deps.verifyOAuth(request, abort.signal);
      checkTime();
      if (!grant || grant.issuer !== issuer || grant.audience !== audience || !grant.subject || !grant.sessionId || !slug(grant.tenant) || !Number.isFinite(grant.expiresAt) || grant.expiresAt <= Date.now() || !Array.isArray(grant.scopes)) deny('UNAUTHORIZED');
      const principal = await deps.currentPrincipal(grant, abort.signal);
      checkTime(grant);
      if (!principal || principal.active !== true || principal.subject !== grant.subject || principal.sessionId !== grant.sessionId || principal.mainCompanySlug !== grant.tenant || !Array.isArray(principal.scopes)) deny('FORBIDDEN');
      const scoped = { ...principal, scopes: principal.scopes.filter(s => grant.scopes.includes(s)) };
      if (!await deps.allowRequest(grant, abort.signal)) deny('RATE_LIMITED');
      checkTime(grant);
      const allowed: PilotToolName[] = visiblePilotTools(scoped);
      if (deps.readReleaseRuns && scoped.platformReadAllowed && scoped.releaseViewAllowed && owners.has(scoped.role) && scoped.scopes.includes('erp:release:read')) allowed.push('release_history');
      if (operation === 'list') return allowed;
      if (tool === 'UNKNOWN' || !allowed.includes(tool)) deny('TOOL_NOT_ALLOWED');
      if (!object(args) || Object.keys(args).length !== 0) deny('INVALID_TOOL_INPUT');
      if (tool !== 'release_history') authorizePilotTool(scoped, tool, args);
      let data: unknown;
      if (tool === 'erp_system_status') {
        const base = projectSystemHealth(await deps.readSystem(grant, abort.signal));
        checkTime(grant);
        data = deps.readPlatformHealth && owners.has(scoped.role) && scoped.scopes.includes('erp:platform:read')
          ? {...base,platformHealth:projectUnifiedPlatformHealth(await deps.readPlatformHealth(grant,abort.signal))}
          : base;
      }
      else if (tool === 'filehub_health') data = projectFileHubHealth(await deps.readFileHub(grant, abort.signal));
      else data = projectReleaseHistory(await deps.readReleaseRuns!(grant, abort.signal));
      checkTime(grant);
      return data;
    };
    try {
      const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => { abort.abort(); reject(new PilotError('TIMEOUT')); }, timeoutMs); });
      const data = await Promise.race([work(), deadline]);
      outcome = 'OK';
      return { ok: true, correlationId, data };
    } catch (error) {
      // Never expose adapter exceptions, raw mail, token, subject or tenant.
      outcome = error instanceof PilotError ? error.message : 'DOMAIN_OR_AUTH_FAILED';
      return { ok: false, correlationId, code: outcome };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      try { deps.audit({ correlationId, operation, tool, outcome }); } catch { /* no sensitive error logging */ }
    }
  }
  return { list: (r: Request) => execute(r, 'list'), call: (r: Request, name: unknown, args: unknown) => execute(r, 'call', name, args) };
}
