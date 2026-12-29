"use server";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { addControlVisit, addRegisterEntry, addHandover, alreadyThatDay } from "@/lib/services/compliance/registers";
import {
  cancelRegisterEntry,
  correctRegisterEntry,
  noteReportResult,
  restoreRegisterEntry,
} from "@/lib/services/compliance/registers-corrections";
import { type RegisterEntryInput } from "@/lib/services/compliance/registers-commun";
import {
  addAccident,
  cancelAccident,
  correctAccident,
  eraseOldAccidents,
  restoreAccident,
  sameAccident,
} from "@/lib/services/administratif/administratif-registre-accidents";
import {
  addSafetyDevices,
  alreadyPlaced,
  archiveSafetyDevice,
  deviceLocations,
  restoreSafetyDevice,
  updateSafetyDevice,
} from "@/lib/services/administratif/administratif-registre-equipements";
import { markDeclared } from "@/lib/services/administratif/administratif-declaration";
import { correctGear, markGearReturned } from "@/lib/services/administratif/administratif-rendus";
import {
  addSafetySession,
  alreadyTrained,
  setSafetyTrainingCancelled,
  updateSafetyTraining,
} from "@/lib/services/administratif/administratif-formations";
import { db } from "@/lib/db/pool";
import { logged } from "@/lib/fallback";
import type { DeviceKind, SafetyTraining } from "@/lib/admin/safety";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { todayParis } from "@/lib/web/scope";
import { dueAlready } from "@/lib/format/echeance-loin";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
type Ctx = Awaited<ReturnType<typeof requirePage>>["ctx"];

/** Une écriture du registre : droit de gestion, une seule exécution par envoi, erreurs métier lisibles. */
async function run<R>(
  f: FormData,
  message: string | ((written: R) => string),
  write: (ctx: Ctx) => Promise<R>,
): Promise<FormState> {
  const s = await requirePage("compliance.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    let written: R;
    try {
      written = await write(s.ctx);
    } catch (e) {
      if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
      if (e instanceof DomainError || e instanceof PermissionDeniedError)
        return { status: "error", message: e.message };
      console.error("[registre de sécurité]", e);
      return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
    }
    revalidatePath("/administratif", "layout");
    return { status: "success", message: typeof message === "string" ? message : message(written) };
  });
}

const entryOf = (f: FormData) => ({
  topic: str(f, "topic"),
  title: str(f, "title"),
  organism: str(f, "organism"),
  performedOn: str(f, "performedOn"),
  nextDueOn: str(f, "nextDueOn"),
  result: str(f, "result") as RegisterEntryInput["result"],
  participants: str(f, "participants") as RegisterEntryInput["participants"],
  durationMinutes: str(f, "durationMinutes") as RegisterEntryInput["durationMinutes"],
  observations: str(f, "observations"),
});

/** Un collègue a pu noter le même passage : on le dit tout de suite, la ligne en trop s'annule d'un geste. */
const twins = (names: readonly string[], same: string) =>
  names.length
    ? ` Attention, déjà au registre à cette date : ${names.join(", ")}. ${same}, annulez une des deux lignes.`
    : "";

export async function addEntryAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const drill = str(f, "kind") === "exercice_incendie";
  const establishmentId = str(f, "establishmentId");
  return run(
    f,
    ({ count, already, due }: { count: number; already: string[]; due: string }) =>
      (count > 1 ? `${count} ${drill ? "exercices" : "contrôles"} ajoutés au registre.` : "Ajouté au registre.") +
      due +
      twins(already, "Si c'est le même passage"),
    async (ctx) => {
      const rows = await addControlVisit(
        ctx,
        { establishmentId, ...entryOf(f) },
        f.getAll("also").map(String),
        todayParis(),
        undefined,
        drill ? "exercice_incendie" : "controle",
      );
      return {
        count: rows.length,
        due: dueAlready(
          rows.map((r) => r.nextDueOn),
          todayParis(),
        ),
        already: await alreadyThatDay(ctx, rows).catch(logged<string[]>("registre, doublon du jour", [])),
      };
    },
  );
}

type DatedRow = { nextDueOn: string | null };
/** Équipement remis ou attestation : la date à refaire est déjà passée, comme pour un contrôle (C06-362). */
const dueOf = (rows: readonly DatedRow[]) =>
  dueAlready(
    rows.map((r) => r.nextDueOn),
    todayParis(),
  );

const gearOf = (f: FormData) => ({
  topic: str(f, "topic"),
  title: str(f, "title"),
  employeeId: str(f, "employeeId"),
  performedOn: str(f, "performedOn"),
  nextDueOn: str(f, "nextDueOn"),
  quantity: str(f, "quantity") as RegisterEntryInput["quantity"],
  size: str(f, "size"),
});

export async function addGearAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(
    f,
    (rows: DatedRow[]) => (rows.length > 1 ? `${rows.length} équipements notés.` : "Équipement noté.") + dueOf(rows),
    (ctx) =>
      addHandover(
        ctx,
        { establishmentId: str(f, "establishmentId"), ...gearOf(f) },
        f.getAll("alsoGear").map(String),
        todayParis(),
      ),
  );
}

