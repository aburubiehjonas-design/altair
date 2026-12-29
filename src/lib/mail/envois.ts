import type { ModuleView, PackCode } from "@/lib/modules/packs";

/**
 * Ce que la boîte d'envoi du restaurant envoie, selon les modules pris (C07-181). La page ne citait que des plannings,
 * même à un restaurant sans RH & Planning, et jamais les bons de commande.
 */
const ENVOIS: readonly { pack: PackCode | null; titre: string; texte: string }[] = [
  {
    pack: null,
    titre: "Invitation",
    texte: "le lien pour créer son mot de passe, quand vous ouvrez l'accès d'une personne.",
  },
  {
    pack: "rh",
    titre: "Planning",
    texte:
      "à chaque publication, chaque salarié reçoit ses horaires de la semaine (« Planning modifié » si vous republiez).",
  },
  { pack: "rh", titre: "Absences", texte: "vous recevez chaque demande ; le salarié reçoit votre réponse." },
  {
    pack: "rh",
    titre: "Signature électronique",
    texte:
      "le salarié reçoit le document à signer, puis un code à usage unique ; vous recevez tous les deux l'exemplaire signé avec son certificat.",
  },
  {
    pack: "achats",
    titre: "Fournisseurs",
    texte: "vos bons de commande, demandes de prix et demandes d'avoir.",
  },
  {
    pack: "marketing",
    titre: "Clients",
    texte: "la newsletter, les confirmations de réservation et les cartes de fidélité.",
  },
  {
    pack: "finance",
    titre: "Factures payées",
    texte: "le fournisseur est prévenu de votre paiement, si vous l'avez activé dans À payer.",
  },
];

export const envoisDe = (view: ModuleView) => ENVOIS.filter((e) => e.pack === null || view.packs.includes(e.pack));

const liste = (mots: readonly string[]) => new Intl.ListFormat("fr").format(mots);

/** Ce que la boîte ALTAIR envoie à la place du restaurant tant qu'il n'a pas relié la sienne, selon les modules pris. */
export const envoisDeSecours = (view: ModuleView): string =>
  liste([
    "invitations",
    ...(view.packs.includes("rh") ? ["plannings", "documents et périodes à signer"] : []),
    ...(view.packs.includes("achats") ? ["bons de commande"] : []),
  ]);

/**
 * Ce qui ne part jamais de la boîte ALTAIR (C07-256) : l'aide disait « rien n'est bloqué », alors qu'une confirmation de
 * réservation n'arrivait pas au client. null quand aucun module pris n'en envoie.
 */
export const attendentVotreBoite = (view: ModuleView): string | null =>
  view.packs.includes("marketing")
    ? "La newsletter, les confirmations de réservation et les cartes de fidélité, elles, ne partent que de votre boîte."
    : null;

/** Usages de la boîte, en quelques mots : ligne « Boîte Gmail d'envoi » de Réglages › Connexions. */
export function gmailHint(view: ModuleView): string {
  const quoi = [
    "invitations",
    ...(view.packs.includes("rh") ? ["plannings"] : []),
    ...(view.packs.includes("achats") ? ["commandes"] : []),
    ...(view.packs.includes("marketing") ? ["newsletter"] : []),
  ];
  const phrase = liste(quoi);
  return `${phrase[0]!.toUpperCase()}${phrase.slice(1)}, depuis votre adresse`;
}
