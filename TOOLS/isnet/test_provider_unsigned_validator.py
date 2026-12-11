"""Local no-network acceptance of unsigned GIB validation (synthetic only)."""
import argparse
from pathlib import Path
from lxml import etree as E
from kyerp_qa_fixture import build,BASE,B,A
from validate_gib_xml import validate_provider_unsigned,sha

def fixture(kind):
    doc=E.fromstring(build(kind))
    ext=BASE+'CommonExtensionComponents-2'
    node=doc.find('{'+ext+'}UBLExtensions/{'+ext+'}UBLExtension/{'+ext+'}ExtensionContent')
    for child in list(node):
        node.remove(child)
    node.text=None
    doc.find('{'+A+'}Signature/{'+A+'}DigitalSignatureAttachment/{'+A+'}ExternalReference/{'+B+'}URI').text='#Signature'
    note=doc.find('{'+B+'}Note')
    if note is not None: note.text='Sentetik doğrulama'
    if kind=='DespatchAdvice':
        sh=doc.find('{'+A+'}Shipment')
        goods=E.Element('{'+A+'}GoodsItem')
        E.SubElement(goods,'{'+B+'}ValueAmount',currencyID='TRY').text='50000.00'
        sh.insert(1,goods)
    return E.tostring(doc,encoding='UTF-8',xml_declaration=True)
if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('validator_root',type=Path)
    root=p.parse_args().validator_root
    u,g,c=root/'UBL-TR1.2.1_Paketi.zip',root/'e-FaturaPaketi.zip',root/'iso'
    for kind in ('Invoice','DespatchAdvice'):
        raw=fixture(kind)
        r=validate_provider_unsigned(raw,u,g,c)
        print(kind,'unsigned=',r.get('providerUnsignedInputVerified'),'copyXSD=',r.get('validationCopySchemaVerified'),'copySCH=',r.get('validationCopySchematronVerified'),'rules=',r.get('schematronRuleFirings'),'error=',r.get('error'),flush=True)
        assert r.get('localValidationPassed') is True and r.get('schemaVerified') is False
        assert r.get('contentSha256')==sha(raw) and r.get('validationCopySha256')!=sha(raw)
        doc=E.fromstring(raw)
        if kind=='Invoice':
            field=doc.find('.//{'+B+'}TaxExemptionReasonCode')
        else:
            field=doc.find('.//{'+A+'}DriverPerson')
        assert field is not None
        field.getparent().remove(field)
        bad=validate_provider_unsigned(E.tostring(doc,encoding='UTF-8'),u,g,c)
        assert not bad.get('localValidationPassed')
        print(kind,'negative=REJECTED',flush=True)
    print('LOCAL_GIB_UNSIGNED_QA_PASS',flush=True)