export async function correctGearAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(
    f,
    (row: DatedRow) => "Équipement corrigé. L'ancienne ligne reste au registre, annulée." + dueOf([row]),
    (ctx) => correctGear(ctx, str(f, "id"), gearOf(f), todayParis()),
  );
}

/** Équipement rendu, ou retour noté par erreur (`undo`) (C06-213). */
export async function returnGearAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const undo = str(f, "undo") === "1";
  return run(f, undo ? "Retour annulé." : "Équipement noté comme rendu.", (ctx) =>
    markGearReturned(ctx, str(f, "id"), undo ? null : str(f, "returnedOn"), todayParis()),
  );
}

const trainingOf = (f: FormData) => ({
  category: str(f, "category") as SafetyTraining,
  title: str(f, "title"),
  provider: str(f, "provider"),
  doneOn: str(f, "doneOn"),
  validUntil: str(f, "validUntil"),
});

export async function addTrainingAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const establishmentId = str(f, "establishmentId");
  return run(
    f,
    ({ count, already, due }: { count: number; already: string[]; due: string }) =>
      (count > 1 ? `Formation notée pour ${count} salariés.` : "Formation notée.") +
      due +
      twins(already, "Si c'est la même formation"),
    async (ctx) => {
      const rows = await addSafetySession(
        ctx,
        {
          establishmentId,
          employeeIds: [str(f, "employeeId"), ...f.getAll("alsoEmployee").map(String)],
          ...trainingOf(f),
        },
        todayParis(),
      );
      return {
        count: rows.length,
        due: dueAlready(
          rows.map((r) => r.validUntil),
          todayParis(),
        ),
        already: await alreadyTrained(ctx, establishmentId, rows).catch(
          logged<string[]>("formation, doublon du jour", []),
        ),
      };
    },
  );
}

export async function correctTrainingAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const id = str(f, "id");
  // Corrigée vers une date ou une formation déjà notée, elle compterait deux fois (C06-312).
  return run(
    f,
    ({ already, due }: { already: string[]; due: string }) =>
      "Formation corrigée." + due + twins(already, "Si c'est la même formation"),
    async (ctx) => {
      const other = await changedByOther(
        ctx,
        { entityType: "employee_training", entityId: id, action: "safety_training.update" },
        f,
        db,
      );
      if (other) throw new DomainError(other);
      const { establishmentId, validUntil } = await updateSafetyTraining(ctx, id, trainingOf(f), todayParis());
      return {
        due: dueOf([{ nextDueOn: validUntil }]),
        already: await alreadyTrained(ctx, establishmentId, [{ id }]).catch(
          logged<string[]>("formation corrigée, doublon", []),
        ),
      };
    },
  );
}

export async function cancelTrainingAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(f, "Formation annulée.", (ctx) => setSafetyTrainingCancelled(ctx, str(f, "id"), true));
}

export async function restoreTrainingAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const id = str(f, "id");
  // Notée de nouveau entre-temps : remise, elle compterait deux fois (C06-289).
  return run(
    f,
    (already: string[]) => "Formation remise au registre." + twins(already, "Si c'est la même formation"),
    async (ctx) => {
      const establishmentId = await setSafetyTrainingCancelled(ctx, id, false);
      return alreadyTrained(ctx, establishmentId, [{ id }]).catch(logged<string[]>("formation remise, doublon", []));
    },
  );
}

export async function addVigilanceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(
    f,
    (row: DatedRow) => "Attestation notée." + dueOf([row]),
    (ctx) =>
      addRegisterEntry(
        ctx,
        {
          establishmentId: str(f, "establishmentId"),
          kind: "vigilance",
          topic: "urssaf",
          supplierId: str(f, "supplierId"),
          performedOn: str(f, "performedOn"),
        },
        todayParis(),
      ),
  );
}

export async function correctEntryAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  // La date corrigée peut tomber sur un passage déjà noté : prévenir, comme à l'ajout (C06-301).
  return run(
    f,
    ({ already, due }: { already: string[]; due: string }) =>
      "Ligne corrigée. L'ancienne reste au registre, annulée." + due + twins(already, "Si c'est le même passage"),
    async (ctx) => {
      const row = await correctRegisterEntry(ctx, str(f, "id"), entryOf(f), todayParis());
      return {
        due: dueAlready([row.nextDueOn], todayParis()),
        already: await alreadyThatDay(ctx, [row]).catch(logged<string[]>("registre corrigé, doublon du jour", [])),
      };
    },
  );
}

/** Résultat d'un rapport déposé, noté sur sa ligne (C06-424). */
export async function noteResultAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const result = str(f, "result");
  return run(
    f,
    result === "conforme"
      ? "Résultat noté."
      : "Résultat noté. Les défauts sont rappelés jusqu'au prochain contrôle conforme.",
    async (ctx) => {
      const id = str(f, "id");
      // Deux personnes lisent le même rapport : la seconde effaçait la première sans un mot (C06-429).
      const other = await changedByOther(
        ctx,
        { entityType: "register_entry", entityId: id, action: "register.complete", label: "ce résultat" },
        f,
      );
      if (other) throw new DomainError(other);
      return noteReportResult(ctx, id, { result, observations: str(f, "observations") });
    },
  );
}

