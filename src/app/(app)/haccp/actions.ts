"use server";
import { DomainError, FichiersEnTropError } from "@/lib/errors";
import { lirePoints } from "@/lib/haccp/points-controle";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { recalledLotNotice } from "@/lib/services/haccp/haccp-alerts";
import { refuserHomonyme } from "@/lib/services/haccp/haccp-homonymes";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { quietAction } from "@/lib/actions/quiet";
import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { ZodError, z } from "zod";
import { currentSession, refusPrenom, requirePage } from "@/lib/auth/session";
import { requireEstablishment } from "@/lib/services/core/scope";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { findOrCreateSupplierByName } from "@/lib/services/purchasing/purchases-fournisseurs";
import { HaccpError } from "@/lib/haccp/errors";
import { closureTooFar } from "@/lib/haccp/opening";
import { serviceDay, serviceHHMM } from "@/lib/haccp/service-time";
import { messageHeures } from "@/lib/haccp/now";
import { cancelReading, recordTemperatures } from "@/lib/services/haccp/haccp-temperatures";
import { congesOublies } from "@/lib/services/haccp/haccp-conges-oublies";
import {
  cancelReceptionControl,
  createReceptionControl,
  type ReceptionInput,
} from "@/lib/services/haccp/haccp-livraisons";
import {
  addStarterEquipment,
  equipementHomonyme,
  saveEquipment,
  setEquipmentArchived,
  deleteEquipment,
  type EquipmentInput,
  listEquipment,
} from "@/lib/services/haccp/haccp-materiel";
import {
  archiveChecklistTemplate,
  cancelChecklistRun,
  saveChecklistTemplate,
  submitChecklist,
} from "@/lib/services/haccp/haccp-listes-controle";
import {
  archiveCleaning,
  createCleaningPreset,
  saveCleaningTask,
  saveZone,
  deleteCleaning,
  moveCleaning,
} from "@/lib/services/haccp/haccp-nettoyage-plan";
import { cancelCleaningRecord, recordCleaning } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { cancelOilCheck, recordOilCheck } from "@/lib/services/haccp/haccp-huiles";
import {
  UNIDENTIFIED_TRACE_LABEL,
  addTracePhotos,
  cancelTrace,
  completeTrace,
  removeTracePhoto,
  recordTrace,
} from "@/lib/services/haccp/haccp-trace";
import { readTraceLabel, traceItemByBarcode } from "@/lib/services/haccp/haccp-trace-lecture";
import {
  cancelProductTemperature,
  finishProductTemperature,
  startProductTemperature,
} from "@/lib/services/haccp/haccp-trace-temperatures";
import { noterSortie, retirerSortie } from "@/lib/services/haccp/haccp-sorties";
import { productTempKindLabel } from "@/lib/haccp/rules";
import { avisDatePassee } from "@/lib/haccp/date-passee";
import { STARTER_EQUIPMENT } from "@/lib/haccp/starter";
import {
  getHaccpDaySettings,
  markOpenToday,
  saveClosedWeekdays,
  saveClosure,
  removeClosure,
  saveHaccpDaySettings,
  saveWitnessSamples,
} from "@/lib/services/haccp/haccp-now";
import type { FormState } from "@/components/ui/action-form";
import { todayParis } from "@/lib/web/scope";
import { LISTE_MODIFIEE } from "@/lib/haccp/checklist-draft";
import type { OfflineAction } from "@/lib/haccp/offline-actions";
import { photoTakenAt } from "@/lib/haccp/burst-photos";
import { correctedDeviceTime } from "@/lib/haccp/offline-time";
import { offlineSignerContext } from "@/lib/services/account/tablets";
import { addCoolingPoint, finishCooling } from "@/lib/services/haccp/haccp-cooling";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { photoLisible } from "@/lib/services/haccp/photo-proof";
import { siPersonne } from "@/lib/notify/prevenu";
import { phraseReleves } from "@/lib/haccp/ton-reponse";
import { pluriel } from "@/lib/format/pluriel";
import { asForm, asOptionalText, asText } from "@/lib/web/action-args";
import { str } from "@/app/(app)/haccp/champ";

