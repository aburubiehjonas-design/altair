"use server";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { champsInchanges } from "@/lib/web/saisie-fusion";
import { STARTER_SHIFTS } from "@/lib/team/starter-shifts";
import { todayParis } from "@/lib/services/team/employee-commun";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import {
  addShiftFromTemplate,
  createSplitShift,
  deleteShiftsById,
  deleteShiftTemplate,
  deleteShifts,
  moveShift,
  saveShiftTemplate,
} from "@/lib/services/team/planning-rapide";
import {
  setPlanningFavoriteAbsence,
  moveAbsences,
  removeAbsence,
  setAbsence,
} from "@/lib/services/team/planning-absences";
import { createShift, deleteShift, updateShift } from "@/lib/services/team/planning";
import { duplicateWeek, saveDayNote, setWeekPublished } from "@/lib/services/team/planning-publication";
import { ShiftChangedError } from "@/lib/services/team/planning-shifts-commun";
import { setWeekBudget, unvalidateShift, validateDay, validateShift } from "@/lib/services/team/planning-validation";
import { removeAbsenceUntil } from "@/lib/services/team/planning-absence-suite";
import { freeAbsentShifts } from "@/lib/services/team/planning-shifts-absents";
import { suggestReplacements } from "@/lib/services/team/planning-remplacant";
import { restoreShifts } from "@/lib/services/team/planning-retablir";
import { mondayOf, shortDate } from "@/lib/team/planning";
import { lignesIgnorees, semaineSource } from "@/lib/team/copie-semaine";
import { isoDate } from "@/lib/services/team/planning-commun";
import { pluriel } from "@/lib/format/pluriel";
import { missedNames } from "@/lib/services/team/planning-notices";
import type { ReplacementSuggestion } from "@/lib/team/replacement";
import { asForm, asText, asTexts } from "@/lib/web/action-args";
import { postedAbsencesText } from "@/lib/team/planning";
import { leaveHolidayWarning } from "@/lib/team/leave-holidays";
import { DomainError } from "@/lib/errors";

export type ActionState = {
  status: "idle" | "success" | "error";
  message: string | null;
  fieldErrors: Record<string, string>;
  /** Le shift tel qu'il est enregistré maintenant (`shiftVu`), à renvoyer au prochain enregistrement de la fenêtre. */
  vu?: string;
};

function toError(e: unknown): ActionState {
  if (e instanceof ZodError) {
    const fieldErrors: Record<string, string> = {};
    for (const i of e.issues) fieldErrors[i.path.join(".") || "form"] ??= i.message;
    return { status: "error", message: [...new Set(Object.values(fieldErrors))].slice(0, 3).join(" · "), fieldErrors };
  }
  if (e instanceof ShiftChangedError) {
    // Un collègue est passé avant : la page montre sa version, la saisie reste.
    revalidatePath("/planning");
    return { status: "error", message: e.message, fieldErrors: {}, vu: e.vu };
  }
  if (e instanceof DomainError) return { status: "error", message: e.message, fieldErrors: {} };
  console.error("[planning]", e);
  return {
    status: "error",
    message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant.",
    fieldErrors: {},
  };
}
const alreadyGone = (e: unknown) => e instanceof DomainError && e.code === "introuvable";
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const back = (f: FormData, date: string) =>
  str(f, "vue") === "mois"
    ? `/planning?e=${encodeURIComponent(str(f, "establishmentId"))}&vue=mois&mois=${date.slice(0, 7)}`
    : `/planning?e=${encodeURIComponent(str(f, "establishmentId"))}&semaine=${mondayOf(date)}${str(f, "vue") === "jour" ? `&vue=jour&jour=${date}` : str(f, "vue") === "heures" ? "&vue=heures" : ""}`;

