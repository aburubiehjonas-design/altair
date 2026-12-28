import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { listHaccpArchives } from "@/lib/services/haccp/haccp-archive";
import { todayParis } from "@/lib/web/scope";
import { Alert, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { listSealedExports } from "@/lib/services/haccp/haccp-seal";
import { decouperPeriode } from "@/lib/haccp/decoupe-periode";

export const metadata: Metadata = { title: "Dossier HACCP" };
const fr = (iso: string) => iso.split("-").reverse().join("/");
/** Refus du téléchargement renvoyé par /haccp/dossier/pdf (tour 7 HACCP, v0.863) : codes fixes, jamais un texte de l'adresse. */
const REFUS: Record<string, string> = {
  etablissement: "Choisissez un établissement dans la liste.",
  periode: "Période invalide : la date « Du » doit être avant la date « Au ».",
  longue: "Période trop longue : un an au maximum par dossier.",
  trop: "Trop d'enregistrements sur la période pour un seul dossier.",
  introuvable: "Établissement introuvable ou inaccessible.",
};
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const minus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export default async function DossierPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const refus = typeof sp.refus === "string" ? (REFUS[sp.refus] ?? null) : null;
  const today = todayParis();
  const estId = scope.selection ?? scope.establishments[0]?.id ?? null;
  // Période trop longue ou trop chargée : les morceaux sont prêts, sans date à calculer (tour 179).
  const morceaux =
    estId && (sp.refus === "trop" || sp.refus === "longue") && isDay(sp.from) && isDay(sp.to) && sp.to <= today
      ? decouperPeriode({ from: sp.from, to: sp.to }, sp.refus)
      : [];
  const sealed = estId ? await listSealedExports(s.ctx, estId) : [];
  // HX-22 : registres des établissements supprimés (lecture seule).
  const archives = s.ctx.establishmentIds === null ? (await listHaccpArchives(s.ctx)).length : 0;
  const input = "h-12 w-full rounded-btn border border-border px-3 text-base text-fg";
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Dossier HACCP"
        description="Tout ce que vous avez noté sur une période, dans un seul PDF à montrer lors d'un contrôle : températures, réceptions, huiles, nettoyage, listes de contrôle, traçabilité, allergènes, nuisibles et actions correctives. Le PDF est scellé : une modification se voit."
      />
      {archives > 0 && (
        <p className="mb-4 text-sm">
          <Link href="/haccp/archives" className="font-semibold text-accent underline underline-offset-2">
            Archives des établissements supprimés ({archives})
          </Link>
        </p>
      )}
      {!scope.establishments.length ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
          <Card>
            <CardTitle>Éditer le dossier</CardTitle>
            {refus && (
              <div className="mb-4">
                <Alert tone="danger" title="PDF non téléchargé">
                  {refus}{" "}
                  {morceaux.length
                    ? "Téléchargez-le en plusieurs fois :"
                    : sp.refus === "trop" || sp.refus === "longue"
                      ? "Choisissez une période plus courte."
                      : null}
                  {morceaux.length > 0 && (
                    <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {morceaux.map((m) => (
                        <li key={m.from}>
                          <a
                            href={`/haccp/dossier/pdf?e=${estId}&from=${m.from}&to=${m.to}`}
                            className="flex min-h-11 items-center justify-center rounded-btn border border-border bg-surface px-3 text-center text-sm font-semibold text-accent"
                          >
                            Du {fr(m.from)} au {fr(m.to)}
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </Alert>
              </div>
            )}
            <form method="get" action="/haccp/dossier/pdf" className="space-y-4">
              <div>
                <label htmlFor="d-e" className="mb-1.5 block text-meta font-medium text-fg">
                  Établissement
                </label>
                <select
                  id="d-e"
                  name="e"
                  defaultValue={scope.selection ?? scope.establishments[0]!.id}
                  className={input}
                >
                  {scope.establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="d-f" className="mb-1.5 block text-meta font-medium text-fg">
                    Du
                  </label>
                  <input
                    id="d-f"
                    name="from"
                    type="date"
                    required
                    defaultValue={isDay(sp.from) && sp.from <= today ? sp.from : minus(today, 30)}
                    max={today}
                    className={input}
                  />
                </div>
                <div>
                  <label htmlFor="d-t" className="mb-1.5 block text-meta font-medium text-fg">
                    Au
                  </label>
                  <input
                    id="d-t"
                    name="to"
                    type="date"
                    required
                    defaultValue={isDay(sp.to) && sp.to <= today ? sp.to : today}
                    max={today}
                    className={input}
                  />
                </div>
              </div>
              <p className="text-xs text-muted">
                Un an au maximum&nbsp;; pour une période très chargée (plus de 20 000 enregistrements dans une
                rubrique), le téléchargement est refusé avec un message&nbsp;: ALTAIR propose alors la même période en
                plusieurs dossiers. Les enregistrements annulés figurent avec leur motif. Les photos d'étiquettes
                restent consultables dans Traçabilité.
              </p>
              <button
                type="submit"
                className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white hover:bg-accent-strong shadow-accent"
              >
                Télécharger le PDF
              </button>
            </form>
            <p className="mt-4 rounded-xl border border-border bg-surface-2/60 p-3 text-xs leading-relaxed text-muted">
              <strong className="text-fg">Dossier scellé.</strong> Chaque PDF porte un numéro et un QR code de
              vérification. ALTAIR garde l&apos;empreinte du fichier&nbsp;: l&apos;inspecteur scanne le QR, dépose le
              PDF et voit tout de suite s&apos;il a été modifié après son édition.
            </p>
          </Card>
          <Card>
            <CardTitle>Dernières éditions scellées</CardTitle>
            {!sealed.length ? (
              <p className="text-sm text-muted">
                Aucun dossier édité pour l&apos;instant. Chaque PDF téléchargé s&apos;ajoute ici, avec son lien de
                vérification.
              </p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {sealed.map(({ s: x, by }) => (
                  <li key={x.id} className="flex items-center justify-between gap-3 py-2.5 text-fg">
                    <span>
                      Du {fr(x.periodFrom)} au {fr(x.periodTo)}{" "}
                      <span className="text-muted">
                        · édité le{" "}
                        {x.createdAt.toLocaleString("fr-FR", {
                          timeZone: "Europe/Paris",
                          dateStyle: "short",
                          timeStyle: "short",
                        })}{" "}
                        par {by}
                      </span>
                    </span>
                    <a
                      href={`/verifier/${x.verifyToken}`}
                      className="inline-flex min-h-11 shrink-0 items-center font-medium text-accent underline underline-offset-2"
                      target="_blank"
                      rel="noopener"
                      aria-label={`Vérifier le dossier du ${fr(x.periodFrom)} au ${fr(x.periodTo)}`}
                    >
                      Vérifier
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
