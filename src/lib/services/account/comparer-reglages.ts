/**
 * Réglages de deux restaurants côte à côte (C07-290) : le gérant de plusieurs restaurants ouvrait dix pages, deux fois, pour
 * savoir ce qui diffère. Lecture seule ; chaque ligne ouvre la page où le réglage se change. Seules les parties que la
 * personne peut ouvrir sont montrées.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, type Permission, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import { DomainError } from "@/lib/errors";
import { fmtThreshold } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { cleaningFrequencyLabel } from "@/lib/haccp/rules";
import type { PackCode } from "@/lib/modules/packs";
import { requireEstablishment } from "@/lib/services/core/scope";
import { chargesEnVigueur, chargesEnClair, congesEnClair } from "@/lib/services/account/reprise-reglages";
import { purchaseControlForUnchecked } from "@/lib/services/purchasing/purchase-settings";
import { PHOTO_MODE_LABEL } from "@/lib/services/team/clock-preuves";
import { compareListes, type Element } from "@/lib/structure/compare-listes";

export type LigneComparee = {
  code: string;
  label: string;
  a: { texte: string; href: string | null };
  b: { texte: string; href: string | null };
  pareil: boolean;
  /** Ce qui diffère dans une liste : ce que l'un a et pas l'autre, ce qui n'a pas la même valeur. */
  ecarts: string[];
};
type Valeur = string | Element[];
type Partie = {
  code: string;
  label: string;
  /** Absent : réglage suivi par tous les modules. */
  pack?: PackCode;
  /** Sa page quand HACCP n'est pas ouvert. */
  sansPack?: string;
  permission: Permission;
  href: string;
  /** Nom d'un élément de liste, pour le compte (« 3 horaires »). */
  mot?: string;
  lire: (ctx: AccessContext, ids: string[], dbx: DB) => Promise<Map<string, Valeur>>;
};

const JOURS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const VIDE = "Non réglé";
/** Rappel appliqué tant que personne n'a rien choisi (minutes). */
const RAPPEL_HABITUEL = 30;

/** Range des lignes de base par restaurant, chacune devenue un élément de liste. */
function parRestaurant<R extends { establishmentId: string }>(rows: R[], element: (r: R) => Element) {
  const out = new Map<string, Element[]>();
  for (const r of rows) out.set(r.establishmentId, [...(out.get(r.establishmentId) ?? []), element(r)]);
  return out;
}
const journee = async (ctx: AccessContext, ids: string[], dbx: DB) => {
  const H = schema.haccpDaySettings;
  return dbx
    .select()
    .from(H)
    .where(and(eq(H.organizationId, ctx.organizationId), inArray(H.establishmentId, ids)));
};

