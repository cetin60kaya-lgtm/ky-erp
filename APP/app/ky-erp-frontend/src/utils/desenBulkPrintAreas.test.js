import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildBulkPrintAreas} from "../pages/desen/desenPrintAreas.js";

test("mixed selected bulk files retain distinct matching print areas and deduplicate areas", () => {
  const selected = [
    {id:"front-image",suggestedRole:"MODEL_IMAGE",suggestedPrintAreaCode:"FRONT",suggestedPrintAreaName:"Ön"},
    {id:"back-image",suggestedRole:"MODEL_IMAGE",suggestedPrintAreaCode:"BACK",suggestedPrintAreaName:"Arka"},
    {id:"back-channel",suggestedRole:"CHANNEL_IMAGE",suggestedPrintAreaCode:"BACK",suggestedPrintAreaName:"Arka"},
    {id:"sleeve-layout",suggestedRole:"PLACEMENT_FILE",suggestedPrintAreaCode:"RIGHT_SLEEVE",suggestedPrintAreaName:"Sağ Kol"},
    {id:"neck",suggestedPrintAreaCode:"NECK_LABEL",suggestedPrintAreaName:"Ense Etiket"},
  ];
  const original = structuredClone(selected);
  const {files,operations} = buildBulkPrintAreas(selected);
  assert.deepEqual(files,[
    {queueId:"front-image",role:"MODEL_IMAGE",printAreaCode:"FRONT"},
    {queueId:"back-image",role:"MODEL_IMAGE",printAreaCode:"BACK"},
    {queueId:"back-channel",role:"CHANNEL_IMAGE",printAreaCode:"BACK"},
    {queueId:"sleeve-layout",role:"PLACEMENT_FILE",printAreaCode:"RIGHT_SLEEVE"},
    {queueId:"neck",role:"OTHER",printAreaCode:"NECK_LABEL"},
  ]);
  assert.deepEqual(operations,[
    {printAreaCode:"FRONT",printAreaName:"Ön",channels:[]},
    {printAreaCode:"BACK",printAreaName:"Arka",channels:[]},
    {printAreaCode:"RIGHT_SLEEVE",printAreaName:"Sağ Kol",channels:[]},
    {printAreaCode:"NECK_LABEL",printAreaName:"Ense Etiket",channels:[]},
  ]);
  assert.deepEqual(selected,original);
});

test("unknown area falls back to front only if no canonical label identifies an area", () => {
  const p=buildBulkPrintAreas([
    {id:"empty"},
    {id:"unknown",suggestedPrintAreaCode:"NOT_A_CODE",suggestedPrintAreaName:"custom"},
    {id:"label",suggestedPrintAreaName:"  SOL KOL "},
    {id:"valid",suggestedPrintAreaCode:" other ",suggestedPrintAreaName:"Ön"},
  ]);
  assert.deepEqual(p.files.map(x=>x.printAreaCode),["FRONT","FRONT","LEFT_SLEEVE","OTHER"]);
  assert.deepEqual(p.operations.map(x=>x.printAreaName),["Ön","Sol Kol","Diğer"]);
  assert.deepEqual(buildBulkPrintAreas([]),{files:[],operations:[]});
});

test("active bulk inbox filters selected files and submits area-aware payload with unchanged model identity", () => {
 const s=readFileSync(new URL("../pages/desen/DesenModelMasasi.jsx",import.meta.url),"utf8");
 const bulk=s.slice(s.indexOf("const bulkSave"),s.indexOf("const result = await processDesignInboxBulk"));
 assert.match(bulk,/selectedIds\.includes\(fileItem\.id\).*READY.*DUPLICATE/);
 assert.match(bulk,/modelCode: item\.modelName,[\s\S]*modelName: item\.modelName,[\s\S]*groupKey: item\.id/);
 assert.match(bulk,/\.\.\.buildBulkPrintAreas\(selectedFiles\)/);
 assert.doesNotMatch(bulk,/printAreaCode: "FRONT"/);
});
