import { and, eq, inArray, between, ne, sql } from "drizzle-orm";
import { schema, db } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { assertPermission } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { lirePeriode, type PeriodeLue } from "@/lib/ialtair/periode";
import { heures } from "@/lib/ialtair/reponse";
import { latenessOfMonth } from "@/lib/services/team/lateness";
import { weekSignatures } from "@/lib/services/team/planning-signatures";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { addDaysIso, weekOf } from "@/lib/reports/period";
import { type Reponseur, blocChiffres, lienSite, SITES_MAX, periodeDe } from "@/lib/services/steering/ialtair-commun";
import { lus, nomDe, frDate, nonLus, nommees } from "@/lib/services/steering/ialtair-presence-commun";

/** Mois touchés par une période, 12 au plus. */
export function moisDe(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7) && out.length < 12;) {
    out.push(m);
    m = addDaysIso(`${m}-28`, 7).slice(0, 7);
  }
  return out;
}

/** « Qui n'a pas pointé hier ? » : un horaire prévu et commencé, sans aucune arrivée pointée ce jour-là. */
export const pointagesManquants: Reponseur = async (d) => {
  assertPermission(d.ctx, "clock.manage");
  const lue = d.periode ?? { ...lirePeriode("aujourd hui", d.today)!, parDefaut: true };
  const from = lue.entiere.from,
    to = lue.entiere.to < d.today ? lue.entiere.to : d.today;
  const p: PeriodeLue = { ...lue, period: { from, to: to < from ? from : to }, enCours: false };
  const ids = lus(d).map((s) => s.id);
  const equipe = (await listEmployees(d.ctx, ids, { status: "tous" })).map((x) => x.employee);
  const S = schema.shifts,
    E = schema.clockEvents;
  const [shifts, pointes] = await Promise.all([
    db
      .select({ employeeId: S.employeeId, est: S.establishmentId, date: S.date, start: S.startTime })
      .from(S)
      .where(
        and(
          eq(S.organizationId, d.ctx.organizationId),
          inArray(S.establishmentId, ids),
          between(S.date, from, to),
          eq(S.noShow, false),
          // Malade ou en congé ce jour-là : le service est resté au planning, mais personne n'était attendu (C02-252).
          expectedShift(),
        ),
      )
      .orderBy(S.date, S.startTime),
    db
      .select({ employeeId: E.employeeId, est: E.establishmentId, day: E.day })
      .from(E)
      .where(
        and(
          eq(E.organizationId, d.ctx.organizationId),
          inArray(E.establishmentId, ids),
          between(E.day, from, to),
          eq(E.kind, "in"),
          ne(E.status, "annule"),
        ),
      ),
  ]);
  const heure = d.now.toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
  // Sans un seul pointage, l'établissement ne se sert sans doute pas de la pointeuse : ne nommer personne.
  const suivis = new Set(pointes.map((x) => x.est));
  const venus = new Set(pointes.map((x) => `${x.employeeId} ${x.day}`));
  const vus = new Set<string>();
  const manquants = shifts.filter((s) => {
    const cle = `${s.employeeId} ${s.date}`;
    if (!s.employeeId || !suivis.has(s.est) || venus.has(cle) || vus.has(cle)) return false;
    if (s.date === d.today && s.start.slice(0, 5) > heure) return false;
    vus.add(cle);
    return true;
  });
  const nom = (id: string | null) => {
    const e = equipe.find((x) => x.id === id);
    return e ? nomDe(e) : "Personne retirée";
  };
  return blocChiffres("retards", d, p, {
    titre: "Pointages manquants",
    texte: !suivis.size
      ? "Aucun pointage enregistré sur cette période : je ne peux pas dire qui a oublié."
      : manquants.length
        ? `${pluriel(manquants.length, "journée prévue sans pointage", "journées prévues sans pointage")}.`
        : "Toutes les personnes prévues ont pointé.",
    chiffres: [],
    certitude: !suivis.size ? "absente" : to === d.today ? "partielle" : "sure",
    sources: ["Pointeuse et planning"],
    ...(manquants.length
      ? {
          tableau: {
            colonnes: ["Personne", "Jour", "Prévu à"],
            lignes: manquants.slice(0, 20).map((s) => [nom(s.employeeId), frDate(s.date), s.start.slice(0, 5)]),
            ...(manquants.length > 20 ? { reste: `${manquants.length - 20} autres journées.` } : {}),
          },
        }
      : {}),
    aSavoir: [...(manquants.length ? ["Un oubli de pointage n'est pas forcément une absence."] : []), ...nonLus(d)],
    liens: [lienSite(d, "/pointeuse/emargement", "Voir l'émargement")],
  });
};

