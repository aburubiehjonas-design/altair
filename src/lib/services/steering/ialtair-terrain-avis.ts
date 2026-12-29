import { nombre } from "@/lib/format/nombre";
import { googleNotes } from "@/lib/services/marketing/google-fiche";
import { souffleur } from "@/lib/web/souffleur";
import { and, eq, inArray, sql, between, desc, lte, asc } from "drizzle-orm";
import { schema, db } from "@/lib/db/pool";
import { toDecimal } from "@/lib/finance";
import { assertPermission } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { normaliser } from "@/lib/ialtair/texte";
import { type Bloc, minuscule } from "@/lib/ialtair/reponse";
import { motDansAvis, avisDemandes } from "@/lib/ialtair/precision";
import { listReviews } from "@/lib/services/marketing/reputation-lecture";
import { type Demande, SITES_MAX, blocChiffres, type Reponseur } from "@/lib/services/steering/ialtair-commun";
import { frDate } from "@/lib/services/steering/ialtair-terrain-commun";

/** « Quels avis parlent du bruit ? » : les avis dont le texte contient ce mot. */
async function avisQuiParlent(d: Demande, mot: string): Promise<Bloc> {
  assertPermission(d.ctx, "reviews.view");
  const V = schema.reviews;
  // « Bruit » se lit aussi dans « bruyant » : les quatre premières lettres d'un mot long suffisent.
  const racine = mot.length > 5 ? mot.slice(0, -2) : mot.replace(/[sx]$/, "");
  // Tous les avis, par paquets (C12-118) : au-delà de 3 000, les plus anciens n'étaient pas lus et la réponse disait « aucun ».
  const PAQUET = 2000;
  const souffle = souffleur();
  const cites: { note: number; texte: string | null; le: string }[] = [];
  let nbLus = 0;
  for (let debut = 0; ; debut += PAQUET) {
    const paquet = await db
      .select({ note: V.rating, texte: V.text, le: V.reviewedOn })
      .from(V)
      .where(
        and(
          eq(V.organizationId, d.ctx.organizationId),
          inArray(V.establishmentId, d.ids),
          sql`coalesce(${V.text}, '') <> ''`,
          ...(d.periode ? [between(V.reviewedOn, d.periode.entiere.from, d.periode.entiere.to)] : []),
        ),
      )
      .orderBy(desc(V.reviewedOn), V.id)
      .limit(PAQUET)
      .offset(debut);
    nbLus += paquet.length;
    for (const x of paquet) {
      await souffle();
      if (
        normaliser(x.texte!)
          .split(" ")
          .some((w) => w.startsWith(racine))
      )
        cites.push(x);
    }
    if (paquet.length < PAQUET) break;
  }
  return blocChiffres("avis", d, null, {
    titre: `Avis qui parlent de « ${mot} »`,
    texte: cites.length
      ? `${pluriel(cites.length, "avis contient", "avis contiennent")} ce mot, sur ${nbLus} avec un texte.`
      : `Aucun avis ne contient le mot « ${mot} », sur ${nbLus} avec un texte.`,
    chiffres: [],
    certitude: "partielle",
    sources: ["Avis reçus dans Réputation"],
    ...(cites.length
      ? {
          tableau: {
            colonnes: ["Note", "Date", "Avis"],
            lignes: cites.slice(0, 5).map((x) => {
              const t = x.texte!.replace(/\s+/g, " ").trim();
              return [`${x.note} sur 5`, frDate(x.le), t.length > 220 ? `${t.slice(0, 219).trimEnd()}…` : t];
            }),
            ...(cites.length > 5 ? { reste: `${pluriel(cites.length - 5, "autre avis", "autres avis")}.` } : {}),
          },
        }
      : {}),
    aSavoir: ["Je cherche ce mot exact : un avis qui dit la même chose autrement n'est pas compté."],
    liens: [{ href: "/reputation", label: "Voir les avis" }],
  });
}