export async function saveShiftAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const input = {
    establishmentId: str(f, "establishmentId"),
    employeeId: str(f, "employeeId") || null,
    team: str(f, "team") || null,
    date: str(f, "date"),
    startTime: str(f, "startTime"),
    endTime: str(f, "endTime"),
    breakMinutes: str(f, "breakMinutes"),
    tag: str(f, "tag"),
    note: str(f, "note"),
    color: str(f, "color"),
  };
  try {
    const id = str(f, "id");
    if (id) await updateShift(s.ctx, id, input, undefined, str(f, "vu"));
    else await createShift(s.ctx, input);
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/planning");
  redirect(back(f, input.date || todayParis()));
}

export async function deleteShiftAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    await deleteShift(s.ctx, str(f, "id"), undefined, str(f, "vu"));
  } catch (e) {
    // Déjà supprimé (par un collègue, ou par ce geste avant une coupure de réseau) : la page se referme à jour.
    if (!alreadyGone(e)) return toError(e);
  }
  revalidatePath("/planning");
  redirect(back(f, str(f, "date")));
}

export async function setAbsenceAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    await setAbsence(s.ctx, {
      employeeId: str(f, "employeeId"),
      date: str(f, "date"),
      until: str(f, "until") || null,
      kind: str(f, "kind"),
      part: str(f, "part"),
      note: str(f, "note"),
    });
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/planning");
  redirect(back(f, str(f, "date")));
}

/** Shifts d'une personne absente, sur toutes les semaines à venir (tour 239). */
export async function freeAbsentShiftsAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    const r = await freeAbsentShifts(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      employeeId: str(f, "employeeId"),
      from: isoDate.parse(str(f, "from")),
    });
    revalidatePath("/planning");
    return {
      status: "success",
      message: r.shifts ? `${pluriel(r.shifts, "shift à pourvoir", "shifts à pourvoir")}.` : "Plus rien à redonner.",
      fieldErrors: {},
    };
  } catch (e) {
    return toError(e);
  }
}

export async function removeAbsenceAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    const until = str(f, "until");
    if (until) await removeAbsenceUntil(s.ctx, str(f, "id"), until);
    else await removeAbsence(s.ctx, str(f, "id"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/planning");
  redirect(back(f, str(f, "date")));
}

/** `ids` : shifts créés, repris par « Annuler la copie ». `lignes` : ce qui n'a pas été recopié, et pourquoi. */
export type CopieState = ActionState & { ids?: string[]; lignes?: string[] };

export async function duplicateWeekAction(_p: CopieState, f: FormData): Promise<CopieState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const to = str(f, "week");
  try {
    const from = semaineSource(str(f, "precedente") ? "" : str(f, "depuis"), isoDate.parse(to));
    const r = await duplicateWeek(s.ctx, str(f, "establishmentId"), from, to);
    revalidatePath("/planning");
    return {
      status: "success",
      message: `${r.copied ? pluriel(r.copied, "shift copié") : "Aucun shift copié"} depuis la semaine du ${shortDate(from)}.${r.skipped ? ` ${pluriel(r.skipped, "laissé")} de côté :` : ""}`,
      fieldErrors: {},
      ids: r.ids,
      lignes: lignesIgnorees(r.ignores),
    };
  } catch (e) {
    return toError(e);
  }
}

/** « Annuler la copie » : retire les seuls shifts que la copie vient de créer. */
export async function undoDuplicateAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const ids = str(f, "ids").split(",").filter(Boolean).slice(0, 2000);
  let retires = 0;
  try {
    for (let i = 0; i < ids.length; i += 200)
      retires += (
        await deleteShiftsById(s.ctx, ids.slice(i, i + 200)).catch((e) => {
          if (alreadyGone(e)) return { ids: [] as string[] };
          throw e;
        })
      ).ids.length;
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/planning");
  return {
    status: "success",
    message: `Copie annulée : ${pluriel(retires, "shift retiré")}.`,
    fieldErrors: {},
    vu: ids[0],
  };
}

