import {useEffect,useState} from "react";
import {apiGet} from "../../../utils/api";
const unwrap=r=>r?.data?.data??r?.data??r;
export default function PricingCaseSources({tenant,caseId}){
 const [data,setData]=useState(null),[error,setError]=useState("");
 useEffect(()=>{let canceled=false;apiGet("/mail/pricing-case-sources",{mainCompanySlug:tenant,caseId},{forceFresh:true}).then(r=>{if(canceled)return;const d=unwrap(r);if(d?.caseId!==caseId||d.authoritative!==false||!Array.isArray(d.rows))throw Error("Kaynak listesi doğrulanamadı.");setData(d);}).catch(e=>{if(!canceled)setError(e?.message||"Mail kaynakları okunamadı.");});return()=>{canceled=true;};},[tenant,caseId]);
 return <section className="prw-panel"><h3>Bağlı mail kaynakları</h3><p>Yalnız erişim yetkiniz bulunan posta kutularının aday bağlantıları; fiyat onayı değildir.</p>{error?<p role="alert">{error}</p>:null}{data?<><div className="prw-scroll"><table><thead><tr><th>Konu</th><th>Kaynak hücresi</th><th>Bağlantı tarihi</th></tr></thead><tbody>{data.rows.map(r=><tr key={r.id}><td>{r.subject||"(Konusuz)"}</td><td>{r.relation_type}</td><td>{r.created_at}</td></tr>)}</tbody></table></div>{!data.rows.length?<p>Görülebilir bağlı kaynak yok.</p>:null}{data.truncated?<p>İlk 100 bağlantı.</p>:null}</>:null}</section>;
}
