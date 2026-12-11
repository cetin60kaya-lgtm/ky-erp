import test from "node:test";
import assert from "node:assert/strict";
import {partyDefaultsView,replacePartyDefault} from "./e-belge-party-defaults.ts";
const logistics={transportMode:"OWN",carrier:"General",driver:"Driver",plate:"TEST",deliveryAddress:"Address"};
const settings={version:"v1",profiles:[{id:"a",companyId:"a",isDefault:true,vat:"10",scenario:"TEMEL",driver:"A",plate:"A1",custom:"keep"},{id:"b",companyId:"b",isDefault:true,vat:20,scenario:"TICARI",driver:"B"},{id:"g",companyId:"",isDefault:true,vat:20,scenario:"TICARI"}],other:"keep"};
test("exact party overrides general profile, no cross-party leak",()=>{
 const a=partyDefaultsView(settings,"a",logistics);assert.equal(a.source,"PARTY");assert.equal(a.defaults.vatRate,"10");assert.equal(a.defaults.scenario,"TEMELFATURA");assert.equal(a.defaults.driver,"A");assert.equal(partyDefaultsView(settings,"b",logistics).defaults.driver,"B");
 const c=partyDefaultsView(settings,"c",logistics);assert.equal(c.source,"GENERAL");assert.equal(c.defaults.driver,"Driver");
 const d=partyDefaultsView({},"c",logistics);assert.equal(d.source,"STANDARD");assert.equal(d.defaults.vatRate,"20");
});
test("versioned save keeps other caries and legacy fields, invalid profiles fail closed",()=>{
 const defaults=partyDefaultsView(settings,"a",logistics).defaults;
 const next=replacePartyDefault(settings,"a","v1",{...defaults,vatRate:"20",driver:"New driver"},"v2","new");
 assert.equal(next.version,"v2");assert.equal(next.other,"keep");assert.equal(next.profiles[0].custom,"keep");assert.deepEqual(next.profiles[1],settings.profiles[1]);assert.equal(partyDefaultsView(next,"a",logistics).defaults.driver,"New driver");
 assert.throws(()=>replacePartyDefault(settings,"a","old",defaults,"v2","new"),/CONFLICT/);
 assert.throws(()=>replacePartyDefault(settings,"a","v1",{...defaults,vatRate:"-1"},"v2","new"),/INVALID/);
 assert.throws(()=>partyDefaultsView({...settings,profiles:[...settings.profiles,settings.profiles[0]]},"a",logistics),/CONFLICT/);
});

test("new shared workflow profiles have required delivery method and bounded capacity",()=>{
 const defaults=partyDefaultsView({},"a",logistics).defaults;
 const next=replacePartyDefault({},"a","",defaults,"v1","new");
 assert.equal(next.profiles[0].deliveryMethod,"ELDEN_TESLIM");
 const carrier=replacePartyDefault({},"a","",{...defaults,transportMode:"CARRIER"},"v1","new");
 assert.equal(carrier.profiles[0].deliveryMethod,"NAKLIYE");
 const full={version:"v1",profiles:Array.from({length:50},(_,i)=>({id:String(i),companyId:String(i),isDefault:true}))};
 assert.throws(()=>replacePartyDefault(full,"a","v1",defaults,"v2","new"),/INVALID/);
});
test("empty and whitespace profile delivery addresses use the verified customer fallback; stored override remains separate",()=>{
 for(const companyId of ["a",""]){
  for(const address of ["","  ",undefined]){
   const raw={version:"v1",profiles:[{id:"profile",companyId,isDefault:true,deliveryAddress:address}]};
   const view=partyDefaultsView(raw,"a",logistics);assert.equal(view.defaults.deliveryAddress,"Address");assert.equal(view.profileDeliveryAddress,"");
  }
 }
 const next=replacePartyDefault({},"a","",{...partyDefaultsView({},"a",logistics).defaults,deliveryAddress:""},"v1","new");
 assert.equal(next.profiles[0].deliveryAddress,"");assert.equal(partyDefaultsView(next,"a",logistics).defaults.deliveryAddress,"Address");
 const override=replacePartyDefault(next,"a","v1",{...partyDefaultsView(next,"a",logistics).defaults,deliveryAddress:"Alternative"},"v2","new");
 assert.equal(partyDefaultsView(override,"a",logistics).defaults.deliveryAddress,"Alternative");
 assert.equal(partyDefaultsView(override,"a",logistics).profileDeliveryAddress,"Alternative");
});

test("legacy blank logistics inherit all verified company values without storing those values",()=>{
 const company={...logistics,carrierTaxNo:"1234567890"};
 for(const companyId of ["a",""]){
  const raw={version:"v1",profiles:[{id:"profile",companyId,isDefault:true,carrierName:" ",driver:"",plate:" ",carrierTaxNo:"",deliveryAddress:""}]};
  const view=partyDefaultsView(raw,"a",company);
  for(const key of ["carrier","driver","plate","deliveryAddress","carrierTaxNo"] as const){assert.equal(view.defaults[key],company[key]);assert.equal(view.profileLogistics[key],"");}
 }
 const blank={carrier:"",driver:"",plate:"",deliveryAddress:"",carrierTaxNo:""};
 const stored=replacePartyDefault({},"a","",{...partyDefaultsView({},"a",company).defaults,...blank},"v1","new");
 assert.deepEqual(partyDefaultsView(stored,"a",company).profileLogistics,blank);
 assert.equal(partyDefaultsView(stored,"a",{...company,driver:"Updated"}).defaults.driver,"Updated");
 const updated=replacePartyDefault(stored,"a","v1",{...partyDefaultsView(stored,"a",company).defaults,...blank,driver:"Specific"},"v2","new");
 assert.equal(partyDefaultsView(updated,"a",company).defaults.driver,"Specific");
 assert.equal(partyDefaultsView(updated,"a",company).defaults.plate,"TEST");
});

test("invalid carrier VKN has a specific validation code",()=>{
 const defaults=partyDefaultsView({},"a",logistics).defaults;
 for(const carrierTaxNo of ["123","12345678901","abcdefghij"])assert.throws(()=>replacePartyDefault({},"a","",{...defaults,carrierTaxNo},"v1","new"),/DEFAULTS_CARRIER_VKN/);
});
