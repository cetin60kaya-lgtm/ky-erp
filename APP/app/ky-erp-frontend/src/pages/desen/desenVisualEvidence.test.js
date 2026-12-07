import test from "node:test";
import assert from "node:assert/strict";
import {GRID,edgeVector,edgeSimilarity,rotateGrid,textEvidence} from "./desenVisualEvidence.js";
test("blank page or uniform artwork cannot establish visual evidence",()=>{assert.equal(edgeVector(Array(GRID*GRID).fill(255)),null);});
test("edge comparison tolerates brightness offset but does not establish identity",()=>{const a=Array.from({length:GRID*GRID},(_,i)=>i%GRID<5?20:180);const b=a.map(x=>x+30);assert.ok(edgeSimilarity(edgeVector(a),edgeVector(b))>.999);assert.equal(edgeSimilarity(edgeVector(a),edgeVector(a.map(x=>255-x))),0);});
test("four rotations preserve grid",()=>{const a=Array.from({length:GRID*GRID},(_,i)=>i);assert.deepEqual(rotateGrid(rotateGrid(rotateGrid(rotateGrid(a)))),a);});
test("text evidence does not confuse substring with model token",()=>{assert.deepEqual(textEvidence("LOKAR REV 2.pdf","LOKAR","LOKAR Ön"),{name:true,pdfText:true});assert.deepEqual(textEvidence("LOKAR2.pdf","LOKAR","LOKARX"),{name:false,pdfText:false});});