const PARTIES: readonly Partie[] = [
  {
    code: "heures",
    label: "Heures des relevés",
    pack: "haccp",
    permission: "haccp.manage",
    href: "/haccp/heures",
    lire: async (ctx, ids, dbx) =>
      new Map(
        // Une fiche créée par les seuls jours de fermeture n'a aucune heure : « Non réglé », comme sans fiche.
        (await journee(ctx, ids, dbx))
          .filter((r) => r.readingTimes.length || r.defaultDueBy || r.alertAfterMinutes !== RAPPEL_HABITUEL)
          .map((r) => [
            r.establishmentId,
            [
              r.readingTimes.join(", "),
              r.defaultDueBy && `nettoyage avant ${r.defaultDueBy}`,
              r.alertAfterMinutes === null ? "sans rappel" : `rappel après ${r.alertAfterMinutes} min`,
            ]
              .filter(Boolean)
              .join(" · "),
          ]),
      ),
  },
  {
    code: "fermeture",
    label: "Jours de fermeture",
    permission: "haccp.manage",
    href: "/haccp/heures",
    // Suivi par tous les modules : réglable aussi sans HACCP (C07-293).
    sansPack: "/administration/jours",
    lire: async (ctx, ids, dbx) =>
      new Map(
        (await journee(ctx, ids, dbx)).flatMap((r) =>
          r.closedWeekdays
            ? [
                [
                  r.establishmentId,
                  [...r.closedWeekdays]
                    .sort((x, y) => x - y)
                    .map((d) => JOURS[d])
                    .join(", ") || "ouvert tous les jours",
                ] as const,
              ]
            : [],
        ),
      ),
  },
  {
    code: "nettoyage",
    label: "Plan de nettoyage",
    pack: "haccp",
    permission: "haccp.manage",
    href: "/haccp/nettoyage/plan",
    mot: "poste",
    lire: async (ctx, ids, dbx) => {
      const Z = schema.cleaningZones,
        T = schema.cleaningTasks;
      const rows = await dbx
        .select({
          establishmentId: Z.establishmentId,
          zone: Z.name,
          name: T.name,
          frequency: T.frequency,
          dueBy: T.dueBy,
        })
        .from(T)
        .innerJoin(Z, eq(Z.id, T.zoneId))
        .where(
          and(
            eq(Z.organizationId, ctx.organizationId),
            inArray(Z.establishmentId, ids),
            isNull(Z.archivedAt),
            isNull(T.archivedAt),
          ),
        );
      return parRestaurant(rows, (r) => ({
        nom: `${r.zone} › ${r.name}`,
        valeur: [cleaningFrequencyLabel(r.frequency), r.dueBy && `avant ${r.dueBy}`].filter(Boolean).join(", "),
      }));
    },
  },
  {
    code: "listes",
    label: "Listes d'ouverture et de fermeture",
    pack: "haccp",
    permission: "haccp.manage",
    href: "/haccp/checklists/modeles",
    mot: "liste",
    lire: async (ctx, ids, dbx) => {
      const L = schema.checklistTemplates;
      const rows = await dbx
        .select()
        .from(L)
        .where(and(eq(L.organizationId, ctx.organizationId), inArray(L.establishmentId, ids), isNull(L.archivedAt)));
      return parRestaurant(rows, (r) => ({
        nom: r.name,
        valeur: [pluriel(r.items.length, "point"), r.dueBy && `avant ${r.dueBy}`].filter(Boolean).join(", "),
        cle: JSON.stringify([r.items, r.dueBy, r.photoItems]),
      }));
    },
  },
  {
    code: "refroidissement",
    label: "Méthodes de refroidissement",
    pack: "haccp",
    permission: "haccp.manage",
    href: "/haccp/refroidissement/methodes",
    mot: "méthode",
    lire: async (ctx, ids, dbx) => {
      const M = schema.coolingMethods;
      const rows = await dbx
        .select()
        .from(M)
        .where(and(eq(M.organizationId, ctx.organizationId), inArray(M.establishmentId, ids), isNull(M.archivedAt)));
      return parRestaurant(rows, (r) => ({
        nom: r.name,
        valeur: `${String(r.targetTemp)
          .replace(/\.?0+$/, "")
          .replace(".", ",")} °C en ${r.maxMinutes} min`,
      }));
    },
  },
  {
    code: "seuils",
    label: "Seuils d'achat",
    pack: "achats",
    permission: "purchases.view",
    href: "/achats/reglages",
    // La valeur appliquée, qu'elle soit propre au restaurant, commune au groupe ou de départ.
    lire: async (ctx, ids, dbx) => {
      const c = await purchaseControlForUnchecked(ctx, ids, dbx);
      return new Map(
        ids.map((id) => {
          const x = c.get(id)!;
          return [
            id,
            [
              `hausse ${fmtThreshold(x.riseThresholdPct)} % sur ${x.riseWindowDays} jours`,
              `réception ${fmtThreshold(x.receptionTolerancePct ?? "0")} %`,
              `écart de prix ${fmtThreshold(x.priceTolerancePct ?? "0")} %`,
              x.requireCustomerRef ? "numéro client exigé" : "numéro client facultatif",
            ].join(" · "),
          ];
        }),
      );
    },
  },
  {
    code: "horaires",
    label: "Horaires types",
    pack: "rh",
    permission: "team.view",
    href: "/planning/modeles",
    mot: "horaire",
    lire: async (ctx, ids, dbx) => {
      const S = schema.shiftTemplates;
      const rows = await dbx
        .select()
        .from(S)
        .where(and(eq(S.organizationId, ctx.organizationId), inArray(S.establishmentId, ids)));
      return parRestaurant(rows, (r) => ({
        nom: r.team ? `${r.name} (${r.team})` : r.name,
        valeur: [
          `${r.startTime}-${r.endTime}`,
          r.resumeStart && `${r.resumeStart}-${r.resumeEnd}`,
          r.breakMinutes > 0 && `pause ${r.breakMinutes} min`,
        ]
          .filter(Boolean)
          .join(", "),
      }));
    },
  },
  {
    code: "conges",
    label: "Décompte des congés",
    pack: "rh",
    permission: "team.view",
    href: "/equipe/conges",
    lire: async (ctx, ids, dbx) => {
      const V = schema.leaveSettings;
      const rows = await dbx
        .select({ id: V.establishmentId, unit: V.cpUnit, rest: V.overtimeAsRest })
        .from(V)
        .where(and(eq(V.organizationId, ctx.organizationId), inArray(V.establishmentId, ids)));
      return new Map(rows.map((r) => [r.id, congesEnClair(r)]));
    },
  },
  {
    code: "charges",
    label: "Charges et repas du personnel",
    pack: "rh",
    permission: "budget.manage",
    href: "/finance/masse-salariale",
    lire: async (ctx, ids, dbx) =>
      new Map(
        [...(await chargesEnVigueur(ctx.organizationId, dbx))].flatMap(([id, c]) => {
          const dit = chargesEnClair(c);
          return dit && ids.includes(id) ? [[id, dit] as const] : [];
        }),
      ),
  },
  {
    code: "borne",
    label: "Photo à la pointeuse",
    pack: "rh",
    permission: "clock.manage",
    href: "/pointeuse/reglages",
    lire: async (ctx, ids, dbx) => {
      const Q = schema.clockQrSettings;
      const rows = await dbx
        .select({ id: Q.establishmentId, mode: Q.photoMode })
        .from(Q)
        .where(and(eq(Q.organizationId, ctx.organizationId), inArray(Q.establishmentId, ids)));
      const mode = new Map(rows.map((r) => [r.id, r.mode]));
      // Sans ligne en base, la borne photographie au hasard : c'est la valeur appliquée.
      return new Map(ids.map((id) => [id, PHOTO_MODE_LABEL[mode.get(id) ?? "hasard"]]));
    },
  },
];

