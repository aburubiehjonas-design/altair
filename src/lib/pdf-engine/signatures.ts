/**
 * ALTAÏR PDF : vérification des signatures numériques d'un PDF (v0.664). Serveur seulement, sans service extérieur.
 *
 * Pour chaque signature (dictionnaire avec /ByteRange et /Contents, PKCS#7 / CMS détaché) :
 * 1. couverture : la signature porte-t-elle sur tout le fichier, ou des modifications ont-elles été ajoutées après ?
 * 2. empreinte : l'empreinte des octets signés est-elle celle annoncée dans la signature (attribut messageDigest) ?
 * 3. signature : les attributs signés sont-ils bien signés par la clé du certificat joint (RSA, RSA-PSS, ECDSA, Ed25519) ?
 * 4. certificat : titulaire, émetteur, dates de validité, auto-signé ou non.
 * 5. horodatage : jeton joint à la signature, ou horodatage du document entier (PAdES longue durée).
 *
 * Ce qui n'est PAS vérifié (affiché comme tel) : la confiance dans l'émetteur du certificat (liste de confiance
 * européenne eIDAS, révocation OCSP/CRL), l'horodatage qualifié. Une image de signature n'est jamais une signature.
 */
import { X509Certificate, constants, createHash, verify as cryptoVerify, type KeyObject } from "node:crypto";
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

const SHA2 = "2.16.840.1.101.3.4.2.";
const DIGEST: Record<string, string> = {
  "1.3.14.3.2.26": "sha1",
  [`${SHA2}1`]: "sha256",
  [`${SHA2}2`]: "sha384",
  [`${SHA2}3`]: "sha512",
  [`${SHA2}8`]: "sha3-256",
  [`${SHA2}9`]: "sha3-384",
  [`${SHA2}10`]: "sha3-512",
};
const OID = {
  signedData: "1.2.840.113549.1.7.2",
  messageDigest: "1.2.840.113549.1.9.4",
  signingTime: "1.2.840.113549.1.9.5",
  /** Jeton d'horodatage joint à une signature (RFC 3161). */
  timeStampToken: "1.2.840.113549.1.9.16.2.14",
  /** Contenu d'un jeton d'horodatage. */
  tstInfo: "1.2.840.113549.1.9.16.1.4",
  rsaPss: "1.2.840.113549.1.1.10",
  mgf1: "1.2.840.113549.1.1.8",
  ed25519: "1.3.101.112",
  commonName: "2.5.4.3",
  organization: "2.5.4.10",
  subjectKeyIdentifier: "2.5.29.14",
};
/** RSA PKCS#1 v1.5 (`1.2.840.113549.1.1.x`) et ECDSA (`1.2.840.10045.4.x`) : la clé du certificat suffit à choisir le calcul. */
const PLAIN_ALGORITHM = /^1\.2\.840\.(113549\.1\.1\.(1|5|11|12|13)|10045\.(2\.1|4\.[\d.]+))$/;

type Asn1 = forge.asn1.Asn1;
const { Class, Type } = forge.asn1;
const kids = (n: Asn1 | undefined) => (Array.isArray(n?.value) ? (n.value as Asn1[]) : []);
const raw = (n: Asn1) => Buffer.from(n.value as string, "latin1");
const der = (n: Asn1 | undefined) => (n ? Buffer.from(forge.asn1.toDer(n).getBytes(), "latin1") : Buffer.alloc(0));
const oidOf = (n: Asn1 | undefined) => (n && typeof n.value === "string" ? forge.asn1.derToOid(n.value) : "");
/** Étiquette `[n]` propre au format. */
const tagged = (list: Asn1[], n: number) =>
  list.find((x) => x.tagClass === Class.CONTEXT_SPECIFIC && (x.type as number) === n);
/** Les octets restants (réserve de zéros) sont admis ; les suites de bits restent telles quelles. */
const parse = (bytes: Buffer): Asn1 =>
  forge.asn1.fromDer(forge.util.createBuffer(bytes.toString("latin1")), {
    strict: false,
    parseAllBytes: false,
    decodeBitStrings: false,
  } as unknown as boolean);