function toError(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof DomainError) return { status: "error", message: e.message };
  console.error("[haccp]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}

/** Panne ou serveur plein : l'appareil garde la saisie et la renvoie. Un refus, lui, ne passera jamais. */
const aRenvoyer = (e: unknown, f: FormState) =>
  e instanceof FichiersEnTropError ||
  f.message === "Erreur technique : rien n'a été enregistré. Réessayez dans un instant.";

/**
 * Tournée envoyée en direct, avec les identifiants créés sur l'appareil : si la réponse se perd (réseau coupé), l'appareil
 * garde la tournée et la renvoie ; le serveur ne la compte jamais deux fois. `retry` : panne technique, l'appareil la garde.
 */
export async function submitRoundAction(
  batch: OfflineBatch,
): Promise<{ ok: boolean; retry: boolean; message: string }> {
  const refus = await refusPrenom("haccp.record");
  if (refus) return { ok: false, retry: false, message: refus };
  const s = await requirePage("haccp.record");
  try {
    const r = await recordTemperatures(s.ctx, {
      establishmentId: String(batch?.establishmentId ?? ""),
      entries: Array.isArray(batch?.entries) ? batch.entries : [],
    });
    revalidatePath("/haccp", "layout");
    const note = siPersonne(r.told, hasPermission(s.ctx, "haccp.manage"));
    return {
      ok: true,
      retry: false,
      message: `${phraseReleves(r.count, r.nonConform, "told" in r && !!r.told, !!r.duplicates)}${note}${"refused" in r && r.refused ? ` ${r.refused.map((x) => x.reason).join(", ")} : non enregistré.` : ""}`,
    };
  } catch (e) {
    const f = toError(e);
    // Plage changée ou équipement retiré pendant la tournée : sans page à jour, l'action demandée n'avait pas de champ (C01-371).
    revalidatePath("/haccp", "layout");
    return {
      ok: false,
      retry: aRenvoyer(e, f),
      message: f.message ?? "Envoi impossible.",
    };
  }
}

/**
 * Saisie gardée sur l'appareil par un autre compte (autre restaurant, ou droit d'enregistrer que ce compte n'a pas) : elle
 * reste sur l'appareil jusqu'à la connexion d'un compte qui peut l'envoyer. Avant, elle était marquée « refusée », et un
 * compte en lecture seule était renvoyé vers « Accès refusé » à chaque page HACCP (audit du 23/12, tour 22).
 */
async function keptByAnother(establishmentId: string): Promise<boolean> {
  const s = await currentSession();
  if (!s?.ctx) return false;
  if (!hasPermission(s.ctx, "haccp.record")) return true;
  // Identifiant abîmé : refusé par le service, jamais gardé sans fin.
  if (!z.string().uuid().safeParse(establishmentId).success) return false;
  try {
    await requireEstablishment(s.ctx, establishmentId);
    return false;
  } catch (e) {
    if (e instanceof PermissionDeniedError) return true;
    throw e;
  }
}
type OfflineReply = {
  ok: boolean;
  retry: boolean;
  other?: boolean;
  message: string;
  /** Relevés de la tournée que le serveur n'a pas pu prendre : ils restent sur l'appareil, avec leur motif. */
  refused?: { clientRef: string; reason: string }[];
  /** Mesures hors plage : l'écart s'ouvre à l'envoi, longtemps après le geste, il faut donc le dire. */
  nonConform?: number;
};
const FOR_ANOTHER: OfflineReply = { ok: false, retry: false, other: true, message: "Saisie d'un autre compte." };

/** Envoi d'une tournée saisie hors ligne et gardée sur l'appareil (v0.172). `retry` : l'appareil la garde et réessaiera. */
export type OfflineBatch = {
  establishmentId: string;
  readAt: string;
  entries: { equipmentId: string; temperature: string; correctiveAction: string; comment: string; clientRef: string }[];
  /** Personne choisie sur la tablette au moment de la saisie, et heure de l'appareil à l'envoi (tour 12). */
  person?: string | null;
  sentAt?: string;
};
export async function syncOfflineReadingsAction(batch: OfflineBatch): Promise<OfflineReply> {
  if (await keptByAnother(String(batch?.establishmentId ?? ""))) return FOR_ANOTHER;
  const s = await requirePage("haccp.record", { horsLigne: true });
  try {
    const ctx = await offlineSignerContext(s.tablet, s.ctx, batch?.person);
    const r = await recordTemperatures(ctx, {
      establishmentId: String(batch?.establishmentId ?? ""),
      entries: Array.isArray(batch?.entries) ? batch.entries : [],
      offline: { readAt: correctedDeviceTime(String(batch?.readAt ?? ""), batch?.sentAt, new Date()) },
    });
    revalidatePath("/haccp", "layout");
    return {
      ok: true,
      retry: false,
      message: r.count
        ? `${pluriel(r.count, "relevé saisi")} hors ligne ${Number(r.count) > 1 ? "envoyés" : "envoyé"}.`
        : "Relevés hors ligne déjà reçus.",
      refused: "refused" in r ? r.refused : undefined,
      nonConform: r.nonConform + (r.knownBad ?? 0),
    };
  } catch (e) {
    const f = toError(e);
    return {
      ok: false,
      retry: aRenvoyer(e, f),
      message: f.message ?? "Envoi impossible.",
    };
  }
}

/**
 * Photos jointes à une saisie gardée sans réseau (tour 251), par poste ou par point. Une photo illisible est laissée de côté :
 * le contrôle, déjà fait, n'est pas refusé pour elle.
 */
async function photosJointes(f: unknown): Promise<Record<string, Uint8Array>> {
  const photos: Record<string, Uint8Array> = {};
  if (!(f instanceof FormData)) return photos;
  for (const [champ, v] of f.entries()) {
    if (!champ.startsWith("p:") || typeof v === "string" || !v.size) continue;
    const octets = await octetsRecus(v);
    if (photoLisible(octets)) photos[champ.slice(2)] = octets;
  }
  return photos;
}

/** Enregistre une saisie gardée hors connexion : conforme ou non ; `null` : elle est illisible. */
async function enregistrerHorsLigne(
  ctx: Awaited<ReturnType<typeof offlineSignerContext>>,
  item: OfflineAction,
  offline: { at: string; clientRef: string },
  photos: Record<string, Uint8Array>,
): Promise<boolean | null> {
  const p = item?.payload;
  let conform = true;
  if (p?.kind === "nettoyage") {
    await recordCleaning(
      ctx,
      {
        establishmentId: String(item.establishmentId ?? ""),
        taskIds: Array.isArray(p.taskIds) ? p.taskIds.map(String) : [],
        comment: String(p.comment ?? ""),
        offline,
      },
      undefined,
      photos,
    );
  } else if (p?.kind === "liste") {
    await submitChecklist(
      ctx,
      {
        templateId: String(p.templateId ?? ""),
        answers: Array.isArray(p.answers) ? p.answers : [],
        labels: Array.isArray(p.labels) ? p.labels.map(String) : undefined,
        comment: String(p.comment ?? ""),
        offline,
      },
      undefined,
      photos,
    );
  } else if (p?.kind === "refroidissement") {
    const input = {
      id: String(p.coolingId ?? ""),
      temperature: String(p.temperature ?? ""),
      offline,
    };
    if (p.finish) {
      // Une fin déjà reçue (renvoi après une coupure) est reconnue par le service ; une autre mesure est dite, jamais tue.
      const fin = await finishCooling(ctx, {
        ...input,
        correctiveAction: String(p.correctiveAction ?? ""),
        comment: String(p.note ?? ""),
      });
      conform = fin.conform !== false;
    } else await addCoolingPoint(ctx, { ...input, note: String(p.note ?? "") });
  } else if (p?.kind === "huile") {
    const huile = await recordOilCheck(ctx, {
      establishmentId: String(item.establishmentId ?? ""),
      equipmentId: String(p.equipmentId ?? ""),
      kind: String(p.checkKind ?? "") as "controle",
      temperature: String(p.temperature ?? ""),
      polarPct: String(p.polarPct ?? ""),
      correctiveAction: String(p.correctiveAction ?? ""),
      comment: String(p.comment ?? ""),
      offline,
    });
    conform = huile.conform !== false;
  } else return null;
  return conform;
}

/**
 * H-12 : nettoyage ou liste de contrôle validés sans réseau, envoyés au retour du réseau avec leur heure réelle et leur
 * identifiant d'appareil (un renvoi ne compte jamais deux fois). retry = réessayer plus tard (serveur injoignable).
 */
export async function syncOfflineHaccpAction(
  item: OfflineAction,
  sentAt?: string,
  photos?: FormData,
): Promise<OfflineReply> {
  sentAt = asOptionalText(sentAt);
  if (await keptByAnother(String(item?.establishmentId ?? ""))) return FOR_ANOTHER;
  const s = await requirePage("haccp.record", { horsLigne: true });
  try {
    const ctx = await offlineSignerContext(s.tablet, s.ctx, item?.person);
    const offline = {
      at: correctedDeviceTime(String(item?.at ?? ""), sentAt, new Date()),
      clientRef: String(item?.id ?? ""),
    };
    const conform = await enregistrerHorsLigne(ctx, item, offline, await photosJointes(photos));
    if (conform === null)
      return {
        ok: false,
        retry: false,
        message: "Une saisie gardée hors connexion n'a pas pu être lue : refaites-la.",
      };
    revalidatePath("/haccp", "layout");
    return { ok: true, retry: false, message: "Envoyé.", nonConform: conform ? 0 : 1 };
  } catch (e) {
    const f = toError(e);
    return {
      ok: false,
      retry: aRenvoyer(e, f),
      message: f.message ?? "Envoi impossible.",
    };
  }
}

export async function cancelReadingAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  try {
    await cancelReading(s.ctx, str(f, "id"), str(f, "reason"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: "Relevé annulé (il reste visible avec le motif)." };
}

export async function saveEquipmentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    const id = str(f, "id") || null;
    const autre = await changedByOther(
      s.ctx,
      { entityType: "equipment", entityId: id ?? "", action: ["equipment.update", "equipment.details"] },
      f,
    );
    if (autre) return { status: "error", message: autre };
    const input: EquipmentInput = {
      establishmentId: str(f, "establishmentId"),
      name: str(f, "name"),
      kind: str(f, "kind") as EquipmentInput["kind"],
      location: str(f, "location"),
      tempTracked: f.get("tempTracked") === "on",
      tempMin: str(f, "tempMin"),
      tempMax: str(f, "tempMax"),
      readingsPerDay: str(f, "readingsPerDay") || "2",
      foodCategory: (str(f, "foodCategory") || null) as EquipmentInput["foodCategory"],
      thresholdReason: str(f, "thresholdReason"),
    };
    try {
      const homonyme = id ? null : await equipementHomonyme(s.ctx, input);
      if (homonyme)
        return {
          status: "error",
          message: `« ${homonyme} » existe déjà : donnez un autre nom, par exemple « ${homonyme} 2 », ou précisez l'emplacement.`,
        };
      await saveEquipment(s.ctx, id, input);
    } catch (e) {
      return toError(e);
    }
    revalidatePath("/haccp", "layout");
    if (id) redirect(`/haccp/equipements?e=${input.establishmentId}&fait=1`, RedirectType.replace);
    return { status: "success", message: `« ${input.name.trim()} » ajouté.` };
  });
}

