import test from "node:test";
import assert from "node:assert/strict";
import {dispatchDefaultsFromRecords} from "./e-belge-dispatch-defaults.ts";
test("only stored logistics fields, selected customer address wins and absent values stay empty",()=>{const c={deliveryAddress:"default address",carrierName:"Carrier",driverName:"Driver",vehiclePlate:"Plate",driverId:"private"};assert.deepEqual(dispatchDefaultsFromRecords(c,"customer address",true),{deliveryAddress:"customer address",carrier:"Carrier",driver:"Driver",plate:"Plate"});assert.equal(dispatchDefaultsFromRecords(c,"",true).deliveryAddress,"default address");assert.equal(dispatchDefaultsFromRecords(c,"",false).deliveryAddress,"");assert.deepEqual(dispatchDefaultsFromRecords(null,null,true),{deliveryAddress:"",carrier:"",driver:"",plate:""})});

test("existing carrier tax number can populate company transport without exposing driver identity",()=>{
 const v=dispatchDefaultsFromRecords({carrierName:"Fixture",taxNo:"0000000000",driverId:"private"},"Address",true);
 assert.equal(v.transportMode,"CARRIER");assert.equal(v.carrierTaxNo,"0000000000");assert.ok(!("driverId" in v));
 assert.equal(dispatchDefaultsFromRecords({carrierName:"Fixture",taxNo:"0000000000",transportMode:"OWN"},"Address",true).transportMode,"OWN");
});
