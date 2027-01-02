/** « Quel restaurant a le plus d'écarts ? » : les chiffres de la page « Vue de groupe » du HACCP (tour 173). */
import { pluriel } from "@/lib/format/pluriel";
import type { Bloc } from "@/lib/ialtair/reponse";
import { serviceDay } from "@/lib/haccp/service-time";
import { periodeTexte } from "@/lib/ialtair/periode";
import { listCorrectiveActions } from "@/lib/services/haccp/haccp-corrective";
import { haccpGroupBoard, type GroupSite } from "@/lib/services/haccp/haccp-group";
import { blocChiffres, type Demande } from "@/lib/services/steering/ialtair-commun";
import { lignesDe, lus, nonLus } from "@/lib/services/steering/ialtair-registres-commun";

const ETAT = { rouge: "Écart ouvert", orange: "À surveiller", vert: "À jour" } as const;
const etat = (x: GroupSite) => (x.level === "vert" && !x.readings.expected ? "À configurer" : ETAT[x.level]);

/** Le restaurant qui en a le plus, ou les ex æquo : en nommer un seul au hasard serait faux. */
function premier<T extends { name: string }>(
  sites: T[],
  n: (x: T) => number,
  un: string,
  des: string,
  aucun: string,
): string {
  const max = Math.max(...sites.map(n));
  if (!max) return aucun;
  const noms = sites.filter((x) => n(x) === max).map((x) => x.name);
  return `${noms.length > 1 ? `À égalité : ${noms.join(", ")}, avec` : `Le plus : ${noms[0]}, avec`} ${pluriel(max, un, des)}${noms.length > 1 ? " chacun" : ""}.`;
}

/** Lignes d'écarts lues au plus, tous restaurants ensemble. */
const ECARTS_LUS = 5000;

/** « Quel restaurant a eu le plus d'écarts le mois dernier ? » : ceux constatés ces jours-là, clos ou non. */
async function ecartsPasses(d: Demande, p: { from: string; to: string }): Promise<Bloc> {
  const sites = lus(d);
  const lignes = await listCorrectiveActions(
    d.ctx,
    sites.map((s) => s.id),
    { status: "toutes", period: p, limit: ECARTS_LUS },
  );
  // Le registre rend aussi les écarts d'avant, encore ouverts au début de la période.
  const notes = lignes.filter(({ action: a }) => serviceDay(a.detectedAt) >= p.from).map(({ action: a }) => a);
  const comptes = sites
    .map((s) => {
      const siens = notes.filter((a) => a.establishmentId === s.id);
      return { name: s.name, n: siens.length, ouverts: siens.filter((a) => !a.closedAt).length };
    })
    .sort((a, b) => b.n - a.n);
  return blocChiffres("haccp", d, null, {
    titre: "Écarts, restaurant par restaurant",
    texte: `${premier(comptes, (x) => x.n, "écart noté", "écarts notés", "Aucun écart n'est noté.")} Période : ${periodeTexte(p)}.`,
    chiffres: [],
    certitude: lignes.length === ECARTS_LUS ? "partielle" : "sure",
    sources: ["HACCP › actions correctives"],
    ...lignesDe(
      comptes.map((x) => [x.name, String(x.n), String(x.ouverts)]),
      ["Établissement", "Écarts notés", "Encore ouverts"],
      "établissements",
    ),
    aSavoir: [
      ...(lignes.length === ECARTS_LUS
        ? ["Il y a trop d'écarts pour tout compter. Demandez une période plus courte."]
        : []),
      ...nonLus(d),
    ],
    liens: [{ href: "/haccp/groupe", label: "Ouvrir la vue de groupe" }],
  });
}

export async function groupe(d: Demande): Promise<Bloc> {
  if (d.periode) return ecartsPasses(d, d.periode.entiere);
  const tous = await haccpGroupBoard(d.ctx, d.now);
  const dit = (re: RegExp) => re.test(d.texte);
  const ecarts = dit(/(?<= |^)ecarts?(?= |$)/),
    releves = dit(/(?<= |^)(?:releves?|temperatures?)(?= |$)/),
    mauvais = dit(/(?<= |^)non conformites?(?= |$)/);
  const valeur = (x: GroupSite) => (ecarts ? x.openActions : releves ? x.lateReadings : mauvais ? x.nonConform7d : 0);
  const sites = [...tous].sort((a, b) => valeur(b) - valeur(a));
  const texte = ecarts
    ? premier(sites, valeur, "écart encore ouvert", "écarts encore ouverts", "Aucun écart n'est ouvert.")
    : releves
      ? premier(sites, valeur, "relevé en retard", "relevés en retard", "Aucun relevé n'est en retard aujourd'hui.")
      : mauvais
        ? premier(
            sites,
            valeur,
            "non-conformité en 7 jours",
            "non-conformités en 7 jours",
            "Aucune non-conformité sur 7 jours.",
          )
        : sites.some((x) => x.level !== "vert")
          ? `Le plus urgent : ${sites[0]!.name}. ${sites
              .map((x) => `${x.name} : ${etat(x).toLowerCase()}`)
              .slice(0, 5)
              .join(" ; ")}.`
          : "Aucun écart ouvert, aucun relevé en retard et aucune non-conformité sur 7 jours.";
  return blocChiffres("haccp", d, null, {
    titre: "Hygiène, restaurant par restaurant",
    texte,
    chiffres: [],
    certitude: "sure",
    sources: ["HACCP › vue de groupe"],
    ...lignesDe(
      sites.map((x) => [
        x.name,
        String(x.openActions),
        !x.readings.expected
          ? "Aucun équipement suivi"
          : !x.openToday && !x.readings.done
            ? "Fermé aujourd'hui"
            : `${x.readings.done}/${x.readings.expected}`,
        String(x.nonConform7d),
      ]),
      ["Établissement", "Écarts ouverts", "Relevés du jour", "Non conformes (7 j)"],
      "établissements",
    ),
    liens: [{ href: "/haccp/groupe", label: "Ouvrir la vue de groupe" }],
  });
}