export async function cancelEntryAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(f, "Ligne annulée.", (ctx) => cancelRegisterEntry(ctx, str(f, "id"), str(f, "reason")));
}

export async function restoreEntryAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(f, "Ligne remise au registre.", (ctx) => restoreRegisterEntry(ctx, str(f, "id")));
}

const samePlace = (already: readonly string[]) =>
  already.length
    ? ` Attention, il y en avait déjà un du même type ici : ${already.slice(0, 3).join(", ")}${already.length > 3 ? ` et ${already.length - 3} de plus` : ""}. Si c'est le même, retirez celui en trop.`
    : "";

export async function addDeviceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(
    f,
    ({ count, already }: { count: number; already: string[] }) =>
      (count > 1 ? `${count} moyens de secours ajoutés, un par emplacement.` : "Moyen de secours ajouté.") +
      samePlace(already),
    async (ctx) => {
      const rows = await addSafetyDevices(
        ctx,
        {
          establishmentId: str(f, "establishmentId"),
          kind: str(f, "kind") as DeviceKind,
          detail: str(f, "detail"),
          installedOn: str(f, "installedOn"),
        },
        deviceLocations(str(f, "location")),
      );
      return {
        count: rows.length,
        already: await alreadyPlaced(ctx, rows).catch(logged<string[]>("moyens de secours, doublons", [])),
      };
    },
  );
}

export async function updateDeviceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(f, "Moyen de secours corrigé.", async (ctx) => {
    const autre = await changedByOther(
      ctx,
      { entityType: "safety_device", entityId: str(f, "id"), action: "safety_device.update" },
      f,
    );
    if (autre) throw new DomainError(autre);
    return updateSafetyDevice(ctx, str(f, "id"), {
      kind: str(f, "kind") as DeviceKind,
      location: str(f, "location"),
      detail: str(f, "detail"),
      installedOn: str(f, "installedOn"),
    });
  });
}

export async function archiveDeviceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(f, "Moyen de secours retiré.", (ctx) => archiveSafetyDevice(ctx, str(f, "id")));
}

export async function restoreDeviceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(
    f,
    (already: string[]) => "Moyen de secours remis au registre." + samePlace(already),
    async (ctx) => {
      const row = await restoreSafetyDevice(ctx, str(f, "id"));
      return alreadyPlaced(ctx, [row]).catch(logged<string[]>("moyen de secours remis, doublon", []));
    },
  );
}

/** Le même accident porte déjà un autre numéro : on le dit tout de suite. */
const sameDay = (no: number | null) =>
  no
    ? ` Attention, le n° ${no} concerne déjà cette personne ce jour-là. Si c'est le même accident, annulez une des deux lignes.`
    : "";

const accidentOf = (f: FormData) => ({
  employeeId: str(f, "employeeId"),
  personName: str(f, "personName"),
  occurredOn: str(f, "occurredOn"),
  occurredTime: str(f, "occurredTime"),
  place: str(f, "place"),
  circumstances: str(f, "circumstances"),
  injury: str(f, "injury"),
  care: str(f, "care"),
  caregiver: str(f, "caregiver"),
  witness: str(f, "witness"),
});

export async function addAccidentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(
    f,
    (same: number | null) => "Accident noté dans le registre." + sameDay(same),
    async (ctx) => {
      const row = await addAccident(
        ctx,
        { establishmentId: str(f, "establishmentId"), ...accidentOf(f) },
        todayParis(),
      );
      return sameAccident(ctx, row).catch(logged<number | null>("accident, doublon du jour", null));
    },
  );
}

export async function correctAccidentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(
    f,
    (same: number | null) => "Accident corrigé : il porte un nouveau numéro." + sameDay(same),
    async (ctx) =>
      sameAccident(ctx, await correctAccident(ctx, str(f, "id"), accidentOf(f), todayParis())).catch(
        logged<number | null>("accident corrigé, doublon du jour", null),
      ),
  );
}

export async function cancelAccidentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(f, "Accident annulé.", (ctx) => cancelAccident(ctx, str(f, "id"), str(f, "reason")));
}

export async function restoreAccidentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(
    f,
    (same: number | null) => "Accident remis au registre." + sameDay(same),
    async (ctx) =>
      sameAccident(ctx, await restoreAccident(ctx, str(f, "id"))).catch(
        logged<number | null>("accident remis, doublon du jour", null),
      ),
  );
}

export async function declareAccidentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const declared = str(f, "declared") !== "non";
  return run(f, declared ? "Noté : le rappel s'arrête." : "Rappel remis.", (ctx) =>
    markDeclared(ctx, str(f, "establishmentId"), str(f, "id"), declared, new Date(), todayParis(), db),
  );
}

export async function eraseAccidentsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run(f, "Accidents de plus de 5 ans effacés.", (ctx) => eraseOldAccidents(ctx, str(f, "establishmentId")));
}
