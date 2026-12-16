import test from "node:test";
import assert from "node:assert/strict";
import {smallDesignPreviewUrl} from "./desenPreviewUrl.js";
test("only canonical private File Hub preview receives the small variant",()=>{
 assert.equal(smallDesignPreviewUrl("/api/file-hub/files/asset-0001/preview"),"/api/file-hub/files/asset-0001/preview?variant=small");
 for(const url of ["https://example.com/image.jpg","/api/desen/workflow/files/id/preview","/api/file-hub/files/id/preview?x=1","blob:abc",""])assert.equal(smallDesignPreviewUrl(url),url);
});
