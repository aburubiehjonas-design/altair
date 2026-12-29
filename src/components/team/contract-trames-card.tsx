import { deNom } from "@/lib/format/lieu";
import { PhoneTable } from "@/components/ui/phone-table";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { listTrames } from "@/lib/services/team/contract-trames";
import { ActionForm } from "@/components/ui/action-form";
import { PhoneFold } from "@/components/ui/phone-fold";
import { PhoneMore } from "@/components/ui/phone-more";
import { cn } from "@/components/ui/cn";
import { Badge, Card, CardTitle, fileInputClass, tableClass } from "@/components/ui/primitives";
import { deleteTrameAction, uploadTramesAction } from "@/app/(app)/equipe/employeur/trames-actions";

const small =
  "inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-fg hover:border-accent hover:text-accent disabled:opacity-50";
const when = (d: Date) =>
  d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });

/**
 * Trames de contrat de l'établissement (v0.656, demande de Jonas du 20/12) : chaque établissement dépose les siennes,
 * rien n'est partagé. Sans trame pour un poste, le CDI suit le modèle de contrat d'ALTAIR.
 * Déposer, relire le Word et retirer demandent « gérer l'équipe » : en lecture seule (comptable, contrôleur), ces gestes
 * ne sont pas montrés, ils finissaient sur « Accès refusé » (audit 360° C11-072).
 */
export async function ContractTramesCard({
  ctx,
  establishmentId,
  className,
  wide = false,
}: {
  ctx: AccessContext;
  establishmentId: string;
  className?: string;
  /** Page entière : sur grand écran, le dépôt à gauche et les postes à côté (C02-201). */
  wide?: boolean;
}) {
  const rows = await listTrames(ctx, establishmentId);
  const canManage = hasPermission(ctx, "team.manage");
  const done = rows.filter((r) => r.trame).length;
  return (
    <Card className={className} id="trames-contrat" data-trames-card>
      <div className={wide ? "xl:grid xl:grid-cols-[22rem_minmax(0,1fr)] xl:gap-8" : undefined}>
        <div>
          <CardTitle hint={`${done} / ${rows.length} postes avec une trame`}>
            Trames de contrat de l&apos;établissement
          </CardTitle>
          <p className="mb-3 text-sm text-muted">
            Vos propres CDI Word, un par poste, zones à compléter en rouge. Sur un CDI de 35, 39 ou 42 h, ALTAIR remplit
            la trame du poste (salarié, durée, salaire, société). Sans trame, le modèle de contrat ALTAIR est utilisé.
            Vos trames ne sont visibles que dans cet établissement.
          </p>
          {canManage && (
            <ActionForm
              action={uploadTramesAction}
              hidden={{ establishmentId }}
              submit="Déposer"
              large
              pending="Contrôle des trames…"
              reset
            >
              <input
                type="file"
                name="files"
                multiple
                accept=".zip,.docx,application/zip,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className={cn("block w-full rounded-btn border border-border bg-field px-3 text-sm", fileInputClass)}
                aria-label="Zip ou fichiers Word des trames"
              />
              <p className="text-xs text-muted">
                Un zip ou des fichiers .docx : ALTAIR reconnaît le poste écrit à l&apos;article 2, vérifie chaque zone
                rouge, et la trame déposée remplace celle du même poste.
              </p>
            </ActionForm>
          )}
        </div>
        {/* Une vingtaine de postes : au téléphone, la liste est repliée et son titre dit où en est l'établissement (audit 360° C07-014). */}
        <PhoneFold
          label={`Les ${rows.length} postes : ${done} avec votre trame`}
          className={wide ? "mt-4 min-w-0 xl:mt-0" : "mt-4"}
        >
          <PhoneMore count={rows.length} step={10}>
            <div className="overflow-x-auto">
              <PhoneTable className={tableClass} data-trames>
                <thead>
                  <tr>
                    <th>N°</th>
                    <th>Poste</th>
                    <th>Classification</th>
                    <th>Trame</th>
                    {canManage && (
                      <th>
                        <span className="sr-only">Actions</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.position} data-trame-poste={r.position}>
                      <td className="!min-w-0 text-muted">{String(r.number).padStart(2, "0")}</td>
                      <td>
                        <p className="font-medium">{r.position}</p>
                        <p className="text-xs text-muted">{r.pole}</p>
                      </td>
                      <td className="text-xs">{r.expected}</td>
                      <td>
                        {r.trame ? (
                          <>
                            <Badge tone="success">Déposée</Badge>
                            <p className="mt-1 text-xs text-muted">
                              {r.trame.fileName} · {when(r.trame.uploadedAt)}
                            </p>
                            {r.trame.trameTitle !== r.position && (
                              <p className="text-xs text-muted">Intitulé de la trame : {r.trame.trameTitle}</p>
                            )}
                          </>
                        ) : (
                          <Badge tone="neutral">Modèle ALTAIR</Badge>
                        )}
                      </td>
                      {canManage && (
                        <td>
                          {r.trame && (
                            <div className="flex gap-1.5">
                              <a
                                href={`/equipe/employeur/trame?${new URLSearchParams({ e: establishmentId, poste: r.position }).toString()}`}
                                className={small}
                              >
                                Word
                              </a>
                              <ActionForm
                                action={deleteTrameAction}
                                hidden={{ establishmentId, position: r.position }}
                                submit="Retirer"
                                pending="…"
                                buttonClass={small}
                                className="space-y-0"
                                confirm={`Retirer la trame ${deNom(r.position)} ? Ce poste reprendra le modèle ALTAIR.`}
                              />
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </PhoneTable>
            </div>
          </PhoneMore>
        </PhoneFold>
      </div>
    </Card>
  );
}