/**
 * Équipements courants en un clic (audit « nouveau membre autonome », 21/12/2026) : chaque case cochée devient un équipement
 * suivi en température, avec la plage de repère de son type. Même service que le formulaire (droits, établissement, journal).
 */
export async function addStarterEquipmentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    const establishmentId = str(f, "establishmentId");
    const codes = new Set(f.getAll("preset").map(String));
    const picked = STARTER_EQUIPMENT.filter((x) => codes.has(x.code));
    if (!picked.length) return { status: "error", message: "Cochez au moins un équipement." };
    try {
      await addStarterEquipment(s.ctx, establishmentId, picked);
    } catch (e) {
      return toError(e);
    }
    revalidatePath("/haccp", "layout");
    revalidatePath("/");
    return {
      status: "success",
      message: picked.length > 1 ? `${picked.length} équipements ajoutés.` : `« ${picked[0]!.name} » ajouté.`,
    };
  });
}

export async function archiveEquipmentAction(f: FormData): Promise<void> {
  f = asForm(f);
  return quietAction("archiveEquipmentAction", async () => {
    const s = await requirePage("haccp.manage");
    await setEquipmentArchived(s.ctx, str(f, "id"), f.get("archived") === "1");
    revalidatePath("/haccp", "layout");
  });
}

export async function deleteEquipmentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  let r: "deleted" | "archived";
  try {
    r = await deleteEquipment(s.ctx, str(f, "id"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  return {
    status: "success",
    message: r === "deleted" ? "Équipement supprimé." : "Équipement retiré ; ses relevés restent dans les registres.",
  };
}

export async function createReceptionAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("haccp.record");
  let payload: ReceptionInput;
  try {
    payload = JSON.parse(str(f, "payload")) as ReceptionInput;
  } catch {
    return { status: "error", message: "Formulaire illisible : rouvrez la page." };
  }
  let id: string;
  const file = f.get("photo");
  const photo = file instanceof File && file.size > 0 ? await octetsRecus(file) : null;
  try {
    // « Ajouter un fournisseur » depuis la réception (v0.350) : avec le droit Achats, la fiche fournisseur est créée (ou retrouvée
    // par son nom) ; sans ce droit, le nom saisi est gardé sur le contrôle et proposé aux réceptions suivantes.
    const name = (payload.supplierName ?? "").trim();
    if (!payload.supplierId && name.length >= 2 && hasPermission(s.ctx, "purchases.manage"))
      payload = { ...payload, supplierId: (await findOrCreateSupplierByName(s.ctx, name)).id, supplierName: null };
    const input = payload;
    id = await uneSeuleFois(
      f,
      s.ctx.userId,
      async () => (await createReceptionControl(s.ctx, input, new Date(), undefined, photo)).id,
    );
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  redirect(`/haccp/receptions/${id}?ok=1`, RedirectType.replace);
}

export async function cancelReceptionAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  try {
    await cancelReceptionControl(s.ctx, str(f, "id"), str(f, "reason"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: "Contrôle annulé (il reste visible avec le motif)." };
}

/* ──────────────── Étape 2 : nettoyage, listes de contrôle, huiles ──────────────── */

/** Comme `run`, mais un renvoi après une coupure (même clé d'envoi) rend le premier résultat sans refaire l'écriture. */
async function runUneFois(
  f: FormData,
  perm: "haccp.record" | "haccp.manage",
  fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>,
): Promise<FormState> {
  const refus = await refusPrenom(perm);
  if (refus) return { status: "error", message: refus };
  const s = await requirePage(perm);
  return uneSeuleFois(f, s.ctx.userId, () => run(perm, fn));
}

async function run(
  perm: "haccp.record" | "haccp.manage",
  fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>,
): Promise<FormState> {
  // C01-093 : le prénom de la tablette a expiré. Une réponse au lieu d'une redirection : la page garde ses photos.
  const refus = await refusPrenom(perm);
  if (refus) return { status: "error", message: refus };
  const s = await requirePage(perm);
  let message: string;
  try {
    message = await fn(s.ctx);
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  return { status: "success", message };
}

export async function recordCleaningAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const r = await run("haccp.record", async (ctx) => {
    const taskIds = f.getAll("taskId").map(String);
    const photos: Record<string, Uint8Array> = {};
    for (const id of taskIds) {
      const file = f.get(`p:${id}`);
      if (file instanceof File && file.size > 0) photos[id] = await octetsRecus(file);
    }
    let retires: string[] = [],
      dejaFaits: string[] = [];
    const n = await recordCleaning(
      ctx,
      {
        establishmentId: str(f, "establishmentId"),
        taskIds,
        comment: str(f, "comment"),
        clientRef: str(f, "clientRef"),
        auRetrait: (noms) => {
          retires = noms;
        },
        dejaFaits: (noms) => {
          dejaFaits = noms;
        },
      },
      undefined,
      photos,
    );
    const ecartes = retires.length ? ` Plus au plan, non enregistré : ${retires.join(", ")}.` : "";
    // Un collègue l'avait validé entre-temps : « 2 postes enregistrés » pour 3 cochés ne disait pas lequel manquait (C01-373).
    const faits = dejaFaits.length ? ` Déjà validé aujourd'hui, non compté deux fois : ${dejaFaits.join(", ")}.` : "";
    return `${pluriel(n, "poste nettoyé enregistré")}.${ecartes}${faits}`;
  });
  // La tablette n'a pas de bouton pour recharger : la liste reprend les postes et leurs validations du moment (C01-374).
  if (r.status === "error") revalidatePath("/haccp/nettoyage", "layout");
  return r;
}
export async function cancelCleaningAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.manage", async (ctx) => {
    await cancelCleaningRecord(ctx, str(f, "id"), str(f, "reason"));
    return "Acte de nettoyage annulé (il reste visible avec le motif).";
  });
}
export async function saveZoneAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return runUneFois(f, "haccp.manage", async (ctx) => {
    if (!str(f, "id"))
      await refuserHomonyme(ctx, { quoi: "zone", establishmentId: str(f, "establishmentId"), name: str(f, "name") });
    const z = await saveZone(ctx, str(f, "id") || null, {
      establishmentId: str(f, "establishmentId"),
      name: str(f, "name"),
    });
    return `Zone « ${z.name} » enregistrée.`;
  });
}
export async function saveCleaningTaskAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return runUneFois(f, "haccp.manage", async (ctx) => {
    if (!str(f, "id") && str(f, "zoneId"))
      await refuserHomonyme(ctx, {
        quoi: "poste",
        zoneId: str(f, "zoneId"),
        frequency: str(f, "frequency"),
        name: str(f, "name"),
      });
    const t = await saveCleaningTask(ctx, str(f, "id") || null, {
      zoneId: str(f, "zoneId"),
      name: str(f, "name"),
      frequency: str(f, "frequency") as "jour",
      method: str(f, "method"),
      dueBy: str(f, "dueBy"),
    });
    return `Poste « ${t.name} » enregistré.`;
  });
}
export async function archiveCleaningAction(f: FormData): Promise<void> {
  f = asForm(f);
  return quietAction("archiveCleaningAction", async () => {
    const s = await requirePage("haccp.manage");
    await archiveCleaning(s.ctx, str(f, "kind") === "zone" ? "zone" : "task", str(f, "id"), f.get("archived") === "1");
    revalidatePath("/haccp", "layout");
  });
}
/** Modifier un poste ou renommer une zone depuis « Modifier le plan », puis revenir au plan. */
export async function editCleaningAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  const zone = str(f, "kind") === "zone";
  const id = str(f, "id");
  const autre = zone
    ? await changedByOther(s.ctx, { entityType: "cleaning_zone", entityId: id, action: "cleaning_zone.update" }, f)
    : await changedByOther(s.ctx, { entityType: "cleaning_task", entityId: id, action: "cleaning_task.update" }, f);
  if (autre) return { status: "error", message: autre };
  const est = str(f, "establishmentId");
  try {
    if (zone) await saveZone(s.ctx, str(f, "id"), { establishmentId: est, name: str(f, "name") });
    else
      await saveCleaningTask(s.ctx, str(f, "id"), {
        zoneId: str(f, "zoneId"),
        name: str(f, "name"),
        frequency: str(f, "frequency") as "jour",
        method: str(f, "method"),
        dueBy: str(f, "dueBy"),
      });
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  redirect(`/haccp/nettoyage/plan?e=${est}&fait=1`, RedirectType.replace);
}
export async function deleteCleaningAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.manage", async (ctx) => {
    const kind = str(f, "kind") === "zone" ? "zone" : "task";
    const r = await deleteCleaning(ctx, kind, str(f, "id"));
    return r === "deleted"
      ? kind === "zone"
        ? "Zone supprimée."
        : "Poste supprimé."
      : "Retiré du plan ; les passages restent au registre.";
  });
}
export async function moveCleaningAction(f: FormData): Promise<void> {
  f = asForm(f);
  return quietAction("moveCleaningAction", async () => {
    const s = await requirePage("haccp.manage");
    await moveCleaning(
      s.ctx,
      str(f, "kind") === "zone" ? "zone" : "task",
      str(f, "id"),
      str(f, "dir") === "up" ? "up" : "down",
    );
    revalidatePath("/haccp", "layout");
  });
}
export async function cleaningPresetAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.manage", async (ctx) => {
    await createCleaningPreset(ctx, str(f, "establishmentId"));
    return "Plan de nettoyage type créé : adaptez les zones, postes et produits.";
  });
}

