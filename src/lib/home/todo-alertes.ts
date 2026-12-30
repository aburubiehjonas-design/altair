/**
 * Accueil « À faire » : ce que la cloche n'annonce qu'une fois et qui dure encore (C08-259, C08-260). Un e-mail refusé, un accès
 * gardé par un salarié parti ou des ventes incomplètes étaient oubliés une fois l'alerte ouverte. Règles pures.
 */
import type { Permission } from "@/lib/auth/permissions";
import { withNotice } from "@/lib/notify/notification-href";
import { tallyTitle, type TodoModule, type TodoTask } from "@/lib/home/todo";
import { names, type Words } from "@/lib/home/todo-waiting";

export interface OpenNotice {
  id: string;
  kind: string;
  title: string;
  href: string;
}

interface Rule {
  module: TodoModule;
  right: Permission;
  level: TodoTask["level"];
  /** Montrés à partir de deux : seule, la ligne garde le titre de l'alerte. */
  words: Words;
  /** Le geste attendu : le titre de l'alerte dit déjà ce qui s'est passé. */
  detail: string;
  action: string;
  minutes: number;
  /** Page qui les montre toutes, quand il y en a plusieurs. */
  all?: string;
  /** Rien ne prouve que le geste est fait : ouvrir la ligne la règle, comme ouvrir l'alerte. */
  once?: boolean;
}

export const RULES: Readonly<Record<string, Rule>> = {
  planning_non_remis: {
    module: "rh",
    right: "team.manage",
    level: "urgent",
    words: { one: "Planning", many: "Plannings", end: " non remis par e-mail" },
    detail: "donnez les horaires, puis corrigez l'adresse",
    action: "Corriger",
    minutes: 3,
  },
  planning_non_prevenu: {
    module: "rh",
    right: "team.manage",
    level: "urgent",
    words: { one: "Planning modifié", many: "Plannings modifiés", end: " sans prévenir l'équipe" },
    detail: "l'e-mail n'est pas parti, donnez les nouveaux horaires",
    action: "Voir",
    minutes: 3,
    once: true,
  },
  acces_conserve: {
    module: "rh",
    right: "members.manage",
    level: "urgent",
    words: { one: "Accès", many: "Accès", end: " de salariés partis à retirer" },
    detail: "sorti des effectifs, garde son accès à ALTAIR",
    action: "Retirer",
    minutes: 2,
  },
  signature_non_remise: {
    module: "rh",
    right: "team.manage",
    level: "semaine",
    words: { one: "Document", many: "Documents", end: " à signer non remis" },
    detail: "vérifiez l'adresse, puis renvoyez",
    action: "Renvoyer",
    minutes: 3,
  },
  signature_expiree: {
    module: "rh",
    right: "team.manage",
    level: "semaine",
    words: { one: "Document", many: "Documents", end: " à signer hors délai" },
    detail: "lien expiré, à renvoyer ou à annuler",
    action: "Renvoyer",
    minutes: 3,
  },
  avoir_non_remis: {
    module: "achats",
    right: "purchases.manage",
    level: "semaine",
    words: { one: "Demande d'avoir", many: "Demandes d'avoir", end: " non remises aux fournisseurs" },
    detail: "corrigez l'e-mail du fournisseur, puis relancez",
    action: "Relancer",
    minutes: 3,
    all: "/achats/avoirs",
  },
  demande_prix_reponse: {
    module: "achats",
    right: "purchases.manage",
    level: "temps",
    words: { one: "Demande de prix", many: "Demandes de prix", end: " avec des réponses" },
    detail: "comparez, puis choisissez",
    action: "Comparer",
    minutes: 5,
    all: "/achats/demandes-de-prix",
  },
  reservation_non_remise: {
    module: "marketing",
    right: "reservations.manage",
    level: "urgent",
    words: { one: "Client", many: "Clients", end: " à prévenir par téléphone" },
    detail: "l'e-mail n'est pas arrivé",
    action: "Voir",
    minutes: 3,
    once: true,
  },
  import_a_reprendre: {
    module: "haccp",
    right: "haccp.manage",
    level: "temps",
    words: { one: "Fichier HACCP", many: "Fichiers HACCP", end: " à reprendre" },
    detail: "importé avec des lignes mal lues",
    action: "Reprendre",
    minutes: 5,
  },
  ventes_incompletes: {
    module: "administratif",
    right: "sales.view",
    level: "semaine",
    words: { one: "Caisse", many: "Caisses", end: " avec des clôtures incomplètes" },
    detail: "le chiffre d'affaires affiché est trop bas",
    action: "Voir",
    minutes: 5,
  },
  lecture_incomplete: {
    module: "administratif",
    right: "connect.manage",
    level: "semaine",
    words: { one: "Compte Pennylane lu", many: "Comptes Pennylane lus", end: " en partie" },
    detail: "souvent un droit à cocher sur la clé",
    action: "Voir",
    minutes: 5,
  },
  cle_a_renouveler: {
    module: "administratif",
    right: "connect.manage",
    level: "temps",
    words: { one: "Clé Pennylane", many: "Clés Pennylane", end: " à renouveler" },
    detail: "elle peut s'arrêter dans le mois",
    action: "Remplacer",
    minutes: 5,
  },
  dossier_non_remis: {
    module: "administratif",
    right: "compliance.view",
    level: "urgent",
    words: { one: "Dossier de contrôle", many: "Dossiers de contrôle", end: " non reçus par le contrôleur" },
    detail: "donnez un nouvel accès, ou montrez le QR code",
    action: "Ouvrir",
    minutes: 3,
  },
  invitation_non_remise: {
    module: "administratif",
    right: "members.manage",
    level: "semaine",
    words: { one: "Invitation", many: "Invitations", end: " non remises" },
    detail: "vérifiez l'adresse, puis renvoyez",
    action: "Renvoyer",
    minutes: 2,
    all: "/administration/membres",
  },
  adresse_refusee: {
    module: "administratif",
    right: "self.view",
    level: "semaine",
    words: { one: "Vos e-mails d'ALTAIR", many: "Vos e-mails d'ALTAIR", end: " n'arrivent pas" },
    detail: "corrigez l'adresse de votre profil",
    action: "Corriger",
    minutes: 2,
  },
  emails_abandonnes: {
    module: "administratif",
    right: "connect.manage",
    level: "semaine",
    words: { one: "Des e-mails", many: "Des e-mails", end: " ne sont jamais partis" },
    detail: "prévenez ces personnes autrement, ou refaites l'envoi",
    action: "Voir",
    minutes: 5,
    once: true,
  },
};

