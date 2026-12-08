// A sync fingerprint is opaque. The maximum timestamp is not a causal version:
// a deletion or an older dated record may change the fingerprint without advancing it.
export function ikSyncDecision(previous, companyId, version) {
  if (!version) return "ignore";
  if (!previous || previous.companyId !== companyId) return "baseline";
  return previous.version === version ? "ignore" : "refresh";
}
