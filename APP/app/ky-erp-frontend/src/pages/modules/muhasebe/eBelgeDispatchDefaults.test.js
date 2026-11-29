import test from "node:test";
import assert from "node:assert/strict";
import {istanbulDispatchClock,applyDispatchDefaults} from "./eBelgeDispatchDefaults.js";
test("Istanbul clock uses local date across UTC midnight",()=>{assert.deepEqual(istanbulDispatchClock(new Date("2026-11-29T21:05:00Z")),{date:"2026-11-30",time:"00:05"})});
test("defaults fill empty fields only unless operator requests explicit overwrite",()=>{const f={partyId:"a",deliveryAddress:"manual",driver:"",plate:"",quantity:"10"};const d={deliveryAddress:"saved",driver:"recorded",plate:"",carrier:"recorded"};assert.deepEqual(applyDispatchDefaults(f,d),{...f,driver:"recorded",carrier:"recorded"});assert.equal(applyDispatchDefaults(f,d,true).deliveryAddress,"saved");assert.equal(applyDispatchDefaults(f,{}),f)});