const note = (v: { toString(): string } | null) =>
  v === null ? "donnée manquante" : `${String(v).replace(".", ",")} sur 5`;

/** « Mes avis sont meilleurs qu'avant ? » : les 90 derniers jours face aux 90 d'avant, avant la note générale (C15-962). */
const noteQuiBouge = (dit: string) =>
  /(?<= |^)(?:meilleure?s?|mieux|pires?|moins bone?s?|moins bonnes?|evolu\w*|progress\w*|amelior\w*|degrad\w*|baiss\w*|monte\w*|augment\w*)(?= |$)/.test(
    normaliser(dit),
  );

function tendanceDesAvis(s: Awaited<ReturnType<typeof listReviews>>["stats"]) {
  return s.average90 === null
    ? "Aucun avis ces 90 derniers jours : je ne peux pas dire si votre note change. "
    : s.averagePrevious90 === null
      ? `Je ne peux pas comparer : aucun avis entre 91 et 180 jours. Ces 90 derniers jours : ${note(s.average90)}. `
      : `${{ "1": "Oui, en hausse", "0": "Note stable", "-1": "En baisse" }[String(Math.sign(toDecimal(String(s.average90)).comparedTo(toDecimal(String(s.averagePrevious90))))) as "0"]} : ${note(s.average90)} ces 90 derniers jours, contre ${note(s.averagePrevious90)} les 90 jours d'avant. `;
}

/** « Combien d'avis négatifs » : le nombre demandé d'abord. */
function avisComptes(texte: string, s: Awaited<ReturnType<typeof listReviews>>["stats"]) {
  // « À 1 ou 2 étoiles » : les mauvais avis ; « à 4 ou 5 étoiles » : les bons.
  const deuxNotes = /(?<= |^)([1-5]) (?:ou|et|a) ([1-5]) etoiles?(?= |$)/.exec(texte)?.slice(1, 3).join("");
  const etoiles = deuxNotes ? undefined : /(?<= |^)([1-5]) etoiles?(?= |$)/.exec(texte)?.[1];
  const sens =
    deuxNotes === "12" || /negati|mauvais|mecontent/.test(texte)
      ? "mauvais"
      : deuxNotes === "45" || /positi|bons? avis/.test(texte)
        ? "bons"
        : null;
  const nombre = s.distribution
    .filter((x) => (etoiles ? x.stars === Number(etoiles) : sens === "mauvais" ? x.stars <= 2 : x.stars >= 4))
    .reduce((n, x) => n + x.count, 0);
  const compte = etoiles
    ? `${nombre} avis à ${pluriel(Number(etoiles), "étoile")} sur ${s.count} reçus. `
    : sens
      ? `${pluriel(nombre, sens === "mauvais" ? "mauvais avis" : "bon avis", sens === "mauvais" ? "mauvais avis" : "bons avis")} (${sens === "mauvais" ? "1 ou 2 étoiles" : "4 ou 5 étoiles"}) sur ${s.count} reçus. `
      : "";
  return { etoiles, sens, nombre, compte } as const;
}

/** « Combien d'avis cette semaine » : ceux de la période, avant la note générale. */
function avisDeLaPeriode(
  recus: { n: number; moyenne: string | null; mauvais: number; bons: number; note: number },
  dit: string,
  sens: "mauvais" | "bons" | null,
  etoiles: string | undefined,
) {
  return `${recus.n ? pluriel(recus.n, "avis reçu", "avis reçus") : "Aucun avis reçu"} (${dit})${sens && recus.n ? `, dont ${pluriel(recus[sens], sens === "mauvais" ? "mauvais" : "bon", sens === "mauvais" ? "mauvais" : "bons")}` : etoiles && recus.n ? `, dont ${recus.note} à ${pluriel(Number(etoiles), "étoile")}` : ""}${recus.moyenne ? `. Leur moyenne : ${note(recus.moyenne)}` : ""}. Depuis le début : `;
}

