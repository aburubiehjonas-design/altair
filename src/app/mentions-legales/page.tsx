import type { Metadata } from "next";
import type { ReactNode } from "react";
import { LegalPage, Value } from "@/components/legal/legal-page";
import { EDITOR, HOST } from "@/lib/site/legal";
import { formatPhone } from "@/lib/contact";

export const metadata: Metadata = {
  title: "Mentions légales",
  description:
    "Éditeur, hébergeur et contact d'ALTAIR, logiciel de gestion de restaurant : société AJM, siège, immatriculation, téléphone et e-mail.",
  alternates: { canonical: "/mentions-legales" },
};

const LIEN = "inline-flex min-h-6 items-center break-all text-accent hover:underline pointer-coarse:min-h-11";
const Lignes = ({ children }: { children: ReactNode }) => <dl className="divide-y divide-border">{children}</dl>;
/** Intitulé à gauche, valeur à droite (l'un sous l'autre au téléphone). */
const Ligne = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="py-2.5 sm:flex sm:items-center sm:gap-4">
    <dt className="shrink-0 text-sm text-muted sm:w-56">{label}</dt>
    <dd className="min-w-0">{children}</dd>
  </div>
);
const Telephone = ({ n }: { n: string }) => (
  <a href={`tel:${n.replace(/\s/g, "")}`} className={LIEN}>
    {formatPhone(n) || n}
  </a>
);

/** Mentions légales (LCEN, loi n° 2004-575 du 21 juin 2004, art. 1-1 et 6 ; v0.412, audit REG-001). */
export default function MentionsLegalesPage() {
  const e = EDITOR;
  return (
    <LegalPage title="Mentions légales">
      <section>
        <h2>Éditeur</h2>
        <Lignes>
          <Ligne label="Société">
            {e.name}, <Value v={e.form} what="forme juridique" />, au capital de{" "}
            <Value v={e.capital} what="capital social" />
          </Ligne>
          <Ligne label="Immatriculation">
            <Value v={e.registration} what="SIREN ou numéro RCS" />
          </Ligne>
          <Ligne label="TVA intracommunautaire">
            <Value v={e.vatNumber} what="numéro de TVA" />
          </Ligne>
          <Ligne label="Siège">
            <Value v={e.address} what="adresse du siège" />
          </Ligne>
          <Ligne label="Téléphone">{e.phone ? <Telephone n={e.phone} /> : <Value v={null} what="téléphone" />}</Ligne>
          <Ligne label="E-mail">
            {e.email ? (
              <a href={`mailto:${e.email}`} className={LIEN}>
                {e.email}
              </a>
            ) : (
              <Value v={null} what="e-mail de contact" />
            )}
          </Ligne>
          <Ligne label="Directeur de la publication">
            <Value v={e.publicationDirector} what="nom du directeur de la publication" />
          </Ligne>
        </Lignes>
      </section>
      <section>
        <h2>Hébergeur</h2>
        <Lignes>
          <Ligne label="Société">
            {HOST.name}, {HOST.detail}
          </Ligne>
          <Ligne label="Adresse">{HOST.address}</Ligne>
          <Ligne label="Téléphone">
            <Telephone n={HOST.phone} />
          </Ligne>
        </Lignes>
      </section>
      <section>
        <h2>Propriété</h2>
        <p>
          ALTAIR (logiciel, code, nom, logo, textes et design) appartient à la société {e.name}. Toute reproduction ou
          utilisation sans son accord écrit est interdite (Code de la propriété intellectuelle, art. L122-4 et L335-2).
          Les données saisies par un restaurant restent les siennes.
        </p>
      </section>
      <section>
        <h2>Données personnelles</h2>
        <p>
          Voir la{" "}
          <a href="/confidentialite" className="text-accent hover:underline">
            politique de confidentialité
          </a>
          .
        </p>
      </section>
    </LegalPage>
  );
}
