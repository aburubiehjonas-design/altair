/**
 * Où en est la prévention (audit 360°, chantier 06, tour 81, C06-217) : « le DUERP est à jour ? », « des actions de prévention
 * en retard ? », « on a un secouriste ? ». IA.LTAIR donnait la définition, les retards de l'équipe ou rien. Lecture seule ;
 * une conversation se garde, donc aucun nom de salarié n'y est écrit.
 */
import { hasPermission } from "@/lib/auth/permissions";
import { db } from "@/lib/db/pool";
import { dueState } from "@/lib/business-docs/rules";
import { pluriel } from "@/lib/format/pluriel";
import { type Reponse } from "@/lib/ialtair/reponse";
import { estPointSecurite } from "@/lib/ialtair/securite-dites";
import { regleSecurite } from "@/lib/ialtair/securite-regles";
import { trainingsDigest, trainingsDue } from "@/lib/services/administratif/administratif-formations";
import { getDuerp } from "@/lib/services/compliance/compliance-duerp";
import { LIGNES_MAX, SITES_MAX } from "@/lib/services/steering/ialtair-commun";
import { type Cloture, type Echange } from "@/lib/services/steering/ialtair-echange";
import { bloc, blocDefinition, sujetPermis } from "@/lib/services/steering/ialtair-exemples";
import { pointsDeSecurite } from "@/lib/services/steering/ialtair-securite";

const lire = (motif: string) => new RegExp(`(?<= |^)(?:${motif})(?= |$)`);
/** Une règle, une définition ou un geste : une autre réponse s'en charge. */
const REGLE = lire(
  "obligatoires?|oblige\\w*|faut|doit|dois|c est quoi|qu est ce|definition|comment|pourquoi|quand|tous les|cout\\w*|prix|tarifs?|ou (?:est|trouver|se trouve)|imprim\\w*|telecharg\\w*",
);
const DUERP = lire("duerp|documents? uniques?");
const ETAT = lire(
  "a jour|ou en est|ou en sont|en retard|perimee?|publiee?|a relire|a refaire|a publier|etat|derniere (?:version|mise a jour)|actions?|risques? (?:\\w+ ){0,2}(?:a evaluer|eleves?)",
);
/** « Quand ai-je mis à jour le document unique ? » donnait sa définition (C06-259). */
const DERNIERE_VERSION = lire(
  "(?:quand|date) (?:\\w+ ){0,5}(?:mis a jour|publiee?|relue?|modifiee?|(?:derniere )?(?:version|publication|mise a jour))",
);
/** « Où sont les anciennes versions du DUERP ? » donnait aussi sa définition (C06-310). */
const VERSIONS = lire(
  "(?:anciennes|precedentes|autres) versions|versions (?:\\w+ ){0,2}(?:precedentes|publiees|anciennes)",
);
const ACTIONS = lire("actions? (?:\\w+ ){0,3}prevention|preventions? (?:\\w+ ){0,3}(?:en retard|a faire)");
/** « Combien de risques restent à évaluer ? » : ceux du document unique, même s'il n'est pas nommé (C06-266). */
const RISQUES = lire(
  "risques? (?:\\w+ ){0,3}(?:a (?:re)?evaluer|non evalues?|pas (?:(?:encore|ete) ){0,2}evalues?|eleves?|professionnels?)",
);
const AUTRE_RISQUE = lire(
  "ruptures?|stocks?|allerg\\w*|impayes?|clients?|tresorerie|produits?|faillite|perte|hygiene|sanitaires?|alimentaires?|vol|fraude",
);
/** « Y a-t-il un risque de brûlure dans le document unique ? » */
const CONTENU = lire("y a t il|contient|mentionne\\w*|parle|combien de risques");
const SECOURISTES = lire("secouristes?|sst");
const FORMATIONS = lire(
  "(?:formations?|formee?s?) (?:\\w+ ){0,4}(?:incendie|secours|securite|evacuation|electriques?|secourisme|extincteurs?)|habilitations? electriques?|(?:formations?|certificats?) sst|qui (?:doit|doivent) re\\w+ (?:\\w+ ){0,3}(?:sst|secourisme)|sst (?:\\w+ ){0,3}expire\\w*",
);
const A_REFAIRE = lire(
  "de qui (?:\\w+ ){0,3}expire\\w*|qui (?:doit|doivent) (?:re\\w+)|(?:a|en) (?:renouveler|retard)|perimee?s?|expiree?s?",
);
const HYGIENE = lire("hygiene|haccp|alimentaire|sanitaire");

