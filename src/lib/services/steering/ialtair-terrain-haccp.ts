import { toDecimal, D } from "@/lib/finance";
import { assertPermission } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { controlsIn } from "@/lib/haccp/now";
import { type PeriodeLue, nbJours, nomJour } from "@/lib/ialtair/periode";
import { type Bloc } from "@/lib/ialtair/reponse";
import { haccpDailyGrid } from "@/lib/services/haccp/haccp-daily";
import { haccpNow } from "@/lib/services/haccp/haccp-now";
import { haccpPeriodSummary } from "@/lib/services/haccp/haccp-period-summary";
import { todayRound } from "@/lib/services/haccp/haccp-temperatures";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  type Demande,
  type Reponseur,
  blocChiffres,
  LIGNES_MAX,
  avecSite,
  lienSite,
} from "@/lib/services/steering/ialtair-commun";
import { lus, reste, nonLus, frDate } from "@/lib/services/steering/ialtair-terrain-commun";

/* ───────── Hygiène, avis, documents, à faire ───────── */

/** « Est-ce que tous les frigos ont été relevés ? » : seuls les relevés de température comptent. */
const RELEVES = /(?<= |^)(?:frigos?|refrigerateurs?|congelateurs?|chambres? froides?|temperatures?)(?= |$)/;

const sansTemperatures = (d: Demande) =>
  /temperature|frigo|chambre|congelateur/.test(d.texte)
    ? ["Je compte les contrôles, je ne lis pas les températures relevées : elles sont dans la page HACCP."]
    : [];

export const haccp: Reponseur = async (d) => {
  // Une période passée : le bilan des contrôles. Sinon : ce qui reste à faire aujourd'hui.
  if (
    d.periode &&
    d.periode.entiere.from < d.today &&
    !(d.periode.nature === "jour" && d.periode.entiere.from === d.today)
  )
    return /(?<= |^)(?:oubli\w*|manqu\w*|pas (?:ete )?(?:faits?|faites?)|non faits?|rates?)(?= |$)/.test(d.texte)
      ? haccpOublis(d, d.periode)
      : haccpBilan(d, d.periode);
  const tous = await Promise.all(lus(d).map(async (s) => ({ s, r: await haccpNow(d.ctx, s.id, d.now) })));
  const ouverts = tous.filter((x) => x.r.open);
  const releves = RELEVES.test(d.texte);
  const taches = ouverts.flatMap(({ s, r }) =>
    r.tasks.filter((t) => !releves || t.kind === "releve").map((t) => ({ s, t })),
  );
  // Aucun frigo suivi : « rien ne reste à faire » laisserait croire que tout est relevé (C01-429).
  const sansAppareil =
    releves &&
    !taches.length &&
    !(await Promise.all(ouverts.map(({ s }) => todayRound(d.ctx, s.id, d.now)))).some((x) => x.length);
  // Une tournée de 8 frigos compte 8 contrôles, comme sur l'accueil et le HACCP du jour : la réponse disait « 18 contrôles »
  // pour 18 tâches, quand la page en annonçait 10 rien qu'en retard (C01-474).
  const enTout = controlsIn(taches.map((x) => x.t));
  const retard = controlsIn(taches.flatMap(({ t }) => (t.state === "en_retard" ? [t] : [])));
  const faits = releves ? 0 : tous.reduce((n, x) => n + x.r.doneToday, 0);
  return blocChiffres("haccp", d, null, {
    titre: releves ? "Relevés de température aujourd'hui" : "HACCP aujourd'hui",
    texte: !ouverts.length
      ? "Établissement fermé aujourd'hui : rien à faire en HACCP."
      : taches.length
        ? `${releves ? pluriel(enTout, "relevé de température", "relevés de température") : pluriel(enTout, "contrôle")} encore à faire${retard ? `, dont ${retard} en retard` : ", aucun en retard"}.`
        : sansAppareil
          ? "Aucun appareil n'est suivi en température dans ALTAIR."
          : releves
            ? "Aucun relevé de température ne reste à faire pour le moment."
            : faits
              ? "Tous les contrôles prévus jusqu'ici sont faits."
              : "Aucun contrôle n'est prévu pour le moment.",
    points: [
      ...(enTout > taches.length
        ? [`Regroupés en ${pluriel(taches.length, "tâche")}, comme dans « HACCP du jour ».`]
        : []),
      ...(faits ? [`${pluriel(faits, "contrôle fait", "contrôles faits")} aujourd'hui.`] : []),
    ],
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › contrôles du jour"],
    ...(taches.length
      ? {
          tableau: {
            colonnes: ["Contrôle", "Avant", "État"],
            lignes: taches
              .slice(0, LIGNES_MAX)
              .map(({ s, t }) => [
                avecSite(d, s.name, t.title),
                t.dueBy ?? "—",
                t.state === "en_retard" ? "En retard" : "À faire",
              ]),
            ...reste(taches.length, "tâches"),
          },
        }
      : {}),
    aSavoir: [...sansTemperatures(d), ...nonLus(d)],
    liens: [lienSite(d, "/haccp", "Ouvrir HACCP")],
  });
};

