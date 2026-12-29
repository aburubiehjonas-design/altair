import { DansLeVolet } from "@/components/ui/dans-le-volet";
import Link from "next/link";
import { listCorrectiveActions } from "@/lib/services/haccp/haccp-corrective";
import { correctiveSourceHref, correctiveSourceLabel } from "@/lib/haccp/automation";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import {
  closeCorrectiveActionAction,
  closeFalseGapsAction,
  closeForgottenLeaveAction,
  decideCorrectiveActionAction,
  reportCorrectiveActionAction,
} from "../auto-actions";
import { IMMEDIATE_ACTIONS, immediateActionLabel, proposalValidated, splitSteps } from "@/lib/haccp/corrective-text";
import { insecable } from "@/lib/format/espaces";
import type { CongesOublies } from "@/lib/services/haccp/haccp-conges-oublies";
import { pluriel } from "@/lib/format/pluriel";
import { fmtDateTime } from "@/lib/format/date-heure";

type Row = Awaited<ReturnType<typeof listCorrectiveActions>>[number];
type Gap = { equipmentId: string; issueId: string | null };

export function FalseGaps({ estId, count }: { estId: string; count: number }) {
  return (
    <Card data-false-gaps>
      <CardTitle>{pluriel(count, "écart ouvert", "écarts ouverts")} à tort</CardTitle>
      <p className="mb-3 text-sm text-muted">
        ALTAIR a signalé des relevés incomplets alors que tous les relevés de ces jours sont au registre. Le défaut est
        corrigé. Ces écarts restent au registre, clos à votre nom avec l&apos;explication.
      </p>
      <ActionForm
        action={closeFalseGapsAction}
        hidden={{ establishmentId: estId }}
        submit={count > 1 ? "Clore ces écarts" : "Clore cet écart"}
      />
    </Card>
  );
}

const jour = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** Retour de congés jamais notés : un seul geste au lieu de deux écarts à clore par jour de fermeture. */
export function ForgottenLeave({ estId, periods }: { estId: string; periods: CongesOublies[] }) {
  return periods.map((p) => {
    const quand = p.from === p.to ? `le ${jour(p.from)}` : `du ${jour(p.from)} au ${jour(p.to)}`;
    return (
      <Card key={p.from} data-forgotten-leave>
        <CardTitle>{p.noted ? `Fermé ${quand}` : `Fermé ${quand} ?`}</CardTitle>
        <p className="mb-3 text-sm text-muted">
          {p.noted ? "La fermeture est notée. " : ""}
          Aucun relevé, pointage ni vente {p.from === p.to ? "ce jour-là" : "ces jours-là"}, et{" "}
          {pluriel(p.gaps, "écart ouvert", "écarts ouverts")}. Rien n&apos;est effacé : ils restent au registre, clos à
          votre nom.
        </p>
        <ActionForm
          action={closeForgottenLeaveAction}
          hidden={{ establishmentId: estId, from: p.from, to: p.to }}
          submit={p.noted ? (p.gaps > 1 ? "Clore ces écarts" : "Clore cet écart") : "Oui, on était fermé"}
          quoi={quand}
          confirm={{
            title: `Confirmer : restaurant fermé ${quand} ?`,
            message: "Si vous étiez ouvert, ne confirmez pas : dites plutôt pourquoi rien n'a été noté.",
            confirmLabel: "On était fermé",
            danger: false,
          }}
        />
      </Card>
    );
  });
}