/** Octets d'un contenu, même découpé en morceaux. */
const octets = (n: Asn1 | undefined): Buffer =>
  !n ? Buffer.alloc(0) : Array.isArray(n.value) ? Buffer.concat(kids(n).map(octets)) : raw(n);

/** Texte d'un nom de certificat, dans l'écriture annoncée. */
function textOf(n: Asn1): string {
  const b = raw(n);
  if (n.type === Type.BMPSTRING)
    return Buffer.from(b.subarray(0, b.length & ~1))
      .swap16()
      .toString("utf16le");
  return b.toString(n.type === Type.UTF8 ? "utf8" : "latin1");
}
/** Nom d'une personne ou, à défaut, de son organisation. */
function nameOf(name: Asn1 | undefined): string | null {
  const parts = kids(name).flatMap((set) => kids(set).map((x) => kids(x)));
  const find = (oid: string) => parts.find(([k]) => oidOf(k) === oid)?.[1];
  const v = find(OID.commonName) ?? find(OID.organization);
  return v ? textOf(v) || null : null;
}

/** Date et heure d'une signature, écrites à l'heure de Paris. */
const PARIS = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Paris",
  dateStyle: "short",
  timeStyle: "short",
});
const parisTime = (t: Date | null) => (t && !Number.isNaN(t.getTime()) ? PARIS.format(t).replace(" ", "T") : null);
const timeOf = (n: Asn1): Date =>
  n.type === Type.GENERALIZEDTIME
    ? forge.asn1.generalizedTimeToDate(n.value as string)
    : forge.asn1.utcTimeToDate(n.value as string);

/** Champs d'un certificat utiles ici : numéro de série, émetteur, titulaire et identifiant de clé. */
function certFields(cert: Asn1) {
  const tbs = kids(kids(cert)[0]);
  const [serial, , issuer, , subject] = tbs.filter((n) => n.tagClass === Class.UNIVERSAL);
  return { serial, issuer, subject, extensions: kids(kids(tagged(tbs, 3))[0]) };
}
/**
 * Le certificat que la signature désigne, par émetteur et numéro de série ou par identifiant de clé. Lui seul est ouvert : les
 * certificats joints ne sont que sa chaîne, et des milliers de certificats fabriqués coûtaient chacun un calcul (C13-094).
 */
function signerCert(sid: Asn1, certs: Asn1[]): Asn1 | undefined {
  if (sid.tagClass === Class.CONTEXT_SPECIFIC) {
    const id = octets(sid);
    return certs.find((c) => {
      const ext = certFields(c).extensions.find((e) => oidOf(kids(e)[0]) === OID.subjectKeyIdentifier);
      // Un OCTET STRING rangé dans un autre : étiquette et longueur devant l'identifiant.
      return ext && octets(kids(ext).at(-1)).subarray(2).equals(id);
    });
  }
  const [issuer, serial] = kids(sid).map(der) as [Buffer, Buffer];
  return certs.find((c) => {
    const f = certFields(c);
    return der(f.serial).equals(serial) && der(f.issuer).equals(issuer);
  });
}

/** La signature des octets par cette clé est-elle juste ? null si le calcul annoncé n'est pas connu. */
function keySigned(algorithm: Asn1, digest: string, key: KeyObject, data: Buffer, signature: Buffer): boolean | null {
  const [oid, params] = [oidOf(kids(algorithm)[0]), kids(kids(algorithm)[1])];
  if (oid === OID.ed25519) return cryptoVerify(null, data, key, signature);
  if (oid === OID.rsaPss) {
    const hash = (n: Asn1 | undefined) => (n ? DIGEST[oidOf(kids(n)[0])] : "sha1");
    const main = hash(kids(tagged(params, 0))[0]);
    // Le masque doit employer la même empreinte : c'est le cas partout, et Node n'en connaît pas d'autre.
    if (!main || hash(kids(kids(tagged(params, 1))[0])[1]) !== main) return null;
    const padding = constants.RSA_PKCS1_PSS_PADDING;
    return cryptoVerify(main, data, { key, padding, saltLength: constants.RSA_PSS_SALTLEN_AUTO }, signature);
  }
  return PLAIN_ALGORITHM.test(oid) ? cryptoVerify(digest, data, key, signature) : null;
}