const UUID_E = /[?&]e=([0-9a-f-]{36})/;
/** Après « : » ou « à » : le nom de la personne ou du fournisseur. */
const subject = (title: string) => (/(?: : | non remise? à )(.+)$/.exec(title)?.[1] ?? title).trim();

/**
 * Une ligne par sorte et par restaurant. Seule, elle garde le titre de l'alerte (« Planning non remis à Léa »). `shown` : restaurants
 * regardés ; une alerte d'un autre restaurant n'y a pas sa place.
 */
export function fromOpenNotices(
  rows: readonly OpenNotice[],
  o: { shown: readonly string[]; place: (id: string) => string | null },
): TodoTask[] {
  const groups = new Map<string, { rule: Rule; kind: string; est: string | null; rows: OpenNotice[] }>();
  for (const r of rows) {
    const rule = RULES[r.kind];
    const est = UUID_E.exec(r.href)?.[1] ?? null;
    if (!rule || (est && !o.shown.includes(est))) continue;
    const key = `${r.kind}-${est ?? "compte"}`;
    groups.set(key, { rule, kind: r.kind, est, rows: [...(groups.get(key)?.rows ?? []), r] });
  }
  return [...groups].map(([key, { rule, kind, est, rows: list }]) => {
    const n = list.length,
      first = list[0]!;
    const place = est ? o.place(est) : null;
    const tally = { key: `alerte-${kind}`, n, ...rule.words };
    const href = n > 1 && rule.all ? `${rule.all}${est ? `?e=${est}` : ""}` : first.href;
    return {
      key: `alerte-${key}`,
      module: rule.module,
      level: rule.level,
      title: n > 1 ? tallyTitle(tally) : first.title,
      tally,
      detail: [n > 1 ? names([...new Set(list.map((r) => subject(r.title)))]) : rule.detail, place]
        .filter(Boolean)
        .join(" · "),
      date: null,
      amount: null,
      minutes: Math.min(rule.minutes * n, 30),
      href: rule.once ? withNotice(href, first.id) : href,
      action: rule.action,
      ...(place ? { place } : {}),
    };
  });
}
