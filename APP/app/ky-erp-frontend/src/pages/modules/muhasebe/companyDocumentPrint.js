// Print only pages rendered from the already verified original PDF bytes.
import {originalPdfBlob} from './companyDocumentBrowserCore.js';
export async function printOriginalPdf(blob,isCurrent){
 const original=await originalPdfBlob(blob);
 if(!isCurrent())return false;
 const pdfjs=await import('pdfjs-dist');
 const worker=await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
 pdfjs.GlobalWorkerOptions.workerSrc=worker.default;
 const task=pdfjs.getDocument({data:new Uint8Array(await original.arrayBuffer()),isEvalSupported:false});
 let frame=null,keep=false;
 const release=()=>frame?.remove();
 try{
  const pdf=await task.promise;
  if(!isCurrent())return false;
  if(!pdf.numPages||pdf.numPages>60)throw Error('Doğrudan yazdırma sınırı aşıldı; orijinal PDF’yi indirerek yazdırın.');
  frame=document.createElement('iframe');frame.title='Orijinal PDF yazdırma';frame.dataset.cdbPrint='true';
  Object.assign(frame.style,{position:'fixed',left:'-10000px',top:'0',width:'1px',height:'1px',border:'0'});
  document.body.appendChild(frame);
  const doc=frame.contentDocument,win=frame.contentWindow;
  if(!doc||!win)throw Error('Yazdırma penceresi açılamadı.');
  const style=doc.createElement('style');doc.head.appendChild(style);
  style.textContent='html,body{margin:0;padding:0}canvas{display:block}section{break-after:page;break-inside:avoid}section:last-child{break-after:auto}@media screen{canvas{max-width:100%;height:auto}}';
  let pixels=0;
  for(let i=1;i<=pdf.numPages;i++){
   if(!isCurrent())return false;
   const page=await pdf.getPage(i),size=page.getViewport({scale:1}),viewport=page.getViewport({scale:150/72});
   const width=Math.ceil(viewport.width),height=Math.ceil(viewport.height);
   pixels+=width*height;
   if(pixels>100000000)throw Error('Belge yazdırma belleği sınırını aşıyor; orijinal PDF’yi indirerek yazdırın.');
   const section=doc.createElement('section'),canvas=doc.createElement('canvas');
   section.dataset.page=String(i);section.style.page='cdbpage'+i;
   style.textContent+='@page cdbpage'+i+'{size:'+size.width+'pt '+size.height+'pt;margin:0}';
   canvas.width=width;canvas.height=height;canvas.style.width=size.width+'pt';canvas.style.height=size.height+'pt';
   section.appendChild(canvas);doc.body.appendChild(section);
   await page.render({canvas,canvasContext:canvas.getContext('2d'),viewport,intent:'print'}).promise;
   page.cleanup();
  }
  if(!isCurrent())return false;
  win.addEventListener('afterprint',release,{once:true});
  // No accounting status or external request. The browser owns print confirmation.
  win.print();keep=true;setTimeout(release,300000);
  return true;
 }finally{await task.destroy();if(!keep)release();}
}
