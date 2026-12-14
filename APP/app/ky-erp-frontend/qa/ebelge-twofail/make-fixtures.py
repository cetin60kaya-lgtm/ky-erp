from pathlib import Path
# Deterministic PDF 1.4 with distinct nonempty vector/text pages; no customer data.
root=Path(__file__).parent
def make(name,sizes):
 objs=[b"<< /Type /Catalog /Pages 2 0 R >>",b"",b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
 kids=[]
 for i,(w,h) in enumerate(sizes,1):
  page=len(objs)+1;stream=page+1;kids.append(f"{page} 0 R")
  objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {w} {h}] /Resources << /Font << /F1 3 0 R >> >> /Contents {stream} 0 R >>".encode())
  data=f"0 0 0 rg 40 40 {100*i} 80 re f BT /F1 18 Tf 50 {h-60} Td (SYNTHETIC PAGE {i}) Tj ET".encode()
  objs.append(f"<< /Length {len(data)} >>\nstream\n".encode()+data+b"\nendstream")
 objs[1]=f"<< /Type /Pages /Count {len(kids)} /Kids [{' '.join(kids)}] >>".encode()
 out=bytearray(b"%PDF-1.4\n");offsets=[0]
 for i,obj in enumerate(objs,1):offsets.append(len(out));out+=f"{i} 0 obj\n".encode()+obj+b"\nendobj\n"
 xref=len(out);out+=f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode()
 for off in offsets[1:]:out+=f"{off:010d} 00000 n \n".encode()
 out+=f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
 (root/name).write_bytes(out)
make("one.pdf",[(595,842)])
make("multi.pdf",[(595,842),(842,595),(420,595)])