/** « Quels contrôles ont été oubliés hier ? » : fait face à attendu, jour par jour, comme la page Suivi. */
export async function haccpOublis(d: Demande, p: PeriodeLue): Promise<Bloc> {
  const jours = Math.min(nbJours(p.period), 31);
  // « Quels jours on a oublié les relevés ? » : ce registre seulement (C01-432).
  const seul = /(?<= |^)(?:releves?|temperatures?|frigos?)(?= |$)/.test(d.texte)
    ? "temperatures"
    : /(?<= |^)nettoyages?(?= |$)/.test(d.texte)
      ? "nettoyage"
      : null;
  // Un lundi, « cette semaine » ne contient qu'aujourd'hui : la grille remontait sept jours et donnait les oublis de la
  // semaine d'avant (C01-508). La journée en cours n'est pas un oubli : on dit ce qu'il reste à faire.
  if (p.period.from >= d.today)
    return haccp({ ...d, periode: null, texte: seul === "temperatures" ? "temperatures" : d.texte });
  const grilles = await Promise.all(
    lus(d).map(async (s) => ({
      s,
      g: await haccpDailyGrid(d.ctx, s.id, { days: jours, endDay: p.period.to, now: d.now }),
    })),
  );
  if (seul) for (const { g } of grilles) g.rows = g.rows.filter((r) => r.module === seul);
  const lignes = grilles.flatMap(({ s, g }) =>
    g.rows.flatMap((r) =>
      r.cells.flatMap((c, i) => {
        const j = g.days[i]!;
        const manque = j.open && c.expected ? c.expected - c.done : 0;
        return manque > 0 ? [{ s, jour: j.day, label: r.label, c, manque }] : [];
      }),
    ),
  );
  const attendu = grilles.some(({ g }) => g.rows.some((r) => r.cells.some((c, i) => g.days[i]!.open && c.expected)));
  const total = lignes.reduce((n, l) => n + l.manque, 0);
  return blocChiffres("haccp", d, p, {
    titre: "Contrôles HACCP oubliés",
    texte: total
      ? `${pluriel(total, "contrôle attendu n'a pas été fait", "contrôles attendus n'ont pas été faits")}.`
      : attendu
        ? "Aucun oubli : tout ce qui était attendu a été fait."
        : "Aucun contrôle n'était attendu sur ces jours, ou l'établissement était fermé.",
    chiffres: [],
    certitude: attendu ? "sure" : "absente",
    sources: ["HACCP › registres et réglages"],
    ...(lignes.length
      ? {
          tableau: {
            colonnes: ["Jour", "Contrôle", "Faits", "Attendus"],
            nombres: [2, 3],
            lignes: lignes
              .slice(0, LIGNES_MAX)
              .map((l) => [
                `${nomJour(l.jour)} ${frDate(l.jour).slice(0, 5)}`,
                avecSite(d, l.s.name, l.label),
                String(l.c.done),
                String(l.c.expected),
              ]),
            ...reste(lignes.length, "lignes"),
          },
        }
      : {}),
    aSavoir: [
      ...(p.enCours ? ["Je m'arrête à hier : la journée d'aujourd'hui n'est pas finie."] : []),
      ...(nbJours(p.period) > 31 ? ["Je lis les 31 derniers jours de la période."] : []),
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/haccp/historique", "Voir l'historique")],
  });
}

export async function haccpBilan(d: Demande, lue: PeriodeLue): Promise<Bloc> {
  // « Ce mois-ci » s'arrête à hier pour les ventes, pas encore reçues. Un contrôle noté ce matin compte déjà (C01-420).
  const p = {
    ...lue,
    period: { from: lue.entiere.from, to: lue.entiere.to < d.today ? lue.entiere.to : d.today },
    enCours: false,
  };
  // `haccpPeriodSummary` ne vérifie ni le droit ni l'établissement : contrôlés ici.
  assertPermission(d.ctx, "haccp.view");
  await Promise.all(lus(d).map((s) => requireEstablishment(d.ctx, s.id)));
  const tous = await Promise.all(lus(d).map((s) => haccpPeriodSummary(d.ctx.organizationId, s.id, p.period)));
  const par = new Map<string, { total: number; ecarts: number | null }>();
  for (const r of tous)
    for (const c of [...r.counts, ...r.suivis]) {
      const x = par.get(c.label) ?? { total: 0, ecarts: null };
      par.set(c.label, {
        total: x.total + c.total,
        ecarts: c.nonConform === null ? x.ecarts : (x.ecarts ?? 0) + c.nonConform,
      });
    }
  const total = [...par.values()].reduce((n, x) => n + x.total, 0),
    ecarts = [...par.values()].reduce((n, x) => n + (x.ecarts ?? 0), 0),
    ouvertes = tous.reduce((n, r) => n + r.corrective.open, 0);
  // Le taux ne porte que sur les registres jugés, et s'arrondit vers le bas : jamais 100 % avec un écart (C01-453).
  const juges = [...par.values()].reduce((n, x) => n + (x.ecarts === null ? 0 : x.total), 0);
  const taux = juges
    ? toDecimal(juges - ecarts)
        .div(juges)
        .times(100)
        .toDecimalPlaces(1, D.ROUND_DOWN)
    : null;
  const part = taux ? `${taux.toString().replace(".", ",")} % des contrôles jugés sont conformes` : null;
  const tauxDemande = part && /(?<= |^)taux(?= |$)/.test(d.texte);
  return blocChiffres("haccp", d, p, {
    titre: "Bilan HACCP",
    // « Écarts » désigne la liste des actions correctives, plus longue : deux nombres sous un même mot (C01-598).
    texte: total
      ? `${tauxDemande ? `${part} : ` : ""}${pluriel(total, "contrôle enregistré", "contrôles enregistrés")}, ${ecarts ? `dont ${pluriel(ecarts, "non conforme", "non conformes")}` : "aucun non conforme"}.`
      : "Aucun contrôle enregistré sur cette période.",
    points: [
      ...(part && !tauxDemande ? [`${part}.`] : []),
      ...(ouvertes
        ? [`${pluriel(ouvertes, "action corrective reste ouverte", "actions correctives restent ouvertes")}.`]
        : []),
    ],
    chiffres: [],
    certitude: total ? "sure" : "absente",
    sources: ["HACCP › registres"],
    ...(total
      ? {
          tableau: {
            colonnes: ["Registre", "Contrôles", "Non conformes"],
            nombres: [1, 2],
            lignes: [...par]
              .filter(([, x]) => x.total)
              .map(([l, x]) => [l, String(x.total), x.ecarts === null ? "—" : String(x.ecarts)]),
          },
        }
      : {}),
    aSavoir: [...sansTemperatures(d), ...nonLus(d)],
    liens: [lienSite(d, "/haccp/historique", "Voir l'historique")],
  });
}
