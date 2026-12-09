import {currentIndexAssetPredicate} from './file-hub-index-projection.ts';
/** Canonical File Hub overview counts. No events, agent data or file content in MCP. */
export async function readFileHubOverviewCounts(db:Cloudflare.Env['DB'],tenant:string){
  if(!/^[a-z0-9][a-z0-9_-]{0,127}$/.test(tenant))throw Error('SESSION_COMPANY_REQUIRED');
  const sql=[
    'SELECT COUNT(*) n FROM file_hub_connections WHERE main_company_slug=? AND is_active=1',
    'SELECT COUNT(*) n FROM file_hub_assets a WHERE a.main_company_slug=? AND '+currentIndexAssetPredicate,
    'SELECT COUNT(*) n FROM file_hub_assets a WHERE a.main_company_slug=? AND '+currentIndexAssetPredicate+' AND NOT EXISTS(SELECT 1 FROM file_hub_relations r WHERE r.file_asset_id=a.id AND r.main_company_slug=a.main_company_slug)',
    "SELECT COUNT(*) n FROM file_hub_assets a WHERE a.main_company_slug=? AND a.status='MISSING' AND "+currentIndexAssetPredicate,
  ];
  const values=await Promise.all(sql.map(query=>db.prepare(query).bind(tenant).first<{n:number}>()));
  const n=values.map(row=>{if(!row||!Number.isSafeInteger(row.n)||row.n<0)throw Error('FILEHUB_COUNT_UNVERIFIED');return row.n;});
  return {connectionCount:n[0],fileCount:n[1],unmatchedCount:n[2],missingCount:n[3]};
}
