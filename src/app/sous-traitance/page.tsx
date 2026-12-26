import type { Metadata } from "next";
import { LegalPage, Value } from "@/components/legal/legal-page";
import { BACKUP_KEEP_DAYS } from "@/lib/privacy/retention";
import { EDITOR, HOST, SUIVI_ERREURS_DEBUT_LABEL } from "@/lib/site/legal";

export const metadata: Metadata = {
  title: "Contrat de sous-traitance des données",
  description:
    "Contrat de sous-traitance des données personnelles entre le restaurant et l'éditeur d'ALTAIR (article 28 du RGPD).",
  alternates: { canonical: "/sous-traitance" },
};

/** Contrat de sous-traitance (RGPD art. 28.3) accepté à l'inscription (v0.412, audit REG-002). */
export default function SousTraitancePage() {
  return (
    <LegalPage
      title="Contrat de sous-traitance des données personnelles"
      essentials={[
        "Les données de votre restaurant ne sont traitées que sur votre instruction, pour faire fonctionner ALTAIR.",
        "Le site et la base sont hébergés en France. Chaque société qui intervient est nommée à l'article 3.",
        "Une violation de données vous est signalée au plus tard dans les 48 heures.",
        "En fin de contrat, vous téléchargez vos données, puis elles sont supprimées dans les 30 jours, sauf obligation légale.",
      ]}
    >
      <section>
        <h2>1. Parties et objet</h2>
        <p>
          Le restaurant client (« responsable de traitement ») confie à {EDITOR.name}, éditeur d&apos;ALTAIR («
          sous-traitant »), l&apos;hébergement et le traitement des données personnelles qu&apos;il enregistre dans
          ALTAIR. Ce contrat applique l&apos;article 28 du RGPD et fait partie des{" "}
          <a href="/cgu" className="text-accent hover:underline">
            conditions d&apos;utilisation
          </a>
          , acceptées à l&apos;inscription.
        </p>
      </section>
      <section>
        <h2>2. Traitement</h2>
        <ul>
          <li>
            <strong>Nature et finalité</strong> : hébergement, calcul et affichage pour la gestion du restaurant
            (hygiène, personnel, planning, pointage, achats, communication).
          </li>
          <li>
            <strong>Personnes concernées</strong> : salariés et candidats, clients, contacts des fournisseurs.
          </li>
          <li>
            <strong>Données</strong> : identité, coordonnées, données de contrat et de temps de travail, numéro de
            sécurité sociale et IBAN (chiffrés), signatures et photos de pointage si activées, distance au restaurant
            lors d&apos;un pointage au téléphone si une zone est fixée, absences, réservations, accords pour la
            newsletter, carte de fidélité et avis des clients ; allergies signalées par un client (donnée de santé,
            utilisée seulement pour le service).
          </li>
          <li>
            <strong>Durée</strong> : celle de l&apos;utilisation d&apos;ALTAIR, puis 30 jours.
          </li>
        </ul>
      </section>
      <section>
        <h2>3. Engagements de l&apos;éditeur</h2>
        <ul>
          <li>
            Ne traiter les données que sur instruction du restaurant, donnée par son usage d&apos;ALTAIR ; prévenir
            s&apos;il pense qu&apos;une instruction est illégale.
          </li>
          {/* Assistance (audit admin AD-15, v0.528) : texte validé par le porteur avant la mise en ligne. */}
          <li data-dpa-assistance>
            N&apos;ouvrir le compte du restaurant que pour l&apos;aider, à sa demande ou pour corriger un problème sur
            son compte ; chaque connexion dure 2 heures au plus et est inscrite à son journal.
          </li>
          <li>
            Garder les données confidentielles ; seules les personnes qui en ont besoin y accèdent, tenues au secret.
          </li>
          <li>
            Sécurité (article 32) : chiffrement des échanges et des données sensibles, isolement de chaque restaurant,
            journal des actions, sauvegardes, droits par rôle.
          </li>
          <li>
            Sous-traitants ultérieurs autorisés :
            <ul data-dpa-subprocessors>
              <li>{HOST.name} : hébergement, en France ;</li>
              <li>Google : envoi des e-mails ;</li>
              <li>
                Backblaze : copie de secours hors serveur, dans l&apos;Union européenne, chiffrée avant l&apos;envoi
                (Backblaze ne peut pas la lire) ;
              </li>
              <li>Google Firebase et Apple : acheminement des notifications des applications sur les téléphones ;</li>
              <li>Google Wallet : cartes de fidélité, seulement si le client y ajoute sa carte.</li>
            </ul>
          </li>
          <li>
            Un service de surveillance reçoit seulement l&apos;état de marche du serveur, sans aucune donnée
            personnelle. Un service de suivi des erreurs (Sentry, à partir du {SUIVI_ERREURS_DEBUT_LABEL}, données
            gardées en Allemagne, 30 jours) reçoit le détail technique des pannes : type d&apos;erreur, endroit du code,
            écran, version. ALTAIR n&apos;y joint ni compte, ni restaurant, ni adresse IP, ni contenu saisi, et masque
            avant l&apos;envoi les e-mails, numéros et textes cités dans le message.
          </li>
          <li>
            Tout ajout ou remplacement d&apos;un sous-traitant est annoncé dans ALTAIR 30 jours avant ; le restaurant
            peut s&apos;y opposer en fermant son compte.
          </li>
          <li>
            Les réponses d&apos;IA.LTAIR sont calculées sur nos serveurs : aucun fournisseur d&apos;intelligence
            artificielle ne reçoit de données.
          </li>
          <li>
            Aider le restaurant à répondre aux demandes des personnes (accès, correction, suppression…) : la plupart se
            font directement dans ALTAIR.
          </li>
          <li>
            Prévenir le restaurant d&apos;une violation de données dans les meilleurs délais après en avoir pris
            connaissance, et au plus tard dans les 48 heures, avec les informations utiles (RGPD, art. 33.2).
          </li>
          <li>Aider le restaurant pour une analyse d&apos;impact ou une consultation de la CNIL, si besoin.</li>
          <li>
            En fin de contrat : laisser le restaurant télécharger ses données, puis les supprimer dans les 30 jours,
            sauf obligation légale. Les copies de sauvegarde les perdent {BACKUP_KEEP_DAYS} jours plus tard au plus.
          </li>
          <li>
            Fournir les informations nécessaires pour démontrer le respect de ce contrat et permettre un audit
            raisonnable, annoncé 30 jours avant.
          </li>
        </ul>
      </section>
      <section>
        <h2>4. Engagements du restaurant</h2>
        <ul>
          <li>
            Avoir une base légale pour les données qu&apos;il enregistre et informer ses salariés et clients (par
            exemple de la pointeuse).
          </li>
          <li>N&apos;enregistrer que les données utiles et gérer les accès de son équipe.</li>
        </ul>
      </section>
      <section>
        <h2>5. Contact</h2>
        <p>
          <Value v={EDITOR.email} what="e-mail de contact" />
        </p>
      </section>
    </LegalPage>
  );
}
