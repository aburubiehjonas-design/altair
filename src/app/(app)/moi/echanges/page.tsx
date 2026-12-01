import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { SWAP_STATUS_LABEL, SwapError, mySwaps, swapOptions } from "@/lib/services/shift-swaps";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { answerSwapAction, cancelSwapAction, proposeSwapAction } from "../actions";

export const metadata: Metadata = { title: "Échanges de shift" };
export const dynamic = "force-dynamic";

const TONE: Record<string, "neutral" | "warning" | "success" | "danger" | "accent"> = {
  attente_collegue: "warning", attente_responsable: "accent", acceptee: "success", refusee: "danger", annulee: "neutral", expiree: "neutral",
};
const OPEN = new Set(["attente_collegue", "attente_responsable"]);

export default async function MySwaps({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requirePage("self.view");
  const sp = await searchParams;
  let options: Awaited<ReturnType<typeof swapOptions>> | null = null, optionsError: string | null = null;
  if (sp.shift) {
    try { options = await swapOptions(s.ctx, sp.shift); } catch (e) {
      if (!(e instanceof SwapError)) console.error("[échanges]", e);
      optionsError = e instanceof SwapError ? e.message : "Erreur technique.";
    }
  }
  const { sent, received } = await mySwaps(s.ctx);
  const toAnswer = received.filter((r) => r.status === "attente_collegue");
  return (
    <>
      <PageHeader eyebrow="Mon espace" title="Échanges de shift"
        description="Donnez un shift à un collègue ou échangez-le contre un des siens. Votre collègue accepte, puis votre responsable valide : le planning change à ce moment-là."
        actions={<Link href="/moi" className="text-sm text-muted hover:text-fg">Mon planning</Link>} />
      <div className="max-w-2xl space-y-6">
        {optionsError && <Alert tone="warning" title={optionsError} />}
        {options && (
          <Card data-swap-new>
            <CardTitle hint={options.shift.team}>Proposer mon shift du {options.shift.label}</CardTitle>
            {!options.colleagues.length ? (
              <p className="text-sm text-muted">Aucun collègue de votre établissement n&apos;a encore accès à ALTAIR : demandez à votre responsable.</p>
            ) : (
              <ActionForm action={proposeSwapAction} hidden={{ shiftId: options.shift.id }} submit="Envoyer la proposition" reset>
                <label className="block text-sm">À qui ?
                  <select name="target" required className="mt-1 h-11 w-full rounded-lg border border-border bg-surface-2 px-2 text-sm">
                    {options.colleagues.map((c) => (
                      <optgroup key={c.id} label={`${c.name} · ${c.team}`}>
                        <option value={c.id}>{`Donner mon shift à ${c.name}${c.busy ? " (travaille déjà à cette heure)" : ""}`}</option>
                        {c.shifts.map((x) => <option key={x.id} value={`${c.id}:${x.id}`}>{`Échanger contre son shift du ${x.label}`}</option>)}
                      </optgroup>
                    ))}
                  </select>
                </label>
                <label className="block text-sm">Message (facultatif)
                  <input name="message" maxLength={300} placeholder="Ex. rendez-vous médical, je te rends la pareille samedi" className="mt-1 h-11 w-full rounded-lg border border-border bg-surface-2 px-3 text-sm" />
                </label>
              </ActionForm>
            )}
          </Card>
        )}

        {toAnswer.length > 0 && (
          <section aria-labelledby="h-recues" className="space-y-3">
            <h2 id="h-recues" className="font-semibold">À vous de répondre</h2>
            {toAnswer.map((r) => (
              <Card key={r.id} data-swap-received>
                <p className="text-sm"><strong>{r.from}</strong> {r.take ? <>vous propose d&apos;échanger son shift du <strong>{r.give}</strong> contre votre shift du <strong>{r.take}</strong>.</> : <>vous propose de prendre son shift du <strong>{r.give}</strong>.</>}</p>
                {r.message && <p className="mt-1 text-sm text-muted">« {r.message} »</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  <ActionForm action={answerSwapAction} hidden={{ id: r.id, decision: "accept" }} submit="Accepter" className="space-y-1" />
                  <ActionForm action={answerSwapAction} hidden={{ id: r.id, decision: "refuse" }} submit="Refuser" className="space-y-1"
                    buttonClass="inline-flex h-9 items-center rounded-lg border border-border px-4 text-sm hover:border-danger hover:text-danger" />
                </div>
              </Card>
            ))}
          </section>
        )}

        <Card>
          <CardTitle>Mes demandes</CardTitle>
          {!sent.length ? <p className="text-sm text-muted">Pour proposer un échange, ouvrez <Link href="/moi" className="text-accent underline">Mon planning</Link> et touchez « Échanger » sous un de vos shifts à venir.</p> : (
            <ul className="divide-y divide-border">{sent.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-sm">
                <span className="min-w-0 flex-1">{r.take ? `Échange avec ${r.to} : ${r.give} contre ${r.take}` : `Cession à ${r.to} : ${r.give}`}
                  {r.decisionNote && <span className="block text-xs text-muted">{r.decisionNote}</span>}</span>
                <span className="flex items-center gap-2"><Badge tone={TONE[r.status] ?? "neutral"}>{SWAP_STATUS_LABEL[r.status] ?? r.status}</Badge>
                  {OPEN.has(r.status) && <ActionForm action={cancelSwapAction} hidden={{ id: r.id }} submit="Annuler" className="space-y-0" buttonClass="h-7 rounded-md border border-border px-2 text-xs text-muted hover:border-danger hover:text-danger" />}</span>
              </li>
            ))}</ul>
          )}
        </Card>

        {received.some((r) => r.status !== "attente_collegue") && (
          <Card>
            <CardTitle>Propositions reçues</CardTitle>
            <ul className="divide-y divide-border">{received.filter((r) => r.status !== "attente_collegue").map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <span>{r.from} : {r.give}{r.take ? ` contre ${r.take}` : ""}</span>
                <Badge tone={TONE[r.status] ?? "neutral"}>{SWAP_STATUS_LABEL[r.status] ?? r.status}</Badge>
              </li>
            ))}</ul>
          </Card>
        )}
        {!sent.length && !received.length && !options && <EmptyState title="Aucun échange pour l'instant" />}
      </div>
    </>
  );
}
