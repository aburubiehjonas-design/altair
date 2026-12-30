"use server";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { refusPrenom, requirePage } from "@/lib/auth/session";
import {
  addPestDocuments,
  checkPestFiles,
  cancelVisit,
  recordVisit,
  removePestDocument,
  renewSignLink,
  activePestContractId,
  saveContract,
  setTrapPlan,
  type PestDocKind,
} from "@/lib/services/haccp/pest-control";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import type { FormState } from "@/components/ui/action-form";
import { toHygieneError } from "../hygiene-errors";
import { publicOrigin } from "@/lib/http/public-origin";
import { asForm } from "@/lib/web/action-args";
import { str } from "@/app/(app)/haccp/champ";

async function signUrl(token: string) {
  const h = await headers();
  const origin = publicOrigin(h);
  return `${origin}/nuisibles/${token}`;
}
const LINK_LABEL =
  "Lien à ouvrir par le technicien (valable 7 jours, une seule signature) : envoyez-le par SMS ou ouvrez-le sur la tablette.";

export async function saveContractAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<FormState> => {
    try {
      const id = str(f, "id");
      const autre = id
        ? await changedByOther(
            s.ctx,
            { entityType: "pest_control_contract", entityId: id, action: "pest_contract.update" },
            f,
          )
        : await changedByOther(
            s.ctx,
            {
              entityType: "pest_control_contract",
              entityId: await activePestContractId(s.ctx, str(f, "establishmentId")),
              action: "pest_contract.create",
              label: "le contrat",
            },
            f,
          );
      if (autre) return { status: "error", message: autre };
      const docs = await docsOf(f);
      if (docs.length) checkPestFiles(docs);
      const file = f.get("trapPlan");
      // Type lu dans le fichier : un téléphone peut l'envoyer sans type, et le refus arrivait après l'enregistrement du contrat.
      const plan =
        file instanceof File && file.size > 0 ? checkPestFiles([{ bytes: await octetsRecus(file) }])[0]! : null;
      const c = await saveContract(s.ctx, str(f, "id") || null, {
        establishmentId: str(f, "establishmentId"),
        providerName: str(f, "providerName"),
        certibiocideNumber: str(f, "certibiocideNumber"),
        contactPhone: str(f, "contactPhone"),
        contactEmail: str(f, "contactEmail"),
        startsOn: str(f, "startsOn"),
        endsOn: str(f, "endsOn"),
        visitsPerYear: str(f, "visitsPerYear"),
        notes: str(f, "notes"),
      });
      if (plan) await setTrapPlan(s.ctx, c.id, plan);
      if (docs.length) await addPestDocuments(s.ctx, "contrat", c.id, docs);
    } catch (e) {
      return toHygieneError(e);
    }
    revalidatePath("/haccp/nuisibles");
    return { status: "success", message: "Contrat enregistré." };
  });
}

export async function recordVisitAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("haccp.record");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    const withSignLink = f.get("signLink") === "1";
    let token: string | null;
    try {
      const docs = await docsOf(f);
      if (docs.length) checkPestFiles(docs);
      let visitId: string;
      ({
        token,
        visit: { id: visitId },
      } = await recordVisit(
        s.ctx,
        {
          establishmentId: str(f, "establishmentId"),
          visitOn: str(f, "visitOn"),
          kind: str(f, "kind") === "curatif" ? "curatif" : "contrat",
          technicianName: str(f, "technicianName"),
          activity: str(f, "activity"),
          pests: f.getAll("pests").map(String),
          findings: str(f, "findings"),
          actions: str(f, "actions"),
          recommendations: str(f, "recommendations"),
          products: str(f, "products"),
        },
        { withSignLink },
      ));
      if (docs.length) await addPestDocuments(s.ctx, "bon_passage", visitId, docs);
    } catch (e) {
      return toHygieneError(e);
    }
    revalidatePath("/haccp", "layout");
    return token
      ? { status: "success", message: "Passage enregistré.", link: await signUrl(token), linkLabel: LINK_LABEL }
      : { status: "success", message: "Passage enregistré." };
  });
}

export async function renewSignLinkAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("haccp.record");
  let token: string;
  try {
    token = await renewSignLink(s.ctx, str(f, "id"));
  } catch (e) {
    return toHygieneError(e);
  }
  revalidatePath("/haccp/nuisibles");
  return {
    status: "success",
    message: "Nouveau lien créé : l'ancien ne marche plus.",
    link: await signUrl(token),
    linkLabel: LINK_LABEL,
  };
}

export async function cancelVisitAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  try {
    await cancelVisit(s.ctx, str(f, "id"), str(f, "reason"));
  } catch (e) {
    return toHygieneError(e);
  }
  revalidatePath("/haccp/nuisibles");
  return { status: "success", message: "Passage annulé (conservé au registre avec le motif)." };
}

/** Fichiers envoyés sous le nom « doc » (photo ou PDF). */
async function docsOf(f: FormData) {
  const files = f.getAll("doc").filter((x): x is File => x instanceof File && x.size > 0);
  return Promise.all(files.map(async (x) => ({ bytes: await octetsRecus(x), name: x.name })));
}

/** Joindre le bon de passage ou le contrat (v0.249). Le client envoie un fichier par requête (limite d'envoi 5 Mo). */
export async function addPestDocAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const kind: PestDocKind = str(f, "kind") === "contrat" ? "contrat" : "bon_passage";
  const perm = kind === "contrat" ? "haccp.manage" : "haccp.record";
  const refus = await refusPrenom(perm);
  if (refus) return { status: "error", message: refus };
  const s = await requirePage(perm);
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<FormState> => {
    try {
      await addPestDocuments(s.ctx, kind, str(f, "targetId"), await docsOf(f));
    } catch (e) {
      return toHygieneError(e);
    }
    revalidatePath("/haccp/nuisibles");
    return { status: "success", message: "Document ajouté." };
  });
}

export async function removePestDocAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("haccp.record");
  try {
    await removePestDocument(s.ctx, str(f, "id"));
  } catch (e) {
    return toHygieneError(e);
  }
  revalidatePath("/haccp/nuisibles");
  return { status: "success", message: "Document retiré (gardé dans l'historique)." };
}
