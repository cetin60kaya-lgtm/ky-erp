type Row = Record<string, any>;
const code = (value: unknown) => String(value ?? "").trim().toUpperCase();
const granted = (value: unknown) => value === true || value === 1 || value === "1";

export function accountingAccess(user: Row, method: string, path: string) {
  if (["SUPER_ADMIN", "ADMIN"].includes(code(user.role))) return true;
  const permission = (Array.isArray(user.permissions) ? user.permissions : []).find((row: Row) => code(row.moduleKey || row.module_key) === "MUHASEBE");
  const can = (name: string) => granted(permission?.[`can${name}`] ?? permission?.[`can_${name.toLowerCase()}`]);
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return can("View") || (!permission && ["MUHASEBE", "ACCOUNTING"].includes(code(user.role)));
  if (!can("View")) return false;
  if (method === "DELETE") return can("Delete");
  if (/\/(finalize|approve|reject|send|close|reopen)$/.test(path)) return can("Approve");
  // Price transfer returns a verified editor patch; it creates no record. Only this exact POST uses update permission.
  if (method === "POST" && path === "/api/muhasebe/pricing/source-line-reference/transfer") return can("Update");
  if (["PATCH", "PUT"].includes(method)) return can("Update");
  return can("Create");
}

export function accountingTenantCandidates(query: string, header: string, body: Row) {
  const normalize = (value: unknown) => String(value ?? "").trim().toLowerCase();
  return [...new Set([query, header, body.mainCompanySlug || body.main_company_slug || body.mainCompanyId].map(normalize).filter(Boolean))];
}

/** Company-scoped accounting previews must never use company-admin role as a cross-tenant bypass. */
export function accountingTenantReadAllowed(user: Row, requestedTenant: unknown): boolean {
  const tenant = String(requestedTenant ?? "").trim().toLowerCase();
  if (!tenant) return false;
  if (["SUPER_ADMIN", "ADMIN"].includes(code(user?.role))) return true;
  const own = String(user?.mainCompanySlug || user?.main_company_slug || user?.security?.main_company_slug || "")
    .trim().toLowerCase();
  return Boolean(own) && own === tenant;
}
