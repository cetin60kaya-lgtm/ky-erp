/** Shared tenant-scoped index projection. Historical assets remain addressable
 * by their existing business relations; the general index excludes only
 * unavailable locations of superseded, same-root cloud connections.
 * The aliases a/l/c are fixed internal SQL identifiers, never user input.
 */
export const currentIndexAssetPredicate = `(
  NOT EXISTS (
    SELECT 1 FROM file_hub_locations retired
    JOIN file_hub_connections previous ON previous.id=retired.storage_connection_id
      AND previous.main_company_slug=retired.main_company_slug
    JOIN file_hub_connections canonical ON canonical.main_company_slug=previous.main_company_slug
      AND canonical.provider_type=previous.provider_type
      AND canonical.remote_root_id=previous.remote_root_id
      AND canonical.sync_mode='CLOUD_API' AND canonical.is_active=1
    WHERE retired.main_company_slug=a.main_company_slug AND retired.file_asset_id=a.id
      AND retired.is_available=0 AND previous.is_active=0 AND previous.sync_mode='CLOUD_API'
      AND COALESCE(previous.remote_root_id,'')<>''
  ) OR EXISTS (
    SELECT 1 FROM file_hub_locations current_location
    JOIN file_hub_connections current_connection ON current_connection.id=current_location.storage_connection_id
      AND current_connection.main_company_slug=current_location.main_company_slug AND current_connection.is_active=1
    WHERE current_location.main_company_slug=a.main_company_slug AND current_location.file_asset_id=a.id
  )
)`;

// At most one primary location per asset in general lists and entity views.
// Prefer active storage even while its provider verification is pending.
export const preferredIndexLocationJoin = `LEFT JOIN file_hub_locations l ON l.id=(
  SELECT candidate.id FROM file_hub_locations candidate
  LEFT JOIN file_hub_connections candidate_connection ON candidate_connection.id=candidate.storage_connection_id
    AND candidate_connection.main_company_slug=candidate.main_company_slug
  WHERE candidate.main_company_slug=a.main_company_slug AND candidate.file_asset_id=a.id
    AND candidate.location_role='PRIMARY'
  ORDER BY COALESCE(candidate_connection.is_active,0) DESC, candidate.is_available DESC, candidate.id ASC LIMIT 1
) AND l.main_company_slug=a.main_company_slug`;
