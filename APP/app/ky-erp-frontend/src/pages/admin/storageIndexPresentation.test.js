import test from "node:test";
import assert from "node:assert/strict";
import {storageIndexState,mergeStorageIndexStatus} from "./storageIndexPresentation.js";
const row=(progress={},extra={})=>({connection_status:"CONNECTED",metadata:{cloudSyncProgress:progress,...extra}});
test("index badge uses verified lease, not stale RUNNING or frontend session",()=>{
 assert.equal(storageIndexState(row({state:"RUNNING",leaseActive:false},{cloudSyncCursor:{}}),null).label,"Beklemede");
 assert.equal(storageIndexState(row({state:"WAITING",leaseActive:true}),null).label,"Aktif tarama");
 assert.equal(storageIndexState(row({state:"COMPLETED",leaseActive:false}),null).label,"Tamamlandı");
 assert.equal(storageIndexState(row({state:"ERROR",leaseActive:true}),null).label,"Hata");
 assert.equal(storageIndexState(row({state:"COMPLETED"},{indexStatusUnavailable:true}),null).label,"Beklemede");
 assert.equal(storageIndexState(row(),{state:"Tarama adımı çalışıyor"}).label,"Beklemede");
 assert.equal(storageIndexState(row(),null).text,"Henüz ilk indeks başlatılmadı.");
});
test("status read failure preserves counters; success refreshes completed delta state without dropping metadata",()=>{
 const before=row({files:120,state:"COMPLETED"},{accountEmail:"example.invalid",cloudDeltaChanges:1});
 const failed=mergeStorageIndexStatus(before,null);
 assert.equal(failed.metadata.cloudSyncProgress.files,120);
 assert.equal(failed.metadata.indexStatusUnavailable,true);
 const next=mergeStorageIndexStatus(failed,{connectionStatus:"CONNECTED",sync:{files:120,state:"COMPLETED",inProgress:false},changeTracking:{checkedAt:"2026-11-28T00:00:00Z",changes:3,unavailable:0,needsFullRescan:false,enabled:true}});
 assert.equal(next.metadata.cloudDeltaChanges,3);
 assert.equal(next.metadata.indexStatusUnavailable,false);
 assert.equal(next.metadata.accountEmail,"example.invalid");
 assert.equal(next.metadata.cloudSyncCursor,null);
});

test("new saved service awaits automatic start",()=>{assert.equal(storageIndexState(row({},{cloudIndexAutoStart:true}),null).text,"İlk indeks otomatik sırada.");});
