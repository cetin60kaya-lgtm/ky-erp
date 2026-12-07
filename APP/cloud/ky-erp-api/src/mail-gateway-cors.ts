import { cors } from "hono/cors";

// The production mail gateway wraps all /api/* requests and terminates OPTIONS
// before the canonical inner shell sees them. Keep a fixed allowlist, never
// reflect arbitrary requested headers, and leave authorization to the routes.
export const EMPLOYEE_DEVICE_HEADERS = [
  "X-KYERP-Employee-Device", "X-KYERP-Employee-Timestamp",
  "X-KYERP-Employee-Nonce", "X-KYERP-Employee-Signature",
];
export function createMailGatewayCors(allowedOrigin:(origin:string)=>string|undefined) {
  return cors({
    origin:allowedOrigin,
    allowMethods:["GET","POST","PATCH","PUT","DELETE","HEAD","OPTIONS"],
    allowHeaders:["Accept","Authorization","Content-Type","X-KYERP-Tenant-Slug","X-KYERP-Device","X-KYERP-Push-Device","X-KYERP-Push-Token","X-KYERP-Security-Timestamp","X-KYERP-Security-Signature","X-KYERP-Security-App-Version",...EMPLOYEE_DEVICE_HEADERS],
    exposeHeaders:["Content-Length","Content-Type","ETag","X-Request-Id"],
    maxAge:600,
    credentials:true,
  });
}
