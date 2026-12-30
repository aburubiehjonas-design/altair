/** Suite des réponses d'IA.LTAIR sur les registres HACCP (tour 135) : réceptions, analyses, thermomètres, listes, étiquettes. */
import { frDate, fmtTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import {
  cleaningFrequencyLabel,
  formatTemperature,
  productTempKindLabel,
  receptionGoodsLabel,
} from "@/lib/haccp/rules";
import { serviceDay } from "@/lib/haccp/service-time";
import { lirePeriode, periodeTexte } from "@/lib/ialtair/periode";
import { commence } from "@/lib/ialtair/precision";
import type { Bloc } from "@/lib/ialtair/reponse";
import { addDaysIso } from "@/lib/reports/period";
import { recalledLots } from "@/lib/services/haccp/haccp-alerts";
import { listChecklistRuns, listChecklistTemplates } from "@/lib/services/haccp/haccp-listes-controle";
import { listReceptionControls } from "@/lib/services/haccp/haccp-livraisons-lecture";
import { getHaccpDaySettings } from "@/lib/services/haccp/haccp-now";
import { cleaningDueOn, listCleaningRecords } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { listThermometerChecks, listThermometers } from "@/lib/services/haccp/haccp-thermometers";
import { listProductTemperatures } from "@/lib/services/haccp/haccp-trace-temperatures";
import { listTraces } from "@/lib/services/haccp/haccp-trace-lecture";
import { UNIDENTIFIED_TRACE_LABEL } from "@/lib/services/haccp/haccp-trace";
import { listSorties, sortiesNotees } from "@/lib/services/haccp/haccp-sorties";
import { listKitchenLabels } from "@/lib/services/haccp/kitchen-labels";
import { labOverview } from "@/lib/services/haccp/lab-sampling";
import { avecSite, blocChiffres, lienSite, type Demande } from "@/lib/services/steering/ialtair-commun";
import { LUES_MAX, lignesDe, lus, nonLus } from "@/lib/services/steering/ialtair-registres-commun";
import { todayParis } from "@/lib/web/scope";

const jour = (iso: string) => iso.split("-").reverse().join("/");
const quand = (at: Date) => `${frDate(at)} ${fmtTime(at)}`;
const chacun = async <T>(d: Demande, lire: (id: string) => Promise<T>) =>
  Promise.all(lus(d).map(async (s) => ({ s, r: await lire(s.id) })));

/** « La dernière réception », « les réceptions d'hier » : le registre des réceptions, sur 30 jours sans date écrite. */
export async function receptions(d: Demande): Promise<Bloc> {
  const parJour = /(?<= )par jour de la semaine$/.test(d.texte);
  const p = (parJour ? null : d.periode?.entiere) ?? { from: addDaysIso(d.today, parJour ? -90 : -30), to: d.today };
  const lues = await listReceptionControls(
    d.ctx,
    lus(d).map((s) => s.id),
    p,
    undefined,
    LUES_MAX,
  );
  const xs = lues.filter((x) => !x.control.cancelledAt);
  if (parJour && xs.length) return receptionsParJour(d, p, xs);
  const derniere = xs[0]?.control;
  const mauvaises = xs.filter((x) => !x.control.conform).length;
  return blocChiffres("haccp", d, null, {
    titre: "Réceptions",
    texte: derniere
      ? `${pluriel(xs.length, "réception notée", "réceptions notées")} : ${periodeTexte(p)}${mauvaises ? `, dont ${mauvaises} non ${mauvaises > 1 ? "conformes" : "conforme"}` : ""}. La dernière : ${derniere.supplierName}, le ${frDate(derniere.receivedAt)} à ${fmtTime(derniere.receivedAt)}.`
      : `Aucune réception n'est notée dans HACCP : ${periodeTexte(p)}.`,
    chiffres: [],
    certitude: derniere ? "sure" : "absente",
    sources: ["HACCP › réceptions"],
    ...lignesDe(
      xs.map(({ control: c, establishmentName, lines }) => [
        avecSite(d, establishmentName, c.supplierName),
        quand(c.receivedAt),
        c.goods.map(receptionGoodsLabel).join(", ") || (lines ? pluriel(lines, "produit") : "Donnée manquante"),
        c.decision === "refuse" ? "Refusée" : c.conform ? "Conforme" : "Non conforme",
      ]),
      ["Fournisseur", "Reçue le", "Marchandises", "Résultat"],
      "réceptions",
    ),
    aSavoir: [
      "Le contrôle note la famille (frais, surgelé, sec), pas chaque produit livré.",
      ...nonLus(d, lues.length),
    ],
    liens: [lienSite(d, "/haccp/receptions", "Voir les réceptions")],
  });
}

/** « Quel jour on reçoit le plus de livraisons ? » donnait le meilleur jour de ventes (C01-563). */
function receptionsParJour(
  d: Demande,
  p: { from: string; to: string },
  xs: readonly { control: { receivedAt: Date } }[],
) {
  const n = SEMAINE.map((nom) => ({ nom, n: 0 }));
  for (const { control: c } of xs) n[new Date(`${serviceDay(c.receivedAt)}T12:00:00Z`).getUTCDay()]!.n += 1;
  const rangs = [...n].sort((a, b) => b.n - a.n);
  const premiers = rangs.filter((x) => x.n === rangs[0]!.n).map((x) => x.nom);
  return blocChiffres("haccp", d, null, {
    titre: "Réceptions par jour de la semaine",
    texte: `Le plus de réceptions : ${premiers.join(", ")}, avec ${rangs[0]!.n} sur ${xs.length} notées ${periodeTexte(p)}.`,
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › réceptions"],
    ...lignesDe(
      rangs.map((x) => [x.nom, String(x.n)]),
      ["Jour", "Réceptions notées"],
      "jours",
    ),
    aSavoir: nonLus(d, xs.length),
    liens: [lienSite(d, "/haccp/receptions", "Voir les réceptions")],
  });
}

const RESULTAT: Record<string, string> = {
  conforme: "Conforme",
  non_conforme: "Non conforme",
  en_attente: "Résultat attendu",
};
/** « Résultat de la dernière analyse », « la prochaine analyse » : le registre du laboratoire. */
export async function analyses(d: Demande): Promise<Bloc> {
  const vus = await chacun(d, (id) => labOverview(d.ctx, id, d.now));
  // « Les analyses de novembre » : celles de ces dates, au lieu de la seule dernière (C01-405).
  const p = /(?<= |^)prochaine?s?(?= |$)/.test(d.texte) ? undefined : d.periode?.entiere;
  if (p) {
    const xs = vus.flatMap(({ s, r }) =>
      r.visits.filter((v) => !v.cancelledAt && v.visitOn >= p.from && v.visitOn <= p.to).map((v) => ({ s, v })),
    );
    const n = (resultat: string) => xs.filter(({ v }) => v.result === resultat).length;
    const [mauvaises, attendues] = [n("non_conforme"), n("en_attente")];
    return blocChiffres("haccp", d, null, {
      titre: "Analyses du laboratoire",
      texte: xs.length
        ? `${pluriel(xs.length, "prélèvement noté", "prélèvements notés")} : ${periodeTexte(p)}${mauvaises ? `, dont ${mauvaises} non ${mauvaises > 1 ? "conformes" : "conforme"}` : ""}${attendues ? `, ${pluriel(attendues, "résultat")} encore attendu${attendues > 1 ? "s" : ""}` : ""}.`
        : `Aucun prélèvement de laboratoire n'est noté : ${periodeTexte(p)}.`,
      chiffres: [],
      certitude: xs.length ? "sure" : "absente",
      sources: ["HACCP › laboratoire"],
      ...lignesDe(
        [...xs]
          .sort((a, b) => Number(b.v.result === "non_conforme") - Number(a.v.result === "non_conforme"))
          .map(({ s, v }) => [avecSite(d, s.name, jour(v.visitOn)), RESULTAT[v.result] ?? v.result]),
        ["Prélèvement du", "Résultat"],
        "prélèvements",
      ),
      aSavoir: nonLus(d),
      liens: [lienSite(d, "/haccp/laboratoire", "Voir les analyses")],
    });
  }
  const connus = vus.filter(({ r }) => r.contract || r.visits.some((v) => !v.cancelledAt));
  return blocChiffres("haccp", d, null, {
    titre: "Analyses du laboratoire",
    texte: connus.length
      ? connus
          .map(({ s, r }) => {
            const v = r.visits.find((x) => !x.cancelledAt);
            const passe = v
              ? `dernier prélèvement le ${jour(v.visitOn)}, ${(RESULTAT[v.result] ?? v.result).toLowerCase()}`
              : "aucun prélèvement noté";
            const suite = r.nextDue
              ? `prochain ${r.late ? "en retard, il était attendu le" : "attendu vers le"} ${jour(r.nextDue)}`
              : "date du prochain inconnue, sans contrat enregistré";
            const phrase = avecSite(d, s.name, `${passe} ; ${suite}`);
            return `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}.`;
          })
          .join(" ")
      : "Aucun contrat ni prélèvement de laboratoire n'est enregistré dans ALTAIR.",
    chiffres: [],
    certitude: connus.length ? "sure" : "absente",
    sources: ["HACCP › laboratoire"],
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/haccp/laboratoire", "Voir les analyses")],
  });
}

const FIABLE = { a_jour: "À jour", bientot: "Bientôt", a_verifier: "À vérifier", non_fiable: "Non fiable" } as const;
/** « Mes thermomètres sont vérifiés ? » : l'état de chacun, et la date de la prochaine vérification. */
/** Les heures de relevé réglées dans HACCP, sans en proposer d'autres. */
export async function heures(d: Demande): Promise<Bloc> {
  const xs = await chacun(d, (id) => getHaccpDaySettings(d.ctx, id));
  const regles = xs.filter(({ r }) => r.readingTimes.length);
  return blocChiffres("haccp", d, null, {
    titre: "Heures des relevés",
    texte: regles.length
      ? `Relevés de température prévus à : ${regles.map(({ s, r }) => avecSite(d, s.name, r.readingTimes.map((t) => t.replace(":", " h ")).join(", "))).join(" ; ")}.`
      : "Aucune heure de relevé n'est réglée : le relevé se fait quand vous voulez dans la journée.",
    chiffres: [],
    certitude: regles.length ? "sure" : "absente",
    sources: ["HACCP › heures et jours"],
    aSavoir: [
      ...(regles.length && regles.length < xs.length
        ? [`Sans heure réglée : ${xs.flatMap(({ s, r }) => (r.readingTimes.length ? [] : [s.name])).join(", ")}.`]
        : []),
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/haccp/heures", "Voir les heures et jours")],
  });
}

const SEMAINE = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
/** Les nettoyages dus demain, ou le prochain jour nommé, d'après la fréquence de chaque poste et son dernier passage noté. */
export async function aNettoyer(d: Demande): Promise<Bloc> {
  const nomme = SEMAINE.findIndex((x) => d.texte.endsWith(x));
  const apres = d.texte.endsWith("apres demain");
  const ecart = apres ? 2 : nomme < 0 ? 1 : (nomme - new Date(`${d.today}T12:00:00Z`).getUTCDay() + 7) % 7;
  const demain = addDaysIso(d.today, ecart);
  const dit = apres ? "après-demain" : nomme < 0 ? "demain" : SEMAINE[nomme]!;
  const xs = (await chacun(d, (id) => cleaningDueOn(d.ctx, id, demain))).flatMap(({ s, r }) =>
    r.filter((x) => x.due).map((x) => ({ s, x })),
  );
  return blocChiffres("haccp", d, null, {
    titre: nomme < 0 ? `Nettoyages ${apres ? "d'" : "de "}${dit}` : `Nettoyages de ${dit}`,
    texte: xs.length
      ? `${pluriel(xs.length, "nettoyage à faire", "nettoyages à faire")} ${dit}, le ${jour(demain)}.`
      : `Aucun nettoyage n'est dû ${dit}, le ${jour(demain)}, d'après votre plan.`,
    chiffres: [],
    certitude: xs.length ? "sure" : "absente",
    sources: ["HACCP › plan de nettoyage"],
    ...lignesDe(
      xs.map(({ s, x }) => [avecSite(d, s.name, x.task.name), x.zone, cleaningFrequencyLabel(x.task.frequency)]),
      ["Poste", "Zone", "Fréquence"],
      "nettoyages",
    ),
    aSavoir: [
      "Un nettoyage encore à faire aujourd'hui est compté. Un jour de fermeture n'est pas retiré.",
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/haccp/nettoyage", "Voir le nettoyage")],
  });
}

/** « Les vérifications de thermomètres de novembre » : le registre à ces dates, pas l'état du jour (C01-558). */
async function verifies(d: Demande, p: { from: string; to: string }): Promise<Bloc> {
  const xs = (
    await listThermometerChecks(
      d.ctx,
      lus(d).map((s) => s.id),
      p,
      { limit: LUES_MAX },
    )
  ).filter((x) => !x.cancelledAt);
  const faux = xs.filter((x) => !x.conform).length;
  const nom = (id: string) => d.sites.find((s) => s.id === id)?.name ?? "";
  return blocChiffres("haccp", d, null, {
    titre: "Vérifications des thermomètres",
    texte: `${xs.length ? pluriel(xs.length, "vérification notée", "vérifications notées") : "Aucune vérification n'est notée"} : ${periodeTexte(p)}${faux ? `, dont ${faux} non conforme${faux > 1 ? "s" : ""}` : ""}.`,
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › thermomètres"],
    ...lignesDe(
      xs.map((x) => [
        avecSite(d, nom(x.establishmentId), x.thermometer),
        quand(x.checkedAt),
        x.conform ? "Conforme" : "Non conforme",
      ]),
      ["Thermomètre", "Vérifié le", "Résultat"],
      "vérifications",
    ),
    aSavoir: nonLus(d, xs.length),
    liens: [lienSite(d, "/haccp/thermometres", "Voir les thermomètres")],
  });
}

export async function thermometres(d: Demande): Promise<Bloc> {
  const p = d.periode?.entiere;
  if (p && p.from <= d.today && !/(?<= |^)(?:quand|prochaines?|doit|dois|faut)(?= |$)/.test(d.texte))
    return verifies(d, p);
  const xs = (await chacun(d, (id) => listThermometers(d.ctx, id, d.now))).flatMap(({ s, r }) =>
    r.map((t) => ({ s, t })),
  );
  const faux = xs.filter(({ t }) => t.status === "non_fiable").length;
  const dus = xs.filter(({ t }) => t.status === "a_verifier").length;
  const prochain = xs.flatMap(({ t }) => (t.dueOn ? [t.dueOn] : [])).sort()[0];
  return blocChiffres("haccp", d, null, {
    titre: "Thermomètres",
    texte: !xs.length
      ? "Aucun thermomètre n'est enregistré dans HACCP : je ne peux pas dire s'ils sont justes."
      : faux || dus
        ? `${[...(faux ? [`${pluriel(faux, "thermomètre non fiable", "thermomètres non fiables")}, à ne pas utiliser`] : []), ...(dus ? [`${pluriel(dus, "thermomètre")} à vérifier`] : [])].join(" ; ")}, sur ${xs.length}.`
        : `Tous vos thermomètres sont vérifiés (${xs.length}).${prochain ? ` Prochaine vérification avant le ${jour(prochain)}.` : ""}`,
    chiffres: [],
    certitude: xs.length ? "sure" : "absente",
    sources: ["HACCP › thermomètres"],
    ...lignesDe(
      [...xs]
        .sort((a, b) => (a.t.dueOn ?? "").localeCompare(b.t.dueOn ?? ""))
        .map(({ s, t }) => [
          avecSite(d, s.name, t.name),
          t.last ? frDate(t.last.at) : "Jamais vérifié",
          t.dueOn ? jour(t.dueOn) : "Maintenant",
          FIABLE[t.status],
        ]),
      ["Thermomètre", "Vérifié le", "À refaire avant", "État"],
      "thermomètres",
    ),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/haccp/thermometres", "Voir les thermomètres")],
  });
}

/** « La checklist d'hier a été faite ? » : les passages notés à cette date, et les listes restées sans passage (C01-404). */
async function listesPassees(d: Demande, p: { from: string; to: string }): Promise<Bloc> {
  const mot = MOMENT.exec(d.texte)?.[1];
  const vise = (nom: string) => !mot || nom.toLowerCase().includes(mot);
  const faites = (
    await listChecklistRuns(
      d.ctx,
      lus(d).map((s) => s.id),
      p,
      undefined,
      LUES_MAX,
    )
  ).filter((x) => !x.run.cancelledAt && vise(x.run.templateName));
  const vues = new Set(faites.map((x) => x.run.templateId));
  const sans = (await chacun(d, (id) => listChecklistTemplates(d.ctx, id, { now: d.now }))).flatMap(({ s, r }) =>
    r
      .filter((x) => vise(x.template.name) && !vues.has(x.template.id) && serviceDay(x.template.createdAt) <= p.to)
      .map((x) => avecSite(d, s.name, x.template.name)),
  );
  const non = faites.filter((x) => x.run.noCount > 0).length;
  // « Lesquelles étaient non conformes ? » : le tableau ne garde que celles-là (C01-561).
  const montrees =
    non && /(?<= )non conformes?(?= |$)/.test(d.texte) ? faites.filter((x) => x.run.noCount > 0) : faites;
  return blocChiffres("haccp", d, null, {
    titre: "Listes de contrôle",
    texte: `${faites.length ? pluriel(faites.length, "liste remplie", "listes remplies") : "Aucune liste remplie"} : ${periodeTexte(p)}${non ? `, dont ${non} avec un point non conforme` : ""}.${sans.length ? ` Sans aucun passage noté : ${sans.slice(0, 5).join(", ")}${sans.length > 5 ? ` et ${pluriel(sans.length - 5, "autre")}` : ""}.` : ""}`,
    chiffres: [],
    certitude: faites.length || sans.length ? "sure" : "absente",
    sources: ["HACCP › listes de contrôle"],
    ...lignesDe(
      montrees.map(({ run: r, establishmentName }) => [
        avecSite(d, establishmentName, r.templateName),
        quand(r.doneAt),
        r.noCount ? `${pluriel(r.noCount, "point")} non ${r.noCount > 1 ? "conformes" : "conforme"}` : "Conforme",
      ]),
      ["Liste", "Remplie le", "Résultat"],
      "listes",
    ),
    aSavoir: ["Un jour de fermeture, aucune liste n'est attendue.", ...nonLus(d)],
    liens: [lienSite(d, "/haccp/historique?m=checklists", "Voir l'historique")],
  });
}

const MOMENT = /(?<= |^)(ouverture|fermeture)(?= |$)/;
/** « La checklist d'ouverture est faite ? » : les listes de contrôle, faites ou non aujourd'hui. */
export async function listes(d: Demande): Promise<Bloc> {
  const p = d.periode?.entiere;
  if (p && p.from <= d.today && !(p.from === d.today && p.to === d.today)) return listesPassees(d, p);
  const toutes = (await chacun(d, (id) => listChecklistTemplates(d.ctx, id, { now: d.now }))).flatMap(({ s, r }) =>
    r.map((x) => ({ s, ...x })),
  );
  const mot = MOMENT.exec(d.texte)?.[1];
  const visees = mot ? toutes.filter((x) => x.template.name.toLowerCase().includes(mot)) : toutes;
  const xs = visees.length ? visees : toutes;
  const faites = xs.filter((x) => x.doneToday > 0).length;
  const seule = xs.length === 1 ? xs[0]! : null;
  return blocChiffres("haccp", d, null, {
    titre: "Listes de contrôle",
    texte: !xs.length
      ? "Aucune liste de contrôle n'est créée dans HACCP."
      : mot && !visees.length
        ? `Aucune liste n'a « ${mot} » dans son nom. Aujourd'hui, ${faites} sur ${xs.length} ${faites > 1 ? "sont faites" : "est faite"}.`
        : seule
          ? `${avecSite(d, seule.s.name, seule.template.name)} : ${seule.doneToday ? "faite aujourd'hui" : `pas encore faite aujourd'hui${seule.lastDoneAt ? `, dernière fois le ${quand(new Date(seule.lastDoneAt))}` : ""}`}.`
          : `${faites ? pluriel(faites, "liste faite", "listes faites") : "Aucune liste faite"} aujourd'hui sur ${xs.length}.`,
    chiffres: [],
    certitude: xs.length ? "sure" : "absente",
    sources: ["HACCP › listes de contrôle"],
    ...lignesDe(
      [...xs]
        .sort((a, b) => Number(a.doneToday > 0) - Number(b.doneToday > 0))
        .map((x) => [
          avecSite(d, x.s.name, x.template.name),
          x.lastDoneAt ? quand(new Date(x.lastDoneAt)) : "Jamais faite",
          x.doneToday ? "Faite" : "Pas faite aujourd'hui",
        ]),
      ["Liste", "Dernière fois", "Aujourd'hui"],
      "listes",
    ),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/haccp/checklists", "Voir les listes")],
  });
}

/** « Décongélations en cours » : les étiquettes de décongélation encore valables. */
export async function decongelations(d: Demande): Promise<Bloc> {
  // Date limite d'une étiquette : le vrai jour du calendrier, comme sur la page, même avant 4 h du matin (C01-408).
  const today = todayParis(d.now);
  const lues = (
    await chacun(d, (id) => listKitchenLabels(d.ctx, id, { kind: "decongelation", days: 30 }, d.now))
  ).flatMap(({ s, r }) => r.filter((x) => !x.cancelledAt && x.dlc >= today).map((x) => ({ s, x })));
  // Noté fini ou jeté : il n'est plus au frigo (appli HACCP, tour 167).
  const sorties = await sortiesNotees(
    d.ctx,
    lues.map(({ x }) => x.traceLabelId),
  );
  const xs = lues
    .filter(({ x }) => !x.traceLabelId || !sorties.has(x.traceLabelId))
    .sort((a, b) => a.x.dlc.localeCompare(b.x.dlc));
  return blocChiffres("haccp", d, null, {
    titre: "Décongélations en cours",
    texte: xs.length
      ? `${pluriel(xs.length, "produit décongelé est encore valable", "produits décongelés sont encore valables")}. Un produit décongelé ne se recongèle jamais.`
      : "Aucune décongélation en cours n'est étiquetée.",
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › décongélation"],
    ...lignesDe(
      xs.map(({ s, x }) => [
        avecSite(d, s.name, x.productLabel),
        quand(x.producedAt),
        jour(x.dlc),
        x.dlc === today ? "Dernier jour" : "En cours",
      ]),
      ["Produit", "Sorti le", "À utiliser avant", "État"],
      "produits",
    ),
    aSavoir: ["Seuls les produits étiquetés à la sortie du congélateur sont vus.", ...nonLus(d)],
    liens: [lienSite(d, "/haccp/decongelation", "Voir la décongélation")],
  });
}

/** « Les plats témoins d'hier » : ceux qui sont étiquetés, sur 7 jours sans date écrite (C01-433). */
export async function temoins(d: Demande): Promise<Bloc> {
  const p = d.periode?.entiere ?? { from: addDaysIso(d.today, -6), to: d.today };
  const jours = Math.round((d.now.getTime() - Date.parse(`${p.from}T00:00:00Z`)) / 86_400_000) + 2;
  const xs = (
    await chacun(d, (id) =>
      listKitchenLabels(d.ctx, id, { kind: "temoin", days: Math.max(2, jours), limit: LUES_MAX }, d.now),
    )
  ).flatMap(({ s, r }) =>
    r
      .filter((x) => !x.cancelledAt && serviceDay(x.producedAt) >= p.from && serviceDay(x.producedAt) <= p.to)
      .map((x) => ({ s, x })),
  );
  return blocChiffres("haccp", d, null, {
    titre: "Plats témoins",
    texte: xs.length
      ? `${pluriel(xs.length, "plat témoin étiqueté", "plats témoins étiquetés")} : ${periodeTexte(p)}.`
      : `Aucun plat témoin n'est étiqueté : ${periodeTexte(p)}.`,
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › étiquettes"],
    ...lignesDe(
      xs.map(({ s, x }) => [avecSite(d, s.name, x.productLabel), frDate(x.producedAt), jour(x.dlc)]),
      ["Plat", "Servi le", "À garder jusqu'au"],
      "plats",
    ),
    aSavoir: ["Les plats témoins sont obligatoires en restauration collective seulement.", ...nonLus(d)],
    liens: [lienSite(d, "/haccp/etiquettes", "Voir les étiquettes")],
  });
}

/** « Combien d'étiquettes imprimées aujourd'hui ? » : celles de l'étiqueteuse, sur la date demandée. */
export async function etiquettes(d: Demande): Promise<Bloc> {
  const p = d.periode?.entiere ?? { from: serviceDay(d.now), to: serviceDay(d.now) };
  const jours = Math.round((d.now.getTime() - Date.parse(`${p.from}T00:00:00Z`)) / 86_400_000) + 2;
  const lues = await chacun(d, (id) =>
    listKitchenLabels(d.ctx, id, { days: Math.max(2, jours), limit: LUES_MAX }, d.now),
  );
  const xs = lues.flatMap(({ s, r }) =>
    r
      .filter((x) => !x.cancelledAt && serviceDay(x.producedAt) >= p.from && serviceDay(x.producedAt) <= p.to)
      .map((x) => ({ s, x })),
  );
  return blocChiffres("haccp", d, null, {
    titre: "Étiquettes imprimées",
    texte: xs.length
      ? `${pluriel(xs.length, "étiquette enregistrée", "étiquettes enregistrées")} : ${periodeTexte(p)}.`
      : `Aucune étiquette imprimée : ${periodeTexte(p)}.`,
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › étiquettes"],
    ...lignesDe(
      xs.map(({ s, x }) => [avecSite(d, s.name, x.productLabel), quand(x.producedAt), jour(x.dlc), String(x.copies)]),
      ["Produit", "Faite le", "Date limite", "Exemplaires"],
      "étiquettes",
    ),
    aSavoir: nonLus(d, ...lues.map(({ r }) => r.length)),
    liens: [lienSite(d, "/haccp/etiquettes", "Voir les étiquettes")],
  });
}

/** « La traçabilité de novembre » : les étiquettes photographiées et les produits notés sur ces dates (C01-557). */
export async function traces(d: Demande): Promise<Bloc> {
  const p = d.periode?.entiere ?? { from: addDaysIso(d.today, -29), to: d.today };
  const lues = await listTraces(
    d.ctx,
    lus(d).map((s) => s.id),
    p,
    { limit: LUES_MAX },
  );
  const xs = lues.filter((t) => !t.cancelledAt);
  const inconnus = xs.filter((t) => t.productLabel === UNIDENTIFIED_TRACE_LABEL).length;
  return blocChiffres("haccp", d, null, {
    titre: "Traçabilité",
    texte: `${xs.length ? pluriel(xs.length, "produit tracé", "produits tracés") : "Aucun produit tracé"} : ${periodeTexte(p)}${inconnus ? `, dont ${inconnus} à identifier` : ""}.`,
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › traçabilité"],
    ...lignesDe(
      xs.map((t) => [
        avecSite(d, t.establishmentName, t.productLabel),
        quand(t.takenAt),
        t.lotNumber ?? "Donnée manquante",
      ]),
      ["Produit", "Noté le", "Lot"],
      "produits",
    ),
    aSavoir: nonLus(d, lues.length),
    liens: [lienSite(d, "/haccp/tracabilite", "Voir la traçabilité")],
  });
}

/** Les photos d'étiquettes à identifier, ou celles sans numéro de lot, sur les 30 jours de la page Traçabilité (C01-478). */
export async function aIdentifier(d: Demande): Promise<Bloc> {
  const p = { from: addDaysIso(d.today, -29), to: d.today };
  const sansLot = /(?<= )lot$/.test(d.texte);
  const lues = await listTraces(
    d.ctx,
    lus(d).map((s) => s.id),
    p,
    { limit: LUES_MAX },
  );
  const xs = lues.filter(
    (t) => !t.cancelledAt && (sansLot ? !t.lotNumber : t.productLabel === UNIDENTIFIED_TRACE_LABEL),
  );
  const quoi = sansLot ? "sans numéro de lot" : "à identifier";
  return blocChiffres("haccp", d, null, {
    titre: sansLot ? "Étiquettes sans lot" : "Étiquettes à identifier",
    texte: `${xs.length ? pluriel(xs.length, "étiquette") : "Aucune étiquette"} ${quoi} : ${periodeTexte(p)}.`,
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › traçabilité"],
    ...lignesDe(
      xs.map((t) => [avecSite(d, t.establishmentName, t.productLabel), quand(t.takenAt), t.dlc ? jour(t.dlc) : "—"]),
      ["Produit", "Enregistrée le", "Date limite"],
      "étiquettes",
    ),
    aSavoir: nonLus(d, lues.length),
    liens: [lienSite(d, "/haccp/tracabilite", "Voir la traçabilité")],
  });
}

/** « Les contrôles de plats d'aujourd'hui » : cuissons, remises en température et plats froids, sans les refroidissements. */
export async function plats(d: Demande): Promise<Bloc> {
  // Sans date écrite : les 7 derniers jours, pour que « le dernier plat contrôlé » ait une réponse.
  const p = d.periode?.entiere ?? { from: addDaysIso(d.today, -6), to: d.today };
  const lues = await listProductTemperatures(
    d.ctx,
    lus(d).map((s) => s.id),
    p,
    { excludeKind: "refroidissement", limit: LUES_MAX },
  );
  const xs = lues.filter((x) => !x.row.cancelledAt);
  const mauvais = xs.filter((x) => x.row.conform === false).length;
  return blocChiffres("haccp", d, null, {
    titre: "Contrôles de plats",
    texte: xs.length
      ? `${pluriel(xs.length, "contrôle noté", "contrôles notés")} : ${periodeTexte(p)}${mauvais ? `, dont ${mauvais} non ${mauvais > 1 ? "conformes" : "conforme"}` : ""}. Le dernier : ${xs[0]!.row.productLabel}, le ${quand(xs[0]!.row.startAt)}.`
      : `Aucun contrôle de plat n'est noté : ${periodeTexte(p)}.`,
    chiffres: [],
    certitude: xs.length ? "sure" : "absente",
    sources: ["HACCP › températures des plats"],
    ...lignesDe(
      xs.map(({ row: r, establishmentName }) => [
        avecSite(d, establishmentName, r.productLabel),
        productTempKindLabel(r.kind),
        `${quand(r.startAt)}, ${formatTemperature(r.endTemp ?? r.startTemp)}`,
        r.status === "en_cours" ? "En cours" : r.conform === false ? "Non conforme" : "Conforme",
      ]),
      ["Plat", "Contrôle", "Noté le", "Résultat"],
      "contrôles",
    ),
    aSavoir: nonLus(d, lues.length),
    liens: [lienSite(d, "/haccp/temperatures-produit", "Voir les contrôles")],
  });
}

/** « Qu'est-ce qu'on a nettoyé hier ? » : les nettoyages notés à cette date. */
export async function nettoyes(d: Demande): Promise<Bloc> {
  const p = (d.periode ?? lirePeriode("hier", d.today)!).entiere;
  const lues = await listCleaningRecords(
    d.ctx,
    lus(d).map((s) => s.id),
    p,
    undefined,
    LUES_MAX,
  );
  const xs = lues.filter((x) => !x.record.cancelledAt);
  return blocChiffres("haccp", d, null, {
    titre: "Nettoyages notés",
    texte: xs.length
      ? `${pluriel(xs.length, "nettoyage noté", "nettoyages notés")} : ${periodeTexte(p)}.`
      : `Aucun nettoyage n'est noté : ${periodeTexte(p)}.`,
    chiffres: [],
    certitude: xs.length ? "sure" : "absente",
    sources: ["HACCP › nettoyage"],
    ...lignesDe(
      xs.map((x) => [avecSite(d, x.establishmentName, x.task), x.zone, quand(x.record.doneAt)]),
      ["Poste", "Zone", "Fait le"],
      "nettoyages",
    ),
    aSavoir: [
      "Je lis ce qui a été noté dans HACCP. Le nom de la personne est dans l'historique, pas ici.",
      ...nonLus(d, lues.length),
    ],
    liens: [lienSite(d, "/haccp/historique?m=nettoyage", "Voir l'historique")],
  });
}

/** « Qu'est-ce qu'on a jeté hier ? » : les produits notés « Jeté » ou « Fini » en cuisine, sur 7 jours sans date (C01-456). */
export async function sortis(d: Demande): Promise<Bloc> {
  const fini = /(?<= |^)finie?s?(?= |$)/.test(d.texte);
  const p = d.periode?.entiere ?? { from: addDaysIso(d.today, -6), to: d.today };
  const sites = lus(d);
  const xs = await listSorties(
    d.ctx,
    sites.map((s) => s.id),
    p,
    fini ? "fini" : "jete",
  );
  const etat = fini ? "fini" : "jeté";
  return blocChiffres("haccp", d, null, {
    titre: fini ? "Produits finis" : "Produits jetés en cuisine",
    texte: xs.length
      ? `${pluriel(xs.length, `produit noté ${etat}`, `produits notés ${etat}s`)} : ${periodeTexte(p)}.`
      : `Aucun produit entamé ou préparé n'est noté ${etat} dans HACCP : ${periodeTexte(p)}.`,
    chiffres: [],
    certitude: xs.length ? "sure" : "absente",
    sources: ["HACCP › produits entamés"],
    ...lignesDe(
      xs.map((x) => [
        avecSite(d, sites.find((s) => s.id === x.establishmentId)!.name, x.nom),
        quand(x.at),
        x.dlc ? jour(x.dlc) : "Donnée manquante",
      ]),
      ["Produit", "Noté le", "Date limite"],
      "produits",
    ),
    aSavoir: ["Un produit retiré sans être noté n'y est pas.", ...nonLus(d)],
    liens: [lienSite(d, "/haccp/historique", "Voir l'historique")],
  });
}

/** « C'est quand la DLC de la crème ? » : les étiquettes de ce produit, de l'étiqueteuse et de la traçabilité. */
export async function produit(d: Demande, nom: string, quoi: "date" | "ouvert" | "lot"): Promise<Bloc | null> {
  const depuis = { from: addDaysIso(d.today, -90), to: d.today };
  const sites = lus(d);
  const [traces, faites] = await Promise.all([
    listTraces(
      d.ctx,
      sites.map((s) => s.id),
      depuis,
      { search: nom, limit: LUES_MAX },
    ),
    chacun(d, (id) => listKitchenLabels(d.ctx, id, { search: nom, days: 90, limit: LUES_MAX }, d.now)),
  ]);
  // Une étiquette imprimée depuis une photo est dans les deux registres : une seule ligne.
  const imprimees = new Set(faites.flatMap(({ r }) => r.map((x) => x.traceLabelId)));
  const site = (id: string) => sites.find((s) => s.id === id)?.name ?? "";
  const xs = [
    ...traces.flatMap((t) =>
      t.cancelledAt || imprimees.has(t.id)
        ? []
        : [
            {
              id: t.id as string | null,
              s: site(t.establishmentId),
              nom: t.productionName ?? t.productLabel,
              at: t.takenAt,
              dlc: t.dlc,
              lot: t.lotNumber,
            },
          ],
    ),
    ...faites.flatMap(({ s, r }) =>
      r
        .filter((x) => !x.cancelledAt)
        .map((x) => ({
          id: x.traceLabelId,
          s: s.name,
          nom: x.productLabel,
          at: x.producedAt,
          dlc: x.dlc,
          lot: x.supplierLot ?? x.lotNumber,
        })),
    ),
  ]
    .filter((x) => commence(x.nom, nom))
    .sort((a, b) => b.at.getTime() - a.at.getTime());
  // Sans étiquette, « le restaurant est ouvert quand ? » n'est pas un produit et « quelle DLC pour la mayonnaise ? » demande
  // une règle : la question suit son chemin habituel.
  if (!xs.length && quoi !== "lot" && !(quoi === "date" && /(?:^| )quand /.test(d.texte))) return null;
  // Un pot noté « Fini » ou « Jeté » n'est plus au frigo : la réponse porte sur ce qui reste, sinon elle le dit (C01-457).
  const sorties = await sortiesNotees(
    d.ctx,
    xs.map((y) => y.id),
  );
  const sortie = (y: (typeof xs)[number]) => (y.id ? sorties.get(y.id) : undefined);
  const x = xs.find((y) => !sortie(y)) ?? xs[0];
  const parti = x ? sortie(x) : undefined;
  const dernierSorti = [...sorties.values()].sort((a, b) => b.at.getTime() - a.at.getTime())[0];
  const mot = parti?.kind === "jete" ? "Jeté" : "Fini";
  // Donner la date d'un lot rappelé sans le dire laisserait croire que le produit est bon à servir.
  const rappeles = await recalledLots(
    d.ctx,
    xs.map((y) => y.lot),
  );
  // Date limite d'une étiquette : le vrai jour du calendrier, comme sur la page. Passée, elle est dite avant tout (C01-423).
  const depassee = !!x?.dlc && x.dlc < todayParis(d.now);
  const dit = !x
    ? `Aucune étiquette des 90 derniers jours ne porte le nom « ${nom} ».`
    : parti && quoi !== "lot"
      ? `${mot} le ${quand(parti.at)}, il n'en reste pas d'autre étiqueté`
      : quoi === "lot"
        ? `Lot ${x.lot ?? "non noté"}`
        : quoi === "ouvert"
          ? `Étiquette faite le ${quand(x.at)}`
          : x.dlc
            ? depassee
              ? `Date dépassée depuis le ${jour(x.dlc)}, ne l'utilisez pas`
              : `À utiliser avant le ${jour(x.dlc)}`
            : "Date limite non notée";
  const points = [
    ...(rappeles.length
      ? [`Lot rappelé par le fournisseur : ${rappeles.join(", ")}. Ne l'utilisez pas, mettez-le à part.`]
      : []),
    ...(dernierSorti && !parti
      ? [`Dernier noté ${dernierSorti.kind === "jete" ? "jeté" : "fini"} : le ${quand(dernierSorti.at)}.`]
      : []),
  ];
  return blocChiffres("haccp", d, null, {
    titre: "Étiquettes de ce produit",
    texte: x
      ? `${avecSite(d, x.s, x.nom)}, étiquette la plus récente : ${dit.charAt(0).toLowerCase()}${dit.slice(1)}.`
      : dit,
    chiffres: [],
    certitude: x ? "partielle" : "absente",
    ...(points.length ? { points } : {}),
    sources: ["HACCP › étiquettes et traçabilité"],
    ...lignesDe(
      xs.map((y) => [
        avecSite(d, y.s, y.nom),
        quand(y.at),
        `${y.dlc ? jour(y.dlc) : "Donnée manquante"}${sortie(y) ? (sortie(y)!.kind === "jete" ? ", jeté" : ", fini") : ""}`,
        y.lot ?? "Donnée manquante",
      ]),
      ["Produit", "Étiquette du", "Date limite", "Lot"],
      "étiquettes",
    ),
    aSavoir: ["L'étiquette collée sur le produit fait foi : comparez avant de le servir.", ...nonLus(d)],
    liens: [lienSite(d, "/haccp/tracabilite", "Voir la traçabilité")],
  });
}
