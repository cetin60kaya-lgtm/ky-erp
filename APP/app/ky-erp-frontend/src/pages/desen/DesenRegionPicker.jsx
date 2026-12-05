import {PRINT_AREAS} from "./desenPrintAreas";
export function RegionIcon({code,position=""}){
 const leg=code.endsWith("_LEG"),back=["BACK","BACK_HEM","NECK","NECK_LABEL","HOOD"].includes(code);
 const shape=leg?"M23 8 H77 L83 84 H54 L50 40 L46 84 H17 Z":"M34 10 L12 22 L3 42 L23 52 L29 38 L29 83 H71 V38 L77 52 L97 42 L88 22 L66 10 Q50 "+(back?"17":"30")+" 34 10 Z";
 const rect=leg?(code==="RIGHT_LEG"?[24,55,17,23]:[59,55,17,23]):code==="FRONT"&&position==="CHEST"?[55,29,12,13]:["FRONT","BACK"].includes(code)?[37,34,26,29]:code.endsWith("_HEM")?[32,68,36,9]:["NECK","NECK_LABEL","COLLAR"].includes(code)?[41,17,18,8]:code==="RIGHT_SLEEVE"?[12,27,15,14]:code==="LEFT_SLEEVE"?[73,27,15,14]:code==="POCKET"?[54,34,13,13]:code==="SIDE_PANEL"?[30,35,8,40]:code==="STRIP"?[47,30,6,47]:code==="HOOD"?[39,10,22,16]:[39,37,22,20];
 return <svg aria-hidden="true" viewBox="0 0 100 90" className="dsg-region-icon"><path d={shape} fill="currentColor" fillOpacity=".09" stroke="currentColor" strokeOpacity=".48" strokeWidth="1.6"/><rect x={rect[0]} y={rect[1]} width={rect[2]} height={rect[3]} rx="2" fill="#2563eb" fillOpacity=".82"/></svg>;
}
export default function DesenRegionPicker({operations=[],selectedCode="",onSelect,disabled=false,frontVariants=false}){
 return <div className="dsg-region-picker" role="group" aria-label="Baskı bölgesi seçimi">{(frontVariants?[["FRONT","Ön orta","CENTER"],["FRONT","Ön göğüs","CHEST"],...PRINT_AREAS.filter(([c])=>c!=="FRONT")]:PRINT_AREAS).map(([code,label,position])=>{
  const op=operations.find(x=>x.printAreaCode===code);
  return <button type="button" className="dsg-region-option" key={code+(position||"")} aria-pressed={selectedCode===code&&!position} disabled={disabled} onClick={()=>onSelect(code,label,position)}><RegionIcon code={code} position={position}/><strong>{code==="FRONT"&&!position?"Ön / göğüs":label}</strong><small>{op?({READY:"Hazır",ARCHIVE_CLOSED:"Arşiv",REVISION_PENDING:"Revize",REVIEW:"Kontrol",WAITING:"Taslak"})[op.placementEvidence||op.placementStatus]||"Kayıtlı":"Ekle"}</small></button>;
 })}</div>;
}