/** Site d'avis nommé dans la question. */
const SITES_AVIS = [
  { code: "google", label: "Google", mots: /(?<= |^)google(?= |$)/ },
  { code: "tripadvisor", label: "Tripadvisor", mots: /(?<= |^)trip ?advisor(?= |$)/ },
  { code: "thefork", label: "TheFork", mots: /(?<= |^)(?:the ?fork|la ?fourchette)(?= |$)/ },
] as const;

/** « 4,4 sur 5 sur Google, pour 1 200 avis » ; avec plusieurs restaurants, une note chacun : elles ne se mélangent pas. */
function notesGoogle(d: Demande, notes: Awaited<ReturnType<typeof googleNotes>>) {
  const dit = notes.map((n) => ({ ...n, texte: `${note(n.average)} sur Google, pour ${nombre(n.total)} avis` }));
  if (dit.length < 2 && d.sites.length < 2) return dit[0]?.texte ?? null;
  const reste = dit.length - SITES_MAX;
  return dit.length
    ? `${dit
        .slice(0, SITES_MAX)
        .map((n) => `${d.sites.find((s) => s.id === n.id)?.name ?? "Restaurant"} : ${n.texte}`)
        .join(" ; ")}${reste > 0 ? ` ; et ${pluriel(reste, "autre restaurant", "autres restaurants")}` : ""}`
    : null;
}

/** « Ma note Google » : les avis de ce site seulement, et la note que Google affiche (C21-291) ; sans site nommé, tous. */
async function avisDuSite(d: Demande) {
  const site = SITES_AVIS.find((x) => x.mots.test(d.texte)) ?? null;
  const deCeSite = site ? [eq(schema.reviews.source, site.code)] : [];
  const r = await listReviews(
    d.ctx,
    { selection: d.sites.length === 1 ? d.sites[0]!.id : "all", only: site?.code },
    d.today,
  );
  const s = r.stats;
  const notes = site?.code === "google" ? await googleNotes(d.ctx, d.ids) : [];
  const general =
    notesGoogle(d, notes) ??
    `${note(s.average)} en moyenne sur ${pluriel(s.count, "avis", "avis")}${site ? ` ${site.label}` : ""}`;
  const vides = notes.length
    ? `${general}. Leur texte n'est pas encore lu dans ALTAIR.`
    : `Aucun avis${site ? ` ${site.label}` : ""} n'est encore dans ALTAIR.`;
  return { deCeSite, r, s, notes, general, vides };
}

