/** REV001 candidate, NOT a transport, token verifier, or registered Worker route.
 * The caller must obtain the principal from server-side verified MCP OAuth and
 * canonical ERP session/role/tenant policy on EACH request; never from tool JSON.
 * Only projections of the existing /api/health and /api/file-hub/overview
 * contracts. Release history remains unavailable until its canonical source is
 * established. No direct D1, shell, network, or persistence here.
 */
import { canReadOwnCompanyStorage } from './file-hub-company-owner-access.ts';

export const PILOT_TOOLS = ['erp_system_status', 'filehub_health'] as const;
export type PilotTool = typeof PILOT_TOOLS[number];
export type VerifiedPrincipal = Readonly<{
  role: string;
  mainCompanySlug: string;
  scopes: readonly string[];
  platformReadAllowed: boolean;
  storageViewAllowed: boolean;
  systemViewAllowed: boolean;
}>;
type JsonRecord = Record<string, unknown>;
const record = (value: unknown): value is JsonRecord => !!value && typeof value === 'object' && !Array.isArray(value);
const emptyInput = (value: unknown): boolean => record(value) && Object.keys(value).length === 0;
const roles = new Set(['SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN']);
const slug = (value: string): boolean => /^[a-z0-9][a-z0-9_-]{0,127}$/.test(value);

export function visiblePilotTools(principal: VerifiedPrincipal | null): PilotTool[] {
  if (!principal || !principal.platformReadAllowed || !slug(principal.mainCompanySlug) || !roles.has(principal.role)) return [];
  return PILOT_TOOLS.filter(tool => tool === 'erp_system_status'
    ? principal.systemViewAllowed && principal.scopes.includes('erp:system:read')
    : principal.storageViewAllowed && principal.scopes.includes('erp:filehub:read') && canReadOwnCompanyStorage(principal, principal.mainCompanySlug));
}
export function authorizePilotTool(principal: VerifiedPrincipal | null, tool: unknown, input: unknown): PilotTool {
  if (!principal || !visiblePilotTools(principal).some(allowed => allowed === tool)) throw new Error('TOOL_NOT_ALLOWED');
  if (!emptyInput(input)) throw new Error('INVALID_TOOL_INPUT');
  return tool as PilotTool;
}
export function projectSystemHealth(payload: unknown) {
  if (!record(payload) || payload.ok !== true || payload.service !== 'ky-erp-api' || payload.database !== 'd1') throw new Error('UNVERIFIED_HEALTH');
  // Static health marker is NOT a DB connectivity check or deployed commit proof.
  return { service: 'ky-erp-api', health: 'RESPONDED', databaseType: 'd1', databaseConnectivity: 'NOT_VERIFIED', deployedRevision: 'NOT_VERIFIED' } as const;
}
const count = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('INVALID_DOMAIN_RESPONSE');
  return value;
};
export function projectFileHubHealth(payload: unknown) {
  if (!record(payload) || payload.ok !== true || !record(payload.data)) throw new Error('UNVERIFIED_FILEHUB');
  const data = payload.data;
  return { connectionCount: count(data.connectionCount), fileCount: count(data.fileCount), unmatchedCount: count(data.unmatchedCount), missingCount: count(data.missingCount), physicalProvider: 'NOT_VERIFIED' } as const;
}
