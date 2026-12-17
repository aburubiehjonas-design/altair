/**
 * Tri des e-mails reçus par règles fixes (sans IA, sans clé payante) : facture, devis, attestation, réservation, commande.
 * Le tri ne décide de rien : il propose. Une facture détectée reste « à vérifier » par une personne.
 */
export const MAIL_CATEGORIES = [
  { code: "facture", label: "Factures" },
  { code: "devis", label: "Devis" },
  { code: "attestation", label: "Attestations et rapports" },
  { code: "reservation", label: "Réservations et groupes" },
  { code: "commande", label: "Commandes et livraisons" },
  { code: "autre", label: "Autres" },
] as const;
export type MailCategory = (typeof MAIL_CATEGORIES)[number]["code"];
export const mailCategoryLabel = (c: string) => MAIL_CATEGORIES.find((x) => x.code === c)?.label ?? c;

export const DOC_KINDS = [
  { code: "facture", label: "Facture" },
  { code: "devis", label: "Devis" },
  { code: "attestation", label: "Attestation / rapport" },
  { code: "autre", label: "Autre pièce" },
] as const;
export type MailDocKind = (typeof DOC_KINDS)[number]["code"];
export const docKindLabel = (c: string) => DOC_KINDS.find((x) => x.code === c)?.label ?? c;

export const DOC_STATUSES: Record<string, string> = {
  a_verifier: "À vérifier",
  verifiee: "Vérifiée",
  classee: "Classée",
  ignoree: "Ignorée",
};

/** Sans accents, en minuscules ; « _ », « . » et « - » remplacés par des espaces (noms de fichiers). */
const norm = (s: string | null | undefined) =>
  (s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[_.]+|-(?=\S)/g, " ");

const RX: Record<Exclude<MailCategory, "autre">, RegExp> = {
  facture:
    /\b(factures?|invoices?|avoirs?|note de credit|credit note|releve de facturation|votre facture|facturation)\b/,
  devis: /\b(devis|quotation|quote|proposition commerciale|offre de prix)\b/,
  attestation:
    /\b(attestations?|certificats?|rapport de (verification|controle|visite|passage|maintenance)|proces[- ]verbal|verification periodique|bon d'intervention|kbis|urssaf|vigilance)\b/,
  reservation:
    /\b(reservations?|privatisation|privatiser|groupe de \d+|seminaire|anniversaire|table pour \d+|booking)\b/,
  commande: /\b(commandes?|bon de livraison|livraison|expedition|order confirmation|accuse de reception de commande)\b/,
};
const ORDER: Exclude<MailCategory, "autre">[] = ["facture", "devis", "attestation", "commande", "reservation"];

/** Catégorie d'un e-mail d'après l'objet, les noms des pièces jointes et le début du texte. */
export function classifyMessage(m: { subject: string | null; fileNames: string[]; body: string | null }): MailCategory {
  const head = `${norm(m.subject)} ${m.fileNames.map(norm).join(" ")}`;
  for (const c of ORDER) if (RX[c].test(head)) return c;
  const body = norm(m.body).slice(0, 2000);
  for (const c of ORDER) if (RX[c].test(body)) return c;
  return "autre";
}

/** Type d'une pièce jointe : son nom d'abord, sinon la catégorie de l'e-mail (une pièce d'un e-mail « facture » est une facture). */
export function classifyAttachment(fileName: string, messageCategory: MailCategory): MailDocKind {
  const n = norm(fileName);
  if (RX.facture.test(n) || /\b(fact|fac|inv) ?\d/.test(n)) return "facture";
  if (RX.devis.test(n)) return "devis";
  if (RX.attestation.test(n)) return "attestation";
  if (messageCategory === "facture" || messageCategory === "devis" || messageCategory === "attestation")
    return messageCategory;
  return "autre";
}

export const KEPT_MIMES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
export const ATTACHMENT_MAX_BYTES = 4.5 * 1024 * 1024;

/** Pièce gardée dans ALTAIR : PDF ou photo de 4,5 Mo au plus, et facture, devis ou attestation (pas les logos ni signatures). */
export function keepAttachment(a: { mime: string; size: number; fileName: string }, kind: MailDocKind): boolean {
  const mime = a.mime.toLowerCase();
  const isPdf = mime === "application/pdf" || /\.pdf$/i.test(a.fileName);
  if (!isPdf && !(KEPT_MIMES as readonly string[]).includes(mime)) return false;
  if (a.size > ATTACHMENT_MAX_BYTES) return false;
  if (kind === "autre") return false;
  // Petites images (logos, signatures d'e-mail) : jamais gardées.
  if (!isPdf && a.size < 30_000) return false;
  return true;
}

/** Nom d'expéditeur lisible pour un fournisseur : nom affiché, sinon le domaine de l'adresse. */
export function senderLabel(fromName: string | null, fromEmail: string | null): string | null {
  if (fromName && fromName.trim()) return fromName.trim().slice(0, 120);
  const d = fromEmail?.split("@")[1]?.split(".");
  return d && d.length >= 2 ? d[d.length - 2]!.replace(/^./, (c) => c.toUpperCase()) : null;
}