export async function publishWeekAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const publish = str(f, "publish") === "1";
  const team = str(f, "team") || null;
  let r: Awaited<ReturnType<typeof setWeekPublished>>;
  try {
    r = await setWeekPublished(s.ctx, str(f, "establishmentId"), str(f, "week"), publish, {
      team,
      vuA: str(f, "vuA"),
    });
  } catch (e) {
    // Les gestes du collègue arrivent sur la page : un deuxième envoi passe, en connaissance de cause.
    revalidatePath("/planning");
    return toError(e);
  }
  const { emailed, missed } = r;
  if (emailed) deliverAfterResponse(s.ctx.organizationId);
  revalidatePath("/planning");
  const missing = missed.length
    ? ` Pas d'e-mail pour ${missedNames(missed)} (${r.limit ? "limite d'envoi atteinte" : "envoi impossible"}) : prévenez-${missed.length > 1 ? "les" : "le"} vous-même.`
    : "";
  const what = team ? `Planning ${team}` : "Planning";
  return {
    status: "success",
    message: publish
      ? `${what} publié.${emailed ? ` ${pluriel(emailed, "salarié prévenu")} par e-mail.` : missing ? "" : " Aucun e-mail envoyé (salariés sans e-mail ou qui l'ont coupé)."}${missing}`
      : `${what} dépublié : il n'est plus visible des salariés${team ? " de cette équipe" : ""}.${emailed ? ` ${pluriel(emailed, "salarié prévenu")} par e-mail.` : ""}${missing}`,
    fieldErrors: {},
  };
}

export async function saveDayNoteAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    const seen = f.get("noteLue");
    await saveDayNote(
      s.ctx,
      str(f, "establishmentId"),
      str(f, "date"),
      str(f, "text"),
      undefined,
      typeof seen === "string" ? seen : null,
    );
  } catch (e) {
    // La note du collègue arrive sur la page : un deuxième envoi passe, en connaissance de cause.
    revalidatePath("/planning");
    return toError(e);
  }
  revalidatePath("/planning");
  return { status: "success", message: str(f, "text").trim() ? "Note enregistrée." : "Note effacée.", fieldErrors: {} };
}

export async function validateShiftAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    await validateShift(
      s.ctx,
      str(f, "id"),
      {
        noShow: f.get("noShow") === "on",
        actualStart: str(f, "actualStart"),
        actualEnd: str(f, "actualEnd"),
        actualBreakMinutes: str(f, "actualBreakMinutes"),
        meals: str(f, "meals"),
        reason: str(f, "reason") || null,
      },
      undefined,
      str(f, "vu"),
    );
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/planning");
  redirect(back(f, str(f, "date")));
}

export async function unvalidateShiftAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    await unvalidateShift(s.ctx, str(f, "id"), str(f, "reason"), undefined, str(f, "vu"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/planning");
  return { status: "success", message: "Validation annulée.", fieldErrors: {} };
}

export async function validateDayAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    const n = await validateDay(s.ctx, str(f, "establishmentId"), str(f, "date"), {
      mealsPerShift: Number(str(f, "meals") || 0),
    });
    revalidatePath("/planning");
    return {
      status: "success",
      message: `${pluriel(n, "shift validé")} tels que prévus. Les salariés qui ont pointé se valident depuis l'émargement, avec leurs heures pointées.`,
      fieldErrors: {},
    };
  } catch (e) {
    return toError(e);
  }
}

export async function setBudgetAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    await setWeekBudget(
      s.ctx,
      str(f, "establishmentId"),
      str(f, "week"),
      { salesForecastHt: str(f, "salesForecastHt"), hoursBudget: str(f, "hoursBudget") },
      undefined,
      champsInchanges(f),
    );
    revalidatePath("/planning");
    return { status: "success", message: "Budget de la semaine enregistré.", fieldErrors: {} };
  } catch (e) {
    return toError(e);
  }
}

