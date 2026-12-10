import test from "node:test";
import assert from "node:assert/strict";
import {draftReviewIssues} from "./eBelgeDraftReview.js";
test("only canonical internal blockers prevent internal approval",()=>{
 assert.deepEqual(draftReviewIssues({blockingWarnings:[],warnings:["source proof"]}),[]);
 assert.deepEqual(draftReviewIssues({blockingWarnings:["price","VAT","price"]}),["price","VAT"]);
 for(const p of [null,{}, {blockingWarnings:[null]}, {blockingWarnings:[""]}])assert.equal(draftReviewIssues(p).length,1);
});