/** Un écart : ce qui a été constaté, puis l'action menée, proposée, ou à écrire. */
export function GapCard({
  row,
  panne,
  estId,
  gap,
  open,
  canRecord,
  canManage,
}: {
  row: Row;
  /** Écart de température : ce qu'il a duré et jusqu'où, pour décider de garder ou de jeter. */
  panne?: string;
  estId: string;
  gap?: Gap;
  open: boolean;
  canRecord: boolean;
  canManage: boolean;
}) {
  const { action: a, createdByName } = row;
  return (
    <Card role="group" aria-label={`${a.title}, ${fmtDateTime(new Date(a.detectedAt))}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-fg">{insecable(a.title)}</p>
          <p className="text-xs text-muted">
            {correctiveSourceLabel(a.source)} · détecté le {fmtDateTime(new Date(a.detectedAt))}
            {createdByName ? ` par ${createdByName}` : " automatiquement"}
          </p>
        </div>
        {a.closedAt ? (
          <Badge tone="success">Close</Badge>
        ) : a.proposedAt ? (
          <Badge tone="warning">À valider</Badge>
        ) : (
          <Badge tone="danger">{a.refusalNote ? "Refusée, à refaire" : "À traiter"}</Badge>
        )}
      </div>
      {panne && (
        <p className="mt-2 text-sm font-medium text-fg" data-panne-sonde>
          {insecable(panne)}
        </p>
      )}
      {a.detail && <Detail text={a.detail} />}
      {correctiveSourceHref(a.source, a.sourceId) && (
        <Link
          href={correctiveSourceHref(a.source, a.sourceId)!}
          className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline"
        >
          {a.source === "liste_controle" ? "Voir la liste remplie" : "Voir le refroidissement"}
        </Link>
      )}
      {gap && <Breakdown est={estId} gap={gap} />}
      {/* Motif lisible sans déplier, et pour qui consulte seulement (C12-263). */}
      {!a.closedAt && !a.proposedAt && a.refusalNote && (
        <p className="mt-3 rounded-xl border border-danger/40 bg-danger/5 p-3 text-sm text-danger" data-refusal>
          Refusé&nbsp;: {a.refusalNote}
        </p>
      )}
      {a.closedAt ? (
        <ClosedAction row={row} />
      ) : a.proposedAt ? (
        <ProposedAction row={row} canManage={canManage} />
      ) : (
        canRecord && <FillAction a={a} open={open} canManage={canManage} />
      )}
    </Card>
  );
}

function ClosedAction({ row: { action: a, closedByName, proposedByName } }: { row: Row }) {
  return (
    <p className="mt-3 rounded-xl border border-border bg-surface-2/60 p-3 text-sm">
      <span className="font-medium">Action menée&nbsp;:</span> {a.actionTaken}
      <span className="block text-xs text-muted">
        {proposedByName && proposalValidated(a) ? `Faite par ${proposedByName}, validée par ` : "Close par "}
        {closedByName ?? "—"} · {fmtDateTime(new Date(a.closedAt!))}
      </span>
    </p>
  );
}

function ProposedAction({ row: { action: a, proposedByName }, canManage }: { row: Row; canManage: boolean }) {
  return (
    <div className="mt-3 space-y-3">
      <p className="rounded-xl border border-border bg-surface-2/60 p-3 text-sm">
        {immediateActionLabel(a.immediateAction) && (
          <span className="font-medium">{immediateActionLabel(a.immediateAction)} : </span>
        )}
        {a.proposedAction}
        <span className="block text-xs text-muted">
          {proposedByName ?? "—"} · {fmtDateTime(new Date(a.proposedAt!))}
        </span>
      </p>
      {canManage ? (
        <div className="flex flex-wrap items-start gap-3">
          <ActionForm
            action={decideCorrectiveActionAction}
            hidden={{ id: a.id, decision: "valider", lue: a.proposedAt?.toISOString() ?? "" }}
            submit="Valider et clore"
          />
          <details>
            <summary className="cursor-pointer py-2 text-sm text-muted">Refuser</summary>
            <DansLeVolet>
              <ActionForm
                action={decideCorrectiveActionAction}
                hidden={{ id: a.id, decision: "refuser", lue: a.proposedAt?.toISOString() ?? "" }}
                submit="Refuser"
                className="mt-2"
              >
                <Input
                  name="note"
                  required
                  minLength={5}
                  maxLength={500}
                  aria-label="Pourquoi"
                  placeholder="Pourquoi ? (ex. produits à jeter)"
                />
              </ActionForm>
            </DansLeVolet>
          </details>
        </div>
      ) : (
        <p className="text-sm text-muted">En attente du responsable.</p>
      )}
    </div>
  );
}

function FillAction({ a, open, canManage }: { a: Row["action"]; open: boolean; canManage: boolean }) {
  return (
    // C01-036 : le premier écart est prêt à remplir, les suivants s'ouvrent d'un toucher (page de 7 900 px avant).
    <details open={open} className="group mt-3" data-corrective-fold>
      <summary className="inline-flex min-h-11 w-full cursor-pointer list-none items-center justify-between gap-2 rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-accent hover:bg-surface-2 group-open:!hidden sm:w-auto [&::-webkit-details-marker]:hidden">
        Dire ce qui a été fait
        <span aria-hidden>▾</span>
      </summary>
      <DansLeVolet ouvert={open}>
        <ActionForm
          action={closeCorrectiveActionAction}
          hidden={{ id: a.id }}
          submit={canManage ? "Clore l'écart" : "Envoyer au responsable"}
          className="space-y-3"
        >
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-fg">Ce qui a été fait</legend>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
              {IMMEDIATE_ACTIONS.map((m, n) => (
                <label key={m.code} className="cursor-pointer">
                  <input
                    type="radio"
                    name="immediateAction"
                    value={m.code}
                    required={n === 0}
                    className="peer sr-only"
                  />
                  <span className="flex h-full min-h-11 items-center rounded-btn border border-border px-3 py-1.5 leading-snug text-sm text-fg peer-checked:border-accent peer-checked:bg-accent/10 peer-checked:font-medium peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                    {m.label}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <Label htmlFor={`ca-${a.id}`} required>
              En quelques mots
            </Label>
            <Input
              id={`ca-${a.id}`}
              name="actionTaken"
              required
              minLength={10}
              maxLength={1000}
              placeholder="Ex. 4 barquettes jetées"
            />
          </div>
        </ActionForm>
      </DansLeVolet>
    </details>
  );
}

export function ReportCard({ estId }: { estId: string }) {
  return (
    <Card className="xl:self-start">
      <CardTitle>Signaler un écart</CardTitle>
      <ActionForm
        uneFois
        action={reportCorrectiveActionAction}
        hidden={{ establishmentId: estId }}
        submit="Enregistrer l'écart"
        reset
      >
        <div>
          <Label htmlFor="ca-title" required>
            Écart constaté
          </Label>
          <Input id="ca-title" name="title" required maxLength={200} placeholder="Ex. colis ouvert à la livraison" />
        </div>
        <div>
          <Label htmlFor="ca-detail">Précisions</Label>
          <Input id="ca-detail" name="detail" maxLength={1000} />
        </div>
      </ActionForm>
      <p className="mt-3 text-xs text-muted">
        Les mesures à prendre et les délais restent à définir dans votre plan de maîtrise sanitaire, à valider par un
        professionnel.
      </p>
    </Card>
  );
}

/** Appareil en panne : le réparateur se demande d'ici, équipement déjà choisi, ou la panne en cours s'ouvre (C06-143). */
function Breakdown({ est, gap }: { est: string; gap: Gap }) {
  return (
    <Link
      href={
        gap.issueId
          ? `/maintenance/pannes/${gap.issueId}`
          : `/maintenance/panne?${new URLSearchParams({ e: est, eq: gap.equipmentId, quoi: "Température hors plage" })}`
      }
      className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline"
      data-gap-breakdown={gap.issueId ? "en-cours" : "a-signaler"}
    >
      {gap.issueId ? "Panne déjà signalée : la suivre" : "L'appareil est en panne ? Le signaler"}
    </Link>
  );
}

/** Consignes numérotées (« 1. … 2. … ») en vraie liste : dans l'urgence, un pavé ne se lit pas (C01-037). */
function Detail({ text }: { text: string }) {
  const { intro, steps } = splitSteps(
    // Écarts d'avant la v0.1770 : « Maintenance » ne correspond plus à aucune page.
    text.replace("en cas de panne, déclarez-la dans Maintenance.", "si l'appareil est en panne, signalez-le."),
  );
  return (
    <div className="mt-2 text-sm text-muted" data-ecart-detail>
      <p className="ecart-intro">{insecable(intro)}</p>
      {steps.length > 0 && (
        <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-fg">
          {steps.map((x) => (
            <li key={x}>{insecable(x)}</li>
          ))}
        </ol>
      )}
    </div>
  );
}