export async function bulkDeleteAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    const r = await deleteShifts(s.ctx, str(f, "establishmentId"), {
      employeeIds: f.getAll("employeeIds").map(String),
      dates: f.getAll("dates").map(String),
      includeUnassigned: f.get("unassigned") === "on",
    });
    revalidatePath("/planning");
    return {
      status: "success",
      message: `${pluriel(r.deleted, "shift supprimé")}${r.deletedValidated ? `, dont ${r.deletedValidated} déjà ${r.deletedValidated > 1 ? "validés" : "validé"}` : ""}.`,
      fieldErrors: {},
    };
  } catch (e) {
    return toError(e);
  }
}

/** `ids` : shifts touchés par ce geste, seuls repris par « Annuler » (absent : inconnu). */
export type DndResult = { ok: boolean; message: string; vu?: string; ids?: string[] };
const dndError = (e: unknown): DndResult => {
  const { message, vu } = toError(e);
  return { ok: false, message: message ?? "Erreur", ...(vu && { vu }) };
};

/** Glisser-déposer d'un shift (déplacer, ou copier avec Alt / Ctrl) : autre salarié, autre jour ou nouveaux horaires. */
export async function moveShiftDnd(input: {
  id: string;
  employeeId?: string | null;
  team?: string | null;
  date?: string;
  startTime?: string;
  endTime?: string;
  copy?: boolean;
  /** Le shift tel que l'écran le montrait (`shiftVu`). */
  vu?: string;
}): Promise<DndResult> {
  const s = await requirePage("team.manage");
  let id: string;
  try {
    const row = await moveShift(
      s.ctx,
      String(input.id),
      {
        employeeId: input.employeeId === undefined ? undefined : input.employeeId ? String(input.employeeId) : null,
        team: input.team ? String(input.team) : null,
        date: input.date ? String(input.date) : undefined,
        startTime: input.startTime ? String(input.startTime) : undefined,
        endTime: input.endTime ? String(input.endTime) : undefined,
        copy: !!input.copy,
      },
      undefined,
      String(input.vu ?? ""),
    );
    id = row.id;
  } catch (e) {
    return dndError(e);
  }
  revalidatePath("/planning");
  const timesOnly =
    !input.copy &&
    input.date === undefined &&
    input.employeeId === undefined &&
    (input.startTime !== undefined || input.endTime !== undefined);
  return {
    ok: true,
    message: input.copy ? "Shift copié." : timesOnly ? "Horaires modifiés." : "Shift déplacé.",
    ids: [id],
  };
}

/** Dépôt d'un shift prédéfini sur une case du planning. */
export async function dropTemplateDnd(input: {
  templateId: string;
  employeeId?: string | null;
  team?: string | null;
  date: string;
}): Promise<DndResult> {
  const s = await requirePage("team.manage");
  let ids: string[];
  try {
    const row = await addShiftFromTemplate(s.ctx, String(input.templateId), {
      employeeId: input.employeeId ? String(input.employeeId) : null,
      team: input.team ? String(input.team) : null,
      date: String(input.date),
    });
    ids = row.ids;
  } catch (e) {
    return dndError(e);
  }
  revalidatePath("/planning");
  return { ok: true, message: "Shift ajouté.", ids };
}

/** Glisser-déposer d'un repos ou d'une absence (bloc de jours) vers un autre jour ou un autre salarié. */
export async function moveAbsenceDnd(input: {
  ids: string[];
  employeeId?: string;
  dayOffset: number;
  copy?: boolean;
}): Promise<DndResult> {
  const s = await requirePage("team.manage");
  let warning = "";
  try {
    const r = await moveAbsences(s.ctx, (Array.isArray(input.ids) ? input.ids : []).map(String), {
      employeeId: input.employeeId ? String(input.employeeId) : undefined,
      dayOffset: Number(input.dayOffset),
      copy: !!input.copy,
    });
    if (!r.moved) return { ok: true, message: "Rien à déplacer.", ids: [] };
    if (r.replaced.length) warning = ` Elle remplace : ${postedAbsencesText(r.replaced)}.`;
  } catch (e) {
    return dndError(e);
  }
  revalidatePath("/planning");
  return { ok: true, message: `${input.copy ? "Absence copiée." : "Absence déplacée."}${warning}`, ids: [] };
}

