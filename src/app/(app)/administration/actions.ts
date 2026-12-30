"use server";
import { champsInchanges } from "@/lib/web/saisie-fusion";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import {
  createCompany,
  updateCompany,
  createEstablishment,
  createHolding,
  deleteHolding,
  updateEstablishment,
  sameSiretName,
  siretOtherCompany,
  restaurantsHorsSiren,
} from "@/lib/services/account/structure";
import { membresSansAcces } from "@/lib/services/account/members";
import { changerDeSociete } from "@/lib/services/account/changement-societe";
import { reprendreReglages, sourcesReprise } from "@/lib/services/account/reprise-reglages";
import { viewOf } from "@/lib/modules/packs";
import { saveCalendarSettings } from "@/lib/services/finance/admin-calendar";
import { parseIdccChoice, vatHorsSiren } from "@/lib/structure/identifiers";
import { SharedSettingError } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { logged } from "@/lib/fallback";
import { asForm } from "@/lib/web/action-args";

export type AdminState = {
  status: "idle" | "success" | "error";
  message: string | null;
  /** Page où continuer, proposée sous le message. */
  suite?: { href: string; label: string };
};

async function run<T>(
  fn: () => Promise<T>,
  ok: string | ((r: T) => string | Pick<AdminState, "message" | "suite">),
): Promise<AdminState> {
  try {
    const r = await fn();
    revalidatePath("/", "layout");
    const dit = typeof ok === "string" ? ok : ok(r);
    return { status: "success", ...(typeof dit === "string" ? { message: dit } : dit) };
  } catch (e) {
    if (e instanceof SharedSettingError) return { status: "error", message: e.message };
    if (e instanceof PermissionDeniedError)
      return { status: "error", message: "Votre accès ne permet pas cette modification. Demandez à la direction." };
    if (e instanceof ZodError) return { status: "error", message: e.issues.map((i) => i.message).join(" · ") };
    if (
      e instanceof Error &&
      /duplicate key|holdings_pair_uq/.test(e.message + String((e as { cause?: unknown }).cause))
    )
      return { status: "error", message: "Cette participation existe déjà." };
    if (e instanceof DomainError) return { status: "error", message: e.message };
    console.error("[administration]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}

const companyFields = (f: FormData) => ({
  legalName: String(f.get("legalName") ?? ""),
  legalForm: String(f.get("legalForm") ?? ""),
  siren: String(f.get("siren") ?? ""),
  vatNumber: String(f.get("vatNumber") ?? ""),
  representativeName: String(f.get("representativeName") ?? ""),
  representativeTitle: String(f.get("representativeTitle") ?? ""),
  registeredAddress: String(f.get("registeredAddress") ?? ""),
});

export async function createCompanyAction(_p: AdminState, f: FormData): Promise<AdminState> {
  f = asForm(f);
  const s = await requirePage("structure.manage");
  return uneSeuleFois(f, s.ctx.userId, () =>
    run(
      () => createCompany(s.ctx, { ...companyFields(f), isHolding: f.get("isHolding") === "on" }),
      (c) => `Société créée.${vatNote(c)}`,
    ),
  );
}

export async function updateCompanyAction(_p: AdminState, f: FormData): Promise<AdminState> {
  f = asForm(f);
  const s = await requirePage("structure.manage");
  return run(
    async () => {
      const c = await updateCompany(
        s.ctx,
        String(f.get("companyId") ?? ""),
        {
          ...companyFields(f),
          // Une page ouverte avant ce champ ne l'envoie pas : l'information reste alors inchangée.
          ...(f.has("holdingField") ? { isHolding: f.get("isHolding") === "on" } : {}),
        },
        undefined,
        champsInchanges(f),
      );
      return { c, autres: await restaurantsHorsSiren(s.ctx, c).catch(logged("administration/siren", [])) };
    },
    ({ c, autres }) => `Fiche de la société enregistrée.${vatNote(c)}${sirenNote(autres)}`,
  );
}

/** Exercice, impôt sur les sociétés et date de DSN : lus par le bénéfice, le pré-bilan et les dates à payer (C07-053). */
export async function saveCompanyFiscalAction(_p: AdminState, f: FormData): Promise<AdminState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  return run(
    () =>
      saveCalendarSettings(
        s.ctx,
        {
          companyId: String(f.get("companyId") ?? ""),
          fiscalYearEndMonth: String(f.get("fiscalYearEndMonth") ?? ""),
          corporateTax: String(f.get("corporateTax") ?? "") as "oui",
          dsnDay: String(f.get("dsnDay") ?? "") as "5",
        },
        undefined,
        champsInchanges(f),
      ),
    "Exercice et impôt enregistrés.",
  );
}

/** Avertissements après l'enregistrement (rien n'est refusé) : SIRET d'un autre restaurant, ou d'une autre société. */
async function siretNote(ctx: AccessContext, e: { id: string; companyId: string; siret: string | null }) {
  const [twin, other] = await Promise.all([
    sameSiretName(ctx, e).catch(logged("administration/siret", null)),
    siretOtherCompany(ctx, e).catch(logged("administration/siret", null)),
  ]);
  return (
    (twin ? ` Attention : « ${twin} » porte déjà ce SIRET.` : "") +
    (other ? ` Attention : ce SIRET n'est pas celui de « ${other.legalName} » (SIREN ${other.siren}).` : "")
  );
}
/** SIREN changé (C07-297) : le SIRET de chaque restaurant en dépend, et rien ne le rappelait. */
const sirenNote = (noms: string[]) =>
  noms.length ? ` Attention : SIRET à corriger, d'un autre SIREN, pour ${noms.map((n) => `« ${n} »`).join(", ")}.` : "";
/** Numéro de TVA d'une autre entreprise (C07-108) : signalé, jamais refusé (groupe de TVA). */
const vatNote = (c: { vatNumber: string | null; siren: string | null }) =>
  vatHorsSiren(c.vatNumber, c.siren) ? " Attention : le numéro de TVA ne contient pas le SIREN de cette société." : "";

/** Champs communs à la création et à la modification d'un établissement (IDCC : liste courte ou « autre » + numéro). */
function establishmentFields(f: FormData) {
  const idcc = parseIdccChoice(String(f.get("idccChoice") ?? ""), String(f.get("idccOther") ?? ""));
  if ("error" in idcc) throw new DomainError(idcc.error);
  return {
    name: String(f.get("name") ?? ""),
    kind: String(f.get("kind") ?? "restaurant") as "restaurant",
    addressLine: String(f.get("addressLine") ?? ""),
    postalCode: String(f.get("postalCode") ?? ""),
    city: String(f.get("city") ?? ""),
    siret: String(f.get("siret") ?? ""),
    apeCode: String(f.get("apeCode") ?? ""),
    idcc: idcc.idcc,
    contactEmail: String(f.get("contactEmail") ?? ""),
    contactPhone: String(f.get("contactPhone") ?? ""),
  };
}

/** La convention tient en deux champs (liste, puis numéro « autre ») : elle est inchangée si aucun des deux n'a bougé. */
function establishmentUntouched(f: FormData): ReadonlySet<string> {
  const same = champsInchanges(f);
  return same.has("idccChoice") && same.has("idccOther") ? new Set([...same, "idcc"]) : same;
}

export async function createEstablishmentAction(_p: AdminState, f: FormData): Promise<AdminState> {
  f = asForm(f);
  const s = await requirePage("structure.manage");
  return uneSeuleFois(f, s.ctx.userId, () =>
    run(
      async () => {
        const e = await createEstablishment(s.ctx, {
          companyId: String(f.get("companyId") ?? ""),
          ...establishmentFields(f),
        });
        const reprise = await sourcesReprise(s.ctx, e.id, viewOf(s.org).packs).catch(
          logged("administration/reprise", []),
        );
        const sans = await membresSansAcces(s.ctx, e.id).catch(logged("administration/acces", 0));
        return {
          // Le toucher dans la liste ouvre l'onglet Employeur, où la reprise n'est pas : on y mène directement (C07-272).
          message: `Établissement créé.${await siretNote(s.ctx, e)}${sans ? ` ${sans > 1 ? `${sans} membres limités à d'autres restaurants ne le voient` : "1 membre limité à un autre restaurant ne le voit"} pas : ouvrez l'accès dans Équipe et accès.` : ""}`,
          suite: {
            href: `/administration/etablissements/${e.id}${reprise.length ? "#reprise" : ""}`,
            label: reprise.length ? "Reprendre les réglages d'un autre restaurant" : "Ouvrir sa fiche",
          },
        };
      },
      (r) => r,
    ),
  );
}

/** Réglages d'un autre restaurant du compte, là où celui-ci n'a encore rien (C07-227). */
export async function reprendreReglagesAction(_p: AdminState, f: FormData): Promise<AdminState> {
  f = asForm(f);
  const s = await requirePage("structure.manage");
  return uneSeuleFois(f, s.ctx.userId, () =>
    run(
      () =>
        reprendreReglages(
          s.ctx,
          {
            from: String(f.get("from") ?? ""),
            to: String(f.get("establishmentId") ?? ""),
            parties: f.getAll("parties").map(String),
          },
          viewOf(s.org).packs,
        ),
      (r) =>
        `Repris de « ${r.from} » : ${r.reprises.join(", ")}. Vérifiez-les, puis ajustez.${
          r.haccp
            ? " Pas encore ouvert ? Notez une fermeture dans HACCP, page Heures et jours, sinon les rappels partent dès demain."
            : ""
        }`,
    ),
  );
}

export async function updateEstablishmentAction(_p: AdminState, f: FormData): Promise<AdminState> {
  f = asForm(f);
  const s = await requirePage("structure.manage");
  return run(
    async () =>
      siretNote(
        s.ctx,
        await updateEstablishment(
          s.ctx,
          String(f.get("establishmentId") ?? ""),
          establishmentFields(f),
          undefined,
          establishmentUntouched(f),
        ),
      ),
    (note) => `Fiche de l'établissement enregistrée.${note}`,
  );
}
/** Restaurant rangé dans la mauvaise société (C07-298). */
export async function changerDeSocieteAction(_p: AdminState, f: FormData): Promise<AdminState> {
  f = asForm(f);
  const s = await requirePage("structure.manage");
  return run(
    async () => {
      const r = await changerDeSociete(s.ctx, {
        establishmentId: String(f.get("establishmentId") ?? ""),
        companyId: String(f.get("companyId") ?? ""),
      });
      return { ...r, note: await siretNote(s.ctx, r.establishment) };
    },
    (r) =>
      `« ${r.establishment.name} » est maintenant dans ${r.vers}. Vérifiez son SIRET et ses mentions employeur.${r.note}`,
  );
}

export async function createHoldingAction(_p: AdminState, f: FormData): Promise<AdminState> {
  f = asForm(f);
  const s = await requirePage("structure.manage");
  return uneSeuleFois(f, s.ctx.userId, () =>
    run(
      () =>
        createHolding(s.ctx, {
          parentCompanyId: String(f.get("parentCompanyId") ?? ""),
          childCompanyId: String(f.get("childCompanyId") ?? ""),
          ownershipPct: String(f.get("ownershipPct") ?? ""),
        }),
      "Participation enregistrée.",
    ),
  );
}

/** Retirer une participation (confirmation simple côté navigateur). Les droits sont vérifiés par deleteHolding. */
export async function deleteHoldingAction(_p: AdminState, f: FormData): Promise<AdminState> {
  f = asForm(f);
  const s = await requirePage();
  return run(() => deleteHolding(s.ctx, String(f.get("holdingId") ?? "")), "Participation retirée.");
}
