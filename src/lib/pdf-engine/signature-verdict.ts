/**
 * ALTAÏR PDF : résultat lisible de la vérification d'une signature (partagé par le serveur et la page). Règle pure.
 */
export interface SignatureCheck {
  index: number;
  signer: string | null;
  issuer: string | null;
  signedAt: string | null;
  subFilter: string | null;
  coversWholeDocument: boolean;
  /** Octets ajoutés au fichier après cette signature (0 si elle couvre tout). */
  bytesAfter: number;
  digestOk: boolean | null;
  signatureOk: boolean | null;
  certificate: { validFrom: string; validTo: string; selfSigned: boolean } | null;
  problem: string | null;
}

/** Verdict lisible d'une signature. Règle pure. */
export function signatureVerdict(s: SignatureCheck): {
  status: "valide" | "modifie" | "invalide" | "inconnu";
  label: string;
} {
  // Contenu altéré : le dire même si le certificat manque.
  if (s.digestOk === false || s.signatureOk === false)
    return { status: "invalide", label: "Signature invalide : le contenu signé a été altéré" };
  if (s.problem) return { status: "inconnu", label: s.problem };
  if (!s.coversWholeDocument)
    return { status: "modifie", label: "Signature intacte, mais le document a été modifié APRÈS la signature" };
  if (s.signatureOk) return { status: "valide", label: "Signature intacte, document inchangé depuis" };
  return { status: "inconnu", label: "Vérification incomplète" };
}
