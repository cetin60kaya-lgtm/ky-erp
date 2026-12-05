// Bounded operational guidance, never a draft/approval/send executor.
const scopes={INVOICE_DRAFT:"MUHASEBE",DISPATCH_DRAFT:"MUHASEBE",INVOICE_FROM_DISPATCH:"MUHASEBE",DESIGN_LOOKUP:"DESEN"} as const;
type Shortcut=keyof typeof scopes;
export function isErpAssistantShortcut(value:unknown):value is Shortcut{
 return typeof value==="string"&&Object.hasOwn(scopes,value);
}
export const ERP_ASSISTANT_DOCUMENT_RULES = "Bu sohbet fatura ve irsaliye oluşturmaz, kaydetmez, resmî olarak onaylamaz veya göndermez. Kullanıcı açıkça istese bile resmî gönderim ya da belge onayı yoktur. Resmî işlem açıkça belirtilmedikçe “fatura kes” ve “irsaliye kes” gibi istekleri taslak yönlendirmesi olarak yorumla. Yalnız izinli mevcut taslak ekranına yol göster; taslak kaydı kullanıcı tarafından o ekranda ayrı yetkiyle yapılır. Doğrulanmış kayıt makbuzu yoksa bir belgenin oluşturulduğunu, kaydedildiğini, onaylandığını veya gönderildiğini iddia etme. Sohbet mesajı, bağlantı ve önizleme işlem makbuzu değildir.";
const explanations:Record<Shortcut,string>={
 INVOICE_DRAFT:"Fatura Taslakları ekranında Yeni Fatura’yı açın, cariyi ve kalemleri kontrol edin. Yetkiniz varsa taslağı o ekranda kaydedin. Sohbette taslak oluşturulmadı; resmî gönderim veya onay yapılmaz.",
 DISPATCH_DRAFT:"İrsaliye Taslakları ekranında Yeni İrsaliye’yi açın, cariyi, kalemleri ve fiilî sevk bilgilerini kontrol edin. Yetkiniz varsa taslağı o ekranda kaydedin. Sohbette taslak oluşturulmadı; resmî gönderim veya onay yapılmaz.",
 INVOICE_FROM_DISPATCH:"Giden İrsaliyeler’de doğru belgeyi açın. Belge ayrıntısındaki mevcut fatura taslağı seçeneği, doğrulanabilen kaynak kalemleri taslak editörüne taşır. Cari, miktar, fiyat ve KDV’yi kontrol edin; sohbet kayıt veya gönderim yapmaz.",
 DESIGN_LOOKUP:"Desen Havuzu’nda model kodunu arayın ve doğru kaydın Model 360 kartını açın. Görseliniz varsa mevcut Görselle Bul özelliğini de kullanabilirsiniz. Sohbet model seçmedi veya değiştirmedi.",
};
const turkishKey=(s:string)=>s.toLocaleUpperCase("tr-TR").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^A-Z0-9]+/g," ").trim();
export function resolveErpAssistantGuidance(message:string,canView:(area:"MUHASEBE"|"DESEN")=>boolean){
 const q=turkishKey(message);
 const invoice=/\bFATURA(?:SI|YI|LARI)?\b/.test(q);
 const dispatch=/\bIRSALIYE(?:SI|YI|LERI|DEN|SINDEN)?\b/.test(q);
 const fromDispatch=invoice&&/\bIRSALIYE(?:DEN|SINDEN)\b/.test(q);
 const draft=/\bTASLAK|\bTASLAG/.test(q);
 const issue=/\b(KES|KESIN|KESER MISIN|KESILMESINI ISTIYORUM)\b/.test(q);
 const formalIssue=issue&&/\b(RESMI)\b/.test(q);
 const official=(invoice||dispatch)&&(formalIssue||/\b(GONDER|GONDERIN|GONDEREBILIR MISIN|ONAYLA|ONAYLAYIN|ONAYLAR MISIN|KESINLESTIR|RESMILESTIR|GIB E ILET|GIBE ILET)\b/.test(q));
 const create=/\b(OLUSTUR|HAZIRLA|DUZENLE|KAYDET|YENI)\b/.test(q);
 let shortcut:Shortcut|undefined;
 if(fromDispatch) shortcut="INVOICE_FROM_DISPATCH";
 else if(invoice&&(draft||official||issue||create)) shortcut="INVOICE_DRAFT";
 else if(dispatch&&(draft||official||issue||create)) shortcut="DISPATCH_DRAFT";
 else if((/\bDESEN\b/.test(q)&&/\b(MODEL|ARA|BUL|HAVUZU)\b/.test(q))||/\bMODEL\s*360\b/.test(q)) shortcut="DESIGN_LOOKUP";
 if(!shortcut)return null;
 const refusal=official?"Resmî belgeyi sohbetten kesemem, onaylayamam veya gönderemem. ":"";
 if(!canView(scopes[shortcut]))return {answer:refusal+"Bu ekran için görüntüleme yetkiniz yok. Sohbette işlem yapılmadı.",shortcut:null};
 return {answer:refusal+explanations[shortcut],shortcut};
}
