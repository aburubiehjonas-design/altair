/**
 * AltairPDF, vérification des signatures (audit 360°, chantier 13, tour 30, C13-094) : une vraie signature reste reconnue, un
 * petit fichier fabriqué (milliers de certificats, clé lente, bloc géant) n'occupe plus le serveur.
 */
import { generateKeyPairSync } from "node:crypto";
import forge from "node-forge";
import { beforeAll, describe, expect, it } from "vitest";
import { signatureVerdict } from "@/lib/pdf-engine/signature-verdict";
import { verifySignatures } from "@/lib/pdf-engine/signatures";

type Asn1 = forge.asn1.Asn1;
const A = forge.asn1;
const kids = (n: Asn1) => n.value as Asn1[];

const DEBUT = "%PDF-1.4\n";
const plage = (b: number, c: number, d: number) =>
  `/ByteRange [0 ${String(b).padStart(10, "0")} ${String(c).padStart(10, "0")} ${String(d).padStart(10, "0")}]\n`;

/** Un fichier dont `fois` signatures se partagent le même bloc `hex`, qui couvre tout le reste. */
function fichier(hex: string, fois = 1, fin = "contenu\n%%EOF\n") {
  const b = DEBUT.length + plage(0, 0, 0).length * fois;
  return Buffer.from(`${DEBUT}${plage(b, b + hex.length + 2, fin.length).repeat(fois)}<${hex}>${fin}`, "latin1");
}

let cle: forge.pki.rsa.PrivateKey, publique: forge.pki.rsa.PublicKey;
beforeAll(() => {
  const pem = generateKeyPairSync("rsa", {
    modulusLength: 3072,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  cle = forge.pki.privateKeyFromPem(pem.privateKey) as forge.pki.rsa.PrivateKey;
  publique = forge.pki.publicKeyFromPem(pem.publicKey) as forge.pki.rsa.PublicKey;
});

function certificat(nom: string, serie: string, key: forge.pki.PublicKey = publique) {
  const c = forge.pki.createCertificate();
  c.publicKey = key;
  c.serialNumber = serie;
  c.validity.notBefore = new Date("2026-01-01T00:00:00Z");
  c.validity.notAfter = new Date("2028-01-01T00:00:00Z");
  c.setSubject([{ shortName: "CN", value: nom }]);
  c.setIssuer([{ shortName: "CN", value: "Autorité de test" }]);
  c.setExtensions([{ name: "subjectKeyIdentifier" }]);
  c.sign(cle, forge.md.sha256.create());
  return c;
}

/** Signature CMS détachée des octets du fichier, avec ces certificats joints ; `retouche` change la structure après coup. */
function cms(
  contenu: Buffer,
  signataire: forge.pki.Certificate,
  joints = [signataire],
  retouche?: (sd: Asn1[]) => void,
  key = cle,
) {
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(contenu.toString("binary"));
  for (const c of joints) p7.addCertificate(c);
  p7.addSigner({
    key,
    certificate: signataire,
    digestAlgorithm: forge.pki.oids.sha256!,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType!, value: forge.pki.oids.data! },
      { type: forge.pki.oids.messageDigest! },
    ],
  });
  p7.sign({ detached: true });
  const root = p7.toAsn1();
  retouche?.(kids(kids(kids(root)[1]!)[0]!));
  return Buffer.from(A.toDer(root).getBytes(), "binary").toString("hex");
}

const RESERVE = 20_000;
/** Fichier vraiment signé : place réservée, empreinte du reste, puis signature écrite dans la place. */
function signe(
  ...[signataire, joints, retouche]: [forge.pki.Certificate, forge.pki.Certificate[]?, ((sd: Asn1[]) => void)?]
) {
  const vide = fichier("0".repeat(RESERVE));
  const trou = vide.indexOf("<");
  const hex = cms(
    Buffer.concat([vide.subarray(0, trou), vide.subarray(trou + RESERVE + 2)]),
    signataire,
    joints,
    retouche,
  );
  expect(hex.length).toBeLessThan(RESERVE);
  return fichier(hex.padEnd(RESERVE, "0"));
}
const infos = (sd: Asn1[]) => kids(kids(sd.at(-1)!)[0]!);
const verdict = async (f: Buffer) => {
  const s = (await verifySignatures(f)).signatures[0]!;
  return { ...signatureVerdict(s), signer: s.signer, problem: s.problem };
};

