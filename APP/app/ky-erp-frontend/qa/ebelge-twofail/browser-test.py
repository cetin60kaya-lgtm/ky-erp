import json,sys,hashlib
from pathlib import Path
from playwright.sync_api import sync_playwright
url,out,chrome=sys.argv[1:4];assert url.startswith("http://127.0.0.1:")
out=Path(out);out.mkdir(parents=True,exist_ok=True)
# Intercept only the terminal print invocation; actual Chromium/PDF.js renders every page.
# No physical printer, no browser/profile outside this disposable instance.
intercept="""(() => {
 if(window!==window.top)return;
 window.__printProof=[];
 window.print=()=>{throw Error('Unexpected top-level print')};
 const d=Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype,'contentWindow');
 Object.defineProperty(HTMLIFrameElement.prototype,'contentWindow',{...d,get:function(){
 const w=d.get.call(this);
 if(w&&this.dataset.cdbPrint==='true')w.print=()=>{
  const sections=[...w.document.querySelectorAll('section')];
  const pages=sections.map(s=>{const c=s.querySelector('canvas'),p=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let ink=0;for(let i=0;i<p.length;i+=4)if(p[i+3]&&Math.min(p[i],p[i+1],p[i+2])<180)ink++;return {number:s.dataset.page,width:c.width,height:c.height,ink,cssWidth:c.style.width,cssHeight:c.style.height}});
  window.__printProof.push(pages);setTimeout(()=>w.dispatchEvent(new Event('afterprint')),10);
 };return w;}})
})();"""
proof=[]
with sync_playwright() as p:
 browser=p.chromium.launch(headless=True,executable_path=chrome)
 page=browser.new_page(viewport={"width":1365,"height":900})
 errors=[];blocked=[]
 page.on("pageerror",lambda e:errors.append(str(e)))
 page.on("console",lambda m:print("CONSOLE",m.type,m.text,flush=True) if m.type=="error" else None)
 def route(r):
  if r.request.url in [url+"one.pdf",url+"multi.pdf"]:
   name=r.request.url.rsplit("/",1)[-1]
   r.fulfill(status=200,content_type="application/pdf",body=(Path(__file__).parent/name).read_bytes())
  elif r.request.url.startswith(url.split("/qa/")[0]+"/"):r.continue_()
  else:blocked.append(r.request.url);r.abort()
 page.route("**/*",route);page.add_init_script(intercept)
 page.goto(url)
 page.get_by_role("heading",name="Sentetik kabul").wait_for()
 def click(id):
  page.get_by_role("row").filter(has=page.get_by_role("cell",name=id,exact=True)).get_by_role("button",name="Yazdır").click()
 for id,n in [("ONE",1),("MULTI",3)]:
  prior=page.evaluate("window.__printProof.length");click(id)
  page.wait_for_function("n=>window.__printProof.length===n || !!document.querySelector('p[role=alert]').textContent",arg=prior+1,timeout=20000)
  assert page.evaluate("window.__printProof.length")==prior+1,(id,page.locator("body").inner_text(),errors,blocked,page.evaluate("window.__qaLog"))
  pages=page.evaluate("window.__printProof.at(-1)");assert len(pages)==n and all(x["ink"]>100 and x["width"]>500 for x in pages),(id,pages)
  assert [x["number"] for x in pages]==[str(i) for i in range(1,n+1)]
  if n==3:assert pages[0]["height"]>pages[0]["width"] and pages[1]["width"]>pages[1]["height"] and len(set(x["ink"] for x in pages))==3
  proof.append({"case":id,"pages":pages,"printCalls":1,"sha256":hashlib.sha256((Path(__file__).parent/("one.pdf" if n==1 else "multi.pdf")).read_bytes()).hexdigest()})
  page.wait_for_function("!document.querySelector('iframe[data-cdb-print]')")
 for id,err in [("MISSING","orijinal PDF bulunamadı"),("HASH_BAD","hash uyuşmuyor"),("WRONG_TENANT","kapsamı doğrulanamadı")]:
  prior=page.evaluate("window.__printProof.length");click(id)
  page.get_by_role("alert").filter(has_text=err).wait_for(timeout=15000)
  assert page.evaluate("window.__printProof.length")==prior
  proof.append({"case":id,"printCalls":0,"error":page.get_by_role("alert").inner_text()})
 # Actual approval component: read permission, independent explicit selection, partial receipt.
 section=page.get_by_role("region",name="İrsaliye ERP iç onayı")
 section.get_by_text("Onay bekliyor",exact=True).first.wait_for()
 section.get_by_label("ONE",exact=False).check()
 section.get_by_label("MISSING",exact=False).check()
 page.once("dialog",lambda d:d.accept())
 section.get_by_role("button",name="Seçili irsaliyeleri iç onayla (2)").click()
 section.get_by_text("ONE · İç onay doğrulandı",exact=True).wait_for()
 section.get_by_text("MISSING · Sonuç belirsiz",exact=True).wait_for()
 assert page.evaluate("window.__qaLog.approvals.length")==1
 page.get_by_role("button",name="Yetkiyi kaldır").click()
 section.get_by_text("İç onay yetkisi yok.").wait_for()
 assert section.get_by_role("button",name="Seçili irsaliyeleri iç onayla (0)").is_disabled()
 assert page.evaluate("window.__qaLog.approvals.length")==1
 proof.append({"case":"APPROVAL_UI","partial":True,"permissionDenied":True,"calls":1})
 page.screenshot(path=str(out/"row-approval.png"))
 assert not errors,errors
 assert not blocked,blocked
 proof.append({"case":"SAFETY","externalRequests":0,"physicalPrint":False,"chromium":browser.version})
 browser.close()
(out/"browser-proof.json").write_text(json.dumps(proof,ensure_ascii=False,indent=2),encoding="utf8")
print("BROWSER_PASS",len(proof),json.dumps(proof,ensure_ascii=True),flush=True)
