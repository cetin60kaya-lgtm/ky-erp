import {placementSketch,movePlacement} from "./desenPlacementSketch.js";
export default function DesenPlacementRegionEditor({row,onChange}){
 const g=placementSketch(row);
 const scale=g?Math.min(220/g.gw,155/g.gh):1;
 const frame=g?{x:(260-g.gw*scale)/2,y:12,w:g.gw*scale,h:g.gh*scale}:null;
 return <details style={{margin:"8px 0"}}><summary style={{cursor:"pointer",fontWeight:600}}>Mavi bölge · konum ve ölçü</summary>
 <div className="dsg-form-grid four" style={{marginTop:8}}>
 <label>Parça adı<input value={row.part||""} onChange={e=>onChange({...row,part:e.target.value})}/></label>
 <label>En (cm)<input type="number" min="0.01" step="0.5" value={row.width??""} onChange={e=>onChange({...row,width:e.target.value})}/></label>
 <label>Boy (cm)<input type="number" min="0.01" step="0.5" value={row.height??""} onChange={e=>onChange({...row,height:e.target.value})}/></label>
 <label>Referans mesafesi (cm)<input type="number" min="0" step="0.5" value={row.verticalOffset??""} onChange={e=>onChange({...row,verticalOffset:e.target.value})}/></label>
 </div>
 {g?<><svg viewBox="0 0 260 185" style={{width:"100%",maxWidth:320,display:"block",margin:"auto"}} role="img" aria-label="Ölçülere göre şematik baskı alanı">
 <rect x={frame.x} y={frame.y} width={frame.w} height={frame.h} fill="currentColor" fillOpacity=".04" stroke="currentColor" strokeOpacity=".5"/>
 <line x1={130} x2={130} y1={frame.y} y2={frame.y+frame.h} stroke="currentColor" strokeDasharray="4 3" strokeOpacity=".4"/>
 <rect x={frame.x+g.x*scale} y={frame.y+(g.y??0)*scale} width={g.w*scale} height={g.h*scale} fill="#2563eb" fillOpacity=".25" stroke="#2563eb" strokeDasharray={g.y===null?"4 3":undefined}/>
 <text x="130" y="178" fill="currentColor" fontSize="9" textAnchor="middle">{g.y===null?"Dikey konum şematik · gerçek referans ayrı":"Ölçekli şema · dikdörtgen kalıp sınırı"}</text>
 </svg><div style={{display:"flex",flexWrap:"wrap",justifyContent:"center",gap:6}}>{[["left","← Sol"],["right","Sağ →"],["up","↑ Üst"],["down","↓ Alt"]].map(([dir,label])=>{const next=movePlacement(row,dir);return <button key={dir} type="button" className="dsg-btn" disabled={!next} onClick={()=>{if(next)onChange(next);}}>{label}</button>;})}</div><small>0,5 cm adım. Yatay hareket sol dikiş referansına dönüştürür. Dikey hareket yalnız etek/paça referansı kesin hesaplanabiliyorsa açıktır.</small></>:<p className="dsg-work-note">Şema için gerçek kalıp eni/boyu, baskı eni/boyu ve referans mesafelerini girin. Bilinmeyen ölçüler tahmin edilmez.</p>}
 </details>;
}