/** La question porte sur l'état du document unique, ou sur les personnes formées ; `null` pour tout le reste. */
export function preventionDemandee(texte: string): "point" | "duerp" | "secouristes" | "formations" | null {
  if (estPointSecurite(texte)) return "point";
  // « Qui doit repasser la formation incendie ? » : ce qui est à renouveler, et non la règle.
  if (FORMATIONS.test(texte) && A_REFAIRE.test(texte) && !HYGIENE.test(texte)) return "formations";
  if (DUERP.test(texte) && DERNIERE_VERSION.test(texte) && !/(?<= |^)(?:faut|doit|dois)(?= |$)/.test(texte))
    return "duerp";
  if (DUERP.test(texte) && VERSIONS.test(texte)) return "duerp";
  if (REGLE.test(texte)) return null;
  if (
    ACTIONS.test(texte) ||
    (RISQUES.test(texte) && !AUTRE_RISQUE.test(texte)) ||
    (DUERP.test(texte) && (ETAT.test(texte) || CONTENU.test(texte)))
  )
    return "duerp";
  if (SECOURISTES.test(texte)) return "secouristes";
  return FORMATIONS.test(texte) && !HYGIENE.test(texte) ? "formations" : null;
}

const fr = (d: string) => d.split("-").reverse().join("/");
const ETATS = {
  jamais: "aucune version n'est publiée",
  a_publier: "des changements attendent d'être publiés",
  a_relire: "il n'a pas été relu depuis plus d'un an",
  a_jour: "il est à jour",
} as const;
const jour = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });

async function duerp(e: Echange, id: string): Promise<string> {
  const d = await getDuerp(e.ctx, id, undefined, e.today);
  const last = d.versions[0];
  const { openActions, lateActions, risks, high, toEvaluate } = d.counts;
  return [
    `${ETATS[d.state]}${last ? `, dernière version le ${jour(last.publishedAt)}` : ""}.`,
    openActions
      ? `${pluriel(openActions, "action")} de prévention à faire${lateActions ? `, dont ${lateActions} en retard` : ""}.`
      : "Aucune action de prévention à faire.",
    ...(risks
      ? [
          `${pluriel(risks, "risque")} au total : ${high ? pluriel(high, "élevé") : "aucun élevé"}, ${toEvaluate ? `${toEvaluate} à évaluer` : "tous évalués"}.`,
        ]
      : []),
  ].join(" ");
}

async function formes(e: Echange, id: string, secouristes: boolean): Promise<string> {
  const org = e.ctx.organizationId;
  const lus = (await trainingsDigest(org, id, e.today, db)).filter((x) => !secouristes || x.category === "sst");
  const dits = lus.length
    ? `${lus.map((x) => `${x.label} : ${pluriel(x.people, "personne")} à jour`).join(" ; ")}.`
    : secouristes
      ? "aucun secouriste à jour n'est noté."
      : "aucune formation à la sécurité n'est notée.";
  const dues = secouristes ? [] : await trainingsDue(org, id, e.today, db);
  const depassees = dues.filter((on) => dueState(on, 0, e.today).state === "expired").length;
  return dues.length
    ? `${dits} ${pluriel(dues.length, "formation")} à renouveler${depassees ? `, dont ${depassees} à une date dépassée` : ""}, la première le ${fr(dues[0]!)}.`
    : dits;
}

/**
 * « La sécurité, on en est où ? » : ce qui reste à faire, l'urgent d'abord. La question donnait le compte rendu des ventes, le stock ou rien (C06-365).
 */
async function pointSecurite(e: Echange, c: Cloture, sites: { id: string; name: string }[], total: number) {
  const lus = await Promise.all(
    sites.map(async (s) => ({
      nom: s.name,
      points: await pointsDeSecurite(e.ctx, s.id, { rh: e.vue.view.packs.includes("rh"), today: e.today }),
    })),
  );
  const seul = lus.length === 1;
  const tous = lus
    .flatMap((x) => x.points.map((p) => ({ ...p, nom: x.nom })))
    .sort((a, b) => Number(b.urgent) - Number(a.urgent));
  const urgents = tous.filter((p) => p.urgent).length;
  // Ne cite que ce qui a vraiment été lu : le document unique et les pannes dépendent des droits et des modules.
  const lu = [
    "le registre de sécurité",
    ...(e.vue.view.packs.includes("rh") ? ["le document unique"] : []),
    ...(hasPermission(e.ctx, "maintenance.view") ? ["les pannes notées"] : []),
  ].join(", ");
  return c.fin(
    [
      bloc({
        sujet: "documents",
        titre: "Point sécurité",
        portee: seul ? sites[0]!.name : total > SITES_MAX ? `${SITES_MAX} établissements` : "tous les établissements",
        texte: tous.length
          ? `${pluriel(tous.length, "point")} à faire${urgents ? `, dont ${pluriel(urgents, "urgent")}` : ", rien d'urgent"}.`
          : `Rien à faire en ce moment, d'après ${lu}.`,
        ...(tous.length
          ? {
              points: tous
                .slice(0, LIGNES_MAX)
                .map((p) => `${seul ? "" : `${p.nom} : `}${p.dit}${p.urgent ? " (urgent)" : ""}`),
            }
          : {}),
        certitude: "sure",
        sources: ["Administratif › Registre de sécurité"],
        aSavoir: [
          ...(hasPermission(e.ctx, "compliance.manage")
            ? []
            : [
                "Les accidents, les équipements remis et les formations se lisent avec le droit de gérer la conformité.",
              ]),
          ...(tous.length > LIGNES_MAX ? [`${tous.length - LIGNES_MAX} autres points sont dans le registre.`] : []),
          ...(total > SITES_MAX ? [`${SITES_MAX} établissements lus sur ${total}.`] : []),
        ],
        liens: [{ href: "/administratif/securite", label: "Ouvrir le registre de sécurité" }],
      }),
    ],
    [],
  );
}

