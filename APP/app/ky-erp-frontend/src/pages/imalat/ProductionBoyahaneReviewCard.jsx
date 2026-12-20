const reasons={
 BOYAHANE_PRODUCT_REVIEW:"Ürün kartı bekliyor",
 BOYAHANE_LOT_REVIEW:"Zorunlu LOT bilgisi bekliyor",
 BOYAHANE_RECEIPT_REVIEW:"Mal kabulü / LOT hareketi kontrolü",
};
const docLink=(tenant,id)=>tenant&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id||"")
 ? "/e-belge/gelen-irsaliyeler?firma="+encodeURIComponent(tenant)+"&documentId="+encodeURIComponent(id)
 : "";

export default function ProductionBoyahaneReviewCard({summary,tenant}){
 const n=Number(summary.boyahaneDocumentReviewCount)||0;
 if(n<=0)return null;
 const groups=Array.isArray(summary.boyahaneDocumentReviewReasons)?summary.boyahaneDocumentReviewReasons:[];
 const documents=Array.isArray(summary.boyahaneDocumentReviewDocuments)?summary.boyahaneDocumentReviewDocuments:[];
 return <details className="pc2-panel" aria-label="Boyahane ürün ve LOT kontrolü">
  <summary><strong>Boyahane ürün / LOT kontrolü · {n} kalem</strong></summary>
  <p>Bu kimyasal alımlar Desen modeline bağlanmaz. Ürün, LOT ve mal kabulünü asıl gelen irsaliyede kontrol edin. Belgedeki LOT numarası tek başına stok girişi sayılmaz.</p>
  <ul>{groups.map(group=><li key={group.reason}>{reasons[group.reason]||"Boyahane alım kontrolü"}: {group.count}</li>)}</ul>
  {documents.length>0&&<ul aria-label="Boyahane alım belgeleri">{documents.map(doc=>{
    const link=docLink(tenant,doc.documentId);
    return <li key={doc.documentId}>{link?<a href={link}>{doc.documentNo||"İrsaliyeyi aç"}</a>:doc.documentNo||"Belge numarası yok"}
      {" · "+(doc.companyName||"Cari")+" · "+doc.lineCount+" kalem"}</li>;
  })}</ul>}
  {Number(summary.boyahaneDocumentReviewDocumentCount)>documents.length&&<small>
   İlk {documents.length} irsaliye burada. Diğer kayıtlar için <a href="/e-belge/gelen-irsaliyeler">Gelen İrsaliyeleri aç</a>.
  </small>}
 </details>;
}
