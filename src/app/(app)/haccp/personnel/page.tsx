import { fmtDateTime } from "@/lib/format/date-heure";
import type { Metadata } from "next";
import { PhoneFold } from "@/components/ui/phone-fold";
import Link from "next/link";
import { GraduationCap, PenLine } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { equipeDansHaccp } from "@/lib/haccp/hors-pack";
import { viewOf } from "@/lib/modules/packs";
import { hasPermission } from "@/lib/auth/permissions";
import { personnelBoard, personnesRetirees, renfortsASigner } from "@/lib/services/haccp/haccp-personnel";
import { HYGIENE_RULES, HYGIENE_TRAINING_SOURCE, newcomerSteps, trainingObligationMet } from "@/lib/haccp/personnel";
import { todayParis } from "@/lib/web/scope";
import { Alert, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { AjouterPersonneForm, ProofForm, RemettrePersonneForm, SignRulesForm } from "./forms";
import { lireMessage } from "@/lib/web/message-signe";
import { EtatDuPersonnel } from "./etat";
import { TableauEquipe } from "./equipe";

export const metadata: Metadata = { title: "Personnel et hygiène" };

/** Attestations de l'équipe. */
function EquipeCard({
  board,
  gereEquipe,
  s,
  q,
  today,
  met,
  canManage,
  canRecord,
  est,
}: {
  board: NonNullable<Awaited<ReturnType<typeof personnelBoard>> | null>;
  gereEquipe: boolean;
  s: Awaited<ReturnType<typeof requirePage>>;
  q: string;
  today: string;
  met: boolean;
  canManage: boolean;
  canRecord: boolean;
  est: { id: string; name: string; companyName: string; city: string | null; postalCode: string | null };
}) {
  return (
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
        <TableauEquipe
          {...{ board, q, today, met, canManage, canRecord, gereEquipe }}
          estId={est.id}
          tablet={!!s.tablet}
        />
      )}
    </Card>
  );
}

/** Ajouter une attestation de formation. */
function AjouterAttestation({
  canManage,
  board,
  est,
  today,
}: {
  canManage: boolean;
  board: NonNullable<Awaited<ReturnType<typeof personnelBoard>> | null>;
  est: { id: string; name: string; companyName: string; city: string | null; postalCode: string | null };
  today: string;
}) {
  return (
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
  );
}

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
  const retirees = est && gereEquipe ? await personnesRetirees(s.ctx, est.id) : [];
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

          <EtatDuPersonnel st={st} met={met} />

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

          <EquipeCard
            board={board}
            gereEquipe={gereEquipe}
            s={s}
            q={q}
            today={today}
            met={met}
            canManage={canManage}
            canRecord={canRecord}
            est={est}
          />

          {gereEquipe && (
            <Card data-ajouter-personne>
              <CardTitle>Ajouter une personne</CardTitle>
              <AjouterPersonneForm establishmentId={est.id} />
              {retirees.length > 0 && (
                <details className="mt-4 border-t border-border pt-2" data-personnes-retirees>
                  <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-muted">
                    Personnes retirées ({retirees.length})
                  </summary>
                  <ul className="divide-y divide-border">
                    {retirees.map((r) => (
                      <li key={r.employeeId} className="flex items-center justify-between gap-3 py-1 text-sm">
                        <span className="min-w-0 wrap-anywhere">
                          {r.name}
                          <span className="block text-xs text-muted">Retirée le {fmtDateTime(r.archivedAt)}</span>
                        </span>
                        <RemettrePersonneForm employeeId={r.employeeId} name={r.name} />
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </Card>
          )}

          <AjouterAttestation canManage={canManage} board={board} est={est} today={today} />
          <p className="text-xs text-muted">{HYGIENE_TRAINING_SOURCE}</p>
        </div>
      )}
    </>
  );
}