interface CmsCheck {
  digestOk: boolean | null;
  signatureOk: boolean | null;
  signer: string | null;
  issuer: string | null;
  certificate: SignatureCheck["certificate"];
  /** Heure annoncée par le signataire. */
  time: Date | null;
  /** Heure donnée par un service d'horodatage, dont le jeton est juste. */
  stamped: Date | null;
  /** Le contenu est un horodatage du document. */
  isStamp: boolean;
  problem: string | null;
}

/** Vérifie un bloc CMS qui porte sur `content` : signature du document, ou jeton d'horodatage. */
function checkCms(root: Asn1, content: Buffer, nested = false): CmsCheck {
  const out: CmsCheck = {
    digestOk: null,
    signatureOk: null,
    signer: null,
    issuer: null,
    certificate: null,
    time: null,
    stamped: null,
    isStamp: false,
    problem: null,
  };
  if (oidOf(kids(root)[0]) !== OID.signedData) throw new Error("Bloc CMS inattendu");
  // ContentInfo → [0] → SignedData → signerInfos (dernier SET).
  const sd = kids(kids(kids(root)[1])[0]);
  const si = kids(kids(sd.at(-1))[0]);
  const digestOid = oidOf(kids(si[2])[0]);
  const algo = DIGEST[digestOid];
  if (!algo) return { ...out, problem: `Algorithme d'empreinte inconnu (${digestOid})` };
  const hash = (name: string, data: Buffer) => createHash(name).update(data).digest();

  // Contenu rangé dans le bloc : un horodatage, ou l'empreinte SHA-1 du document (ancien format « adbe.pkcs7.sha1 »).
  const [typeNode, inner] = kids(sd[2]);
  let signed = content;
  let bound = true;
  if (inner) {
    signed = octets(kids(inner)[0]);
    if (oidOf(typeNode) === OID.tstInfo) {
      const tst = kids(parse(signed));
      const [imprintAlgo, imprint] = kids(tst[2]);
      const name = DIGEST[oidOf(kids(imprintAlgo)[0])];
      if (!name || !imprint) return { ...out, isStamp: true, problem: "Horodatage illisible" };
      bound = hash(name, content).equals(raw(imprint));
      out.isStamp = true;
      out.time = timeOf(tst[4]!);
    } else bound = hash("sha1", content).equals(signed);
  }

  // Version, signataire, empreinte, [0] attributs signés, calcul, signature, [1] attributs ajoutés.
  const attrs = tagged(si.slice(3), 0);
  const rest = si.slice(attrs ? 4 : 3);
  const signature = octets(rest[1]);
  let toVerify = signed;
  if (attrs) {
    let declared: Buffer | null = null;
    for (const [oidNode, set] of kids(attrs).map(kids)) {
      const v = kids(set)[0];
      if (v && oidOf(oidNode) === OID.messageDigest) declared = raw(v);
      if (v && oidOf(oidNode) === OID.signingTime && !out.isStamp) out.time = timeOf(v);
    }
    out.digestOk = bound && (declared?.equals(hash(algo, signed)) ?? false);
    toVerify = der({ ...attrs, tagClass: Class.UNIVERSAL, type: Type.SET, constructed: true });
  } else if (!bound) out.digestOk = false;

  const certs = kids(sd.slice(3).find((n) => n.tagClass === Class.CONTEXT_SPECIFIC && (n.type as number) === 0));
  if (!certs.length) return { ...out, problem: "Aucun certificat joint à la signature" };
  const found = signerCert(si[1]!, certs);
  if (!found) return { ...out, problem: "Le certificat du signataire n'est pas joint à la signature" };
  const { subject, issuer } = certFields(found);
  out.signer = nameOf(subject);
  out.issuer = nameOf(issuer);
  const cert = new X509Certificate(der(found));
  out.signatureOk = keySigned(rest[0]!, algo, cert.publicKey, toVerify, signature);
  if (out.signatureOk === null)
    return { ...out, problem: `Algorithme de signature inconnu (${oidOf(kids(rest[0])[0])})` };
  if (!out.signatureOk) return out;
  out.certificate = {
    validFrom: new Date(cert.validFrom).toISOString().slice(0, 10),
    validTo: new Date(cert.validTo).toISOString().slice(0, 10),
    selfSigned: der(subject).equals(der(issuer)),
  };
  // Le jeton d'horodatage porte sur la signature elle-même. Illisible ou faux, il ne change rien au reste : l'heure n'est pas dite sûre.
  const token = nested
    ? undefined
    : kids(tagged(rest.slice(2), 1))
        .map(kids)
        .find(([oid]) => oidOf(oid) === OID.timeStampToken);
  if (token) {
    try {
      const t = checkCms(kids(token[1])[0]!, signature, true);
      if (t.isStamp && t.digestOk && t.signatureOk) out.stamped = t.time;
    } catch {
      out.stamped = null;
    }
  }
  return out;
}

