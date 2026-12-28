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
];

export const envoisDe = (view: ModuleView) => ENVOIS.filter((e) => e.pack === null || view.packs.includes(e.pack));

/** Usages de la boîte, en quelques mots : ligne « Boîte Gmail d'envoi » de Réglages › Connexions. */
export function gmailHint(view: ModuleView): string {
  const quoi = [
    "invitations",
    ...(view.packs.includes("rh") ? ["plannings"] : []),
    ...(view.packs.includes("achats") ? ["commandes"] : []),
  ];
  const liste = quoi.length > 1 ? `${quoi.slice(0, -1).join(", ")} et ${quoi.at(-1)}` : quoi[0]!;
  return `${liste[0]!.toUpperCase()}${liste.slice(1)}, depuis votre adresse`;
}
