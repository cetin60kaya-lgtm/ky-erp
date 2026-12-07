// Visual ranking is evidence for review only, never model identity or approval.
// Compare bounded, contrast-normalized edge grids at several scales/rotations.
export const GRID=16;
export function edgeVector(gray,n=GRID){
 if(gray.length!==n*n)return null;
 const out=[];
 for(let y=1;y<n-1;y++)for(let x=1;x<n-1;x++){
  const i=y*n+x;out.push(gray[i+1]-gray[i-1],gray[i+n]-gray[i-n]);
 }
 const energy=Math.sqrt(out.reduce((sum,v)=>sum+v*v,0)/out.length);
 if(energy<8)return null;
 return out.map(v=>v/(energy*Math.sqrt(out.length)));
}
export function edgeSimilarity(a,b){
 if(!a||!b||a.length!==b.length)return null;
 return Math.max(0,Math.min(1,a.reduce((sum,v,i)=>sum+v*b[i],0)));
}
export function rotateGrid(values,n=GRID){return values.map((_,i)=>values[(n-1-i%n)*n+Math.floor(i/n)]);}
export function textEvidence(name,model,text){
 const norm=v=>String(v||"").normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/ı/g,"i").toUpperCase().replace(/[^A-Z0-9]+/g," ").trim();
 const needle=norm(model),has=v=>needle.length>=4&&(" "+norm(v)+" ").includes(" "+needle+" ");
 return {name:has(name),pdfText:has(text)};
}
function gridFor(canvas,sx,sy,sw,sh){
 const tile=document.createElement("canvas");tile.width=GRID;tile.height=GRID;
 const ctx=tile.getContext("2d",{willReadFrequently:true});
 ctx.fillStyle="#fff";ctx.fillRect(0,0,GRID,GRID);ctx.drawImage(canvas,sx,sy,sw,sh,0,0,GRID,GRID);
 const data=ctx.getImageData(0,0,GRID,GRID).data;
 return Array.from({length:GRID*GRID},(_,i)=>data[i*4]*.299+data[i*4+1]*.587+data[i*4+2]*.114);
}
function regions(canvas,scales){
 const result=[];
 for(const scale of scales){
  const w=canvas.width*scale,h=canvas.height*scale;
  for(const x of scale===1?[0]:[0,.5,1])for(const y of scale===1?[0]:[0,.5,1]){
   const sx=(canvas.width-w)*x,sy=(canvas.height-h)*y;
   result.push({gray:gridFor(canvas,sx,sy,w,h),x:sx/canvas.width,y:sy/canvas.height,w:scale,h:scale});
  }
 }
 return result;
}
export function compareCanvases(cover,page){
 const targets=regions(cover,[1,.6]).flatMap(region=>{
  let g=region.gray;const vectors=[];for(let i=0;i<4;i++){const edge=edgeVector(g);if(edge)vectors.push(edge);g=rotateGrid(g);}return vectors;
 });
 let best=null;
 for(const region of regions(page,[1,.65,.4,.22])){
  const edge=edgeVector(region.gray);if(!edge)continue;
  for(const target of targets){const score=edgeSimilarity(target,edge);if(score!==null&&(!best||score>best.score))best={score,x:region.x,y:region.y,w:region.w,h:region.h};}
 }
 return best;
}
export async function renderVisualComparison(coverBlob,pdfBlob,name,modelName){
 if(!coverBlob.type.startsWith("image/")||pdfBlob.type!=="application/pdf"||coverBlob.size>8*1024*1024||pdfBlob.size>12*1024*1024)throw Error("Karşılaştırma kaynak biçimi veya boyutu geçersiz.");
 const bitmap=await createImageBitmap(coverBlob);
 const cover=document.createElement("canvas"),ratio=Math.min(1,900/Math.max(bitmap.width,bitmap.height));cover.width=Math.max(1,Math.round(bitmap.width*ratio));cover.height=Math.max(1,Math.round(bitmap.height*ratio));cover.getContext("2d").drawImage(bitmap,0,0,cover.width,cover.height);bitmap.close();
 const pdf=await import("pdfjs-dist");const worker=await import("pdfjs-dist/build/pdf.worker.min.mjs?url");pdf.GlobalWorkerOptions.workerSrc=worker.default;
 const doc=await pdf.getDocument({data:new Uint8Array(await pdfBlob.arrayBuffer()),isEvalSupported:false,enableXfa:false}).promise;
 try{
  let best=null,content="",pages=[];
  for(let i=1;i<=Math.min(3,doc.numPages);i++){
   const p=await doc.getPage(i),v=p.getViewport({scale:1}),viewport=p.getViewport({scale:Math.min(2,1100/Math.max(v.width,v.height))});
   const canvas=document.createElement("canvas");canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
   await p.render({canvas,canvasContext:canvas.getContext("2d"),viewport}).promise;
   content+=(await p.getTextContent()).items.map(x=>x.str||"").join(" ")+" ";
   const match=compareCanvases(cover,canvas);
   if(match&&(!best||match.score>best.score))best={...match,page:i};
   pages.push({page:i,image:canvas.toDataURL("image/jpeg",.82)});
   p.cleanup();
  }
  return {cover:cover.toDataURL("image/jpeg",.85),pages,best,evidence:textEvidence(name,modelName,content),totalPages:doc.numPages};
 }finally{await doc.destroy();}
}