/** /M du dictionnaire de signature, décalage horaire compris. */
function statedTime(text: string): string | null {
  const m = /\/M\s*\(D(?::|\\072)(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2})?)?(?:(Z)|([+-])(\d{2})'?(\d{2})?)?/.exec(
    text,
  );
  if (!m) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  if (!m[4]) return day;
  const clock = `${day}T${m[4]}:${m[5]}`;
  if (!m[7] && !m[8]) return clock;
  return parisTime(new Date(`${clock}:${m[6] ?? "00"}${m[7] ?? `${m[8]}${m[9]}:${m[10] ?? "00"}`}`));
}

function checkOne(
  file: Buffer,
  latin: string,
  m: RegExpExecArray,
  index: number,
  room: { chars: number },
): SignatureCheck {
  const [a, b, c, d] = [m[1], m[2], m[3], m[4]].map((v) => Number(v ?? 0)) as [number, number, number, number];
  const base: SignatureCheck = {
    index,
    kind: "signature",
    signer: null,
    issuer: null,
    signedAt: null,
    timestamped: false,
    subFilter: null,
    coversWholeDocument: a === 0 && c + d === file.length,
    bytesAfter: Math.max(0, file.length - (c + d)),
    after: null,
    digestOk: null,
    signatureOk: null,
    certificate: null,
    problem: null,
  };
  if (a !== 0 || b <= 0 || c <= a + b || c + d > file.length) return { ...base, problem: "Plage signée invalide" };
  const chars = c - (a + b);
  if (chars > Math.min(SIGNATURE_CHARS, room.chars))
    return { ...base, problem: "Signature trop volumineuse : elle n'a pas été vérifiée" };
  room.chars -= chars;
  // Le dictionnaire de signature entoure sa valeur : /SubFilter et /M s'y lisent avant ou après elle.
  const before = latin.slice(Math.max(0, a + b - 4000), a + b);
  const behind = latin.slice(c, c + 4000);
  const end = behind.indexOf("endobj");
  const around = `${before.slice(before.lastIndexOf(" obj") + 1)} ${end < 0 ? behind : behind.slice(0, end)}`;
  base.subFilter = around.match(/\/SubFilter\s*\/([A-Za-z0-9.]+)/)?.[1] ?? null;
  base.signedAt = statedTime(around);
  if (base.subFilter === "ETSI.RFC3161") base.kind = "horodatage";
  const hex = latin.slice(a + b, c).replace(/[<>\s]/g, "");
  if (!/^[0-9a-fA-F]+$/.test(hex) || !/[^0]/.test(hex.slice(0, 100)) || hex.length < 100)
    return { ...base, problem: "Signature illisible" };
  const signed = Buffer.concat([file.subarray(a, a + b), file.subarray(c, c + d)]);
  try {
    const { time, stamped, isStamp, ...found } = checkCms(parse(Buffer.from(hex, "hex")), signed);
    const at = stamped ?? time;
    return {
      ...base,
      ...found,
      kind: isStamp ? "horodatage" : base.kind,
      timestamped: isStamp || stamped !== null,
      signedAt: parisTime(at) ?? base.signedAt,
    };
  } catch {
    return { ...base, problem: "Format de signature non pris en charge (seul PKCS#7 / CMS est lu)" };
  }
}

export async function verifySignatures(bytes: Uint8Array): Promise<SignatureReport> {
  const file = Buffer.from(bytes);
  const latin = file.toString("latin1");
  // Plage mal écrite : la signature est là quand même, « Aucune signature » serait faux. Elle est rendue comme invalide.
  const re = /\/ByteRange\s*\[(?:\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\])?/g;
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
