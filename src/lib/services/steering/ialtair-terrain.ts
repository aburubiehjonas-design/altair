/** Réponses d'IA.LTAIR sur les achats, le stock, la carte, l'équipe, l'hygiène, les avis et les documents (v0.907). Lecture seule. */
import { hasPermission } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { type Bloc, type Constat, minuscule } from "@/lib/ialtair/reponse";
import { correspond } from "@/lib/ialtair/precision";
import { type TodoLevel } from "@/lib/home/todo";
import { adminBoard, toHandle } from "@/lib/services/administratif/administratif-board";
import { listDocuments } from "@/lib/services/finance/business-docs-lecture";
import { controlesSecurite } from "@/lib/services/steering/ialtair-securite";
import { homeTodo } from "@/lib/services/steering/home-todo";
import {
  type Demande,
  blocChiffres,
  LIGNES_MAX,
  avecSite,
  lienSite,
  type Reponseur,
} from "@/lib/services/steering/ialtair-commun";
import { lus, frDate, nonLus, reste } from "@/lib/services/steering/ialtair-terrain-commun";

/** « Quels documents sont à renouveler ? » : les échéances, et non les pièces qui manquent au dossier de contrôle. */
async function echeances(d: Demande): Promise<Bloc> {
  const tous = await Promise.all(
    lus(d).map(async (s) => ({ s, r: await listDocuments(d.ctx, { selection: s.id }, d.today) })),
  );
  // « Mon assurance expire quand ? » : sa date à elle, même lointaine.
  const nomme = DOCUMENT_NOMME.exec(d.texte)?.[1];
  if (nomme) {
    const dit = ACCENTS[nomme] ?? nomme;
    const siens = tous
      .flatMap(({ s, r }) => r.rows.map((x) => ({ s, x })))
      .filter(({ x }) => correspond(x.title, nomme))
      .sort((a, b) => (a.x.expiresOn ?? "9").localeCompare(b.x.expiresOn ?? "9"));
    const date = siens.find(({ x }) => x.expiresOn);
    return blocChiffres("documents", d, null, {
      titre: `Échéance : ${dit}`,
      texte: date
        ? `${date.x.title} : ${date.x.due.state === "expired" ? "échu depuis le" : "valable jusqu'au"} ${frDate(date.x.expiresOn!)}.`
        : siens.length
          ? `${siens[0]!.x.title} est enregistré, mais sans date d'échéance.`
          : `Aucun document « ${dit} » n'est enregistré : je ne connais pas sa date.`,
      chiffres: [],
      certitude: date ? "sure" : "absente",
      sources: ["Administratif › Documents, dates d'échéance"],
      ...(siens.length > 1
        ? {
            tableau: {
              colonnes: ["Document", "Échéance"],
              lignes: siens
                .slice(0, LIGNES_MAX)
                .map(({ s, x }) => [avecSite(d, s.name, x.title), x.expiresOn ? frDate(x.expiresOn) : "—"]),
            },
          }
        : {}),
      aSavoir: nonLus(d),
      liens: [lienSite(d, "/administratif/documents", "Ouvrir Documents")],
    });
  }
  const xs = tous
    .flatMap(({ s, r }) => r.rows.map((x) => ({ s, x })))
    .filter(({ x }) => x.due.state === "expired" || x.due.state === "soon")
    .sort((a, b) => (a.x.expiresOn ?? "").localeCompare(b.x.expiresOn ?? ""));
  const echus = xs.filter(({ x }) => x.due.state === "expired").length,
    total = tous.reduce((n, { r }) => n + r.rows.length, 0),
    dates = tous.reduce((n, { r }) => n + r.rows.filter((x) => x.expiresOn).length, 0);
  return blocChiffres("documents", d, null, {
    titre: "Documents à renouveler",
    texte: xs.length
      ? `${pluriel(xs.length, "document")} à renouveler${echus ? `, dont ${echus} déjà ${echus > 1 ? "échus" : "échu"}` : ""}. Le plus pressé : ${xs[0]!.x.title}, ${echus ? "échu depuis le" : "avant le"} ${frDate(xs[0]!.x.expiresOn!)}.`
      : total
        ? "Aucun document enregistré n'arrive à échéance."
        : "Aucun document n'est enregistré : je ne connais aucune échéance.",
    chiffres: [],
    certitude: total ? (dates < total ? "partielle" : "sure") : "absente",
    sources: ["Administratif › Documents, dates d'échéance"],
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Document", "Échéance", "État"],
            lignes: xs
              .slice(0, LIGNES_MAX)
              .map(({ s, x }) => [
                avecSite(d, s.name, x.title),
                frDate(x.expiresOn!),
                x.due.state === "expired" ? "Échu" : "Bientôt",
              ]),
            ...reste(xs.length, "documents"),
          },
        }
      : {}),
    aSavoir: [
      ...(dates < total
        ? [`${pluriel(total - dates, "document enregistré", "documents enregistrés")} sans date d'échéance.`]
        : []),
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/administratif/documents", "Ouvrir Documents")],
  });
}

const DOCUMENT_NOMME =
  /(?<= |^)(assurances?|bail|licences?|kbis|extincteurs?|hotte|ramonage|securite|deratisation|sacem|duerp|terrasse|gaz|electricite)(?= |$)/;
