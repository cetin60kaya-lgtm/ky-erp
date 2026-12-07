
import test from "node:test";
import assert from "node:assert/strict";
import {deviceCounts,deviceLabelParts,filteredDevices,deviceStatus} from "./desenDeviceList.js";
const rows=[{id:"a",label:"Örnek Kişi - Telefon A",kind:"MOBILE",status:"PENDING"},{id:"b",label:"Örnek B - Telefon B",kind:"MOBILE",status:"APPROVED"},{id:"c",label:"Örnek C",kind:"WORKPLACE",status:"DENIED"},{id:"d",label:"Örnek D",kind:"MOBILE",status:"APPROVED",revoked_at:"2026-12-07"}];
test("device list shows actual counts, status filters and Turkish search",()=>{
 assert.deepEqual(deviceCounts(rows),{ALL:4,PENDING:1,APPROVED:1,DENIED:1,REVOKED:1});
 assert.equal(deviceStatus(rows[3]),"REVOKED");
 assert.deepEqual(filteredDevices(rows,"APPROVED","telefon b").map(d=>d.id),["b"]);
 assert.deepEqual(filteredDevices(rows,"ALL","ÖRNEK KİŞİ").map(d=>d.id),["a"]);
 assert.deepEqual(deviceLabelParts(rows[0]),{person:"Örnek Kişi",device:"Telefon A",kind:"Telefon"});
 assert.equal(deviceLabelParts(rows[2]).device,"Bilgisayar");
});
