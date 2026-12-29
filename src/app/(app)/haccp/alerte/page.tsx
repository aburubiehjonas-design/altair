import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { repasDuMoment } from "@/lib/haccp/service-time";
import { openSanitaryAlerts } from "@/lib/services/haccp/haccp-alerts";
import { SanitaryAlertBanner } from "../recall-banner";
import { RecallForm, TiacForm } from "./forms";

export const metadata: Metadata = { title: "Alerte sanitaire" };

/** HX-09 (audit v0.610) : rappel fournisseur et suspicion de TIAC, chacun ouvre un écart au registre. Aucun envoi externe. */
export default async function AlertePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.record");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const lot = typeof sp.lot === "string" ? sp.lot.slice(0, 60) : "";
  const all = scope.establishments;
  const selected = all.find((e) => e.id === scope.selection)?.id ?? all[0]?.id ?? "";
  const open = selected ? await openSanitaryAlerts(s.ctx, selected) : [];
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Alerte sanitaire"
        description="Rappel d'un fournisseur ou suspicion d'intoxication : ALTAIR ouvre l'écart et rappelle quoi faire. Rien n'est envoyé : vous prévenez vous-même les autorités."
        actions={
          <EstablishmentPicker action="/haccp/alerte" establishments={scope.establishments} selected={selected} />
        }
      />
      {!selected ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="space-y-6">
          <SanitaryAlertBanner alerts={open} query={`?e=${selected}`} />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardTitle
                hint={
                  all.length > 1
                    ? "Un lot à retirer, dans tous vos établissements"
                    : `Un lot à retirer · ${all[0]!.name}`
                }
              >
                Rappel fournisseur
              </CardTitle>
              <RecallForm establishmentIds={all.map((e) => e.id)} fallbackId={selected} lot={lot} />
            </Card>
            <Card>
              <CardTitle hint="Plusieurs clients malades après un même repas (TIAC)">
                Suspicion d&apos;intoxication
              </CardTitle>
              <TiacForm
                establishments={all.map((e) => ({ id: e.id, name: e.name }))}
                selected={selected}
                today={todayParis()}
                repas={repasDuMoment(new Date()).day}
              />
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
