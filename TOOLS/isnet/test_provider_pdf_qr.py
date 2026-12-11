"""Synthetic PDF/QR test, no real company data or external service."""
import argparse,json,tempfile
from pathlib import Path
import zxingcpp
from PIL import Image
from verify_provider_pdf_qr import decode_pdf
if __name__=="__main__":
    payload=json.dumps({"ettn":"11111111-2222-3333-4444-555555555555","no":"TST2026000000001","vkntckn":"0000000000"},separators=(",",":"))
    barcode=zxingcpp.write_barcode(zxingcpp.BarcodeFormat.QRCode,payload,width=350,height=350)
    view=memoryview(barcode)
    h,w=view.shape
    qr=Image.frombytes("L",(w,h),view.tobytes()).convert("RGB")
    with tempfile.TemporaryDirectory(prefix="kyerp-qr-qa-") as temp:
        p=Path(temp)/"synthetic.pdf";page=Image.new("RGB",(1240,1754),"white")
        page.paste(qr,(750,100));page.save(p,"PDF",resolution=150)
        out=decode_pdf(p)
        assert out.get("ok") is True and out.get("qrText")==payload and len(out["pdfSha256"])==64
        print("SYNTHETIC_PDF_QR_PASS",flush=True)
        blank=Path(temp)/"blank.pdf";Image.new("RGB",(1240,1754),"white").save(blank,"PDF",resolution=150)
        assert decode_pdf(blank).get("ok") is False
        print("MISSING_QR_REJECTED",flush=True)