export async function repondrePrevention(e: Echange, c: Cloture): Promise<Reponse | null> {
  const { ctx, vue, l, site, tousSites, compte } = e;
  const regle = regleSecurite(e.ditBrut) ?? regleSecurite(l.texte);
  if (regle) return c.fin([blocDefinition(regle, vue.view)], []);
  const quoi = compte || l.ordre || (l.ouComment && !VERSIONS.test(l.texte)) ? null : preventionDemandee(l.texte);
  // « Qui est secouriste ? » restait sans réponse pour une personne de la cuisine ou de la salle (C06-326).
  if (quoi === "secouristes" && !hasPermission(ctx, "compliance.view"))
    return c.fin(
      [
        bloc({
          sujet: "definition",
          titre: "Secouristes",
          texte:
            "Je ne peux pas vous montrer cette liste : demandez à la direction qui est formé pendant votre service. Si quelqu'un est blessé ou se sent mal maintenant, appelez le 15, le 18 ou le 112 sans attendre.",
          certitude: "partielle",
        }),
      ],
      [],
    );
  if (quoi === "point" && !hasPermission(ctx, "compliance.view"))
    return c.fin(
      [
        bloc({
          sujet: "definition",
          titre: "Point sécurité",
          texte:
            "Le registre de sécurité est réservé à la direction : je ne peux pas vous dire ce qui reste à faire. Vous voyez un danger ? Dites-le tout de suite à la personne responsable du service. Pour un appareil ou les locaux, signalez la panne dans ALTAIR.",
          certitude: "partielle",
          liens: [{ href: "/maintenance/panne", label: "Signaler une panne" }],
        }),
      ],
      [],
    );
  if (!quoi || sujetPermis(ctx, vue.view, "documents") !== "oui") return null;
  const choisis = site.id ? tousSites.filter((s) => s.id === site.id) : tousSites;
  if (!choisis.length) return null;
  const sites = choisis.slice(0, SITES_MAX);
  if (quoi === "point") return pointSecurite(e, c, sites, choisis.length);
  const lus = await Promise.all(
    sites.map(async (s) => ({
      nom: s.name,
      dit: quoi === "duerp" ? await duerp(e, s.id) : await formes(e, s.id, quoi === "secouristes"),
    })),
  );
  const seul = lus.length === 1;
  const majuscule = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  return c.fin(
    [
      bloc({
        sujet: "documents",
        titre:
          quoi === "duerp"
            ? "Document unique et prévention"
            : quoi === "secouristes"
              ? "Secouristes"
              : "Formations à la sécurité",
        portee: seul
          ? sites[0]!.name
          : choisis.length > SITES_MAX
            ? `${SITES_MAX} établissements`
            : "tous les établissements",
        texte: seul ? majuscule(lus[0]!.dit) : `Voici où en est chacun de vos ${lus.length} établissements.`,
        ...(seul ? {} : { points: lus.map((x) => `${x.nom} : ${x.dit}`) }),
        certitude: "sure",
        sources: [quoi === "duerp" ? "RH › Document unique" : "Administratif › Registre de sécurité"],
        aSavoir: [
          ...(quoi === "duerp" ? [] : ["Les noms ne sont pas écrits ici : ils sont dans le registre de sécurité."]),
          ...(choisis.length > SITES_MAX ? [`${SITES_MAX} établissements lus sur ${choisis.length}.`] : []),
        ],
        liens: [
          quoi === "duerp"
            ? { href: "/rh/duerp", label: "Ouvrir le document unique" }
            : { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
        ],
      }),
    ],
    [],
  );
}
