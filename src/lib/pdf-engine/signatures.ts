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
  /** Signatures au-delà de `SIGNATURES_MAX`, comptées mais non vérifiées. */
  unchecked: number;
}

const SIGNATURES_MAX = 20;
/**
 * Texte hexadécimal d'une signature, réserve de zéros comprise (une vraie prend de 20 Ko à 1 Mo), et de toutes celles du
 * fichier. Au-delà rien n'est ouvert : le fichier fabriqué occuperait le serveur (C13-094).
 */
const SIGNATURE_CHARS = 4 * 1024 * 1024;
const FILE_CHARS = 2 * SIGNATURE_CHARS;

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

/**
 * Le certificat que la signature désigne, par émetteur et numéro de série ou par identifiant de clé. Lui seul est essayé : les
 * certificats joints ne sont que sa chaîne, et des milliers de certificats fabriqués coûtaient chacun un calcul (C13-094).
 */
function signerCert(sid: Asn1, set: Asn1 | undefined, certs: forge.pki.Certificate[]) {
  if (sid.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC) {
    const id = forge.util.bytesToHex(sid.value as string);
    return certs.find(
      (c) =>
        (c.getExtension("subjectKeyIdentifier") as { subjectKeyIdentifier?: string } | null)?.subjectKeyIdentifier ===
        id,
    );
  }
  const der = (n: Asn1 | undefined) => (n ? forge.asn1.toDer(n).getBytes() : "");
  const [issuer, serial] = kids(sid).map(der);
  const at = (set ? kids(set) : []).findIndex((c) => {
    const tbs = kids(kids(c)[0]!).filter((n) => n.tagClass === forge.asn1.Class.UNIVERSAL);
    return der(tbs[0]) === serial && der(tbs[2]) === issuer;
  });
  return at < 0 ? undefined : certs[at];
}

/**
 * Longueur du bloc signé dans la place réservée, complétée par des zéros. Elle est écrite au début du bloc : retirer les zéros de la
 * fin coupait une signature dont le dernier octet est nul (une sur 256), et un document authentique était dit « invalide ».
 */
function blockChars(padded: string): number {
  const first = parseInt(padded.slice(2, 4), 16);
  const more = first > 0x80 ? first - 0x80 : 0;
  const length = more ? parseInt(padded.slice(4, 4 + more * 2), 16) : first;
  const size = (2 + more + length) * 2;
  if (first !== 0x80 && more <= 4 && size <= padded.length) return size;
  // Longueur non écrite (forme ouverte) ou illisible : ce qui précède les zéros.
  let end = padded.length;
  while (padded.endsWith("00", end)) end -= 2;
  return end;
}

function checkOne(
  file: Buffer,
  latin: string,
  m: RegExpExecArray,
  index: number,
  room: { chars: number },
): SignatureCheck {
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
  const chars = c - (a + b);
  if (chars > Math.min(SIGNATURE_CHARS, room.chars))
    return { ...base, problem: "Signature trop volumineuse : elle n'a pas été vérifiée" };
  room.chars -= chars;
  const padded = latin.slice(a + b, c).replace(/[<>\s]/g, "");
  const hex = padded.slice(0, blockChars(padded));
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
    // Après l'empreinte : l'identifiant de clé du signataire porte la même étiquette que les attributs signés.
    const attrsNode = si.slice(3).find((n) => n.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC && n.type === 0);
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
    if (!certs.length) return { ...base, problem: "Aucun certificat joint à la signature" };
    const certSet = sd.find((n) => n.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC && n.type === 0);
    const cert = signerCert(si[1]!, certSet, certs);
    if (!cert) return { ...base, problem: "Le certificat du signataire n'est pas joint à la signature" };
    base.signer = cn(cert.subject.attributes);
    base.issuer = cn(cert.issuer.attributes);
    const key = createPublicKey(forge.pki.publicKeyToPem(cert.publicKey as forge.pki.rsa.PublicKey));
    base.signatureOk = cryptoVerify(algo, toVerify, key, signature);
    if (base.signatureOk)
      base.certificate = {
        validFrom: cert.validity.notBefore.toISOString().slice(0, 10),
        validTo: cert.validity.notAfter.toISOString().slice(0, 10),
        selfSigned: cert.isIssuer(cert),
      };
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
  let found = 0;
  const room = { chars: FILE_CHARS };
  while ((m = re.exec(latin))) {
    if (++found > SIGNATURES_MAX) continue;
    out.push(checkOne(file, latin, m, found, room));
    // Les autres demandes passent entre deux signatures.
    await new Promise((done) => setImmediate(done));
  }
  return { signatures: out, unchecked: Math.max(0, found - SIGNATURES_MAX) };
}