export async function submitChecklistAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("haccp.record");
  const n = Number(str(f, "count"));
  const answers = Array.from({ length: Number.isFinite(n) ? Math.min(n, 100) : 0 }, (_, i) => ({
    answer: str(f, `r:${i}`) as "oui",
    comment: str(f, `c:${i}`),
  }));
  if (answers.some((a) => !a.answer))
    return { status: "error", message: "Répondez à chaque point (Oui, Non ou Non évalué)." };
  let id: string;
  try {
    const photos: Record<number, Uint8Array> = {};
    for (let i = 0; i < answers.length; i++) {
      const file = f.get(`p:${i}`);
      if (file instanceof File && file.size > 0) photos[i] = await octetsRecus(file);
    }
    id = (
      await submitChecklist(
        s.ctx,
        {
          templateId: str(f, "templateId"),
          answers,
          labels: f.has("label") ? f.getAll("label").map(String) : undefined,
          comment: str(f, "comment"),
          clientRef: str(f, "clientRef"),
        },
        undefined,
        photos,
      )
    ).id;
  } catch (e) {
    const refus = toError(e);
    // La page revient avec les points actuels, et le brouillon y remet les réponses (tour 24).
    if (refus.message === LISTE_MODIFIEE) revalidatePath("/haccp/checklists", "layout");
    return refus;
  }
  revalidatePath("/haccp", "layout");
  revalidatePath("/service", "layout");
  redirect(`/haccp/checklists/resultats/${id}?ok=1`, RedirectType.replace);
}
export async function cancelChecklistAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.manage", async (ctx) => {
    await cancelChecklistRun(ctx, str(f, "id"), str(f, "reason"));
    return "Liste de contrôle annulée (elle reste visible avec le motif).";
  });
}
export async function saveChecklistTemplateAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  // Coupure après l'enregistrement : le second envoi rend la première réponse, pas « existe déjà » (C01-612).
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<FormState> => {
    const autre = await changedByOther(
      s.ctx,
      { entityType: "checklist_template", entityId: str(f, "id"), action: "checklist_template.update" },
      f,
    );
    if (autre) return { status: "error", message: autre };
    const id = str(f, "id") || null;
    const est = str(f, "establishmentId");
    // Un point qui se termine par « [photo] » exige une photo de preuve (v0.127).
    const points = lirePoints(str(f, "items"));
    const photoItems = points.flatMap((p, i) => (p.photo ? [i] : []));
    const items = points.map((p) => p.label);
    try {
      if (!id) await refuserHomonyme(s.ctx, { quoi: "liste", establishmentId: est, name: str(f, "name") });
      await saveChecklistTemplate(s.ctx, id, {
        establishmentId: est,
        name: str(f, "name"),
        items,
        dueBy: str(f, "dueBy"),
        photoItems,
      });
    } catch (e) {
      return toError(e);
    }
    revalidatePath("/haccp", "layout");
    redirect(`/haccp/checklists?e=${est}&fait=1`, RedirectType.replace);
  });
}
export async function archiveChecklistTemplateAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const archived = f.get("archived") === "1";
  return run("haccp.manage", async (ctx) => {
    await archiveChecklistTemplate(ctx, str(f, "id"), archived);
    return archived
      ? "Liste archivée : elle n'est plus demandée. « Réactiver » la remet en service."
      : "Liste réactivée : elle est de nouveau demandée.";
  });
}