export const avis: Reponseur = async (d) => {
  const mot = motDansAvis(d.texte);
  if (mot) return avisQuiParlent(d, mot);
  const { deCeSite, r, s, notes, general, vides } = await avisDuSite(d);
  const critiques = r.themes.themes.filter((t) => t.negative > 0).slice(0, 3),
    points = r.themes.themes
      .filter((t) => t.positive > t.negative)
      .sort((a, b) => b.positive - a.positive)
      .slice(0, 3);
  const { etoiles, sens, nombre, compte } = avisComptes(d.texte, s);
  // « Combien d'avis cette semaine » : ceux de la période, avant la note générale.
  const V = schema.reviews;
  const cites = avisDemandes(d.texte);
  const textes = cites
    ? await db
        .select({ note: V.rating, texte: V.text, le: V.reviewedOn, source: V.source })
        .from(V)
        .where(
          and(
            eq(V.organizationId, d.ctx.organizationId),
            inArray(V.establishmentId, d.ids),
            ...(d.periode ? [between(V.reviewedOn, d.periode.entiere.from, d.periode.entiere.to)] : []),
            ...(cites === "dernier_mauvais" ? [lte(V.rating, 2)] : []),
            ...deCeSite,
          ),
        )
        .orderBy(
          ...(cites === "meilleur" ? [desc(V.rating)] : cites === "pire" ? [asc(V.rating)] : []),
          // À note égale, l'avis le plus récent qui dit quelque chose passe avant une note sans texte.
          ...(cites.startsWith("dernier") ? [] : [sql`(coalesce(${V.text}, '') = '')`]),
          desc(V.reviewedOn),
        )
        .limit(cites === "derniers" ? 5 : 3)
    : [];
  const [recus] = d.periode
    ? await db
        .select({
          n: sql<number>`count(*)::int`,
          moyenne: sql<string | null>`round(avg(${V.rating}), 1)::text`,
          mauvais: sql<number>`count(*) filter (where ${V.rating} <= 2)::int`,
          bons: sql<number>`count(*) filter (where ${V.rating} >= 4)::int`,
          note: sql<number>`count(*) filter (where ${V.rating} = ${Number(etoiles ?? 0)})::int`,
        })
        .from(V)
        .where(
          and(
            eq(V.organizationId, d.ctx.organizationId),
            inArray(V.establishmentId, d.ids),
            between(V.reviewedOn, d.periode.entiere.from, d.periode.entiere.to),
            ...deCeSite,
          ),
        )
    : [];
  const surPeriode = recus ? avisDeLaPeriode(recus, d.periode!.dit, sens, etoiles) : "";
  const compare = !cites && !d.periode && noteQuiBouge(`${d.ecrit} ${d.texte}`);
  const tendance = compare ? tendanceDesAvis(s) : "";
  const vide = d.periode ? "Aucun avis sur cette période. " : "";
  const tete =
    cites && textes[0]
      ? `${{ meilleur: "Le meilleur avis", pire: "Le plus mauvais avis", derniers: "Le dernier avis", dernier_mauvais: "Le dernier mauvais avis" }[cites]} : ${textes[0].note} sur 5, le ${frDate(textes[0].le)}. `
      : cites
        ? vide
        : "";
  return blocChiffres("avis", d, null, {
    ...(textes.length
      ? {
          tableau: {
            colonnes: ["Note", "Date", "Avis"],
            lignes: textes.map((x) => {
              const t = (x.texte ?? "").replace(/\s+/g, " ").trim();
              return [
                `${x.note} sur 5`,
                frDate(x.le),
                !t ? "Note sans texte" : t.length > 220 ? `${t.slice(0, 219).trimEnd()}…` : t,
              ];
            }),
          },
        }
      : {}),
    texte: !s.count
      ? vides
      : `${tete}${tendance}${surPeriode}${compte}${general}. ${s.unanswered ? `${pluriel(s.unanswered, "avis attend", "avis attendent")} une réponse.` : s.replied < s.count ? "Aucun n'attend de réponse." : "Tous ont une réponse."}`,
    points: s.count
      ? [
          s.count90
            ? `Ces 90 derniers jours : ${note(s.average90)}, ${s.averagePrevious90 === null ? "aucun avis" : `contre ${note(s.averagePrevious90)}`} les 90 jours d'avant.`
            : null,
          points.length ? `Cités dans les bons avis : ${points.map((t) => minuscule(t.label)).join(", ")}.` : null,
          critiques.length
            ? `Cités dans les mauvais avis : ${critiques.map((t) => minuscule(t.label)).join(", ")}.`
            : sens === "mauvais" && nombre
              ? "Je n'ai reconnu aucun sujet dans les mauvais avis : lisez leur texte dans Réputation."
              : null,
        ].filter((x) => x !== null)
      : [],
    chiffres: [],
    certitude: s.count
      ? compare && (s.average90 === null || s.averagePrevious90 === null)
        ? "partielle"
        : "sure"
      : (notes.length && "sure") || "absente",
    sources: [notes.length ? "Note de votre fiche Google" : null, "Avis reçus dans Réputation"].filter(
      (x) => x !== null,
    ),
    aSavoir: critiques.length ? ["Thèmes repérés par mots-clés dans le texte des avis."] : [],
    liens: [
      s.unanswered
        ? { href: "/reputation?f=a_repondre", label: "Répondre aux avis" }
        : { href: "/reputation", label: "Voir les avis" },
    ],
  });
};
