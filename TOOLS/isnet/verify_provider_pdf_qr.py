"""Bounded PDF QR readback for the existing private İşNet office validator.
No network, no external processes, no raw PDF or QR in logs. stdout is consumed
only by the authenticated local agent, never by GitHub or a browser."""
import argparse
import hashlib
import json
from pathlib import Path

def decode_pdf(path):
    import pypdfium2 as pdfium
    import zxingcpp
    if path.stat().st_size>8*1024*1024:
        return {"ok":False}
    raw=path.read_bytes()
    if not raw.startswith(b'%PDF-'):
        return {"ok":False}
    doc=pdfium.PdfDocument(raw)
    matches=set()
    try:
        if len(doc)<1 or len(doc)>40:
            return {"ok":False}
        # Official QR must be on one of the document's leading pages. Bounded
        # raster allocations; do not interpret links or embedded scripts.
        for i in range(min(len(doc),4)):
            page=doc[i]
            try:
                w,h=page.get_size()
                if not (0<w<=2400 and 0<h<=2400):
                    return {"ok":False}
                for scale in (1.5,3.0):
                    if w*h*scale*scale>18000000:
                        continue
                    bitmap=page.render(scale=scale)
                    try:
                        image=bitmap.to_pil()
                        try:
                            for item in zxingcpp.read_barcodes(image,formats=zxingcpp.BarcodeFormat.QRCode):
                                value=item.text
                                if not isinstance(value,str) or len(value)>8192:
                                    continue
                                try:
                                    parsed=json.loads(value)
                                except (ValueError,TypeError):
                                    continue
                                if isinstance(parsed,dict) and "ettn" in parsed and "no" in parsed and "vkntckn" in parsed:
                                    matches.add(value)
                        finally:
                            image.close()
                    finally:
                        bitmap.close()
            finally:
                page.close()
            if len(matches)>1:
                return {"ok":False}
        if len(matches)!=1:
            return {"ok":False}
        return {"ok":True,"qrText":next(iter(matches)),"pdfSha256":hashlib.sha256(raw).hexdigest()}
    finally:
        doc.close()

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("pdf",type=Path)
    try:
        result=decode_pdf(p.parse_args().pdf)
    except Exception:
        result={"ok":False}
    print(json.dumps(result,ensure_ascii=True))
