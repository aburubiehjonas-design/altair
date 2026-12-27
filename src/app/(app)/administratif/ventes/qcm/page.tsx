import type { Metadata } from "next";
import { Check, FileText } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { quizDayLabel, quizDaysLabel } from "@/lib/administratif/sales-steps";
import { quizBoard } from "@/lib/services/administratif/administratif-ventes";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { loadScope } from "../../../scope-data";
import { pickEstablishment } from "../../../rh/rh-shell";
import { linkButton } from "../../link-button";
import { sendNotesAction } from "../actions";
import { MailOff } from "../../mail-off";
import { VentesShell } from "../ventes-shell";
import { Questions } from "./questions";
import { SettingsForm } from "./settings-form";

export const metadata: Metadata = { title: "Administratif · QCM" };
const RULES = [
  "Pendant le service pointé, jamais sur le temps libre",
  "Questions et réponses mélangées",
  "Note sur 20, vue par le salarié et la direction seulement",
  "Les bonnes réponses s'affichent après coup",
];
const NOTE = {
  signee: { tone: "success", label: "Signée" },
  envoyee: { tone: "info", label: "En attente de signature" },
  a_envoyer: { tone: "warning", label: "À envoyer" },
} as const;

/** Administratif › Étapes de vente › QCM (v0.804) : questions du prochain QCM, réglages et note d'information à signer. */
export default async function QcmPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  if (!hasPermission(s.ctx, "team.view"))
    return (
      <EmptyState title="Cette page est réservée aux responsables d'équipe">
        Pour répondre à un QCM, ouvrez votre espace personnel, puis QCM.
      </EmptyState>
    );
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const b = await quizBoard(s.ctx, est.id);
  const g = b.guide;
  const manage = hasPermission(s.ctx, "compliance.manage");
  const team = hasPermission(s.ctx, "team.manage");
  const due = b.audience.filter((a) => a.note === "a_envoyer").length;
  return (
    <VentesShell
      tab="/qcm"
      description={
        g.enabled
          ? `${quizDaysLabel(g.days)} Il apparaît dans Mon espace des salariés choisis.`
          : "Questions tirées de vos étapes de vente. Vous relisez, vous changez, vous activez."
      }
      est={est}
      ests={scope.establishments}
      quiz
      results={team}
    >
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Card>
          <CardTitle
            hint={
              g.enabled
                ? `Pour le ${quizDayLabel(b.day)}`
                : "Aperçu, rien n'est envoyé tant que le QCM n'est pas activé"
            }
            action={
              g.enabled && !b.questions.length ? (
                <Badge tone="warning">En pause</Badge>
              ) : (
                <Badge tone={g.enabled ? "success" : "neutral"}>{g.enabled ? "Activé" : "Pas activé"}</Badge>
              )
            }
          >
            {b.questions.length ? `${b.questions.length} questions, 4 réponses chacune` : "Pas assez de questions"}
          </CardTitle>
          {b.questions.length < g.size && (
            <div className="mb-4">
              <Alert tone="warning" title={`Il manque des questions pour un QCM de ${g.size}`}>
                Ajoutez des étapes, ou écrivez vos propres questions.
              </Alert>
            </div>
          )}
          <Questions
            questions={b.questions}
            steps={g.steps.map(({ id, title }) => ({ id, title }))}
            establishmentId={est.id}
            manage={manage}
          />
        </Card>
        <div className="space-y-5">
          <Card>
            <SettingsForm
              key={JSON.stringify([g.enabled, g.size, g.days, b.chosen])}
              establishmentId={est.id}
              enabled={g.enabled}
              initial={{ size: g.size, days: g.days, positions: b.chosen }}
              positions={b.positions}
              manage={manage}
              hire={hasPermission(s.ctx, "team.manage")}
            />
            <ul className="mt-5 space-y-1.5 border-t border-border pt-4 text-sm">
              {RULES.map((r) => (
                <li key={r} className="flex gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
                  {r}
                </li>
              ))}
            </ul>
          </Card>
          <Card id="information" className="scroll-mt-20" data-quiz-note>
            <CardTitle>Avant le premier QCM</CardTitle>
            <p className="text-sm">
              La loi demande de prévenir chaque salarié qu&apos;il est évalué. ALTAIR a préparé la note : le QCM
              s&apos;ouvre pour ceux qui l&apos;ont signée dans Mon espace.
            </p>
            {b.audience.length > 0 && (
              <ul className="mt-3 divide-y divide-border">
                {b.audience.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span className="min-w-0 break-words">{a.name}</span>
                    <Badge tone={a.note === "a_envoyer" && !a.hasEmail ? "danger" : NOTE[a.note].tone}>
                      {a.note === "a_envoyer" && !a.hasEmail ? "E-mail manquant" : NOTE[a.note].label}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <a
                href={`/administratif/ventes/qcm/note?e=${est.id}`}
                target="_blank"
                rel="noopener"
                className={linkButton()}
              >
                <FileText className="h-4 w-4" aria-hidden />
                Lire la note
              </a>
              {team && due > 0 && b.mailReady && (
                <ActionForm
                  action={sendNotesAction}
                  uneFois
                  hidden={{ establishmentId: est.id }}
                  submit={`Envoyer à ${pluriel(due, "salarié")}`}
                  pending="Envoi…"
                  buttonClass={linkButton("primary")}
                />
              )}
            </div>
            {team && due > 0 && !b.mailReady && (
              <div className="mt-3">
                <MailOff can={hasPermission(s.ctx, "connect.manage")}>
                  La note part par e-mail, avec un code pour la signer.
                </MailOff>
              </div>
            )}
            {!b.audience.length && (
              <p className="mt-3 text-sm text-muted">Choisissez les postes et activez le QCM pour l&apos;envoyer.</p>
            )}
          </Card>
        </div>
      </div>
    </VentesShell>
  );
}