describe("Vérification des signatures d'un PDF", () => {
  it("une vraie signature est reconnue, sa chaîne jointe avant ou après", async () => {
    const moi = certificat("Marie Test", "0a01"),
      chaine = certificat("Autorité", "0b02");
    for (const joints of [[moi], [chaine, moi], [moi, chaine]])
      expect(await verdict(signe(moi, joints))).toMatchObject({ status: "valide", signer: "Marie Test" });
  });

  it("une signature qui finit par un octet nul n'est pas coupée avec les zéros de remplissage", async () => {
    // Clé courte : il faut environ 256 essais pour tomber sur un dernier octet nul.
    const { privateKey, publicKey } = forge.pki.rsa.generateKeyPair({ bits: 1024, e: 0x10001 });
    const moi = certificat("Marie Test", "0a01", publicKey);
    for (let i = 0; i < 5_000; i++) {
      const vide = fichier("0".repeat(RESERVE), 1, `contenu ${i}\n%%EOF\n`);
      const trou = vide.indexOf("<");
      const couvert = Buffer.concat([vide.subarray(0, trou), vide.subarray(trou + RESERVE + 2)]);
      const hex = cms(couvert, moi, [moi], undefined, privateKey);
      if (!hex.endsWith("00")) continue;
      const f = fichier(hex.padEnd(RESERVE, "0"), 1, `contenu ${i}\n%%EOF\n`);
      expect(await verdict(f)).toMatchObject({ status: "valide", signer: "Marie Test" });
      return;
    }
    throw new Error("aucune signature terminée par un octet nul");
  }, 60_000);

  it("un signataire désigné par son identifiant de clé est reconnu", async () => {
    const moi = certificat("Marie Test", "0a01");
    const parCle = (sd: Asn1[]) => {
      const id = forge.util.hexToBytes(
        (moi.getExtension("subjectKeyIdentifier") as unknown as { subjectKeyIdentifier: string }).subjectKeyIdentifier,
      );
      infos(sd)[1] = A.create(A.Class.CONTEXT_SPECIFIC, 0 as forge.asn1.Type, false, id);
    };
    expect(await verdict(signe(moi, [moi], parCle))).toMatchObject({ status: "valide", signer: "Marie Test" });
  });

  it("un octet changé, un certificat absent ou un autre nom sur la même clé ne passent pas pour valides", async () => {
    const moi = certificat("Marie Test", "0a01"),
      autre = certificat("Quelqu'un d'autre", "0c03");
    const f = signe(moi);
    f[f.length - 10]! ^= 1;
    expect((await verdict(f)).status).toBe("invalide");
    expect(await verdict(signe(moi, [autre]))).toMatchObject({ status: "inconnu", signer: null });
    expect((await verdict(signe(moi, [autre, moi]))).signer).toBe("Marie Test");
  });

  it("des centaines de certificats à la clé lente : un seul est essayé", async () => {
    // Exposant aussi long que la clé : chaque essai coûtait près de 9 ms.
    const lente = forge.pki.setRsaPublicKey(publique.n, publique.n.subtract(new forge.jsbn.BigInteger("2", 10)));
    const faux = certificat("Faux", "0a01", lente);
    const hex = cms(Buffer.from("x"), faux, Array(200).fill(faux));
    const debut = performance.now();
    const r = await verifySignatures(fichier(hex, 5));
    expect(performance.now() - debut).toBeLessThan(2_500); // 7,5 s avant
    expect(r.signatures).toHaveLength(5);
    expect(r.signatures.every((s) => signatureVerdict(s).status === "invalide")).toBe(true);
  });

  it("un bloc géant n'est pas ouvert, et une signature de trop est annoncée", async () => {
    const n = 5_000_000,
      taille = n.toString(16).padStart(8, "0");
    const geant = await verifySignatures(fichier(`3084${taille}${"0500".repeat(n / 2)}`));
    expect(signatureVerdict(geant.signatures[0]!)).toEqual({
      status: "inconnu",
      label: "Signature trop volumineuse : elle n'a pas été vérifiée",
    });
    const beaucoup = await verifySignatures(fichier("30".repeat(60), 23));
    expect([beaucoup.signatures.length, beaucoup.unchecked]).toEqual([20, 3]);
  });
});
