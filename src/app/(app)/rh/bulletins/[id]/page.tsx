import { RestaurantFiche } from "@/components/ui/lien-ici";
import { deMois } from "@/lib/home/dates";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PayslipBatchError, getPayslipBatch } from "@/lib/services/team/payslip-batches";
import { MATCH_REASON_LABEL, monthLabel, needsCheck, type PageMatchReason } from "@/lib/team/payslip-split";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, Input, Label, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { cancelPayslipBatchAction, distributePayslipBatchAction } from "../actions";

export const metadata: Metadata = { title: "RH · Vérifier les bulletins" };

const TONE: Record<PageMatchReason, string> = {
  nir: "text-ok",
  nom: "text-ok",
  verifier: "text-wait-ink-2",
  suite: "text-wait-ink-2",
  homonymes: "text-ko",
  recap: "text-muted",
  aucun: "text-ko",
  illisible: "text-ko",
};

/** Vérification d'un dépôt (v0.400) : une ligne par page, salarié proposé modifiable, puis distribution. */
export default async function PayslipBatchPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("team.sensitive");
  const { id } = await params;
  let data: Awaited<ReturnType<typeof getPayslipBatch>>;
  try {
    data = await getPayslipBatch(s.ctx, id);
  } catch (e) {
    if (e instanceof PayslipBatchError) notFound();
    throw e;
  }
  const { batch: b, employees, alreadyFor } = data;
  const editable = b.status === "a_verifier" && b.hasFile;
  const toSort = b.pages.filter((p) => !p.employeeId && p.reason !== "recap").length;
  const toCheck = b.pages.filter((p) => needsCheck(p.reason)).length;
  const people = new Set(b.pages.map((p) => p.employeeId).filter(Boolean)).size;
  const already = employees.filter((e) => alreadyFor.includes(e.id) && b.pages.some((p) => p.employeeId === e.id));
  // C16-248 : « distribué » laissait croire que tout le monde pouvait lire son bulletin.
  const without = employees
    .filter((e) => !e.hasAccount && b.pages.some((p) => p.employeeId === e.id))
    .map((e) => e.name);
  const name = (id: string | null) => employees.find((e) => e.id === id)?.name ?? "";
  return (
    <>
      <RestaurantFiche id={b.establishmentId} />
      <PageHeader
        eyebrow="RH & Planning"
        title={`Bulletins ${deMois(monthLabel(b.period))}`}
        meta={`${b.fileName} · ${b.pageCount} page${b.pageCount > 1 ? "s" : ""} · ${people} salarié${people > 1 ? "s" : ""} reconnu${people > 1 ? "s" : ""}`}
        actions={
          <Link href={`/rh/bulletins?e=${b.establishmentId}`} className="text-sm font-semibold text-accent underline">
            Retour aux bulletins
          </Link>
        }
      />
      {b.status === "distribue" && (
        <Alert
          tone="success"
          title={`Distribué à ${b.distributedCount} salarié${b.distributedCount > 1 ? "s" : ""}.`}
        />
      )}
      {b.status === "distribue" && without.length > 0 && (
        <div className="mt-3">
          <Alert tone="warning" title={`Sans accès à Mon planning : ${without.join(", ")}.`}>
            Le bulletin est rangé dans le dossier : envoyez-le par e-mail depuis sa fiche, onglet Documents, ou
            remettez-le vous-même.
          </Alert>
        </div>
      )}
      {b.status === "annule" && <Alert tone="info" title="Dépôt annulé." />}
      {editable && (toSort > 0 || toCheck > 0) && (
        <Alert
          tone="warning"
          title={[
            toSort ? `${toSort} page${toSort > 1 ? "s" : ""} à classer` : "",
            toCheck ? `${toCheck} à vérifier` : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        ></Alert>
      )}
      {editable && already.length > 0 && (
        <div className="mt-3">
          <Alert
            tone="info"
            title={`Déjà un bulletin ${deMois(monthLabel(b.period))} pour : ${already.map((e) => e.name).join(", ")}.`}
          />
        </div>
      )}
      <Card className="mt-4">
        <CardTitle>Pages</CardTitle>
        {editable ? (
          <ActionForm
            action={distributePayslipBatchAction}
            hidden={{ batchId: b.id }}
            submit="Distribuer"
            pending="Distribution…"
          >
            <div className="max-w-xs">
              <Label htmlFor="d-period" required>
                Mois de paie
              </Label>
              <Input id="d-period" name="period" type="month" defaultValue={b.period} required />
            </div>
            {[
              {
                key: "check",
                rows: b.pages.filter((p) => (!p.employeeId && p.reason !== "recap") || needsCheck(p.reason)),
                title: null,
              },
              {
                key: "ok",
                rows: b.pages.filter((p) => (p.employeeId && !needsCheck(p.reason)) || p.reason === "recap"),
                title: "Pages reconnues",
              },
            ].map((grp) =>
              !grp.rows.length
                ? null
                : (() => {
                    const table = (
                      <div className="@container overflow-x-auto">
                        {/* Au téléphone, le choix du salarié était hors de l'écran, à droite (C02-167). */}
                        <table className={cn(tableClass, "@max-lg:table-cartes")} data-batch-pages={grp.key}>
                          <thead>
                            <tr>
                              <th>Page</th>
                              <th>Aperçu</th>
                              <th>Reconnaissance</th>
                              <th>Salarié</th>
                            </tr>
                          </thead>
                          <tbody>
                            {grp.rows.map((p) => (
                              <tr
                                key={p.page}
                                data-page={p.page}
                                className={cn(!p.employeeId && p.reason !== "recap" && "[&_td]:bg-ko-mist")}
                              >
                                <td className="whitespace-nowrap">
                                  <b>
                                    <span className="sm:hidden">Page </span>
                                    {p.page}
                                  </b>{" "}
                                  <a
                                    href={`/rh/bulletins/${b.id}/page/${p.page}`}
                                    target="_blank"
                                    rel="noopener"
                                    className="ml-1 text-xs font-semibold text-accent underline"
                                  >
                                    Voir
                                  </a>
                                </td>
                                <td className="col-span-full max-w-88 text-xs text-muted">
                                  {p.excerpt || "(aucun texte)"}
                                </td>
                                <td className={cn("text-xs font-semibold", TONE[p.reason as PageMatchReason])}>
                                  {MATCH_REASON_LABEL[p.reason as PageMatchReason] ?? p.reason}
                                </td>
                                <td className="col-span-full">
                                  <Select
                                    name={`page-${p.page}`}
                                    defaultValue={p.employeeId ?? ""}
                                    aria-label={`Salarié de la page ${p.page}`}
                                    className="min-w-52"
                                  >
                                    <option value="">Ne pas distribuer</option>
                                    {employees.map((e) => (
                                      <option key={e.id} value={e.id}>
                                        {e.name}
                                        {e.archived ? " (sorti)" : ""}
                                        {e.hasAccount ? "" : " · sans accès appli"}
                                      </option>
                                    ))}
                                  </Select>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    );
                    return grp.title ? (
                      <details key={grp.key} open={toSort + toCheck === 0}>
                        <summary className="cursor-pointer text-sm font-semibold text-fg">
                          {grp.title} ({grp.rows.length})
                        </summary>
                        <div className="mt-2">{table}</div>
                      </details>
                    ) : (
                      <div key={grp.key}>{table}</div>
                    );
                  })(),
            )}
          </ActionForm>
        ) : (
          <div className="overflow-x-auto">
            <table className={tableClass} data-batch-pages>
              <thead>
                <tr>
                  <th>Page</th>
                  <th>Salarié</th>
                </tr>
              </thead>
              <tbody>
                {b.pages.map((p) => (
                  <tr key={p.page}>
                    <td>{p.page}</td>
                    <td>
                      {p.employeeId ? (
                        name(p.employeeId) || "Salarié"
                      ) : (
                        <span className="text-muted">Non distribuée</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editable && (
        <div className="mt-4">
          <ActionForm
            action={cancelPayslipBatchAction}
            hidden={{ batchId: b.id, establishmentId: b.establishmentId }}
            submit="Annuler le dépôt"
            confirm="Annuler ? Rien n'est distribué."
            buttonClass="inline-flex h-8 items-center rounded-full border border-ko-line px-4 text-sm font-semibold text-ko"
          />
        </div>
      )}
    </>
  );
}
