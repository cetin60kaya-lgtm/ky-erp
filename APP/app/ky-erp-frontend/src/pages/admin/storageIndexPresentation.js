// A badge represents the last verified state, not a simulated progress counter.
export function storageIndexState(row,session,now=Date.now()){
 const meta=row.metadata||{},sync=meta.cloudSyncProgress||{};
 const lease=sync.leaseActive??(Date.parse(meta.cloudSyncLeaseUntil||"")>now);
 if(meta.indexStatusUnavailable)return {label:"Beklemede",tone:"waiting",text:"Durum doğrulanamadı; son kayıtlı sayaçlar korunuyor."};
 if(row.connection_status==="ERROR"||sync.state==="ERROR")return {label:"Hata",tone:"error",text:"Tarama hatası kaydedildi; devam konumu korunuyor."};
 if(lease)return {label:"Aktif tarama",tone:"running",text:sync.state==="COMPLETED"&&!sync.inProgress?"Sağlayıcı değişiklikleri kontrol ediliyor.":"Tarama kilidi etkin; son kayıtlı işlem aşağıda."};
 if(session)return {label:"Beklemede",tone:"waiting",text:session.state};
 if(sync.state==="COMPLETED"&&!meta.cloudNeedsFullRescan)return {label:"Tamamlandı",tone:"complete",text:"Ortak dosya indeksi tamamlandı."};
 if(meta.cloudNeedsFullRescan)return {label:"Beklemede",tone:"waiting",text:"Klasör değişikliği için ortak indeks uzlaştırması bekleniyor."};
 if(meta.cloudSyncCursor||sync.inProgress)return {label:"Beklemede",tone:"waiting",text:"Devam konumu kayıtlı; sıradaki kontrollü adım bekleniyor."};
 if(meta.cloudIndexAutoStart)return {label:"Beklemede",tone:"waiting",text:"İlk indeks otomatik sırada."};
 return {label:"Beklemede",tone:"waiting",text:"Henüz ilk indeks başlatılmadı."};
}
export function mergeStorageIndexStatus(row,value){
 const metadata=row.metadata||{};
 if(!value?.sync)return {...row,metadata:{...metadata,indexStatusUnavailable:true}};
 const sync=value.sync,delta=value.changeTracking;
 return {...row,connection_status:value.connectionStatus,last_error:value.lastError,last_sync_at:value.lastSyncAt,
  metadata:{...metadata,indexStatusUnavailable:false,cloudIndexAutoStart:value.autoIndexEnabled??metadata.cloudIndexAutoStart,cloudSyncProgress:sync,cloudSyncCursor:sync.inProgress?(metadata.cloudSyncCursor||{queue:[]}):null,
   ...(value.folderReview?{cloudFolderReviewSummary:value.folderReview}:{}),
   ...(delta?{cloudDeltaCheckedAt:delta.checkedAt,cloudDeltaChanges:delta.changes,cloudDeltaUnavailable:delta.unavailable,cloudNeedsFullRescan:delta.needsFullRescan,cloudChangeTrackingEnabled:delta.enabled}:{})}};
}
