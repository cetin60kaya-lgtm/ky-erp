import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import {previewPricingXlsx,checkPricingXlsxPackage,selectPricingXlsxCell} from "./pricing-xlsx-preview.ts";
const rows=[["MODEL","PLM","RENK","ADET","1 BASKI TUR"],["MODEL A","123","EKRU",1000,8.5]];
function book(change?:(s:XLSX.WorkSheet)=>void){const w=XLSX.utils.book_new(),s=XLSX.utils.aoa_to_sheet(rows);change?.(s);XLSX.utils.book_append_sheet(w,s,"Fiyat");return new Uint8Array(XLSX.write(w,{bookType:"xlsx",type:"array",compression:true}));}
test("typed Excel prices stage exact decimals as review candidates",async()=>{const r=await previewPricingXlsx(book());assert.equal(r.authoritative,false);assert.equal(r.tables[0].rows[0].cells[0].amount,"85000");assert.equal(r.tables[0].rows[0].quantity,1000);});
test("formula and merged rows require review",async()=>{const f=await previewPricingXlsx(book(s=>{s.E2={t:"n",v:8.5,f:"1+1"};}));assert.equal(f.tables.length,0);assert.ok(f.issues.some(x=>x.includes("FORMULA")));const m=await previewPricingXlsx(book(s=>{s["!merges"]=[XLSX.utils.decode_range("A1:B1")];}));assert.equal(m.tables.length,0);});
test("non ZIP and oversized package rejected",async()=>{await assert.rejects(checkPricingXlsxPackage(new Uint8Array(30)));await assert.rejects(checkPricingXlsxPackage(new Uint8Array(2*1024*1024+1)));});
test("declared expansion mismatch is rejected before workbook parse",async()=>{const bytes=book(),v=new DataView(bytes.buffer);for(let i=0;i<bytes.length-46;i++)if(v.getUint32(i,true)===0x02014b50){v.setUint32(i+24,1,true);break;}await assert.rejects(previewPricingXlsx(bytes));});

test("Excel cell preserves exact sheet, model, operation and physical row",async()=>{const p=await previewPricingXlsx(book());const r=selectPricingXlsxCell(p,"Fiyat",1,4);assert.equal(r.actualRow,2);assert.equal(r.cell.amount,"85000");assert.equal(r.authoritative,false);assert.throws(()=>selectPricingXlsxCell(p,"Other",1,4));assert.throws(()=>selectPricingXlsxCell(p,"Fiyat",1,0));});
