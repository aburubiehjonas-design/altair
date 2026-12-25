"""PDF signés fictifs des essais du tour 30. Clés et certificats créés à la volée, jamais gardés.

pip install pyhanko, créer un dossier pdf/, puis : python fabriquer.py un-document.pdf
Les fichiers utiles aux essais ont été renommés (02-ec256 : cle-elliptique, 09-pades-lta : longue-duree...).
"""
import datetime, io, sys
from cryptography import x509
from cryptography.x509.oid import NameOID, ExtendedKeyUsageOID
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa, ec
from asn1crypto import x509 as ax, keys as ak
from pyhanko.sign import signers, fields, timestamps
from pyhanko.sign.signers import SimpleSigner, PdfSignatureMetadata, PdfSigner
from pyhanko.sign.fields import SigSeedSubFilter
from pyhanko_certvalidator.registry import SimpleCertificateStore
from pyhanko_certvalidator import ValidationContext
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.pdf_utils.writer import PdfFileWriter
import subprocess
now=datetime.datetime(2026,12,1)
def cert(name,key,issuer=None,ikey=None,eku=None,ca=False,days=700,start=now):
    n=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,name)]); b=x509.CertificateBuilder().subject_name(n).issuer_name(issuer.subject if issuer else n).public_key(key.public_key()).serial_number(x509.random_serial_number()).not_valid_before(start).not_valid_after(start+datetime.timedelta(days=days)).add_extension(x509.BasicConstraints(ca=ca,path_length=None),True)
    b=b.add_extension(x509.KeyUsage(True,True,False,False,False,ca,ca,False,False),True)
    if eku: b=b.add_extension(x509.ExtendedKeyUsage([eku]),True)
    return b.sign(ikey or key,hashes.SHA256())
A=lambda c: ax.Certificate.load(c.public_bytes(serialization.Encoding.DER))
K=lambda k: ak.PrivateKeyInfo.load(k.private_bytes(serialization.Encoding.DER,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()))
R=lambda: rsa.generate_private_key(65537,2048)
rk=R(); root=cert("Autorité fictive",rk,ca=True)
def signer(name,key,**kw):
    pss=kw.pop('pss',False); c=cert(name,key,root,rk,**kw); st=SimpleCertificateStore(); st.register(A(root))
    return SimpleSigner(signing_cert=A(c),signing_key=K(key),cert_registry=st,prefer_pss=pss)
s1=signer("Gérôme Łukasz",R()); s2=signer("Zoé Martin",R()); se=signer("Clé elliptique",ec.generate_private_key(ec.SECP256R1())); se3=signer("Clé 384",ec.generate_private_key(ec.SECP384R1())); sp=signer("Clé PSS",R(),pss=True)
old=signer("Certificat expiré",R(),start=datetime.datetime(2020,1,1),days=365)
tk=R(); tc=cert("Horodatage fictif",tk,root,rk,eku=ExtendedKeyUsageOID.TIME_STAMPING); st=SimpleCertificateStore(); st.register(A(root))
tsa=timestamps.DummyTimeStamper(A(tc),K(tk),certs_to_embed=st)
base=open(sys.argv[1],'rb').read()
def sign(data,s,name="Sig1",**kw):
    ts=kw.pop('ts',None); w=IncrementalPdfFileWriter(io.BytesIO(data)); 
    if kw.pop('enc',None): w.encrypt(b"abc")
    return PdfSigner(PdfSignatureMetadata(field_name=name,md_algorithm=kw.pop('md','sha256'),**kw),signer=s,timestamper=ts).sign_pdf(w).getvalue()
def put(n,d): open(f"pdf/{n}.pdf","wb").write(d)
one=sign(base,s1); put("01-rsa",one); put("02-ec256",sign(base,se)); put("03-ec384",sign(base,se3,md='sha384')); put("04-pss",sign(base,sp))
two=sign(one,s2,"Sig2"); put("05-deux",two)
put("06-pades",sign(base,s1,subfilter=SigSeedSubFilter.PADES)); put("07-pades-t",sign(base,s1,subfilter=SigSeedSubFilter.PADES,ts=tsa))
def dts(d):
    w=IncrementalPdfFileWriter(io.BytesIO(d)); return signers.PdfTimeStamper(tsa).timestamp_pdf(w,'sha256',ValidationContext(trust_roots=[A(root)],allow_fetching=False)).getvalue()
put("08-horodatage-seul",dts(base)); put("09-pades-lta",dts(sign(base,s1,subfilter=SigSeedSubFilter.PADES,ts=tsa)))
def visible(d,s,name):
    w=IncrementalPdfFileWriter(io.BytesIO(d)); fields.append_signature_field(w,fields.SigFieldSpec(name,on_page=1,box=(60,100,260,160)))
    return PdfSigner(PdfSignatureMetadata(field_name=name),signer=s).sign_pdf(w).getvalue()
put("15-second-visible",visible(one,s2,"Sig2"))
put("16-retour-ligne",one+b"\r\n")
put("10-expire",sign(base,old))
i=one.find(b'/MediaBox'); alt=bytearray(one); j=one.find(b' ',i+10); alt[i+1]=ord('X'); put("11-altere",bytes(alt))
from pyhanko.pdf_utils import generic
w=IncrementalPdfFileWriter(io.BytesIO(one)); pg=w.root['/Pages']['/Kids'][0]; 
from pyhanko.pdf_utils.generic import StreamObject, pdf_name
stm=StreamObject(stream_data=b"0 0 0 rg 60 500 200 60 re f"); ref=w.add_object(stm); w.add_stream_to_page(0,ref); o=io.BytesIO(); w.write(o); put("12-page-changee",o.getvalue())
put("13-changee-puis-signee",sign(o.getvalue(),s2,"Sig2"))
z=None
for k in range(3000):
    d=sign(base,s1)
    import re
    m=re.search(rb'/Contents\s*<([0-9a-fA-F]+)>',d); h=m.group(1); L=int(h[4:8],16)+4
    if h[(L-1)*2:L*2]==b'00': put("14-finit-par-zero",d); print("zero",k); break