/* ── Édition rapide sur la grille (petite fenêtre au clic) : pas de changement de page. ── */

export type QuickShift = {
  id?: string;
  establishmentId: string;
  employeeId: string | null;
  team: string | null;
  date: string;
  startTime: string;
  endTime: string;
  breakMinutes: string;
  tag: string;
  note?: string | null;
  color?: string | null;
  meals?: string;
  /** Ce que la fenêtre affichait (`shiftVu`). */
  vu?: string;
};

export async function quickSaveShift(input: QuickShift): Promise<DndResult> {
  const s = await requirePage("team.manage");
  const data = {
    establishmentId: String(input.establishmentId),
    employeeId: input.employeeId ? String(input.employeeId) : null,
    team: input.team ? String(input.team) : null,
    date: String(input.date),
    startTime: String(input.startTime),
    endTime: String(input.endTime),
    breakMinutes: String(input.breakMinutes ?? ""),
    tag: String(input.tag ?? ""),
    // Non transmises (fenêtre du shift sur la grille) : gardées telles quelles à la modification.
    note: input.note === undefined ? (input.id ? undefined : "") : String(input.note ?? ""),
    color: input.color === undefined ? (input.id ? undefined : "") : String(input.color ?? ""),
    ...(input.meals != null ? { meals: String(input.meals) } : {}),
  };
  let id: string;
  try {
    const row = input.id
      ? await updateShift(s.ctx, String(input.id), data, undefined, String(input.vu ?? ""))
      : await createShift(s.ctx, data);
    id = row.id;
  } catch (e) {
    return dndError(e);
  }
  revalidatePath("/planning");
  return { ok: true, message: input.id ? "Shift modifié." : "Shift ajouté.", ids: [id] };
}

/**
 * Volet « Créer un shift » : un ou plusieurs collaborateurs (ou non assigné), répété sur plusieurs jours.
 * Chaque shift passe par les contrôles habituels ; ceux qui échouent sont listés, les autres sont créés.
 */