const texte = (v: Valeur | undefined, mot = "élément") =>
  v === undefined || !v.length ? VIDE : typeof v === "string" ? v : pluriel(v.length, mot);

export async function comparerReglages(
  ctx: AccessContext,
  input: { a: string; b: string },
  packs: readonly PackCode[],
  dbx: DB = defaultDb,
): Promise<LigneComparee[]> {
  assertPermission(ctx, "structure.view");
  const a = await requireEstablishment(ctx, input.a, dbx);
  const b = await requireEstablishment(ctx, input.b, dbx);
  if (a.id === b.id) throw new DomainError("Choisissez deux restaurants différents.");
  const permises = PARTIES.filter((p) => (!p.pack || packs.includes(p.pack)) && hasPermission(ctx, p.permission));
  return Promise.all(
    permises.map(async (p): Promise<LigneComparee> => {
      const v = await p.lire(ctx, [a.id, b.id], dbx);
      const [x, y] = [v.get(a.id), v.get(b.id)];
      const ecarts = p.mot
        ? compareListes((x as Element[] | undefined) ?? [], (y as Element[] | undefined) ?? [], a.name, b.name)
        : [];
      const [ta, tb] = [texte(x, p.mot), texte(y, p.mot)];
      const lien = (id: string) =>
        lienOuvrable(ctx, `${p.sansPack && !packs.includes("haccp") ? p.sansPack : p.href}?e=${id}`);
      return {
        code: p.code,
        label: p.label,
        a: { texte: ta, href: lien(a.id) },
        b: { texte: tb, href: lien(b.id) },
        pareil: p.mot ? !ecarts.length : ta === tb,
        ecarts,
      };
    }),
  );
}
