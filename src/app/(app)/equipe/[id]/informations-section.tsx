import Link from "next/link";
import { DEFAULT_TEAMS, formatIban } from "@/lib/team/hr";
import { Card, CardTitle } from "@/components/ui/primitives";
import { IdCard, Smartphone } from "lucide-react";
import { EmployeeForm } from "../employee-form";
import { nextMedicalVisit } from "@/lib/team/medical-visit";
import { employeeWorkPermits } from "@/lib/team/work-permits";
import { formatPhone, telHref } from "@/lib/contact";
import { day, GENDER, Row } from "./fiche-format";
import type { EmployeeView } from "./view-data";

/** Onglet Informations personnelles (lecture ou modification). */
export function InformationsSection({ v }: { v: EmployeeView }) {
  const { sp, tab, data, canManage, e, ests, teams, nightWorker } = v;
  const visit = nextMedicalVisit({
    last: e.medicalVisitDate,
    next: e.medicalVisitNextDue,
    reinforced: e.reinforcedMedical,
    disability: e.disability,
    night: nightWorker,
  });
  return (
    <>
      {tab === "informations" &&
        (sp.modifier === "1" && canManage ? (
          <Card className="max-w-4xl">
            <CardTitle
              action={
                <Link href={`/equipe/${e.id}`} className="text-xs text-muted hover:text-fg">
                  Annuler
                </Link>
              }
            >
              Modifier la fiche
            </CardTitle>
            <EmployeeForm
              employee={{ ...e, id: e.id }}
              establishments={ests.map((r) => ({ id: r.e.id, name: r.e.name }))}
              teams={[...new Set([...teams, ...DEFAULT_TEAMS])]}
              canSensitive={data.canSeeSensitive}
              masked={{ socialSecurity: data.socialSecurity, iban: data.iban }}
            />
          </Card>
        ) : (
          <div className="grid gap-6 xl:grid-cols-2">
            <Card>
              <CardTitle>
                <span className="inline-flex items-center gap-3">
                  <span aria-hidden className="grid h-10 w-9 place-items-center rounded-btn bg-accent-soft text-accent">
                    <IdCard className="h-4 w-4" />
                  </span>
                  État civil
                </span>
              </CardTitle>
              <dl>
                <Row label="Prénom">{e.firstName}</Row>
                <Row label="Nom de naissance">{e.birthName}</Row>
                {e.lastName !== e.birthName && <Row label="Nom d'usage">{e.lastName}</Row>}
                {!data.canSeeCivil && (
                  <Row label="Autres informations">
                    Réservées aux personnes qui gèrent les dossiers de l&apos;équipe
                  </Row>
                )}
                {data.canSeeCivil && (
                  <>
                    <Row label="Genre">{e.gender ? GENDER[e.gender] : null}</Row>
                    <Row label="Naissance">
                      {e.birthDate
                        ? `${day(e.birthDate)}${e.birthPlace ? ` à ${e.birthPlace}` : ""}${e.birthDepartment ? ` [${e.birthDepartment}]` : ""}${e.birthCountry ? ` (${e.birthCountry})` : ""}`
                        : null}
                    </Row>
                    <Row label="Nationalité">{e.nationality}</Row>
                    <Row label="Situation familiale">{e.familySituation}</Row>
                  </>
                )}
                {data.canSeeSensitive &&
                  employeeWorkPermits(e).map((p, i) => (
                    <Row key={i} label={i === 0 ? "Autorisation de travail" : ""}>
                      {[
                        p.type,
                        p.number ? `n° ${p.number}` : null,
                        p.validFrom ? `du ${day(p.validFrom)}` : null,
                        p.expiry ? `jusqu'au ${day(p.expiry)}` : null,
                        p.authorizationDate ? `autorisée le ${day(p.authorizationDate)}` : null,
                        p.pending ? "pas encore reçue" : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Row>
                  ))}
              </dl>
            </Card>
            <Card>
              <CardTitle>
                <span className="inline-flex items-center gap-3">
                  <span aria-hidden className="grid h-10 w-9 place-items-center rounded-btn bg-accent-soft text-accent">
                    <Smartphone className="h-4 w-4" />
                  </span>
                  Coordonnées
                </span>
              </CardTitle>
              <dl>
                <Row label="E-mail">
                  {e.email && (
                    <a href={`mailto:${e.email}`} className="hover:text-accent">
                      {e.email}
                    </a>
                  )}
                </Row>
                <Row label="Téléphone">
                  {e.phone && (
                    <a href={telHref(e.phone)} className="hover:text-accent">
                      {formatPhone(e.phone)}
                    </a>
                  )}
                </Row>
                {data.canSeeCivil && (
                  <Row label="Adresse">
                    {e.addressLine || e.city
                      ? [e.addressLine, [e.postalCode, e.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")
                      : null}
                  </Row>
                )}
              </dl>
            </Card>
            {data.canSeeCivil && (
              <Card>
                <CardTitle
                  hint="Chiffrées sur le serveur"
                  action={
                    (data.canSeeSensitive && (data.socialSecurity || data.iban)) || data.assistanceMasked ? (
                      sp.voir === "1" ? (
                        <Link href={`/equipe/${e.id}`} className="text-xs text-muted hover:text-fg">
                          Masquer
                        </Link>
                      ) : (
                        <Link href={`/equipe/${e.id}?voir=1`} className="text-xs text-accent hover:underline">
                          Afficher en clair
                        </Link>
                      )
                    ) : undefined
                  }
                >
                  Sécurité sociale et banque
                </CardTitle>
                {data.assistanceMasked && (
                  <p className="mb-2 text-xs text-muted" data-assistance-masque>
                    Assistance ALTAIR : NIR, IBAN, titre de séjour et santé sont masqués. « Afficher en clair » est
                    inscrit au journal du restaurant.
                  </p>
                )}
                <dl>
                  <Row label="N° de sécurité sociale">
                    {data.socialSecurity && <span className="num">{data.socialSecurity}</span>}
                  </Row>
                  <Row label="IBAN">
                    {data.iban && (
                      <span className="num">
                        {sp.voir === "1" && data.canSeeSensitive ? formatIban(data.iban) : data.iban}
                      </span>
                    )}
                  </Row>
                  <Row label="BIC">{e.bic}</Row>
                  <Row label="Titulaire du compte">{e.accountHolder}</Row>
                </dl>
                {sp.voir === "1" && data.canSeeSensitive && (
                  <p className="mt-2 text-xs text-muted">Cette consultation est inscrite au journal d&apos;audit.</p>
                )}
              </Card>
            )}
            <Card id="sante" className="scroll-mt-24">
              <CardTitle>Santé et urgence</CardTitle>
              <dl>
                {(data.canSeeSensitive || data.assistanceMasked) && (
                  <>
                    <Row label="Handicap (RQTH)">
                      {data.assistanceMasked ? "Masqué pendant l'assistance" : e.disability ? "Oui" : "Non"}
                    </Row>
                    <Row label="Suivi médical">
                      {data.assistanceMasked
                        ? "Masqué pendant l'assistance"
                        : e.reinforcedMedical
                          ? "Renforcé"
                          : "Simple"}
                    </Row>
                  </>
                )}
                {data.canSeeSensitive && (
                  <Row label="Dernière visite">{e.medicalVisitDate ? day(e.medicalVisitDate) : null}</Row>
                )}
                {data.canSeeSensitive && (
                  <Row label="Prochaine visite">
                    {visit
                      ? visit.legal
                        ? `au plus tard le ${day(visit.on)}${nightWorker ? " (3 ans, travail de nuit)" : ""}`
                        : day(visit.on)
                      : null}
                  </Row>
                )}
                <Row label="Contact d'urgence">
                  {e.emergencyContact || e.emergencyPhone ? (
                    <>
                      {e.emergencyContact}
                      {e.emergencyPhone && (
                        <>
                          {" "}
                          ·{" "}
                          <a href={telHref(e.emergencyPhone)} className="hover:text-accent">
                            {formatPhone(e.emergencyPhone)}
                          </a>
                        </>
                      )}
                    </>
                  ) : null}
                </Row>
              </dl>
            </Card>
          </div>
        ))}
    </>
  );
}