export async function recordOilAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.record", async (ctx) => {
    const r = await recordOilCheck(ctx, {
      establishmentId: str(f, "establishmentId"),
      equipmentId: str(f, "equipmentId"),
      kind: str(f, "kind") as "controle",
      temperature: str(f, "temperature"),
      polarPct: str(f, "polarPct"),
      correctiveAction: str(f, "correctiveAction"),
      comment: str(f, "comment"),
      clientRef: str(f, "clientRef"),
    });
    return r.conform ? "Enregistré : conforme." : "Enregistré : non conforme, avec l'action corrective.";
  });
}
export async function cancelOilAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.manage", async (ctx) => {
    await cancelOilCheck(ctx, str(f, "id"), str(f, "reason"));
    return "Contrôle d'huile annulé (il reste visible avec le motif).";
  });
}

/* ── Traçabilité et températures produit ── */

export async function recordTraceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return runUneFois(f, "haccp.record", async (ctx) => {
    const photo = await photosOf(f);
    await recordTrace(
      ctx,
      {
        establishmentId: str(f, "establishmentId"),
        productLabel: str(f, "productLabel"),
        brand: str(f, "brand"),
        supplierName: str(f, "supplierName"),
        weight: str(f, "weight"),
        dlc: str(f, "dlc"),
        usage: str(f, "usage") as "reception",
        lotNumber: str(f, "lotNumber"),
        allergens: f.getAll("allergen").map(String) as never[],
        productionName: str(f, "productionName"),
        comment: str(f, "comment"),
      },
      photo,
    );
    const rappel = await recalledLotNotice(ctx, str(f, "lotNumber"));
    const passee = avisDatePassee(str(f, "dlc"), todayParis());
    if (rappel || passee) return ["Étiquette enregistrée.", rappel, passee].filter(Boolean).join(" ");
    return photo.length > 1
      ? `Étiquette enregistrée avec ${photo.length} photos.`
      : photo.length
        ? "Étiquette enregistrée avec sa photo."
        : "Étiquette enregistrée (sans photo).";
  });
}
/** H-11 : lot et DLC lus sur les photos de l'étiquette, pour pré-remplir le formulaire (rien n'est enregistré). */
export async function readTraceLabelAction(
  f: FormData,
): Promise<{ lot: string | null; dlc: string | null; dateKind: "dlc" | "ddm" | null }> {
  f = asForm(f);
  // Prénom expiré : la lecture est abandonnée, les photos déjà prises restent à l'écran.
  if (await refusPrenom("haccp.record")) return { lot: null, dlc: null, dateKind: null };
  const s = await requirePage("haccp.record");
  try {
    return await readTraceLabel(
      s.ctx,
      { photos: await photosOf(f), photoIds: f.getAll("photoId").map(String) },
      todayParis(),
    );
  } catch (e) {
    if (!(e instanceof HaccpError || e instanceof PermissionDeniedError))
      console.error("[haccp] lecture d'étiquette", e);
    return { lot: null, dlc: null, dateKind: null };
  }
}
/** H-16 : produit retrouvé par son code-barres (traçabilité). */
export async function traceItemByBarcodeAction(code: string): Promise<{ name: string | null; message: string }> {
  code = asText(code);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { name: null, message: refus };
  const s = await requirePage("haccp.record");
  const r = await traceItemByBarcode(s.ctx, String(code ?? ""));
  if (r.error) return { name: null, message: r.error };
  return r.name
    ? { name: r.name, message: `${r.name} : vérifiez et complétez.` }
    : {
        name: null,
        message: `Code ${r.code} inconnu : écrivez le nom du produit (ajoutez le code sur la fiche du produit pour la prochaine fois).`,
      };
}
/** Toutes les photos envoyées sous le nom « photo » (v0.249 : plusieurs par étiquette). */
async function photosOf(f: FormData) {
  const files = f.getAll("photo").filter((x): x is File => x instanceof File && x.size > 0);
  return Promise.all(files.map(async (x) => await octetsRecus(x)));
}
/** Ajouter des photos à une étiquette déjà enregistrée (v0.249). */
export async function addTracePhotosAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.record", async (ctx) => {
    return uneSeuleFois(f, ctx.userId, async () => {
      const rows = await addTracePhotos(ctx, str(f, "id"), await photosOf(f));
      revalidatePath("/haccp/tracabilite");
      return rows.length > 1 ? `${rows.length} photos ajoutées.` : "Photo ajoutée.";
    });
  });
}
/** Retirer une photo (masquée, gardée en base). */
export async function removeTracePhotoAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.record", async (ctx) => {
    await removeTracePhoto(ctx, str(f, "photoId"));
    revalidatePath("/haccp/tracabilite");
    return "Photo retirée.";
  });
}
/** Rafale (v0.159) : une photo d'étiquette enregistrée tout de suite, sans choisir le produit ; à compléter plus tard si besoin. */
export async function recordTraceQuickAction(f: FormData): Promise<FormState> {
  f = asForm(f);
  return runUneFois(f, "haccp.record", async (ctx) => {
    const file = f.get("photo");
    if (!(file instanceof File) || !file.size) throw new HaccpError("Photo manquante.");
    await recordTrace(
      ctx,
      {
        establishmentId: str(f, "establishmentId"),
        productLabel: UNIDENTIFIED_TRACE_LABEL,
        usage: str(f, "usage") as "reception",
      },
      await octetsRecus(file),
      undefined,
      photoTakenAt(f.get("age"), new Date()),
    );
    return "Étiquette enregistrée.";
  });
}
/** Compléter une étiquette prise en rafale : nouvel enregistrement détaillé avec la même photo, la rafale est annulée « Complétée ». */
export async function completeTraceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return runUneFois(f, "haccp.record", async (ctx) => {
    await completeTrace(ctx, str(f, "completeId"), {
      productLabel: str(f, "productLabel"),
      brand: str(f, "brand"),
      supplierName: str(f, "supplierName"),
      weight: str(f, "weight"),
      dlc: str(f, "dlc"),
      usage: str(f, "usage") as "reception",
      lotNumber: str(f, "lotNumber"),
      allergens: f.getAll("allergen").map(String) as never[],
      productionName: str(f, "productionName"),
      comment: str(f, "comment"),
    });
    const rappel = await recalledLotNotice(ctx, str(f, "lotNumber"));
    return ["Étiquette complétée.", rappel, avisDatePassee(str(f, "dlc"), todayParis())].filter(Boolean).join(" ");
  });
}
export async function cancelTraceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.manage", async (ctx) => {
    await cancelTrace(ctx, str(f, "id"), str(f, "reason"));
    return "Enregistrement annulé (il reste visible avec le motif).";
  });
}
/** « Fini » ou « Jeté » (tour 167) : l'étiquette reste au registre, le produit quitte la liste à vérifier. */
export async function noterSortieAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.record", async (ctx) => {
    const kind = str(f, "kind");
    const r = await noterSortie(ctx, str(f, "ids").split(","), kind);
    if (!r.faites) return `${r.nom} : déjà noté par un collègue.`;
    const n = r.faites > 1 ? ` (${pluriel(r.faites, "étiquette")})` : "";
    return `${r.nom} : ${kind === "jete" ? "jeté" : "fini"}${n}. Une erreur ? Remettez-le depuis la traçabilité.`;
  });
}
export async function retirerSortieAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.record", async (ctx) => `${await retirerSortie(ctx, str(f, "id"))} : remis dans la liste.`);
}
export async function startProductTempAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return runUneFois(f, "haccp.record", async (ctx) => {
    const r = await startProductTemperature(ctx, {
      establishmentId: str(f, "establishmentId"),
      kind: str(f, "kind") as "refroidissement",
      productLabel: str(f, "productLabel"),
      temperature: str(f, "temperature"),
      correctiveAction: str(f, "correctiveAction"),
      comment: str(f, "comment"),
    });
    if (r.status === "en_cours")
      return `${productTempKindLabel(r.kind)} : c'est parti, prenez la température de fin dans « En cours ».`;
    return r.conform ? "Enregistré : conforme." : "Enregistré : non conforme, avec l'action corrective.";
  });
}
export async function finishProductTempAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const id = str(f, "id"),
    e = str(f, "e");
  const r = await runUneFois(f, "haccp.record", async (ctx) => {
    await finishProductTemperature(
      ctx,
      {
        id,
        temperature: str(f, "temperature"),
        correctiveAction: str(f, "correctiveAction"),
        comment: str(f, "comment"),
      },
      // C01-322 : envoi coupé puis repris, la mesure garde l'heure où elle a été prise.
      photoTakenAt(f.get("age"), new Date()),
    );
    return "ok";
  });
  if (r.status !== "success") return r;
  // Le contrôle quitte la liste « En cours » : le résultat s'affiche en haut de la page.
  redirect(
    `/haccp/temperatures-produit?${new URLSearchParams({ ...(e ? { e } : {}), fin: id })}`,
    RedirectType.replace,
  );
}
export async function cancelProductTempAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.manage", async (ctx) => {
    await cancelProductTemperature(ctx, str(f, "id"), str(f, "reason"));
    return "Contrôle annulé (il reste visible avec le motif).";
  });
}

