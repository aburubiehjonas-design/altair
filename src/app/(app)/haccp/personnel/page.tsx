import type { Metadata } from "next";
import { PhoneFold } from "@/components/ui/phone-fold";
import Link from "next/link";
import { CheckCircle2, CircleAlert, GraduationCap, PenLine } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { equipeDansHaccp } from "@/lib/haccp/hors-pack";
import { viewOf } from "@/lib/modules/packs";
import { hasPermission } from "@/lib/auth/permissions";
import { personnelBoard, renfortsASigner } from "@/lib/services/haccp/haccp-personnel";
import { HYGIENE_RULES, HYGIENE_TRAINING_SOURCE, newcomerSteps, trainingObligationMet } from "@/lib/haccp/personnel";
import { addDays, frDate } from "@/lib/team/development";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { AjouterPersonneForm, ProofForm, RetirerPersonneForm, RenewalForm, SignRulesForm } from "./forms";
import { pluriel } from "@/lib/format/pluriel";
import { lireMessage } from "@/lib/web/message-signe";

export const metadata: Metadata = { title: "Personnel et hygiène" };

const fmtSigned = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });

/**
 * HACCP › Personnel (v0.387) : ce que le contrôleur demande (au moins une personne formée, l'attestation) et ce que
 * l'équipe fait (lire et signer les règles d'hygiène). Sur la tablette : la liste des noms à signer d'abord.
 */