export async function quickCreateShifts(input: {
  establishmentId: string;
  employeeIds: string[];
  team: string | null;
  dates: string[];
  startTime: string;
  endTime: string;
  /** v0.273 : coupure, second shift du même jour. */ resumeStart?: string;
  resumeEnd?: string;
  breaks: { minutes: string; paid: boolean }[];
  meals: string;
  tag: string;
  color?: string | null;
  note: string;
}): Promise<DndResult> {
  const s = await requirePage("team.manage");
  const ids = (Array.isArray(input.employeeIds) ? input.employeeIds : []).map(String).slice(0, 60);
  const dates = [...new Set((Array.isArray(input.dates) ? input.dates : []).map(String))].slice(0, 31);
  if (!dates.length) return { ok: false, message: "Choisissez au moins un jour." };
  const breaks = (Array.isArray(input.breaks) ? input.breaks : [])
    .slice(0, 6)
    .map((b) => ({ minutes: Number(b.minutes), paid: !!b.paid }));
  if (breaks.some((b) => !Number.isInteger(b.minutes) || b.minutes <= 0 || b.minutes > 240))
    return { ok: false, message: "Durée de pause entre 1 et 240 minutes." };
  // Pause non rémunérée : retirée du temps de travail. Pause rémunérée : comptée comme travaillée, gardée dans la note du shift.
  const unpaid = breaks.filter((b) => !b.paid).reduce((n, b) => n + b.minutes, 0);
  const paid = breaks.filter((b) => b.paid).map((b) => `${b.minutes} min`);
  const note = [String(input.note ?? "").trim(), paid.length ? `Pause rémunérée : ${paid.join(" + ")}` : ""]
    .filter(Boolean)
    .join(" · ");
  const base = {
    establishmentId: String(input.establishmentId),
    startTime: String(input.startTime),
    endTime: String(input.endTime),
    breakMinutes: unpaid,
    tag: String(input.tag ?? ""),
    color: input.color ? String(input.color) : null,
    note,
    meals: String(input.meals ?? ""),
  };
  const rs = String(input.resumeStart ?? ""),
    re = String(input.resumeEnd ?? "");
  if (!!rs !== !!re) return { ok: false, message: "Coupure : indiquez la reprise et la fin." };
  const targets = ids.length
    ? ids.map((id) => ({ employeeId: id, team: null }))
    : [{ employeeId: null, team: input.team ? String(input.team) : null }];
  const made: string[] = [];
  const errors: string[] = [];
  for (const t of targets)
    for (const date of dates) {
      try {
        if (!rs) {
          made.push((await createShift(s.ctx, { ...base, ...t, date })).id);
          continue;
        }
        const both = await createSplitShift(s.ctx, { ...base, ...t, date }, { startTime: rs, endTime: re });
        made.push(...both.map((x) => x.id));
      } catch (e) {
        const m = dndError(e).message;
        if (!errors.includes(m)) errors.push(m);
      }
    }
  const created = made.length;
  if (created) revalidatePath("/planning");
  if (!created) return { ok: false, message: errors[0] ?? "Aucun shift créé." };
  return {
    ok: true,
    message: `${pluriel(created, "shift ajouté")}.${errors.length ? ` Non créés : ${errors.slice(0, 2).join(" · ")}` : ""}`,
    ids: made,
  };
}

/**
 * v0.422 : « Valider le shift » directement depuis la petite fenêtre de la grille (sans passer par « Plus d'options »).
 * Si les horaires ont été changés dans la fenêtre, ils sont d'abord enregistrés, puis le shift est validé tel quel
 * (heures réelles = horaires du shift, repas de la fenêtre) : même validation que « Plus d'options », notée au journal.
 */
export async function quickValidateShift(input: QuickShift & { id: string; changed?: boolean }): Promise<DndResult> {
  const s = await requirePage("team.manage");
  const id = String(input.id);
  try {
    if (input.changed) {
      await updateShift(
        s.ctx,
        id,
        {
          establishmentId: String(input.establishmentId),
          employeeId: input.employeeId ? String(input.employeeId) : null,
          team: input.team ? String(input.team) : null,
          date: String(input.date),
          startTime: String(input.startTime),
          endTime: String(input.endTime),
          breakMinutes: String(input.breakMinutes ?? ""),
          tag: String(input.tag ?? ""),
          ...(input.meals != null ? { meals: String(input.meals) } : {}),
        },
        undefined,
        String(input.vu ?? ""),
      );
    }
    await validateShift(
      s.ctx,
      id,
      {
        actualStart: String(input.startTime),
        actualEnd: String(input.endTime),
        actualBreakMinutes: String(input.breakMinutes ?? "") || "0",
        meals: String(input.meals ?? 0),
      },
      undefined,
      input.changed ? "" : String(input.vu ?? ""),
    );
  } catch (e) {
    return dndError(e);
  }
  revalidatePath("/planning");
  return { ok: true, message: "Shift validé.", ids: [id] };
}

/** v0.633.1 : « Dévalider » depuis la petite fenêtre d'un shift validé (sans motif, noté au journal, mois clos refusé). */
export async function quickUnvalidateShift(id: string, vu = ""): Promise<DndResult> {
  id = asText(id);
  const s = await requirePage("team.manage");
  try {
    await unvalidateShift(s.ctx, String(id), null, undefined, asText(vu));
  } catch (e) {
    return dndError(e);
  }
  revalidatePath("/planning");
  return { ok: true, message: "Validation retirée : les heures pointées sont reprises.", ids: [id] };
}

