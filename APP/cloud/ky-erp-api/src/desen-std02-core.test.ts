import test from "node:test";
import assert from "node:assert/strict";
import {std02Match,std02Result,std02Customer,std02Id} from "./desen-std02-core.ts";
import {model360QrUrl,model360PublicIdentity} from "./model-360-identity-core.ts";
const model={id:"model-0001",model_name:"SAMPLE",model_code:"CODE-123",company_id:"firm-1",status:"ACTIVE"};
test("same customer and exact model reuses identity",()=>assert.equal(std02Match([model],"firm-1","sample","").row?.id,model.id));
test("same name different firm is not reused",()=>assert.equal(std02Match([model],"firm-2","sample","").row,null));
test("unassigned same-name model stops creation",()=>assert.equal(std02Match([{...model,company_id:""}],"firm-1","SAMPLE","").error,"MODEL_DUPLICATE_REVIEW"));
test("duplicate and archive stop creation",()=>{
 assert.equal(std02Match([model,{...model,id:"model-0002"}],"firm-1","SAMPLE","").error,"MODEL_DUPLICATE_REVIEW");
 assert.equal(std02Match([{...model,status:"ARCHIVE"}],"firm-1","SAMPLE","").error,"MODEL_ARCHIVED_REVIEW");
});
test("explicit unknown or wrong customer ID fails closed",()=>{
 assert.equal(std02Match([model],"firm-2","SAMPLE",model.id).error,"MODEL_ID_CONFLICT");
 assert.equal(std02Match([model],"firm-1","SAMPLE","unknown-id").error,"MODEL_ID_NOT_FOUND");
});
test("code-only collision is not treated as model name",()=>assert.equal(std02Match([model],"firm-1","CODE-123","").error,"MODEL_CODE_CONFLICT"));
test("QR is stable across name or customer change; no token",()=>{
 assert.equal(model360PublicIdentity(model).qrUrl,model360PublicIdentity({...model,model_name:"RENAMED",company_id:"firm-2"}).qrUrl);
 assert.equal(model360QrUrl(model.id),"https://kyerp.net/mobile/desen/model-0001");
 assert.equal(model360QrUrl("x?token=bad"),"");
});
test("model proof is not file proof",()=>{
 const result=std02Result({requestId:"request-001",modelId:model.id,status:"MODEL_VERIFIED"});
 assert.equal(result.imageIndexStatus,"PENDING");assert.equal(result.imageFileId,null);assert.equal(result.modelFolderId,null);
 assert.equal(result.qrUrl,"https://kyerp.net/mobile/desen/model-0001");
});
test("only active customer-type eligibility is classified, not supplier",()=>{
 assert.equal(std02Customer({company_type:"MÜŞTERİ"}),true);
 assert.equal(std02Customer({company_type:"BOTH"}),true);
 assert.equal(std02Customer({company_type:"SUPPLIER"}),false);
 assert.equal(std02Id("request-001"),true);assert.equal(std02Id("bad?id"),false);
});