export default async function HaccpPersonnelPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canRecord = hasPermission(s.ctx, "haccp.record"),
    canManage = hasPermission(s.ctx, "haccp.manage");
  // Tour 27 : la page Équipe est fermée à un restaurant qui n'a que le HACCP ; l'équipe se tient alors ici.
  const gereEquipe = !s.tablet && hasPermission(s.ctx, "team.manage") && equipeDansHaccp(viewOf(s.org!));
  const today = todayParis();
  const board = est ? await personnelBoard(s.ctx, est.id, today) : null;
  const q = est ? `?e=${est.id}` : "";
  const signerId = typeof sp.signer === "string" ? sp.signer : null;
  const renforts = est && canRecord ? await renfortsASigner(s.ctx, est.id, today) : [];
  const signer = [...(board?.rows ?? []), ...renforts].find((r) => r.employeeId === signerId) ?? null;
  const merci = lireMessage(s.user.id, sp.signe);
  const st = board?.status;
  const aSigner = [
    ...(st?.toSign ?? []).map((p) => ({ ...p, etat: p.resign ? "Règles mises à jour" : "À signer" })),
    ...renforts.map((p) => ({ ...p, etat: "En renfort, à signer" })),
  ];
  // HACCP-004 : une seule personne formée suffit par établissement ; on le dit clairement.
  const met = st ? trainingObligationMet(st) : false;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Personnel et hygiène"
        description="Formation hygiène et règles signées."
        actions={
          s.tablet ? undefined : (
            <EstablishmentPicker
              action="/haccp/personnel"
              establishments={scope.establishments}
              selected={est?.id ?? ""}
            />
          )
        }
      />
      {!est || !board || !st ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="space-y-6">
          {merci && !signer && <Alert tone="success" title={merci} />}
          {signer && canRecord ? (
            <Card id="signer" className="mx-auto max-w-3xl">
              <CardTitle
                action={
                  <Link
                    href={`/haccp/personnel${q}`}
                    className="inline-flex min-h-11 items-center text-sm text-accent hover:underline"
                  >
                    Annuler
                  </Link>
                }
              >
                {signer.name}
              </CardTitle>
              <SignRulesForm
                establishmentId={est.id}
                employee={{ id: signer.employeeId, name: signer.name }}
                rules={HYGIENE_RULES}
              />
            </Card>
          ) : null}

          <section
            aria-label="État du personnel"
            data-personnel-tone={st.tone}
            className={`flex items-start gap-4 rounded-2xl border p-4 shadow-xs ${st.tone === "danger" ? "border-danger/40 bg-danger/6" : st.tone === "warning" ? "border-warning/40 bg-warning/6" : "border-success/35 bg-success/6"}`}
          >
            {st.tone === "success" ? (
              <CheckCircle2 className="mt-0.5 h-7 w-7 shrink-0 text-success" aria-hidden />
            ) : (
              <CircleAlert
                className={`mt-0.5 h-7 w-7 shrink-0 ${st.tone === "danger" ? "text-danger" : "text-warning"}`}
                aria-hidden
              />
            )}
            <div className="min-w-0 space-y-1">
              {met ? (
                <>
                  <p
                    className="flex flex-wrap items-center gap-2 text-lg font-semibold leading-snug"
                    data-obligation={st.proven > 0 ? "remplie" : "declaree"}
                  >
                    Formation hygiène{" "}
                    {/* Audit ChatGPT OPS-05 : « remplie » seulement avec une attestation jointe, sinon « déclarée ». */}
                    {st.proven > 0 ? (
                      <Badge tone="success">Obligation remplie</Badge>
                    ) : (
                      <Badge tone="warning">Déclarée, attestation à joindre</Badge>
                    )}
                  </p>
                  <p className="text-sm text-muted">
                    1 personne formée suffit. {pluriel(st.trained, "formée")} sur {st.staff}.
                  </p>
                </>
              ) : (
                <p className="text-lg font-semibold leading-snug" data-obligation="manquante">
                  {st.staff === 0
                    ? "Aucun salarié enregistré dans cet établissement."
                    : "Personne n'est formé à l'hygiène (1 personne minimum)."}
                </p>
              )}
              <p className="text-sm text-muted">
                Règles signées&nbsp;: {st.signed}/{st.staff}
                {st.withoutProof ? ` · ${pluriel(st.withoutProof, "attestation")} à photographier` : ""}
              </p>
            </div>
          </section>

          {st.renewals.length > 0 && (
            <Alert
              tone={st.renewals.some((r) => r.state === "rappel_depasse") ? "danger" : "warning"}
              title="Recyclage à prévoir"
            >
              {st.renewals
                .map(
                  (r) =>
                    `${r.name} : ${r.state === "rappel_depasse" ? "rappel dépassé depuis le" : "rappel le"} ${frDate(r.validUntil)}`,
                )
                .join(" · ")}
            </Alert>
          )}

          {canRecord && aSigner.length > 0 && !signer && (
            <Card>
              <CardTitle>{`Touchez votre nom pour signer (${aSigner.length})`}</CardTitle>
              <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3" data-to-sign>
                {aSigner.map((p) => (
                  <li key={p.employeeId}>
                    <Link
                      href={`/haccp/personnel${q}${q ? "&" : "?"}signer=${p.employeeId}#signer`}
                      className="flex min-h-14 items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 shadow-xs touch-manipulation hover:bg-surface-2"
                    >
                      <PenLine className="h-5 w-5 shrink-0 text-accent" aria-hidden />
                      <span className="min-w-0">
                        <span className="block font-semibold">{p.name}</span>
                        <span className="block text-xs text-muted">{p.etat}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {/* HX-33 : accueil hygiène d'un nouveau salarié, le minimum en 3 gestes. */}
          <PhoneFold label="Accueillir une recrue en 3 gestes">
            <Card data-newcomer>
              <CardTitle>Nouveau salarié</CardTitle>
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                {newcomerSteps(met).map((x) => (
                  <li key={x.title}>
                    <span className="font-medium">{x.title} :</span> <span className="text-muted">{x.text}</span>
                  </li>
                ))}
              </ol>
            </Card>
          </PhoneFold>

          <Card>
            <CardTitle>Équipe</CardTitle>
            {!board.rows.length ? (
              <EmptyState title="Aucun salarié">
                {gereEquipe
                  ? "Ajoutez votre équipe ci-dessous : chacun touchera son prénom sur la tablette."
                  : s.tablet || equipeDansHaccp(viewOf(s.org!))
                    ? "Demandez à votre responsable d'ajouter l'équipe."
                    : "Ajoutez d'abord vos salariés dans Équipe."}
              </EmptyState>
            ) : (
              <div className="overflow-x-auto">
                <table data-cartes className={tableClass}>
                  <thead>
                    <tr>
                      <th>Salarié</th>
                      <th>Formation</th>
                      <th>Attestation</th>
                      <th>Rappel</th>
                      <th>Accueil (règles signées)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {board.rows.map((r) => (
                      <tr key={r.employeeId} data-staff-row={r.employeeId}>
                        <td>
                          <span className="font-medium">{r.name}</span>
                          <span className="block text-xs text-muted">{r.team}</span>
                          {gereEquipe && <RetirerPersonneForm employeeId={r.employeeId} name={r.name} />}
                        </td>
                        <td data-label="Formation">
                          {r.training ? (
                            <>
                              <Badge tone="success">Formé</Badge>
                              <span className="mt-1 block text-xs text-muted">
                                {r.training.doneOn ? frDate(r.training.doneOn) : "Donnée manquante"}
                              </span>
                            </>
                          ) : met ? (
                            <span className="text-xs text-muted">Pas obligatoire</span>
                          ) : (
                            <Badge tone="neutral">Non formé</Badge>
                          )}
                        </td>
                        <td data-label="Attestation" data-vide={r.training ? undefined : ""}>
                          {r.training?.fileTrainingId && s.tablet ? (
                            <span className="text-xs text-muted">Enregistrée</span>
                          ) : r.training?.fileTrainingId ? (
                            <a
                              href={`/haccp/personnel/attestation/${r.training.fileTrainingId}`}
                              target="_blank"
                              rel="noopener"
                              className="inline-flex min-h-11 items-center text-sm text-accent hover:underline"
                            >
                              Voir
                            </a>
                          ) : r.training ? (
                            <span className="text-xs font-semibold text-warning">À photographier</span>
                          ) : (
                            <span className="text-xs text-muted">—</span>
                          )}
                        </td>
                        <td data-label="Rappel" data-vide={r.training ? undefined : ""}>
                          {r.training ? (
                            canManage ? (
                              <details>
                                <summary className="cursor-pointer text-sm">
                                  {r.training.validUntil ? frDate(r.training.validUntil) : "Aucun"}
                                </summary>
                                <div className="mt-2">
                                  <RenewalForm
                                    establishmentId={est.id}
                                    trainingId={r.training.id}
                                    validUntil={r.training.validUntil}
                                    min={r.training.doneOn ? addDays(r.training.doneOn, 1) : today}
                                  />
                                </div>
                              </details>
                            ) : (
                              <span className="text-sm">
                                {r.training.validUntil ? frDate(r.training.validUntil) : "Aucun"}
                              </span>
                            )
                          ) : (
                            <span className="text-xs text-muted">—</span>
                          )}
                        </td>
                        <td data-label="Accueil (règles signées)">
                          {r.signedAt && r.signedVersion === board.version && s.tablet ? (
                            <span className="text-sm text-success">Signé {fmtSigned(r.signedAt)}</span>
                          ) : r.signedAt && r.signedVersion === board.version ? (
                            <a
                              href={`/haccp/personnel/signature/${r.employeeId}`}
                              target="_blank"
                              rel="noopener"
                              className="inline-flex min-h-11 items-center text-sm text-success hover:underline"
                            >
                              Signé {fmtSigned(r.signedAt)}
                            </a>
                          ) : canRecord ? (
                            <Link
                              href={`/haccp/personnel${q}${q ? "&" : "?"}signer=${r.employeeId}#signer`}
                              aria-label={`Signer pour ${r.name}`}
                              className="inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline"
                            >
                              Signer
                            </Link>
                          ) : (
                            <span className="text-xs text-warning">À signer</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {gereEquipe && (
            <Card data-ajouter-personne>
              <CardTitle>Ajouter une personne</CardTitle>
              <AjouterPersonneForm establishmentId={est.id} />
            </Card>
          )}

          <div
            className={
              canManage && board.rows.length > 0 ? "grid grid-cols-1 gap-6 xl:grid-cols-2 xl:items-start" : undefined
            }
          >
            {canManage && board.rows.length > 0 && (
              <Card id="attestation" className="scroll-mt-20">
                <CardTitle>
                  <span className="inline-flex items-center gap-2">
                    <GraduationCap className="h-5 w-5 text-accent" aria-hidden />
                    Ajouter une attestation
                  </span>
                </CardTitle>
                <ProofForm
                  establishmentId={est.id}
                  staff={board.rows.map((r) => ({ id: r.employeeId, name: r.name }))}
                  today={today}
                />
              </Card>
            )}

            <Card>
              <CardTitle hint={`Version ${board.version}`}>Règles d&apos;hygiène</CardTitle>
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                {HYGIENE_RULES.map((r) => (
                  <li key={r.title}>
                    <span className="font-medium">{r.title} :</span> <span className="text-muted">{r.text}</span>
                  </li>
                ))}
              </ol>
            </Card>
          </div>
          <p className="text-xs text-muted">{HYGIENE_TRAINING_SOURCE}</p>
        </div>
      )}
    </>
  );
}