/** Heures des tournées de relevés et rappel des tâches en retard (v0.383, « À faire maintenant »). */
export async function saveHaccpDaySettingsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.manage", async (ctx) => {
    const autre = await changedByOther(
      ctx,
      { entityType: "haccp_day_settings", entityId: str(f, "establishmentId"), action: "haccp_day_settings.save" },
      f,
    );
    if (autre) throw new HaccpError(autre);
    const alert = str(f, "alertAfterMinutes");
    const establishmentId = str(f, "establishmentId");
    const readingTimes = f.getAll("readingTime").map(String);
    const { readingTimes: avant } = await getHaccpDaySettings(ctx, establishmentId);
    await saveHaccpDaySettings(ctx, {
      establishmentId,
      readingTimes,
      alertAfterMinutes: alert === "off" ? null : Number(alert),
      ...(f.has("defaultDueBy") ? { defaultDueBy: str(f, "defaultDueBy") } : {}),
    });
    const suivis = (await listEquipment(ctx, [establishmentId])).filter((e) => e.tempTracked && !e.archivedAt);
    return messageHeures(
      readingTimes,
      suivis.map((e) => e.readingsPerDay),
      { avant, nowHHMM: serviceHHMM(new Date()) },
    );
  });
}

/** Plats témoins (H-17) : option cachée par défaut. */
export async function saveWitnessSamplesAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.manage", async (ctx) => {
    const on = f.get("witnessSamples") === "on";
    await saveWitnessSamples(ctx, str(f, "establishmentId"), on);
    return on ? "Plats témoins proposés dans Étiquettes." : "Plats témoins cachés.";
  });
}

