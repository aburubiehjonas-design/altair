import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { pinList } from "@/lib/services/clock";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "../../haccp/ui";
import { removePinAction, setPinAction } from "../actions";

export const metadata: Metadata = { title: "Codes PIN de pointage" };

export default async function ClockPinsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("clock.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const list = est ? await pinList(s.ctx, est.id) : [];
  const withPin = list.filter((p) => p.hasPin).length;
  return (
    <>
      <PageHeader eyebrow="ALTAIR Équipe" title="Codes PIN de pointage"
        description="Chaque salarié pointe sur la borne avec un code personnel de 4 à 6 chiffres. Le code est chiffré : personne ne peut le relire, on peut seulement le remplacer. Après 5 erreurs, le pointage est bloqué 5 minutes."
        actions={<EstablishmentPicker action="/pointeuse/codes" establishments={scope.establishments} selected={est?.id ?? ""} />} />
      {!est ? <EmptyState title="Aucun établissement accessible" /> : !list.length ? (
        <EmptyState title="Aucun salarié actif dans cet établissement">Ajoutez d&apos;abord les salariés dans Équipe.</EmptyState>
      ) : (
        <div className="max-w-3xl space-y-4">
          <p className="text-sm text-muted">{withPin} salarié(s) sur {list.length} peuvent pointer.</p>
          <Card className="min-w-0">
            <ul className="divide-y divide-border">{list.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-40 flex-1">
                  <p className="font-medium">{p.name}</p>
                  <p className="text-xs text-muted">{p.team} · {p.hasPin ? <Badge tone={p.locked ? "danger" : "success"}>{p.locked ? "Bloqué (trop d'erreurs)" : "Code actif"}</Badge> : <Badge tone="neutral">Pas de code</Badge>}</p>
                </div>
                <ActionForm action={setPinAction} hidden={{ employeeId: p.id }} submit={p.hasPin ? "Remplacer" : "Créer le code"} reset className="flex items-center gap-2 space-y-0">
                  <input name="pin" inputMode="numeric" pattern="\d{4,6}" required minLength={4} maxLength={6} autoComplete="off" placeholder="4 à 6 chiffres" aria-label={`Nouveau code de ${p.name}`}
                    className="h-9 w-32 rounded-lg border border-border bg-surface-2 px-2 font-mono text-sm tracking-widest" />
                </ActionForm>
                {p.hasPin && <ActionForm action={removePinAction} hidden={{ employeeId: p.id }} submit="Supprimer" confirm={`Supprimer le code de ${p.name} ? Il ne pourra plus pointer.`}
                  className="space-y-0" buttonClass="h-9 rounded-lg border border-border px-3 text-xs text-muted hover:border-danger hover:text-danger" />}
              </li>
            ))}</ul>
          </Card>
        </div>
      )}
    </>
  );
}
