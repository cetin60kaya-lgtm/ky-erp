import test from "node:test";
import assert from "node:assert/strict";
import {uniqueDriveChanges} from "./file-hub-drive-changes.ts";
const change=(id:string,name:string,modifiedTime="v1")=>({fileId:id,file:{id,name,modifiedTime}});
for (const names of [["invoice.xml","invoice.pdf"],["model.jpg","layout.png","plate.psd"]]) {
  test(names.join(", ")+" repeated page entries reach indexing once per ID",()=>{
    const files=names.map((name,i)=>change(String(i),name));
    assert.deepEqual(uniqueDriveChanges([...files,...structuredClone(files)]),files);
  });
}
test("preserve new versions, renames, distinct IDs, restore and independent connections",()=>{
  const a=change("1","a.psd");
  const events=[a,change("2","a.psd"),change("1","b.psd"),a,change("1","a.psd","v2"),{fileId:"1",removed:true},a];
  assert.deepEqual(uniqueDriveChanges(events),events);
  assert.deepEqual(uniqueDriveChanges([a]),[a]);
});
