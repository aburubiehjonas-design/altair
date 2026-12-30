import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import type { Metadata } from "next";
import { LuDehors } from "@/components/ui/lu-dehors";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import type { AccessContext } from "@/lib/auth/permissions";
import { Money, formatEUR, addDays } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { ledgerEntryLines, listJournals, listLedgerEntries } from "@/lib/services/finance/accounting-ledger";
import { PhoneTable } from "@/components/ui/phone-table";
import { PennylaneError } from "@/lib/pennylane/client";
import { isCalendarDay } from "@/lib/format/date-heure";
import { loadScope } from "../../../scope-data";
import { logged } from "@/lib/fallback";

export const metadata: Metadata = { title: "Écritures" };
/** Montant d'un côté de l'écriture : vide à zéro, comme dans un journal comptable ; illisible : « Donnée manquante ». */
const side = (v: string | null) =>
  v === null ? "Donnée manquante" : Money.of(v).isZero() ? "" : formatEUR(Money.of(v));
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
const field = "h-10 rounded-lg border border-border bg-surface px-2 text-sm text-fg";

/** Écritures comptables lues dans Pennylane (lot 5), avec leurs lignes. Lecture seule. */
export default async function EntriesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("accounting.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishmentIds[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const today = todayParis();
  const to = isCalendarDay(one(sp.au)) ? one(sp.au) : today;
  const from = isCalendarDay(one(sp.du)) ? one(sp.du) : addDays(to, -30);
  const journal = /^\d+$/.test(one(sp.j)) ? one(sp.j) : "";
  const open = /^\d+$/.test(one(sp.voir)) ? one(sp.voir) : "";
  const journals = listJournals(s.ctx, est).catch(logged("comptable/ecritures", null));
  const page = one(sp.c);
  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Écritures"
        description="La comptabilité lue dans Pennylane."
        actions={
          <EstablishmentPicker
            action="/finance/comptable/ecritures"
            establishments={scope.establishments}
            selected={est}
            keep={{ du: from, au: to }}
          />
        }
      />
      <form method="get" className="mb-4 flex flex-wrap items-end gap-2">
        <input type="hidden" name="e" value={est} />
        <label className="text-xs text-muted">
          Du
          <input name="du" type="date" defaultValue={from} className={`${field} mt-1 block w-full`} />
        </label>
        <label className="text-xs text-muted">
          Au
          <input name="au" type="date" defaultValue={to} className={`${field} mt-1 block w-full`} />
        </label>
        <LuDehors
          chez="Pennylane"
          cle={`${est}:${journal}`}
          attente={<ChoixJournal journal={journal} journals={null} />}
          partie={() => JournauxLus({ journal, journals })}
        />
        <button className="h-10 rounded-lg border border-border bg-surface px-3 text-sm font-semibold">Afficher</button>
      </form>
      <LuDehors
        chez="Pennylane"
        cle={[est, from, to, journal, page, open].join(":")}
        partie={() => Liste({ ctx: s.ctx, est, journals, choix: { from, to, journal, page, open } })}
      />
    </>
  );
}

type Journaux = Awaited<ReturnType<typeof listJournals>> | null;

function ChoixJournal({ journal, journals }: { journal: string; journals: Journaux }) {
  return (
    <select name="j" defaultValue={journal} aria-label="Journal" className={field}>
      <option value="">Tous les journaux</option>
      {/* Journal choisi gardé pendant la lecture, ou si Pennylane ne répond pas. */}
      {journal && !journals?.some((j) => j.id === journal) && <option value={journal}>Journal choisi</option>}
      {(journals ?? []).map((j) => (
        <option key={j.id} value={j.id}>
          {j.code} · {j.label}
        </option>
      ))}
    </select>
  );
}

async function JournauxLus({ journal, journals }: { journal: string; journals: Promise<Journaux> }) {
  return <ChoixJournal journal={journal} journals={await journals} />;
}