/** « Le planning de la semaine prochaine est-il fait ? » : ce qui est posé, et si les équipes l'ont reçu. */
export const planningFait: Reponseur = async (d) => {
  assertPermission(d.ctx, "team.view");
  const semaine = weekOf((d.periode ?? lirePeriode("semaine prochaine", d.today, true)!).entiere.from);
  const p: PeriodeLue = {
    nature: "semaine",
    period: semaine,
    entiere: semaine,
    enCours: false,
    dit: "la semaine",
    parDefaut: d.periode === null,
  };
  const S = schema.shifts,
    W = schema.planningWeeks;
  const ids = lus(d).map((s) => s.id);
  const [poses, publies] = await Promise.all([
    db
      .select({
        est: S.establishmentId,
        n: sql<number>`count(*)::int`,
        gens: sql<number>`count(distinct ${S.employeeId})::int`,
        jours: sql<number>`count(distinct ${S.date})::int`,
      })
      .from(S)
      .where(
        and(
          eq(S.organizationId, d.ctx.organizationId),
          inArray(S.establishmentId, ids),
          between(S.date, semaine.from, semaine.to),
        ),
      )
      .groupBy(S.establishmentId),
    db
      .select({ est: W.establishmentId, at: W.publishedAt, equipes: W.publishedTeams })
      .from(W)
      .where(
        and(eq(W.organizationId, d.ctx.organizationId), inArray(W.establishmentId, ids), eq(W.weekStart, semaine.from)),
      ),
  ]);
  const lignes = lus(d).map((s) => {
    const x = poses.find((y) => y.est === s.id);
    const w = publies.find((y) => y.est === s.id && y.at);
    return { nom: s.name, n: x?.n ?? 0, gens: x?.gens ?? 0, jours: x?.jours ?? 0, publie: w ? (w.equipes ? 1 : 2) : 0 };
  });
  const n = lignes.reduce((t, l) => t + l.n, 0);
  const vides = lignes.filter((l) => !l.n).length;
  return blocChiffres("equipe_jour", d, p, {
    titre: "Avancement du planning",
    texte: !n
      ? "Non : aucun horaire n'est posé sur cette semaine."
      : `${pluriel(n, "horaire posé", "horaires posés")}${vides ? `, mais rien pour ${pluriel(vides, "établissement")}` : ""}. ${lignes.some((l) => l.n && l.publie < 2) ? "Il n'est pas encore publié à toute l'équipe." : "Il est publié."}`,
    chiffres: [],
    certitude: "sure",
    sources: ["Planning"],
    ...(n
      ? {
          tableau: {
            colonnes: ["Établissement", "Horaires", "Personnes", "Jours couverts", "Publié"],
            nombres: [1, 2, 3],
            lignes: lignes.map((l) => [
              l.nom,
              String(l.n),
              String(l.gens),
              String(l.jours),
              l.publie === 2 ? "Oui" : l.publie ? "En partie" : "Non",
            ]),
          },
        }
      : {}),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/planning", "Voir le planning")],
  });
};

/** « Qui a signé son planning ? » : l'état de chaque signature de la semaine. */
export const signaturesPlanning: Reponseur = async (d) => {
  const semaine = weekOf((d.periode ?? lirePeriode("cette semaine", d.today)!).entiere.from);
  const p: PeriodeLue = {
    nature: "semaine",
    period: semaine,
    entiere: semaine,
    enCours: false,
    dit: "la semaine",
    parDefaut: false,
  };
  const equipe = (await listEmployees(d.ctx, d.ids.slice(0, SITES_MAX), { status: "tous" })).map((x) => x.employee);
  const etats = (await Promise.all(lus(d).map((s) => weekSignatures(d.ctx, s.id, semaine.from)))).flatMap((m) => [
    ...m,
  ]);
  const DIT: Record<string, string> = {
    signe: "Signé",
    a_resigner: "À signer de nouveau : planning modifié",
    envoye: "Envoyé, pas encore signé",
    non_envoye: "Pas encore envoyé",
  };
  const lignes = etats.flatMap(([id, x]) => {
    const e = equipe.find((y) => y.id === id);
    return e ? [{ nom: nomDe(e), etat: x.status }] : [];
  });
  const signes = lignes.filter((l) => l.etat === "signe").length;
  return blocChiffres("equipe_jour", d, p, {
    titre: "Plannings signés",
    texte: lignes.length
      ? `${pluriel(signes, "planning signé", "plannings signés")} sur ${lignes.length} cette semaine-là.`
      : "Personne n'est au planning cette semaine-là.",
    chiffres: [],
    certitude: lignes.length ? "sure" : "absente",
    sources: ["Planning › signatures"],
    ...(lignes.length
      ? {
          tableau: {
            colonnes: ["Personne", "État"],
            lignes: lignes
              .sort((a, b) => Number(a.etat === "signe") - Number(b.etat === "signe") || a.nom.localeCompare(b.nom))
              .slice(0, 40)
              .map((l) => [l.nom, DIT[l.etat] ?? l.etat]),
          },
        }
      : {}),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/planning", "Voir le planning")],
  });
};

