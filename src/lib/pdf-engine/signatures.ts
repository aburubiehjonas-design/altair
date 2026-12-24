/**
 * ALTAÏR PDF : vérification des signatures numériques d'un PDF (v0.664). Serveur seulement, sans service extérieur.
 *
 * Pour chaque signature (dictionnaire avec /ByteRange et /Contents, PKCS#7 / CMS détaché) :
 * 1. couverture : la signature porte-t-elle sur tout le fichier, ou des modifications ont-elles été ajoutées après ?
 * 2. empreinte : l'empreinte des octets signés est-elle celle annoncée dans la signature (attribut messageDigest) ?
 * 3. signature : les attributs signés sont-ils bien signés par la clé du certificat joint ?
 * 4. certificat : titulaire, émetteur, dates de validité, auto-signé ou non.
 *
 * Ce qui n'est PAS vérifié (affiché comme tel) : la confiance dans l'émetteur du certificat (liste de confiance
 * européenne eIDAS, révocation OCSP/CRL), l'horodatage qualifié. Une image de signature n'est jamais une signature.
 */
import { createHash, createPublicKey, verify as cryptoVerify } from "node:crypto";
import forge from "node-forge";
import type { SignatureCheck } from "./signature-verdict";

export type { SignatureCheck };

export interface SignatureReport {
  signatures: SignatureCheck[];
}

const DIGEST: Record<string, string> = {
  "1.3.14.3.2.26": "sha1",
  "2.16.840.1.101.3.4.2.1": "sha256",
  "2.16.840.1.101.3.4.2.2": "sha384",
  "2.16.840.1.101.3.4.2.3": "sha512",
};
const OID_MESSAGE_DIGEST = "1.2.840.113549.1.9.4";
const OID_SIGNING_TIME = "1.2.840.113549.1.9.5";

const cn = (attrs: { shortName?: string; value?: unknown }[]) =>
  (attrs.find((a) => a.shortName === "CN")?.value as string | undefined) ??
  (attrs.find((a) => a.shortName === "O")?.value as string | undefined) ??
  null;

type Asn1 = forge.asn1.Asn1;
const kids = (n: Asn1) => (Array.isArray(n.value) ? (n.value as Asn1[]) : []);

function checkOne(file: Buffer, latin: string, m: RegExpExecArray, index: number): SignatureCheck {
  const [a, b, c, d] = [m[1], m[2], m[3], m[4]].map(Number) as [number, number, number, number];
  const base: SignatureCheck = {
    index,
    signer: null,
    issuer: null,
    signedAt: null,
    subFilter: null,
    coversWholeDocument: a === 0 && c + d === file.length,
    bytesAfter: Math.max(0, file.length - (c + d)),
    digestOk: null,
    signatureOk: null,
    certificate: null,
    problem: null,
  };
  // Le dictionnaire de signature entoure le /ByteRange : on lit /SubFilter et /M à proximité.
  const around = latin.slice(Math.max(0, m.index - 4000), Math.min(latin.length, m.index + 4000));
  base.subFilter = around.match(/\/SubFilter\s*\/([A-Za-z0-9.]+)/)?.[1] ?? null;
  const mDate = around.match(/\/M\s*\(D:(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?/);
  if (mDate) base.signedAt = `${mDate[1]}-${mDate[2]}-${mDate[3]}${mDate[4] ? `T${mDate[4]}:${mDate[5] ?? "00"}` : ""}`;
  if (b <= 0 || c <= a + b || c + d > file.length) return { ...base, problem: "Plage signée invalide" };
  const padded = latin.slice(a + b, c).replace(/[<>\s]/g, "");
  let size = padded.length;
  while (padded.endsWith("00", size)) size -= 2;
  const hex = padded.slice(0, size);
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length < 100) return { ...base, problem: "Signature illisible" };
  const signed = Buffer.concat([file.subarray(a, a + b), file.subarray(c, c + d)]);
  try {
    const der = forge.util.hexToBytes(hex.length % 2 ? `${hex}0` : hex);
    const root = forge.asn1.fromDer(der, false);
    const p7 = forge.pkcs7.messageFromAsn1(root) as unknown as { certificates: forge.pki.Certificate[] };
    // ContentInfo → [0] → SignedData → signerInfos (dernier SET).
    const signedData = kids(kids(root)[1]!)[0]!;
    const sd = kids(signedData);
    const signerInfo = kids(sd[sd.length - 1]!)[0]!;
    const si = kids(signerInfo);
    const digestOid = forge.asn1.derToOid(kids(si[2]!)[0]!.value as string);
    const algo = DIGEST[digestOid];
    const attrsNode = si.find((n) => n.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC && n.type === 0);
    const sigNode = si[si.length - 1]!;
    const signature = Buffer.from(sigNode.value as string, "binary");
    const certs = p7.certificates ?? [];
    if (!algo) return { ...base, problem: `Algorithme d'empreinte inconnu (${digestOid})` };
    const contentDigest = createHash(algo).update(signed).digest();
    let toVerify: Buffer;
    if (attrsNode) {
      let declared: Buffer | null = null;
      for (const attr of kids(attrsNode)) {
        const [oidNode, setNode] = kids(attr);
        const oid = forge.asn1.derToOid(oidNode!.value as string);
        const v = kids(setNode!)[0];
        if (oid === OID_MESSAGE_DIGEST && v) declared = Buffer.from(v.value as string, "binary");
        if (oid === OID_SIGNING_TIME && v && typeof v.value === "string") {
          const t = forge.asn1.utcTimeToDate(v.value);
          if (t && !Number.isNaN(t.getTime())) base.signedAt = t.toISOString().slice(0, 16);
        }
      }
      base.digestOk = declared ? declared.equals(contentDigest) : false;
      const setDer = forge.asn1
        .toDer({ ...attrsNode, tagClass: forge.asn1.Class.UNIVERSAL, type: forge.asn1.Type.SET, constructed: true })
        .getBytes();
      toVerify = Buffer.from(setDer, "binary");
    } else {
      base.digestOk = null;
      toVerify = signed;
    }
    for (const cert of certs) {
      try {
        const key = createPublicKey(forge.pki.publicKeyToPem(cert.publicKey as forge.pki.rsa.PublicKey));
        if (cryptoVerify(algo, toVerify, key, signature)) {
          base.signatureOk = true;
          base.signer = cn(cert.subject.attributes);
          base.issuer = cn(cert.issuer.attributes);
          base.certificate = {
            validFrom: cert.validity.notBefore.toISOString().slice(0, 10),
            validTo: cert.validity.notAfter.toISOString().slice(0, 10),
            selfSigned: cert.isIssuer(cert),
          };
          break;
        }
      } catch {
        /* clé non RSA lisible par forge ou certificat d'une autre chaîne : suivant */
      }
    }
    if (base.signatureOk !== true) {
      base.signatureOk = certs.length ? false : null;
      if (!certs.length) base.problem = "Aucun certificat joint à la signature";
      const c0 = certs[0];
      if (c0) {
        base.signer = cn(c0.subject.attributes);
        base.issuer = cn(c0.issuer.attributes);
      }
    }
  } catch {
    return { ...base, problem: "Format de signature non pris en charge (seul PKCS#7 / CMS est lu)" };
  }
  return base;
}

export async function verifySignatures(bytes: Uint8Array): Promise<SignatureReport> {
  const file = Buffer.from(bytes);
  const latin = file.toString("latin1");
  const re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  const out: SignatureCheck[] = [];
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(latin)) && i < 20) out.push(checkOne(file, latin, m, ++i));
  return { signatures: out };
}
