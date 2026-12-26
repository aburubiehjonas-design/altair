/** Page Pennylane : créer la clé pas à pas. */
import { TOKEN_GUIDE_FR } from "@/lib/pennylane/diagnostic";

export function GuideCle() {
  return (
    <>
      {/* Audit total v0.700 AX-16 (v0.705) : trois étapes en mots simples d'abord ; les cases exactes de Pennylane
                  (leurs libellés techniques « API V2 », « AFNOR Flow »…) restent juste dessous, repliées. */}
      <ol className="mt-4 list-decimal space-y-1.5 pl-5 text-sm text-fg" data-token-steps>
        <li>Dans Pennylane, ouvrez Paramètres › Connectivité › Développeurs et créez une clé nommée ALTAIR.</li>
        <li>
          Cochez les cases de la liste ci-dessous, en lecture seule : ALTAIR lit tout, n&apos;écrit rien sans votre
          clic.
        </li>
        <li>Copiez la clé et collez-la ci-dessus.</li>
      </ol>
      <details className="mt-3" data-token-detail>
        <summary className="cursor-pointer text-sm font-semibold text-accent">
          Les cases à cocher dans Pennylane, écran par écran
        </summary>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-muted" data-token-guide>
          <li>
            Dans Pennylane : <strong className="text-fg">Paramètres › Connectivité › Développeurs</strong>, puis «
            Générer un token ». Il faut être administrateur, abonnement Essentiel ou plus.
          </li>
          <li>
            Nom : <strong className="text-fg">ALTAIR</strong>.
          </li>
          <li>
            <strong className="text-fg">API V2</strong>, cochez :
            <Chips items={TOKEN_GUIDE_FR.checkboxes} />
          </li>
          <li>
            Colonne « Lecture seule » :
            <Chips
              items={[...TOKEN_GUIDE_FR.readOnly, ...TOKEN_GUIDE_FR.readWrite].sort((a, b) => a.localeCompare(b, "fr"))}
            />
            <details className="mt-2" data-token-write>
              <summary className="cursor-pointer text-xs font-semibold text-accent">
                En option : agir dans Pennylane depuis ALTAIR
              </summary>
              <p className="mt-1.5 text-xs">
                Pour marquer payée, rapprocher, déposer une facture ou relier une commande depuis ALTAIR, mettez plutôt
                en « Lecture et écriture » :
              </p>
              <Chips items={TOKEN_GUIDE_FR.readWrite} />
              <p className="text-xs">
                ALTAIR n&apos;écrit que sur votre clic, après confirmation. Sans cette option, tout est lu, rien
                n&apos;est écrit.
              </p>
            </details>
          </li>
          <li>
            <strong className="text-fg">API AFNOR Flow</strong>, « Lecture seule » :
            <Chips items={TOKEN_GUIDE_FR.afnorReadOnly} />
          </li>
          <li>Rien dans API V1. Période de validité : la plus longue. Puis « Générer un token ».</li>
          <li>
            Copiez le token et collez-le ci-dessus. Il est chiffré et ne s&apos;affiche plus jamais. Ne l&apos;envoyez à
            personne, ni par message ni par e-mail.
          </li>
        </ol>
      </details>
    </>
  );
}

function Chips({ items }: { items: readonly string[] }) {
  return (
    <span className="my-1 flex flex-wrap gap-1">
      {items.map((x) => (
        <span key={x} className="rounded bg-surface-2 px-1.5 py-0.5 text-xs text-fg">
          {x}
        </span>
      ))}
    </span>
  );
}