const ACCENTS: Readonly<Record<string, string>> = {
  deratisation: "dératisation",
  duerp: "DUERP",
  electricite: "électricité",
  kbis: "Kbis",
  sacem: "Sacem",
  securite: "sécurité",
};
export const documents: Reponseur = async (d) => {
  const registre = await controlesSecurite(d);
  if (!registre) return papiers(d);
  // Rien au registre : un document déposé peut encore répondre (attestation sans date, contrat du prestataire).
  if (registre.certitude !== "absente" || !DOCUMENT_NOMME.test(d.texte)) return registre;
  const depose = await papiers(d);
  return depose.certitude === "absente" ? registre : depose;
};

const papiers: Reponseur = async (d) => {
  if (
    (/renouvel|expir|perime|echeances?|arrive(?:nt)? a (?:terme|echeance)/.test(d.texte) ||
      (DOCUMENT_NOMME.test(d.texte) && /(?<= |^)(?:quand|prochaine?|termine|finit)(?= |$)/.test(d.texte))) &&
    hasPermission(d.ctx, "documents.view")
  )
    return echeances(d);
  const tous = await Promise.all(lus(d).map(async (s) => ({ s, b: await adminBoard(d.ctx, s.id, { now: d.now }) })));
  const aTraiter = tous.flatMap(({ s, b }) => toHandle(b.pieces).map((x) => ({ s, x })));
  // « Mon assurance est à jour ? » : ce document-là, et non les 80 autres.
  const nomme = DOCUMENT_NOMME.exec(d.texte)?.[1];
  const siens = nomme
    ? tous.flatMap(({ s, b }) =>
        b.pieces.filter((x) => x.state !== "na" && correspond(x.label, nomme)).map((x) => ({ s, x })),
      )
    : [];
  if (nomme && siens.length)
    return blocChiffres("documents", d, null, {
      titre: `Documents : ${ACCENTS[nomme] ?? nomme}`,
      texte: siens.every(({ x }) => x.state === "pret")
        ? `${siens.length > 1 ? "Ces documents sont prêts" : "Ce document est prêt"} pour un contrôle.`
        : `${pluriel(siens.filter(({ x }) => x.state !== "pret").length, "document")} à compléter ou à vérifier sur ${siens.length}.`,
      chiffres: [],
      certitude: "sure",
      sources: ["Administratif › documents, affichage, HACCP et RH"],
      tableau: {
        colonnes: ["Document", "État", "Détail"],
        lignes: siens
          .slice(0, LIGNES_MAX)
          .map(({ s, x }) => [
            avecSite(d, s.name, x.label),
            x.state === "pret" ? "Prêt" : x.state === "manquant" ? "Manquant" : "À vérifier",
            x.detail || "—",
          ]),
        ...reste(siens.length, "documents"),
      },
      aSavoir: nonLus(d),
      liens: [lienSite(d, "/administratif", "Ouvrir Administratif")],
    });
  const prets = tous.reduce((n, { b }) => n + b.pieces.filter((x) => x.state === "pret").length, 0),
    total = tous.reduce((n, { b }) => n + b.pieces.filter((x) => x.state !== "na").length, 0);
  return blocChiffres("documents", d, null, {
    texte: aTraiter.length
      ? `${pluriel(aTraiter.length, "document")} à compléter ou à vérifier ; ${prets} sur ${total} sont prêts pour un contrôle.`
      : "Tous les documents demandés lors d'un contrôle sont prêts.",
    chiffres: [],
    certitude: "sure",
    sources: ["Administratif › documents, affichage, HACCP et RH"],
    ...(aTraiter.length
      ? {
          tableau: {
            colonnes: ["Document", "État", "Détail"],
            lignes: aTraiter
              .slice(0, LIGNES_MAX)
              .map(({ s, x }) => [
                avecSite(d, s.name, x.label),
                x.state === "manquant" ? "Manquant" : "À vérifier",
                x.detail || "—",
              ]),
            ...reste(aTraiter.length, "documents"),
          },
        }
      : {}),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/administratif", "Ouvrir Administratif")],
  });
};

const TON_TACHE: Record<TodoLevel, Constat["ton"]> = {
  urgent: "alerte",
  jour: "attention",
  semaine: "attention",
  temps: "info",
};

export const aFaire: Reponseur = async (d) => {
  const t = await homeTodo(d.ctx, d.packs, d.now);
  const xs = t.tasks.slice(0, LIGNES_MAX);
  return blocChiffres("a_faire", d, null, {
    portee: null,
    texte: t.tasks.length
      ? `${/(?<= |^)demain(?= |$)/.test(d.texte) ? "Je n'ai pas de liste à part pour demain : voici ce qui reste à faire maintenant. " : ""}${pluriel(t.tasks.length, "chose")} à faire. À commencer par : ${minuscule(t.tasks[0]!.title)}.`
      : "Rien d'urgent : aucune tâche en attente dans vos modules.",
    chiffres: [],
    certitude: "sure",
    sources: ["Accueil › À faire"],
    constats: xs.map((x) => ({
      ton: TON_TACHE[x.level],
      titre: x.title,
      // Le détail écrit déjà le lieu pour certaines tâches : il n'est pas répété.
      texte: [x.detail?.includes(x.place ?? "\0") ? null : x.place, x.detail].filter(Boolean).join(" · "),
      lien: { href: x.href, label: x.action },
    })),
    aSavoir: [
      ...(t.tasks.length > xs.length ? [`${t.tasks.length - xs.length} autres tâches sur l'accueil.`] : []),
      ...(t.sites.total > t.sites.read ? [`${t.sites.read} établissements lus sur ${t.sites.total}.`] : []),
    ],
    liens: [{ href: "/", label: "Ouvrir l'accueil" }],
  });
};
