"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { TeamError } from "@/lib/services/team/team";
import { SpaceError } from "@/lib/services/team/employee-space";
import {
  TalentError,
  addCandidate,
  addOnboardingStep,
  addSkill,
  addTraining,
  archiveOnboardingStep,
  archiveSkill,
  cancelReview,
  cancelTraining,
  completeTraining,
  createOpening,
  deleteCandidate,
  getReview,
  hireCandidate,
  installDefaultSkills,
  moveCandidate,
  planReview,
  purgeExpiredCandidates,
  recordReview,
  saveDefaultSteps,
  setOnboardingItemDone,
  setOpeningStatus,
  setSkillLevel,
  shareReviewWithEmployee,
  startOnboarding,
  updateCandidate,
} from "@/lib/services/team/team-development";
import { reviewReportPdf } from "@/lib/team/review-pdf";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import type { CandidateStage, ReviewKind } from "@/lib/team/development";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
type Ctx = Awaited<ReturnType<typeof requirePage>>["ctx"];

async function run(fn: (ctx: Ctx) => Promise<string | FormState>, paths: string[]): Promise<FormState> {
  const s = await requirePage("team.manage");
  let out: string | FormState;
  try {
    out = await fn(s.ctx);
  } catch (e) {
    if (e instanceof ZodError)
      return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
    if (
      e instanceof TalentError ||
      e instanceof TeamError ||
      e instanceof SpaceError ||
      e instanceof PermissionDeniedError
    )
      return { status: "error", message: e.message };
    console.error("[équipe-développement]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
  for (const p of paths) revalidatePath(p);
  return typeof out === "string" ? { status: "success", message: out } : out;
}

/* Recrutement */
export async function createOpeningAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      await createOpening(ctx, {
        establishmentId: str(f, "establishmentId"),
        title: str(f, "title"),
        team: str(f, "team"),
        contractKind: str(f, "contractKind") || "cdi",
        weeklyHours: str(f, "weeklyHours"),
        startWanted: str(f, "startWanted"),
        description: str(f, "description"),
      });
      return "Poste ouvert : ajoutez les candidats au fur et à mesure.";
    },
    ["/equipe/recrutement"],
  );
}
export async function openingStatusAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      await setOpeningStatus(ctx, str(f, "id"), str(f, "status") as "ouvert");
      return "Poste mis à jour.";
    },
    ["/equipe/recrutement"],
  );
}
export async function addCandidateAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      await addCandidate(ctx, {
        establishmentId: str(f, "establishmentId"),
        jobOpeningId: str(f, "jobOpeningId"),
        firstName: str(f, "firstName"),
        lastName: str(f, "lastName"),
        email: str(f, "email"),
        phone: str(f, "phone"),
        source: str(f, "source") || "autre",
        notes: str(f, "notes"),
      });
      return "Candidat ajouté.";
    },
    ["/equipe/recrutement"],
  );
}
export async function updateCandidateAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      await updateCandidate(ctx, str(f, "id"), {
        notes: str(f, "notes"),
        rating: str(f, "rating"),
        interviewAt: str(f, "interviewAt"),
        email: str(f, "email"),
        phone: str(f, "phone"),
      });
      return "Candidat mis à jour.";
    },
    ["/equipe/recrutement"],
  );
}
export async function moveCandidateAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      await moveCandidate(ctx, str(f, "id"), str(f, "stage") as CandidateStage, str(f, "reason"));
      return "Étape changée.";
    },
    ["/equipe/recrutement"],
  );
}
export async function hireCandidateAction(_p: FormState, f: FormData) {
  let hired: { employeeId: string; onboardingItems: number } | null = null;
  const state = await run(
    async (ctx) => {
      hired = await hireCandidate(ctx, str(f, "id"), {
        team: str(f, "team"),
        startDate: str(f, "startDate"),
        birthName: str(f, "birthName"),
      });
      return "Embauche enregistrée.";
    },
    ["/equipe/recrutement", "/equipe/integration", "/equipe"],
  );
  // La ligne du candidat quitte la liste « en cours » : on ouvre directement la fiche du nouveau salarié, avec le message.
  if (state.status === "success" && hired)
    redirect(
      `/equipe/${(hired as { employeeId: string }).employeeId}?embauche=${(hired as { onboardingItems: number }).onboardingItems}`,
    );
  return state;
}
export async function deleteCandidateAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      await deleteCandidate(ctx, str(f, "id"));
      return "Candidature effacée.";
    },
    ["/equipe/recrutement"],
  );
}
export async function purgeCandidatesAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      const ids = await resolveEstablishmentScope(ctx, str(f, "scope") || "all");
      const n = await purgeExpiredCandidates(ctx, ids);
      return n ? `${pluriel(n, "candidature")} de plus de 2 ans effacée(s).` : "Aucune candidature à effacer.";
    },
    ["/equipe/recrutement"],
  );
}

