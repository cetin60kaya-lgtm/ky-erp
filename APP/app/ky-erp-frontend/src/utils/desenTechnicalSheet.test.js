import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {PREVIEW_ONLY,SHEET_PIXELS,buildTechnicalSheet,containImage,makeSheetPdf,renderTechnicalSheet,setSheetJpegDensity,sheetOriginalSource} from "../components/shared/desenTechnicalSheet.js";

const modelId="fixture-model-001", areaId="fixture-area-001",imageId="fixture-image-011",tenant="fixture-tenant";
const official="https://kyerp.net/mobile/desen/"+modelId;
const identity={id:modelId,source:"CANONICAL_MODEL_RECORDS",qrUrl:official,modelName:"Test desen",companyName:"Test firma"};
const makeDesign=channels=>({id:modelId,operations:[{id:areaId,printAreaName:"Ön",printAreaCode:"FRONT",channels}]});
const dto=(channels,plates,originalReady=true)=>buildTechnicalSheet({identity,modelId,design:makeDesign(channels),areaId,plates,originalReady});
const approved=(entries,revision=2,sourceRevised=false)=>({id:"plate-1",revision,sourceRevised,entries});
const measurement=(overrides={})=>({modelId,printArea:"FRONT",sizeLabel:"B1",widthCm:21.4,heightCm:17.2,garmentSizes:["S","M"],...overrides});
const plates=(...rows)=>({modelId,plates:rows});

test("mono-size preview uses only exact approved same-model and same-area measured entries",()=>{
  const result=dto([{rawName:"Beyaz",sequence:2,colorCode:"11-0602 TCX"}],plates(
    approved([measurement(),measurement({modelId:"fixture-model-002"})]),approved([measurement({widthCm:90})],3,true),
    approved([measurement({printArea:"BACK"})]),approved([measurement({widthCm:50})],0),
    {...approved([]),suggestions:[measurement({widthCm:88})]}));
  assert.deepEqual(result.dimensions,[{width:21.4,height:17.2,part:"",variant:"B1",garment:"S, M"}]);
  assert.equal(result.measurementRevisions,"2");
  assert.equal(result.qr,official);
  assert.equal(result.channels[0].pantone,"11-0602 TCX");
  assert.match(result.notes[0],/PSD spot maskeleri.+doğrulanmaz/);
});

test("multiple print sizes stay separate while wrong scope and incomplete measurements do not appear",()=>{
  const entries=[measurement(),measurement({sizeLabel:"B2",widthCm:23.1,allGarmentSizes:true}),measurement({widthCm:""}),measurement({garmentSizes:[]}),measurement()];
  assert.deepEqual(dto([],plates(approved(entries))).dimensions.map(x=>x.variant),["B1","B2"]);
  assert.equal(dto([],{...plates(approved(entries)),modelId:"fixture-wrong-model"}).dimensions.length,0);
  assert.equal(dto([],plates(approved(Array.from({length:11},(_,i)=>measurement({widthCm:i+20}))))).overflow,true);
});

test("14 spot + 2 base rows fit in the stored sequence without generated masks or fabricated Pantone",()=>{
  const spots=Array.from({length:14},(_,i)=>({sequence:i+3,rawName:"Renk "+(i+1),colorCode:i===0?"Bilinmiyor":"13-1109 TCX"}));
  const channels=[...spots,{sequence:2,rawName:"BYZ FON",channelType:"WHITE_BASE"},{sequence:1,rawName:"ŞEFFAF",channelType:"TRANSPARENT"}];
  const result=dto(channels,plates());
  assert.equal(result.channels.length,16);
  assert.deepEqual(result.channels.slice(0,3).map(x=>x.label),["ŞEFFAF","BYZ FON","Renk 1"]);
  assert.equal(result.channels[2].pantone,"");
  assert.equal(result.overflow,false);
  assert.equal(dto([...channels,{rawName:"Fazla renk"}],plates()).overflow,true);
});

test("missing JPG/PSD remains an explicitly marked preview and never invents rows",()=>{
  const result=dto([],plates(),false);
  assert.equal(result.channels.length,0);
  assert.equal(result.dimensions.length,0);
  assert.match(result.notes.join(" "),/RGB kaynak görseli okunamadı/);
  assert.match(PREVIEW_ONLY,/ÜRETİM ÇIKTISI DEĞİL/);
  assert.equal(buildTechnicalSheet({identity:{...identity,qrUrl:"https://example.invalid/qr"},modelId,design:makeDesign([]),areaId}),null);
});

