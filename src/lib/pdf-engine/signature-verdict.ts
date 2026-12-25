/**
 * ALTAÏR PDF : résultat lisible de la vérification d'une signature (partagé par le serveur et la page). Règle pure.
 */
export interface SignedChanges {
  /** Pages dont le contenu a changé, ou ajoutées. */
  content: number[];
  /** Pages où seuls un champ, une note ou un tampon ont changé. */
  marks: number[];
  /** Pages retirées depuis. */
  removed: number;
}

export interface SignatureCheck {
  index: number;
  /** Signature d'une personne ou d'une société, ou simple horodatage du document. */
  kind: "signature" | "horodatage";
  signer: string | null;
  issuer: string | null;
  /** « 2026-12-25T10:30 », à l'heure de Paris quand le fuseau est connu. */
  signedAt: string | null;
  /** L'heure vient d'un service d'horodatage, pas de l'ordinateur du signataire. */
  timestamped: boolean;
  subFilter: string | null;
  coversWholeDocument: boolean;
  /** Octets ajoutés au fichier après cette signature (0 si elle couvre tout). */
  bytesAfter: number;
  /** Ce qui a changé à l'affichage depuis la version signée ; null si la comparaison n'a pas été faite. */
  after: SignedChanges | null;
  digestOk: boolean | null;
  signatureOk: boolean | null;
  certificate: { validFrom: string; validTo: string; selfSigned: boolean } | null;
  problem: string | null;
}

/** « page 2 », « pages 2, 5 et 7 ». */
export const onPages = (n: number[]) =>
  n.length === 1 ? `page ${n[0]}` : `pages ${n.slice(0, -1).join(", ")} et ${n[n.length - 1]}`;

/** Verdict lisible d'une signature. Règle pure. */
export function signatureVerdict(s: SignatureCheck): {
  status: "valide" | "complete" | "modifie" | "invalide" | "inconnu";
  label: string;
} {
  const stamp = s.kind === "horodatage";
  const what = stamp ? "Horodatage" : "Signature";
  const ok = stamp ? "Horodatage intact" : "Signature intacte";
  // Contenu altéré : le dire même si le certificat manque.
  if (s.digestOk === false || s.signatureOk === false)
    return { status: "invalide", label: `${what} invalide : le contenu ${stamp ? "horodaté" : "signé"} a été altéré` };
  if (s.problem) return { status: "inconnu", label: s.problem };
  if (!s.signatureOk) return { status: "inconnu", label: "Vérification incomplète" };
  if (s.coversWholeDocument) return { status: "valide", label: `${ok}, document inchangé depuis` };
  if (!s.after) return { status: "modifie", label: `${ok}, mais le document a été modifié APRÈS. Pages non comparées` };
  const { content, marks, removed } = s.after;
  if (content.length || removed) {
    const gone = removed ? `${removed} ${removed > 1 ? "pages retirées" : "page retirée"}` : "";
    const changed = content.length ? `contenu changé ${onPages(content)}` : "";
    return { status: "modifie", label: `${ok}, mais modifié APRÈS : ${[changed, gone].filter(Boolean).join(", ")}` };
  }
  if (marks.length)
    return {
      status: "complete",
      label: `${ok}. Ajouté ensuite, à regarder : signature visible, champ rempli ou note, ${onPages(marks)}`,
    };
  return { status: "valide", label: `${ok}, aucune page changée à l'affichage depuis` };
}

/** Le certificat n'était pas valable le jour de la signature. Règle pure. */
export const outOfDate = (s: SignatureCheck): boolean => {
  const day = s.signedAt?.slice(0, 10);
  return Boolean(day && s.certificate && (day < s.certificate.validFrom || day > s.certificate.validTo));
};