export async function quickDeleteShift(id: string, vu = ""): Promise<DndResult> {
  id = asText(id);
  const s = await requirePage("team.manage");
  try {
    await deleteShift(s.ctx, String(id), undefined, asText(vu));
  } catch (e) {
    if (!alreadyGone(e)) return dndError(e);
    // Réseau coupé après l'envoi, ou collègue plus rapide : c'est déjà fait.
    revalidatePath("/planning");
    return { ok: true, message: "Ce shift n'était déjà plus au planning.", ids: [] };
  }
  revalidatePath("/planning");
  return { ok: true, message: "Shift supprimé.", ids: [id] };
}

/** Suppression des shifts cochés sur la grille ; les shifts validés (paie) sont conservés. */
export async function quickDeleteShifts(ids: string[], vus: string[] = []): Promise<DndResult> {
  ids = asTexts(ids);
  vus = asTexts(vus);
  const s = await requirePage("team.manage");
  let gone: string[];
  try {
    gone = (await deleteShiftsById(s.ctx, ids, undefined, Object.fromEntries(ids.map((id, i) => [id, vus[i] ?? ""]))))
      .ids;
  } catch (e) {
    if (!alreadyGone(e)) return dndError(e);
    revalidatePath("/planning");
    return { ok: true, message: "Ces shifts n'étaient déjà plus au planning.", ids: [] };
  }
  revalidatePath("/planning");
  return { ok: true, message: `${pluriel(gone.length, "shift supprimé")}.`, ids: gone };
}

export async function quickSetAbsence(input: {
  employeeId: string;
  date: string;
  until?: string | null;
  kind: string;
  part?: string;
  note?: string;
}): Promise<DndResult> {
  const s = await requirePage("team.manage");
  let warning = "";
  try {
    const r = await setAbsence(s.ctx, {
      employeeId: String(input.employeeId),
      date: String(input.date),
      until: input.until ? String(input.until) : null,
      kind: String(input.kind),
      part: input.part ? String(input.part) : "journee",
      note: input.note ? String(input.note) : null,
    });
    warning = [
      r.replaced.length ? `Elle remplace : ${postedAbsencesText(r.replaced)}.` : "",
      leaveHolidayWarning(r.holidays),
    ]
      .filter(Boolean)
      .join(" ");
  } catch (e) {
    return dndError(e);
  }
  revalidatePath("/planning");
  return { ok: true, message: warning ? `Absence posée. ${warning}` : "Absence posée.", ids: [] };
}

export async function quickRemoveAbsences(ids: string[]): Promise<DndResult> {
  ids = asTexts(ids);
  const s = await requirePage("team.manage");
  try {
    for (const id of (Array.isArray(ids) ? ids : []).slice(0, 62)) await removeAbsence(s.ctx, String(id));
  } catch (e) {
    return dndError(e);
  }
  revalidatePath("/planning");
  return { ok: true, message: "Absence retirée.", ids: [] };
}

export async function addFromTemplateAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const date = str(f, "date");
  try {
    await addShiftFromTemplate(s.ctx, str(f, "templateId"), {
      employeeId: str(f, "employeeId") || null,
      team: str(f, "team") || null,
      date,
    });
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/planning");
  redirect(back(f, date));
}

export async function saveTemplateAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const autre = await changedByOther(
    s.ctx,
    { entityType: "shift_template", entityId: str(f, "id"), action: "shift_template.update" },
    f,
  );
  if (autre) return { status: "error", message: autre, fieldErrors: {} };
  try {
    await saveShiftTemplate(s.ctx, str(f, "id") || null, {
      establishmentId: str(f, "establishmentId"),
      name: str(f, "name"),
      team: str(f, "team"),
      startTime: str(f, "startTime"),
      endTime: str(f, "endTime"),
      resumeStart: str(f, "resumeStart"),
      resumeEnd: str(f, "resumeEnd"),
      breakMinutes: str(f, "breakMinutes"),
      tag: str(f, "tag"),
      color: str(f, "color"),
      meals: str(f, "meals"),
    });
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/planning");
  revalidatePath("/planning/modeles");
  return { status: "success", message: "Shift prédéfini enregistré.", fieldErrors: {} };
}

