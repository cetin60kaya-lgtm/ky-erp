import test from "node:test";
import assert from "node:assert/strict";
import {designQrPath,designDeviceApproved,designRoleAllowed} from "./designEntry.js";
test("only official canonical model QR, no external redirects or token query",()=>{
  assert.equal(designQrPath("https://kyerp.net/mobile/desen/model-1234"),"/mobile/desen/model-1234");
  for(const v of ["https://example.org/mobile/desen/model-1234","https://kyerp.net.evil.test/mobile/desen/model-1234","https://kyerp.net/mobile/desen/model-1234?token=abc","https://kyerp.net/?modelId=model-1234","javascript:alert(1)","https://kyerp.net/mobile/desen/short"])assert.equal(designQrPath(v),"");
});
test("account, occupation, device state and device type must all agree",()=>{
 const a={accountApproved:true,occupation:"MAKINACI",mobileEnabled:true,devices:[{id:"d",kind:"MOBILE",status:"APPROVED"}]},d={deviceId:"d"};
 assert.equal(designDeviceApproved(a,d),true);
 assert.equal(designDeviceApproved({...a,occupation:"PERSONEL"},d),false);
 assert.equal(designDeviceApproved({...a,mobileEnabled:false},d),false);
 assert.equal(designDeviceApproved({...a,accountApproved:false},d),false);
 assert.equal(designDeviceApproved({...a,devices:[{...a.devices[0],status:"REVOKED"}]},d),false);
 assert.equal(designDeviceApproved(a,{deviceId:"other"}),false);
 assert.equal(designRoleAllowed("MAKİNACI"),true);
});