/** Jours de fermeture habituels (H-06) : « planning » rend la décision au planning. */
export async function saveClosedWeekdaysAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.manage", async (ctx) => {
    const autre = await changedByOther(
      ctx,
      {
        entityType: "haccp_day_settings",
        entityId: str(f, "establishmentId"),
        action: "haccp_day_settings.closed_days",
        label: "les jours d'ouverture",
      },
      f,
    );
    if (autre) throw new HaccpError(autre);
    const planning = str(f, "mode") !== "fixe";
    await saveClosedWeekdays(ctx, str(f, "establishmentId"), planning ? null : f.getAll("closed").map(Number));
    return "Enregistré.";
  });
}

/** Fermeture exceptionnelle (HACCP-01) : congés, travaux, jour férié. */
export async function saveClosureAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.manage", async (ctx) => {
    const from = str(f, "from");
    const establishmentId = str(f, "establishmentId");
    if (closureTooFar(from, serviceDay(new Date())))
      throw new HaccpError("Cette date est à plus de deux ans d'aujourd'hui : vérifiez l'année.");
    await saveClosure(ctx, establishmentId, { from, to: str(f, "to") || from, label: str(f, "label") });
    // Fermeture notée après coup : les écarts ouverts entre-temps se closent ensemble, encore faut-il savoir où.
    const gaps = (await congesOublies(ctx, establishmentId)).filter((p) => p.noted).reduce((n, p) => n + p.gaps, 0);
    return gaps
      ? `Fermeture notée. ${pluriel(gaps, "écart de ces jours reste", "écarts de ces jours restent")} à clore d'un geste dans Actions correctives.`
      : "Fermeture notée : rien ne sera attendu ces jours-là.";
  });
}

export async function removeClosureAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.manage", async (ctx) => {
    await removeClosure(ctx, str(f, "establishmentId"), str(f, "from"));
    return "Fermeture retirée.";
  });
}

/** « On est ouvert » (H-06) : la journée compte comme ouverte, les tâches du jour reviennent. */
export async function markOpenTodayAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  return run("haccp.record", async (ctx) => {
    await markOpenToday(ctx, str(f, "establishmentId"));
    return "Journée ouverte.";
  });
}