export const retards: Reponseur = async (d) => {
  const lue = periodeDe(d, "retards");
  const from = lue.entiere.from,
    to = lue.entiere.to < d.today ? lue.entiere.to : d.today;
  const p: PeriodeLue = { ...lue, period: { from, to }, enCours: false };
  const base = { chiffres: [], liens: [lienSite(d, "/pointeuse/emargement", "Voir l'émargement")] };
  if (from > d.today)
    return blocChiffres(
      "retards",
      d,
      { ...lue, enCours: false },
      { ...base, texte: "Cette période n'a pas encore eu lieu.", certitude: "absente" },
    );
  const cites = nommees(
    (await listEmployees(d.ctx, d.ids.slice(0, SITES_MAX), { status: "tous" })).map((x) => x.employee),
    d.ecrit,
  );
  const noms = new Set(cites.map(nomDe));
  const tous = await Promise.all(
    lus(d).flatMap((s) =>
      moisDe(from, to).map(async (m) => ({ s, lignes: await latenessOfMonth(d.ctx, s.id, m, { now: d.now }) })),
    ),
  );
  // Sans aucun pointage, « personne en retard » serait une invention.
  const E = schema.clockEvents;
  const [n] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(E)
    .where(
      and(
        eq(E.organizationId, d.ctx.organizationId),
        inArray(
          E.establishmentId,
          lus(d).map((s) => s.id),
        ),
        eq(E.status, "ok"),
        between(E.day, from, to),
        cites.length
          ? inArray(
              E.employeeId,
              cites.map((e) => e.id),
            )
          : undefined,
      ),
    );
  if (!n?.n)
    return blocChiffres("retards", d, p, {
      ...base,
      texte: "Aucun pointage enregistré sur cette période : je ne peux pas savoir qui était en retard.",
      certitude: "absente",
      sources: ["Pointeuse › pointages"],
      aSavoir: nonLus(d),
    });
  const xs = tous
    .flatMap(({ s, lignes }) => lignes.flatMap((l) => l.late.map((x) => ({ s, nom: l.name, ...x }))))
    .filter((x) => x.date >= from && x.date <= to && (!noms.size || noms.has(x.nom)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.minutes - a.minutes);
  const personnes = new Set(xs.map((x) => x.nom)).size;
  // « Qui est le plus souvent en retard ? » : le nom d'abord, avec le compte.
  const parNom = new Map<string, number>();
  for (const x of xs) parNom.set(x.nom, (parNom.get(x.nom) ?? 0) + 1);
  const max = Math.max(0, ...parNom.values());
  const premiers = [...parNom].filter(([, k]) => k === max).map(([nom]) => nom);
  const souvent =
    xs.length && !noms.size && /(?<= |^)(?:souvent|le plus)(?= |$)/.test(d.texte)
      ? premiers.length <= 3
        ? `Le plus souvent : ${premiers.join(", ")}, ${pluriel(max, "retard")}${premiers.length > 1 ? " chacun" : ""}. `
        : `${premiers.length} personnes à égalité, ${pluriel(max, "retard")} chacune. `
      : "";
  return blocChiffres("retards", d, p, {
    ...base,
    ...(noms.size ? { titre: `Retards : ${[...noms].join(", ")}` } : {}),
    texte: xs.length
      ? `${souvent}${pluriel(personnes, "personne arrivée", "personnes arrivées")} en retard, ${pluriel(xs.length, "retard")} en tout.`
      : "Aucune arrivée en retard parmi les personnes qui ont pointé.",
    certitude: to === d.today ? "partielle" : "sure",
    sources: ["Pointeuse et planning"],
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Personne", "Retard", "Jour", "Prévu", "Arrivée"],
            nombres: [1],
            lignes: xs
              .slice(0, 20)
              .map((x) => [
                lus(d).length > 1 ? `${x.s.name} : ${x.nom}` : x.nom,
                x.minutes < 60 ? `${x.minutes} min` : heures(x.minutes),
                frDate(x.date),
                x.planned,
                x.arrived,
              ]),
            ...(xs.length > 20 ? { reste: `${xs.length - 20} autres retards.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      "Retard compté au-delà de 5 minutes. Une personne qui n'a pas pointé n'est pas dans cette liste : regardez l'émargement.",
      ...nonLus(d),
    ],
  });
};