/* Intégration */
export async function startOnboardingAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      const n = await startOnboarding(ctx, str(f, "employeeId"), str(f, "startDate"));
      return n
        ? `Parcours démarré : ${pluriel(n, "étape")}.`
        : "Rien à ajouter : toutes les étapes sont déjà dans le parcours.";
    },
    ["/equipe/integration"],
  );
}
export async function onboardingItemAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      const done = str(f, "done") === "1";
      await setOnboardingItemDone(ctx, str(f, "id"), done);
      return done ? "Étape cochée." : "Étape décochée.";
    },
    ["/equipe/integration"],
  );
}
export async function addStepAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      await addOnboardingStep(ctx, {
        label: str(f, "label"),
        dayOffset: str(f, "dayOffset") || "0",
        team: str(f, "team"),
        autoCheck: str(f, "autoCheck"),
      });
      return "Étape ajoutée au modèle (pour les prochains parcours).";
    },
    ["/equipe/integration"],
  );
}
export async function archiveStepAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      await archiveOnboardingStep(ctx, str(f, "id"));
      return "Étape retirée du modèle.";
    },
    ["/equipe/integration"],
  );
}
export async function saveDefaultStepsAction(_p: FormState, _f: FormData) {
  return run(
    async (ctx) =>
      `${pluriel(await saveDefaultSteps(ctx), "étape enregistrée")} : vous pouvez maintenant les modifier.`,
    ["/equipe/integration"],
  );
}

/* Formations */
export async function addTrainingAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      const file = f.get("file");
      const upload =
        file instanceof File && file.size > 0
          ? { fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }
          : null;
      const t = await addTraining(
        ctx,
        {
          employeeId: str(f, "employeeId"),
          title: str(f, "title"),
          category: str(f, "category") || "autre",
          provider: str(f, "provider"),
          status: (str(f, "status") || "realisee") as "realisee",
          plannedOn: str(f, "plannedOn"),
          doneOn: str(f, "doneOn"),
          validUntil: str(f, "validUntil"),
          hours: str(f, "hours"),
          cost: str(f, "cost"),
          fundedBy: str(f, "fundedBy"),
          notes: str(f, "notes"),
        },
        upload,
      );
      return t.validUntil
        ? `Formation enregistrée, à renouveler avant le ${t.validUntil.split("-").reverse().join("/")}.`
        : "Formation enregistrée.";
    },
    ["/equipe/formations"],
  );
}
export async function completeTrainingAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      await completeTraining(ctx, str(f, "id"), str(f, "doneOn"), str(f, "validUntil") || null);
      return "Formation marquée comme faite.";
    },
    ["/equipe/formations"],
  );
}
export async function cancelTrainingAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      await cancelTraining(ctx, str(f, "id"));
      return "Formation annulée.";
    },
    ["/equipe/formations"],
  );
}

/* Entretiens */
export async function planReviewAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      await planReview(ctx, {
        employeeId: str(f, "employeeId"),
        kind: str(f, "kind") as ReviewKind,
        scheduledOn: str(f, "scheduledOn"),
        reviewerId: str(f, "reviewerId"),
      });
      return "Entretien planifié.";
    },
    ["/equipe/entretiens"],
  );
}
export async function recordReviewAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      const input = {
        doneOn: str(f, "doneOn"),
        summary: str(f, "summary"),
        objectives: str(f, "objectives"),
        trainingWishes: str(f, "trainingWishes"),
        employeeComment: str(f, "employeeComment"),
      };
      const id = str(f, "reviewId");
      const r = id
        ? await recordReview(ctx, { reviewId: id }, input)
        : await recordReview(
            ctx,
            { create: { employeeId: str(f, "employeeId"), kind: str(f, "kind") as ReviewKind } },
            input,
          );
      if (f.get("share") === "on") {
        const rv = await getReview(ctx, r.id);
        if (rv) await shareReviewWithEmployee(ctx, r.id, await reviewReportPdf(rv));
      }
      return f.get("share") === "on"
        ? "Compte rendu enregistré et remis au salarié (dans ses documents)."
        : "Compte rendu enregistré.";
    },
    ["/equipe/entretiens"],
  );
}
export async function shareReviewAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      const rv = await getReview(ctx, str(f, "id"));
      if (!rv) throw new TalentError("Entretien introuvable.", { code: "introuvable" });
      await shareReviewWithEmployee(ctx, rv.id, await reviewReportPdf(rv));
      return "Compte rendu remis au salarié (dans ses documents).";
    },
    ["/equipe/entretiens"],
  );
}
export async function cancelReviewAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      await cancelReview(ctx, str(f, "id"));
      return "Entretien annulé.";
    },
    ["/equipe/entretiens"],
  );
}

/* Compétences */
export async function installSkillsAction(_p: FormState, _f: FormData) {
  return run(
    async (ctx) => `${pluriel(await installDefaultSkills(ctx), "compétence ajoutée")}.`,
    ["/equipe/competences"],
  );
}
export async function addSkillAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      await addSkill(ctx, { name: str(f, "name"), team: str(f, "team") });
      return "Compétence ajoutée.";
    },
    ["/equipe/competences"],
  );
}
export async function archiveSkillAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      await archiveSkill(ctx, str(f, "id"));
      return "Compétence retirée.";
    },
    ["/equipe/competences"],
  );
}
/** Grille : un champ « l:<salarié>:<compétence> » par case ; seules les cases modifiées sont enregistrées. */
export async function saveSkillGridAction(_p: FormState, f: FormData) {
  return run(
    async (ctx) => {
      let n = 0;
      for (const [k, v] of f.entries()) {
        if (!k.startsWith("l:") || typeof v !== "string") continue;
        const [, emp, skill] = k.split(":");
        const before = str(f, `b:${emp}:${skill}`);
        if (v === before) continue;
        await setSkillLevel(ctx, emp!, skill!, v === "" ? null : Number(v));
        n++;
      }
      return n ? `${n} niveau(x) enregistré(s).` : "Aucun changement.";
    },
    ["/equipe/competences"],
  );
}