test("only the exact model image is read through original trusted app routes, never thumbnail/cache/public URLs",()=>{
  const r2={id:imageId,role:"MODEL_IMAGE",contentType:"image/jpeg",storageKey:"desen/models/"+tenant+"/"+modelId+"/"+imageId+"-x.jpg",
    previewUrl:"/api/desen/workflow/files/"+imageId+"/preview"};
  const model=mainImage=>({id:modelId,mainImage,files:[mainImage]});
  assert.deepEqual(sheetOriginalSource(model(r2),modelId,tenant),{path:r2.previewUrl.slice(4),mime:"image/jpeg",sha256:""});
  const cloud={...r2,fileHubAssetId:imageId,sourceSha256:"ab".repeat(32),previewUrl:"https://example.invalid/wrong"};
  assert.match(sheetOriginalSource(model(cloud),modelId,tenant).path,/\/model-files\/fixture-model-001\/file\//);
  assert.equal(sheetOriginalSource(model({...cloud,sourceSha256:""}),modelId,tenant),null);
  assert.equal(sheetOriginalSource(model({...r2,previewUrl:"https://example.invalid/"}),modelId,tenant),null);
  assert.equal(sheetOriginalSource(model(r2),modelId,"other"),null);
  assert.equal(sheetOriginalSource({...model(r2),files:[]},modelId,tenant),null);
});

test("A4 renderer passes the official URL only to the local QR renderer and contains full RGB without crop",()=>{
  assert.deepEqual(containImage(600,300,10,20,300,400),{x:10,y:145,width:300,height:150});
  assert.deepEqual(containImage(200,800,10,20,300,400),{x:110,y:20,width:100,height:400});
  const qr={}, draw=[], words=[];
  const ctx={fillRect(){},fillText(s){words.push(s);},measureText(s){return {width:s.length*8};},drawImage(...args){draw.push(args);}};
  const canvas={getContext:()=>ctx};
  const rgb={width:600,height:300};
  const element={querySelector:()=>qr};
  class Renderer {constructor(target,options){assert.equal(target,element);assert.equal(options.text,official);target.firstChild=qr;}}
  renderTechnicalSheet({canvas,sheet:dto([],plates()),rgb,document:{createElement:()=>element},qrRenderer:Renderer});
  assert.deepEqual({width:canvas.width,height:canvas.height},SHEET_PIXELS);
  assert.equal(draw[0][0],rgb);
  assert.equal(draw[0][3]/draw[0][4],2);
  assert.equal(draw[1][0],qr);
  assert.ok(words.includes(PREVIEW_ONLY));
  assert.throws(()=>renderTechnicalSheet({canvas,sheet:dto([],plates()),rgb,document:{createElement:()=>({})}}),/Resmî QR/);
});

test("JPEG metadata is 300 dpi and direct PDF has a valid one-page A4 object and byte-accurate offsets",async()=>{
  const noHeader=Uint8Array.of(255,216,255,217);
  const jpeg=setSheetJpegDensity(noHeader);
  assert.deepEqual([...jpeg.slice(13,18)],[1,1,44,1,44]);
  assert.equal(jpeg.length,22);
  const density96=jpeg.slice();density96.set([1,0,96,0,96],13);
  assert.deepEqual(setSheetJpegDensity(density96),jpeg);
  const blob=makeSheetPdf(jpeg);
  const bytes=new Uint8Array(await blob.arrayBuffer());
  const pdf=new TextDecoder("latin1").decode(bytes);
  assert.equal(blob.type,"application/pdf");
  assert.match(pdf,/\/Count 1/);
  assert.match(pdf,/\/MediaBox \[0 0 595\.2756 841\.8898\]/);
  assert.match(pdf,/\/Width 2480 \/Height 3508/);
  const xref=Number(pdf.match(/startxref\n(\d+)/)[1]);
  assert.equal(pdf.slice(xref,xref+4),"xref");
  for(const [i,row] of pdf.slice(xref).split("\n").slice(3,8).entries())
    assert.equal(pdf.slice(Number(row.slice(0,10)),Number(row.slice(0,10))+7),`${i+1} 0 obj`);
});

test("feature mounts only under the authenticated Model 360 DESEN permission gate, with read-only endpoints",()=>{
  const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");
  const modal=read("../components/shared/Model360Modal.jsx");
  const ui=read("../components/shared/Model360TechnicalSheet.jsx");
  assert.match(modal,/tab==="design"&&\(canDesign\?<section>[\s\S]*?<Model360TechnicalSheet /);
  assert.match(ui,/apiFetch\("\/desen\/plates\/model\//);
  assert.doesNotMatch(ui,/method:\s*["'](?:POST|PUT|DELETE|PATCH)|apiPost|openai|qrcode\.com|\/preview\/request/);
});
