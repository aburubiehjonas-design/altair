import { deMois } from "@/lib/home/dates";
import type { Metadata } from "next";
import { ChevronLeft, ChevronRight, Square, SquareCheck } from "lucide-react";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { needsAction, transportBoard, type BoardRow } from "@/lib/services/team/transport";
import { PASS_KINDS, TRANSPORT_STATUSES, addMonths, monthName, type TransportStatus } from "@/lib/team/transport";
import { todayParis } from "@/lib/web/scope";
import { Ailleurs } from "@/components/ui/ailleurs";
import { pluriel } from "@/lib/format/pluriel";
import "@/components/ui/phone-cards.css";
import { PhoneTable } from "@/components/ui/phone-table";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, EmptyState, Input, Label, Select, fileInputClass, tableClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { addPassAction, deletePassAction, refusePassAction, sendRequestsAction, validatePassAction } from "./actions";

export const metadata: Metadata = { title: "RH · Navigo et transports" };

const MONTH = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/;
const fr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const euros = (v: string | null) =>
  v === null ? "—" : `${v.replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, " ")} €`;
const TONE: Record<string, "success" | "warning" | "danger" | "info" | "neutral"> = {
  vert: "success",
  orange: "warning",
  rouge: "danger",
  bleu: "info",
  gris: "neutral",
};
const btn = "inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full px-3 text-xs font-semibold";

/** Titre montré pour le mois affiché : le dernier commencé, pas celui déjà déposé pour un mois suivant. */
function passShown(r: BoardRow, month: string) {
  const live = r.passes.filter((p) => p.review !== "refuse");
  return live.filter((p) => p.coverStart.slice(0, 7) <= month).at(-1) ?? live.at(-1);
}

function validity(live: BoardRow["passes"][number] | undefined) {
  if (!live) return "—";
  return live.coverStart.slice(0, 7) === live.coverEnd.slice(0, 7)
    ? monthName(live.coverStart.slice(0, 7))
    : `${fr(live.coverStart)} → ${fr(live.coverEnd)}`;
}

/**
 * RH › Navigo et transports (audit RH du 20/12, maquette validée) : tous les salariés sur une page, l'état de leur
 * justificatif, le montant à mettre sur la paie et les actions (vérifier, relancer, ajouter). Rien n'est demandé deux fois.
 */
