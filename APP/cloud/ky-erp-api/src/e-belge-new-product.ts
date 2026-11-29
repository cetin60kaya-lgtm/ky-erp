export const productKey=(v:unknown)=>String(v??"").trim().toLocaleUpperCase("tr-TR").replace(/İ/g,"I").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^A-Z0-9]+/g," ").replace(/\s+/g," ").trim();
export function newProductFields(body:Record<string,unknown>){
 const name=String(body.name??"").trim(),normalizedName=productKey(name),unit=String(body.unit??""),rate=String(body.vatRate??"").trim().replace(",",".");
 if(!name||name.length>240||!normalizedName||!["C62","KGM","MTR","MTK"].includes(unit)||!/^\d{1,3}(?:\.\d{1,2})?$/.test(rate)||Number(rate)>100)throw Error("Ürün adı, birim ve KDV oranını kontrol edin.");
 return {name,normalizedName,unit:({C62:"ADET",KGM:"KG",MTR:"METRE",MTK:"M²"} as Record<string,string>)[unit],vatRate:Number(rate)};
}
export const insertProductSql="INSERT INTO products(id,main_company_slug,name,normalized_name,unit,default_vat_rate,is_active,created_at,updated_at) SELECT ?,?,?,?,?,?,1,?,? WHERE NOT EXISTS (SELECT 1 FROM products WHERE main_company_slug=? AND (normalized_name=? OR name=? COLLATE NOCASE)) ON CONFLICT DO NOTHING";
