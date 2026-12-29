import { and, eq, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { DomainError, NotFoundError } from "@/lib/errors";
import { estMasque, estObjet, memeValeur, sansZeros } from "@/lib/compliance/journal-valeurs";
import { fieldLabel } from "@/lib/compliance/journal-fields";
import { requireEstablishment } from "@/lib/services/core/scope";
import { auditEntry } from "@/lib/services/compliance/audit-journal";
import { updateCompany, updateEstablishment } from "@/lib/services/account/structure";
import { savePurchaseControl } from "@/lib/services/purchasing/purchase-settings";
import {
  rotationSettingsUnchecked,
  saveRotationSettings,
  saveStockPreferences,
} from "@/lib/services/purchasing/theoretical-stock";
import { getValuationMethod, setValuationMethod } from "@/lib/services/purchasing/valuation";
import { getCashSettings, saveCashSettings } from "@/lib/services/finance/cash-position";
import { saveCorporateTaxSettings } from "@/lib/services/finance/profit";
import { saveCalendarSettings } from "@/lib/services/finance/admin-calendar";
import { savePmsSettings } from "@/lib/services/haccp/haccp-pms";

/**
 * Remettre l'ancienne valeur d'un réglage depuis le journal (audit 360° C07-277).
 *
 * Le journal ne s'efface pas et rien n'y est réécrit : l'ancienne valeur repasse par l'enregistrement ordinaire du réglage,
 * avec ses droits, ses contrôles et sa propre ligne au journal. Seules les informations changées par la ligne reviennent ;
 * les autres gardent leur valeur d'aujourd'hui.
 *
 * Volontairement absents : les accès des membres (ils se règlent sur leur fiche, qui montre ce qu'ils ouvrent), et les
 * réglages qui publient ou écrivent à des clients (un ancien rythme ferait partir des messages).
 */
export class RetourError extends DomainError {}

type Valeurs = Record<string, unknown>;
type Retour = {
  droit: Permission;
  /** Valeurs d'aujourd'hui, sous les mêmes noms qu'au journal. */
  lire: (ctx: AccessContext, id: string, dbx: DB) => Promise<Valeurs | null>;
  /** Enregistrement ordinaire : `v` complet, `garde` = informations à ne pas toucher. */
  remettre: (ctx: AccessContext, id: string, v: Valeurs, garde: ReadonlySet<string>, dbx: DB) => Promise<unknown>;
};

const texte = (v: unknown): string => (v === null || v === undefined ? "" : String(sansZeros(v)));
const ouiNon = (v: unknown): "oui" | "non" | "" => (v === true ? "oui" : v === false ? "non" : "");
const societe = async (ctx: AccessContext, id: string, dbx: DB) => {
  const C = schema.companies;
  const [c] = await dbx
    .select()
    .from(C)
    .where(and(eq(C.id, id), eq(C.organizationId, ctx.organizationId)));
  return c ?? null;
};
/** Représentant et siège sont rangés dans les mentions employeur : au journal, sous `hrSettings`. */
const SIEGE = ["representativeName", "representativeTitle", "registeredAddress"] as const;
const aPlat = (action: string, v: Valeurs): Valeurs => {
  if (action !== "company.update") return v;
  const { hrSettings, accountName: _nomDuCompte, ...reste } = v;
  const hr = estObjet(hrSettings) ? hrSettings : {};
  return { ...reste, ...Object.fromEntries(SIEGE.map((k) => [k, hr[k] ?? null])) };
};

const RETOURS: Record<string, Retour> = {
  "establishment.update": {
    droit: "structure.manage",
    lire: async (ctx, id, dbx) => {
      const E = schema.establishments;
      await requireEstablishment(ctx, id, dbx);
      const [e] = await dbx
        .select()
        .from(E)
        .where(and(eq(E.id, id), eq(E.organizationId, ctx.organizationId)));
      return e ?? null;
    },
    remettre: (ctx, id, v, garde, dbx) => updateEstablishment(ctx, id, v as never, dbx, garde),
  },
  "company.update": {
    droit: "structure.manage",
    lire: async (ctx, id, dbx) => {
      const c = await societe(ctx, id, dbx);
      return c && aPlat("company.update", c);
    },
    remettre: (ctx, id, v, garde, dbx) =>
      updateCompany(
        ctx,
        id,
        {
          ...Object.fromEntries(
            ["legalName", "legalForm", "siren", "vatNumber", ...SIEGE].map((k) => [k, texte(v[k])]),
          ),
          isHolding: v.isHolding === true,
        } as never,
        dbx,
        garde,
      ),
  },
  "purchase_settings.update": {
    droit: "purchases.manage",
    lire: async (ctx, id, dbx) => {
      const T = schema.purchaseControlSettings;
      const compte = id === ctx.organizationId;
      if (!compte) await requireEstablishment(ctx, id, dbx);
      const [r] = await dbx
        .select()
        .from(T)
        .where(
          and(eq(T.organizationId, ctx.organizationId), compte ? isNull(T.establishmentId) : eq(T.establishmentId, id)),
        );
      return r ?? null;
    },
    remettre: (ctx, id, v, garde, dbx) =>
      savePurchaseControl(ctx, { ...v, establishmentId: id === ctx.organizationId ? null : id } as never, dbx, garde),
  },
  "stock.rotation_settings_saved": {
    droit: "stock.manage",
    lire: async (ctx, id, dbx) => {
      await requireEstablishment(ctx, id, dbx);
      return rotationSettingsUnchecked(ctx, id, dbx);
    },
    remettre: (ctx, id, v, garde, dbx) =>
      saveRotationSettings(
        ctx,
        id,
        { overstockDays: texte(v.overstockDays), lookbackDays: texte(v.lookbackDays) },
        dbx,
        garde,
      ),
  },
  "stock.preferences_saved": {
    droit: "stock.manage",
    lire: async (ctx, id, dbx) => {
      await requireEstablishment(ctx, id, dbx);
      return rotationSettingsUnchecked(ctx, id, dbx);
    },
    remettre: (ctx, id, v, garde, dbx) =>
      saveStockPreferences(
        ctx,
        id,
        {
          levelBasis: garde.has("levelBasis") ? undefined : texte(v.levelBasis),
          expiryAlertDays: garde.has("expiryAlertDays") ? undefined : texte(v.expiryAlertDays),
        },
        dbx,
      ),
  },
  "organization.stock_valuation": {
    droit: "structure.manage",
    lire: async (ctx, _id, dbx) => ({ method: await getValuationMethod(ctx, dbx) }),
    remettre: (ctx, _id, v, _garde, dbx) => setValuationMethod(ctx, texte(v.method), dbx),
  },
  "treasury_settings.save": {
    droit: "bank.manage",
    lire: (ctx, id, dbx) => getCashSettings(ctx, id, dbx),
    remettre: (ctx, id, v, garde, dbx) =>
      saveCashSettings(
        ctx,
        id,
        {
          vatRegime: texte(v.vatRegime) as "monthly",
          vatDueDay: texte(v.vatDueDay),
          alertThreshold: texte(v.alertThreshold),
        },
        dbx,
        garde,
      ),
  },
  "company.tax_settings.save": {
    droit: "budget.manage",
    lire: async (ctx, id, dbx) => (await societe(ctx, id, dbx))?.taxSettings ?? null,
    remettre: (ctx, id, v, garde, dbx) => saveCorporateTaxSettings(ctx, { ...v, companyId: id } as never, dbx, garde),
  },
  "calendar.settings": {
    droit: "compliance.manage",
    lire: async (ctx, id, dbx) => (await societe(ctx, id, dbx))?.calendarSettings ?? null,
    remettre: (ctx, id, v, garde, dbx) =>
      saveCalendarSettings(
        ctx,
        {
          companyId: id,
          fiscalYearEndMonth: (v.fiscalYearEndMonth as number | null) ?? "",
          corporateTax: ouiNon(v.corporateTax),
          dsnDay: texte(v.dsnDay) as "5",
        },
        dbx,
        garde,
      ),
  },
  "haccp.pms_settings": {
    droit: "haccp.manage",
    lire: async (ctx, id, dbx) => {
      const P = schema.haccpPmsProfiles;
      await requireEstablishment(ctx, id, dbx);
      const [p] = await dbx
        .select()
        .from(P)
        .where(and(eq(P.establishmentId, id), eq(P.organizationId, ctx.organizationId)));
      return p ?? null;
    },
    remettre: (ctx, id, v, garde, dbx) => savePmsSettings(ctx, { ...v, establishmentId: id } as never, dbx, garde),
  },
};

/** Informations que la ligne a changées et que l'on sait relire, et celles que le journal garde masquées (adresse). */
function aRemettre(action: string, before: unknown, after: unknown) {
  const vide = { champs: [] as string[], masques: [] as string[], avant: {} as Valeurs, apres: {} as Valeurs };
  if (!Object.hasOwn(RETOURS, action) || !estObjet(before) || !estObjet(after)) return vide;
  const [avant, apres] = [aPlat(action, before), aPlat(action, after)];
  const bouge = Object.keys(avant).filter(
    (k) => k in apres && k !== "updatedAt" && k !== "updatedBy" && !memeValeur(avant[k], apres[k], k),
  );
  const masque = (k: string) => estMasque(avant[k]) || estMasque(apres[k]);
  return { champs: bouge.filter((k) => !masque(k)), masques: bouge.filter(masque), avant, apres };
}

/** Vrai quand la ligne porte un réglage que cette personne peut remettre. Le contrôle complet se fait au moment d'agir. */
export function retourPossible(
  ctx: AccessContext,
  r: { action: string; entityId: string | null; before: unknown; after: unknown },
): boolean {
  const def = Object.hasOwn(RETOURS, r.action) ? RETOURS[r.action]! : null;
  return (
    !!def && !!r.entityId && hasPermission(ctx, def.droit) && aRemettre(r.action, r.before, r.after).champs.length > 0
  );
}

const nommer = (cles: string[]) => cles.map(fieldLabel).join(", ");

/** Remet les anciennes valeurs d'une ligne du journal. Rend la phrase à afficher. */
export async function remettreAncienneValeur(
  ctx: AccessContext,
  auditId: string,
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "audit.view");
  const r = await auditEntry(ctx, auditId, dbx);
  if (!r) throw new NotFoundError("Ligne du journal introuvable.");
  const def = Object.hasOwn(RETOURS, r.action) ? RETOURS[r.action]! : null;
  if (!def || !r.entityId) throw new RetourError("Ce changement ne se remet pas d'ici : ouvrez le réglage concerné.");
  assertPermission(ctx, def.droit);
  const { champs, masques, avant, apres } = aRemettre(r.action, r.before, r.after);
  if (!champs.length) throw new RetourError("Rien à remettre : cette ligne ne garde pas d'ancienne valeur lisible.");
  const actuel = await def.lire(ctx, r.entityId, dbx);
  if (!actuel) throw new RetourError("Ce réglage n'existe plus : rien n'a été changé.");
  if (champs.every((k) => memeValeur(actuel[k], avant[k], k)))
    throw new RetourError("L'ancienne valeur est déjà en place : rien n'a été changé.");
  // Quelqu'un a choisi une autre valeur depuis : elle ne s'efface pas en silence.
  const depuis = champs.filter((k) => !memeValeur(actuel[k], apres[k], k) && !memeValeur(actuel[k], avant[k], k));
  if (depuis.length)
    throw new RetourError(
      `Encore changé depuis (${nommer(depuis)}) : rien n'a été remis. Ouvrez le réglage concerné.`,
      {
        code: "conflit",
      },
    );
  const garde = new Set(Object.keys({ ...avant, ...apres }).filter((k) => !champs.includes(k)));
  const valeurs = Object.fromEntries(
    Object.entries({ ...actuel, ...Object.fromEntries(champs.map((k) => [k, avant[k]])) }).map(([k, v]) => [
      k,
      sansZeros(v),
    ]),
  );
  await def.remettre(ctx, r.entityId, valeurs, garde, dbx);
  return `Ancienne valeur remise : ${nommer(champs)}.${
    masques.length ? ` À ressaisir vous-même, le journal ne la garde pas : ${nommer(masques)}.` : ""
  }`;
}