export default async function RhTransportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const today = todayParis();
  const month = typeof sp.mois === "string" && MONTH.test(sp.mois) ? sp.mois : today.slice(0, 7);
  const all = sp.tout === "1";
  const canManage = hasPermission(s.ctx, "team.manage");
  const board = await transportBoard(s.ctx, est.id, month, today);
  const shown = all ? board.rows : board.rows.filter((r) => needsAction(r.status));
  const actionCount = board.rows.filter((r) => needsAction(r.status)).length;
  const openId = typeof sp.salarie === "string" ? sp.salarie : null;
  const sel = board.rows.find((r) => r.employeeId === openId) ?? null;
  const q = (extra: Record<string, string | null>) => {
    const p = new URLSearchParams({ e: est.id, mois: month, ...(all ? { tout: "1" } : {}) });
    for (const [k, v] of Object.entries(extra))
      if (v === null) p.delete(k);
      else p.set(k, v);
    return `/rh/transports?${p.toString()}`;
  };
  const missing = board.totals.manquant + board.totals.expire;
  const tile = (n: number | string, label: string, tone?: "warn" | "ko", wide = false) => (
    <div
      className={cn(
        "min-w-28 rounded-tile border border-border px-3.5 py-2.5",
        wide && "col-span-2",
        tone === "warn" && "border-warning/30 bg-warning/8",
        tone === "ko" && "border-danger/30 bg-danger/8",
      )}
    >
      <b className={cn("block text-lg", tone === "warn" && "text-warning", tone === "ko" && "text-danger")}>{n}</b>
      <span className="text-xs text-muted">{label}</span>
    </div>
  );
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="transports"
      title="Navigo et transports"
      description="Abonnements des salariés, justificatifs et montant à mettre sur la paie. Rien n'est demandé deux fois."
    >
      <div className="mb-4 flex flex-wrap items-center gap-2" data-transport-month>
        <Link
          href={q({ mois: addMonths(month, -1), salarie: null })}
          className={`${btn} border border-border`}
          aria-label="Mois précédent"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden />
        </Link>
        <span className={`${btn} bg-accent text-white`}>{monthName(month)}</span>
        <Link
          href={q({ mois: addMonths(month, 1), salarie: null })}
          className={`${btn} border border-border`}
          aria-label="Mois suivant"
        >
          <ChevronRight className="h-4 w-4" aria-hidden />
        </Link>
        {board.sent && <Badge tone="info">Fin de mois déjà envoyée à la comptable</Badge>}
      </div>
      <Ailleurs
        here={est.id}
        restaurants={scope.establishments}
        count={async (id) => (await transportBoard(s.ctx, id, month, today)).totals.a_verifier}
        label={(n) => `${pluriel(n, "justificatif")} à vérifier`}
        href={(id) => `/rh/transports?e=${id}&mois=${month}`}
      />
      <div className="mb-4 grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap" data-transport-totals>
        {tile(board.totals.valide + board.totals.transmis, "Valides")}
        {tile(board.totals.a_verifier, "À vérifier", board.totals.a_verifier ? "warn" : undefined)}
        {tile(missing, "Manquants ou expirés", missing ? "ko" : undefined)}
        {tile(board.totals.expire_bientot, "Expire bientôt", board.totals.expire_bientot ? "warn" : undefined)}
        {board.totals.a_regulariser > 0 && tile(board.totals.a_regulariser, "À régulariser", "ko")}
        {board.payrollTotal != null &&
          tile(
            euros(board.payrollTotal),
            `Sur la paie ${deMois(monthName(month).split(" ")[0] ?? "")}`,
            undefined,
            !board.totals.a_regulariser,
          )}
      </div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Link
          href={all ? q({ tout: null }) : q({ tout: "1" })}
          className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted hover:text-fg"
          data-transport-filter
        >
          {/* Audit design D-26 (v0.755) : icônes de la bibliothèque au lieu des caractères ☐/☑ et ◀/▶. */}
          {all ? (
            <Square className="h-4 w-4" aria-hidden />
          ) : (
            <SquareCheck className="h-4 w-4 text-accent" aria-hidden />
          )}
          Seulement ceux qui demandent une action ({actionCount})
        </Link>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            {missing + board.totals.expire_bientot > 0 && (
              <ActionForm
                action={sendRequestsAction}
                hidden={{ establishmentId: est.id, month }}
                submit={`Relancer ${missing + board.totals.expire_bientot === 1 ? "le salarié" : `les ${missing + board.totals.expire_bientot}`}`}
                buttonClass={`${btn} bg-accent text-white`}
                className="space-y-0"
              />
            )}
            <Link href={q({ salarie: "nouveau" }) + "#panneau"} className={`${btn} border border-border`}>
              Ajouter un abonnement
            </Link>
          </div>
        )}
      </div>
      <Card>
        {!shown.length ? (
          <p className="text-sm text-muted" data-transport-empty>
            {!board.rows.length
              ? "Aucun salarié sous contrat ce mois-ci."
              : board.rows.every((r) => r.status === "non_concerne")
                ? "Rien à faire ce mois-ci : aucun abonnement n'est suivi."
                : "Rien à faire ce mois-ci : tous les dossiers sont à jour."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <PhoneTable className={tableClass} compact data-transport-table>
              <thead>
                <tr>
                  <th>Salarié</th>
                  <th>Abonnement</th>
                  <th>Validité</th>
                  <th>Justificatif</th>
                  {board.sensitive && <th className="!text-right">Prix · taux</th>}
                  {board.sensitive && <th className="!text-right">Sur la paie</th>}
                  <th>Échéance</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const live = passShown(r, month);
                  const st = TRANSPORT_STATUSES[r.status as TransportStatus];
                  return (
                    <tr key={r.employeeId} data-transport-row={r.name} data-status={r.status}>
                      <td>
                        <b className="font-semibold">{r.name}</b>
                        <span className="block text-xs text-muted">
                          {r.team} · {r.contract}
                        </span>
                      </td>
                      <td data-vide={live ? undefined : ""}>{live?.label ?? "—"}</td>
                      <td className="whitespace-nowrap" data-vide={live ? undefined : ""}>
                        {validity(live)}
                      </td>
                      <td>
                        <Badge tone={TONE[st.tone] ?? "neutral"}>{st.label}</Badge>
                        {/* « Justificatif à vérifier » répéterait l'étiquette « À vérifier » juste au-dessus. */}
                        {r.issues
                          .filter((i) => i !== `Justificatif ${st.label.toLowerCase()}`)
                          .map((i) => (
                            <span key={i} className="block text-xs text-muted">
                              {i}
                            </span>
                          ))}
                        {r.lastRequest && r.lastRequest.month === month && (
                          <span className="block text-xs text-muted">
                            {r.lastRequest.answer === "sans_abonnement"
                              ? "Le salarié a déclaré ne plus avoir d'abonnement"
                              : `Demande envoyée le ${fr(todayParis(r.lastRequest.sentAt)).slice(0, 5)}`}
                          </span>
                        )}
                      </td>
                      {board.sensitive && (
                        <td className="num whitespace-nowrap text-right" data-vide={live?.amount ? undefined : ""}>
                          {live?.amount
                            ? `${euros(live.amount.replace(/(\.\d\d)\d+$/, "$1"))} · ${live.rate?.replace(/\.00$/, "")} %`
                            : "—"}
                        </td>
                      )}
                      {board.sensitive && (
                        <td
                          className="num whitespace-nowrap text-right"
                          data-vide={r.payroll && r.payroll !== "0.00" ? undefined : ""}
                        >
                          {r.payroll && r.payroll !== "0.00" ? euros(r.payroll) : "—"}
                          {r.payrollDetail?.includes("R3261-9") && (
                            <span className="block text-xs text-muted">temps partiel &lt; mi-temps (R3261-9)</span>
                          )}
                        </td>
                      )}
                      <td className="whitespace-nowrap" data-vide={r.coveredUntil ? undefined : ""}>
                        {r.coveredUntil ? fr(r.coveredUntil) : "—"}
                      </td>
                      <td className="whitespace-nowrap text-right">
                        <span className="inline-flex gap-2">
                          {canManage &&
                            (r.status === "manquant" || r.status === "expire" || r.status === "expire_bientot") && (
                              <ActionForm
                                action={sendRequestsAction}
                                hidden={{ establishmentId: est.id, month, employeeId: r.employeeId }}
                                submit="Relancer"
                                buttonClass={`${btn} bg-accent text-white`}
                                className="space-y-0"
                              />
                            )}
                          <Link
                            href={q({ salarie: r.employeeId }) + "#panneau"}
                            className={cn(
                              btn,
                              r.status === "a_verifier"
                                ? "bg-accent text-white"
                                : "border border-border bg-surface hover:bg-surface-2",
                            )}
                          >
                            {r.status === "a_verifier" ? "Vérifier" : "Voir"}
                          </Link>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </PhoneTable>
          </div>
        )}

        {sel && (
          <div id="panneau" className="mt-4 rounded-tile border border-border bg-surface-2/40 p-4" data-transport-panel>
            <div className="mb-3 flex items-center justify-between">
              <p className="font-semibold">{sel.name}</p>
              <Link href={q({ salarie: null })} scroll={false} className="text-sm text-muted hover:text-fg">
                Fermer
              </Link>
            </div>
            {!sel.passes.length && <p className="text-sm text-muted">Aucun abonnement enregistré.</p>}
            <ul className="space-y-3">
              {sel.passes
                .slice()
                .reverse()
                .map((p) => (
                  <li key={p.id} className="rounded-tile border border-border bg-surface p-3" data-pass={p.review}>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <b>{p.label}</b>
                      <span>
                        {fr(p.coverStart)} → {fr(p.coverEnd)}
                      </span>
                      {p.amount && (
                        <span className="num">
                          {euros(p.amount.replace(/(\.\d\d)\d+$/, "$1"))} · {p.rate?.replace(/\.00$/, "")} %
                        </span>
                      )}
                      <Badge tone={p.review === "valide" ? "success" : p.review === "refuse" ? "danger" : "warning"}>
                        {p.review === "valide" ? "Vérifié" : p.review === "refuse" ? "Refusé" : "À vérifier"}
                      </Badge>
                      <span className="text-xs text-muted">
                        {p.source === "salarie" ? "déposé par le salarié" : "saisi par la direction"}
                      </span>
                      {p.fileId && (
                        <a
                          href={`/fichiers/${p.fileId}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs font-semibold underline"
                        >
                          Voir le justificatif
                        </a>
                      )}
                    </div>
                    {p.refusalReason && <p className="mt-1 text-xs text-danger">Motif : {p.refusalReason}</p>}
                    {canManage && p.review === "a_verifier" && (
                      <div className="mt-3 grid gap-3 md:grid-cols-2">
                        <ActionForm
                          action={validatePassAction}
                          hidden={{ passId: p.id }}
                          submit="Valider"
                          className="flex flex-wrap items-end gap-2"
                        >
                          <div>
                            <Label htmlFor={`a-${p.id}`}>Prix</Label>
                            <Input
                              id={`a-${p.id}`}
                              name="amount"
                              defaultValue={p.amount?.replace(/(\.\d\d)\d+$/, "$1").replace(".", ",") ?? ""}
                              inputMode="decimal"
                              placeholder={board.sensitive ? undefined : "Inchangé"}
                              className="w-24"
                            />
                          </div>
                          {/* Le taux enregistré est caché à ce rôle : proposer 50 % le remplaçait (C02-136). */}
                          {board.sensitive && (
                            <div>
                              <Label htmlFor={`r-${p.id}`}>Taux %</Label>
                              <Input
                                id={`r-${p.id}`}
                                name="rate"
                                defaultValue={p.rate?.replace(/\.00$/, "") ?? "50"}
                                className="w-16"
                              />
                            </div>
                          )}
                        </ActionForm>
                        <ActionForm
                          action={refusePassAction}
                          hidden={{ passId: p.id }}
                          submit="Refuser"
                          buttonClass={`${btn} border border-ko-line text-ko`}
                          className="flex flex-wrap items-end gap-2"
                        >
                          <div className="min-w-48 flex-1">
                            <Label htmlFor={`m-${p.id}`} required>
                              Motif (vu par le salarié)
                            </Label>
                            <Input id={`m-${p.id}`} name="reason" maxLength={300} placeholder="Ex. nom illisible" />
                          </div>
                        </ActionForm>
                      </div>
                    )}
                    {canManage && p.review !== "a_verifier" && (
                      <ActionForm
                        action={deletePassAction}
                        hidden={{ passId: p.id }}
                        submit="Supprimer"
                        confirm="Supprimer cet abonnement ? Le justificatif reste dans le dossier du salarié."
                        className="mt-2 space-y-0"
                      />
                    )}
                  </li>
                ))}
            </ul>
          </div>
        )}

        {canManage && (sel || openId === "nouveau") && (
          <div
            id={sel ? undefined : "panneau"}
            className="mt-4 rounded-tile border border-border p-4"
            data-transport-add
          >
            <p className="mb-3 font-semibold">Ajouter un abonnement{sel ? ` pour ${sel.name}` : ""}</p>
            <ActionForm action={addPassAction} submit="Enregistrer" reset className="grid gap-3 md:grid-cols-3">
              {sel ? (
                <input type="hidden" name="employeeId" value={sel.employeeId} />
              ) : (
                <div>
                  <Label htmlFor="t-emp" required>
                    Salarié
                  </Label>
                  <Select id="t-emp" name="employeeId" required>
                    {board.rows.map((r) => (
                      <option key={r.employeeId} value={r.employeeId}>
                        {r.name}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
              <div>
                <Label htmlFor="t-kind" required>
                  Abonnement
                </Label>
                <Select id="t-kind" name="kind" defaultValue="navigo_mois">
                  {PASS_KINDS.map((k) => (
                    <option key={k.code} value={k.code}>
                      {k.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="t-amount" required>
                  Prix payé (€)
                </Label>
                <Input id="t-amount" name="amount" inputMode="decimal" placeholder="Ex. 90,80" required />
              </div>
              <div>
                <Label htmlFor="t-start" required>
                  Valable du
                </Label>
                <Input id="t-start" name="coverStart" type="date" defaultValue={`${month}-01`} required />
              </div>
              <div>
                <Label htmlFor="t-end" required>
                  au
                </Label>
                <Input id="t-end" name="coverEnd" type="date" required />
              </div>
              <div>
                <Label
                  htmlFor="t-rate"
                  aide="La part de l'abonnement de transport en commun que le restaurant rembourse : au moins 50 %, c'est la loi."
                >
                  Pris en charge (%)
                </Label>
                <Input id="t-rate" name="rate" defaultValue="50" inputMode="decimal" />
              </div>
              <div className="md:col-span-2">
                <Label htmlFor="t-file">Justificatif (photo ou PDF)</Label>
                <Input
                  id="t-file"
                  name="file"
                  type="file"
                  accept="application/pdf,image/*"
                  className={fileInputClass}
                />
              </div>
              <label className="flex items-center gap-2 self-end text-sm">
                <input type="checkbox" name="verified" /> J&apos;ai vu le justificatif : compter dans la paie
              </label>
            </ActionForm>
          </div>
        )}
      </Card>
      <p className="mt-3 text-xs text-muted" data-transport-rules>
        Prise en charge minimale 50 % (art. L3261-2, R3261-1). Titre annuel payé par part mensuelle (R3261-4). Temps
        partiel sous le mi-temps : au prorata (R3261-9). Exonération jusqu&apos;à 75 % en 2026. Un justificatif
        n&apos;est jamais validé automatiquement.
      </p>
    </RhShell>
  );
}