/** Écritures de la période, lues en direct chez Pennylane, et le détail de celle qui est ouverte. */
async function Liste({
  ctx,
  est,
  journals,
  choix: { from, to, journal, page, open },
}: {
  ctx: AccessContext;
  est: string;
  journals: Promise<Journaux>;
  choix: { from: string; to: string; journal: string; page: string; open: string };
}) {
  const [codes, listed, lines] = await Promise.all([
    journals,
    listLedgerEntries(ctx, est, { from, to, journalId: journal, cursor: page || null }).then(
      (value) => ({ value, error: null }),
      // C19-073 : la vraie raison (jeton refusé, droit manquant, réseau, trop de lectures), pas toujours « le token ».
      (e: unknown) => {
        logged("comptable/ecritures", null)(e);
        return { value: null, error: e instanceof PennylaneError ? e.message : "Réessayez dans un instant." };
      },
    ),
    open ? ledgerEntryLines(ctx, est, open).catch(logged("comptable/ecritures", null)) : null,
  ]);
  const list = listed.value;
  const error = listed.error;
  const jname = new Map((codes ?? []).map((j) => [j.id, j.code]));
  const href = (o: Record<string, string>) =>
    `/finance/comptable/ecritures?${new URLSearchParams(Object.fromEntries(Object.entries({ e: est, du: from, au: to, j: journal, ...o }).filter(([, v]) => v)))}`;
  return (
    <>
      {list === null ? (
        <EmptyState title={error ? "Les écritures n'ont pas pu être lues" : "Pennylane n'est pas relié"}>
          {error}
        </EmptyState>
      ) : list.entries.length ? (
        <Card className="p-0">
          <ul className="divide-y divide-border/70">
            {list.entries.map((e) => (
              <li key={e.id}>
                <Link
                  href={href({ voir: open === e.id ? "" : e.id, c: page })}
                  className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-surface-2"
                  data-entry={e.id}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-fg">{e.label || "Écriture"}</p>
                    <p className="text-xs text-muted">
                      {day(e.date)}
                      {e.journalId && jname.get(e.journalId) ? ` · ${jname.get(e.journalId)}` : ""}
                      {e.pieceNumber ? ` · ${e.pieceNumber}` : ""}
                    </p>
                  </div>
                  <span className="text-xs text-accent">{open === e.id ? "Fermer" : "Détail"}</span>
                </Link>
                {open === e.id && !lines && (
                  <p className="px-4 pb-3 text-sm text-muted" role="status">
                    Le détail n&apos;a pas pu être lu dans Pennylane. Réessayez dans un instant.
                  </p>
                )}
                {open === e.id && lines && (
                  <div className="px-4 pb-3">
                    <PhoneTable className="w-full text-sm" data-lines>
                      <thead>
                        <tr className="text-left text-xs text-muted">
                          <th className="py-1 font-medium">Compte</th>
                          <th className="py-1 font-medium">Libellé</th>
                          <th className="py-1 text-right font-medium">Débit</th>
                          <th className="py-1 text-right font-medium">Crédit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lines.map((l, i) => (
                          <tr key={i} className="border-t border-border/60">
                            <td className="num py-1.5">{l.account ?? "—"}</td>
                            <td className="py-1.5">{l.label}</td>
                            <td className="num py-1.5 text-right">{side(l.debit)}</td>
                            <td className="num py-1.5 text-right">{side(l.credit)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </PhoneTable>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <EmptyState title={from > to ? "La date de début est après la date de fin" : "Aucune écriture sur la période"}>
          {from > to ? "Échangez les deux dates, puis relancez." : "Essayez une période plus longue."}
        </EmptyState>
      )}
      {list?.next && (
        <div className="mt-4 flex justify-end">
          <Link
            href={href({ c: list.next })}
            className="h-10 rounded-lg border border-border px-4 py-2 text-sm font-semibold"
          >
            Suivantes
          </Link>
        </div>
      )}
    </>
  );
}