/** Horaires types courants gardés en un clic (audit « nouveau membre autonome », 21/12/2026). */
export async function saveStarterTemplatesAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const codes = new Set(f.getAll("preset").map(String));
  const picked = STARTER_SHIFTS.filter((x) => codes.has(x.code));
  if (!picked.length) return { status: "error", message: "Cochez au moins un horaire.", fieldErrors: {} };
  try {
    for (const x of picked)
      await saveShiftTemplate(s.ctx, null, {
        establishmentId: str(f, "establishmentId"),
        name: x.name,
        team: "",
        startTime: x.startTime,
        endTime: x.endTime,
        resumeStart: x.resumeStart ?? "",
        resumeEnd: x.resumeEnd ?? "",
        breakMinutes: String(x.breakMinutes),
        tag: "",
        color: "",
        meals: String(x.meals),
      });
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/planning");
  revalidatePath("/planning/modeles");
  revalidatePath("/");
  return {
    status: "success",
    message: picked.length > 1 ? `${picked.length} horaires types ajoutés.` : "Horaire type ajouté.",
    fieldErrors: {},
  };
}

/** Ajoute ou retire une absence des favoris du planning (v0.318). */
export async function toggleFavoriteAbsenceAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const on = str(f, "on") === "1";
  try {
    await setPlanningFavoriteAbsence(s.ctx, str(f, "establishmentId"), str(f, "kind"), on);
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/planning");
  revalidatePath("/planning/modeles");
  return { status: "success", message: on ? "Ajoutée aux favoris." : "Retirée des favoris.", fieldErrors: {} };
}

export async function deleteTemplateAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    await deleteShiftTemplate(s.ctx, str(f, "id"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/planning");
  revalidatePath("/planning/modeles");
  return { status: "success", message: "Shift prédéfini supprimé.", fieldErrors: {} };
}

/** Audit RH v0.633 (lot 4) : collègues à qui donner ce shift, du plus simple au plus risqué (lecture seule). */
export async function replacementsDnd(
  shiftId: string,
): Promise<{ ok: true; suggestions: ReplacementSuggestion[] } | { ok: false; message: string }> {
  shiftId = asText(shiftId);
  const s = await requirePage("team.manage");
  try {
    const r = await suggestReplacements(s.ctx, String(shiftId));
    return { ok: true, suggestions: r.suggestions };
  } catch (e) {
    return { ok: false, message: toError(e).message ?? "Erreur" };
  }
}

/**
 * « Annuler » / « Rétablir » de la grille (audit RH du 20/12, lot 2) : remet les shifts touchés par le dernier
 * changement dans leur état d'avant (ou d'après), mêmes gardes qu'une saisie, noté au journal.
 */
export async function undoShiftsDnd(input: {
  establishmentId: string;
  put: unknown[];
  remove: string[];
  expect?: unknown[];
  redo?: boolean;
}): Promise<DndResult & { conflict?: boolean }> {
  const s = await requirePage("team.manage");
  try {
    await restoreShifts(s.ctx, String(input.establishmentId), {
      put: Array.isArray(input.put) ? input.put : [],
      remove: (Array.isArray(input.remove) ? input.remove : []).map(String),
      expect: Array.isArray(input.expect) ? input.expect : null,
    });
  } catch (e) {
    const conflict = e instanceof DomainError && e.code === "conflit";
    if (conflict) revalidatePath("/planning");
    return { ...dndError(e), ...(conflict && { conflict }) };
  }
  revalidatePath("/planning");
  return { ok: true, message: input.redo ? "Changement rétabli." : "Changement annulé." };
}
