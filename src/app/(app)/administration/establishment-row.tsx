import { deLieu } from "@/lib/format/lieu";
import { pluriel } from "@/lib/format/pluriel";
import Link from "next/link";
import { adresseEnLigne } from "@/lib/format/adresse";
import { Store } from "lucide-react";
import { listEstablishments } from "@/lib/services/account/structure";
import { MENTION_SIRET, mentionsHref } from "@/lib/team/contract-mentions";
import { SettingsLink } from "@/components/ui/settings-list";
import { ESTABLISHMENT_KIND_LABEL } from "@/lib/compliance/rules";

const FICHE_PARTS = [
  { label: "Identité", query: "" },
  { label: "Employeur", query: "?onglet=employeur" },
  { label: "Signature", query: "?onglet=signature" },
] as const;

type Establishment = Awaited<ReturnType<typeof listEstablishments>>[number];

/** Ligne d'un restaurant : adresse, identifiants, mentions qui manquent aux contrats, et les liens de sa fiche. */
export function establishmentRow({
  e,
  companyName,
  needs,
  canManage,
  canTeam,
}: Establishment & {
  /** Mentions employeur réclamées par les contrats. */
  needs: readonly string[];
  canManage: boolean;
  canTeam: boolean;
}) {
  const address = adresseEnLigne(e) || "Adresse non renseignée";
  // Une information absente se dit une seule fois : dans la phrase des contrats si elle la réclame, sinon ici.
  const ids = [
    e.siret ? `SIRET ${e.siret}` : needs.includes(MENTION_SIRET) ? "" : "SIRET non renseigné",
    e.apeCode ? `APE ${e.apeCode}` : "APE non renseigné",
    e.idcc ? `IDCC ${e.idcc}` : "convention non renseignée",
  ]
    .filter(Boolean)
    .join(" · ");
  const where = (
    <>
      <span className="block sm:truncate">
        {address} · {companyName} ·{" "}
        {ESTABLISHMENT_KIND_LABEL[e.kind as keyof typeof ESTABLISHMENT_KIND_LABEL] ?? e.kind}
      </span>
      {ids && <span className="num block whitespace-normal">{ids}</span>}
      {needs.length > 0 && (
        <span className="block whitespace-normal text-wait-deep">
          {/* Audit design D-16 (v0.755) : au téléphone, une ligne ; la liste complète reste sur la fiche du
                      restaurant (un toucher) et sur ordinateur. */}
          <span className="sm:hidden">Contrats : {pluriel(needs.length, "information")} à compléter</span>
          <span className="max-sm:hidden">Pour remplir les contrats, il manque : {needs.join(", ")}.</span>
        </span>
      )}
    </>
  );
  const value = needs.length ? (
    <span className="inline-flex items-center gap-1.5 text-wait-deep" data-contract-needs={e.name}>
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-wait" />À compléter
    </span>
  ) : null;
  const node = canManage ? (
    <div>
      <SettingsLink
        href={needs.length ? mentionsHref(e.id, needs) : `/administration/etablissements/${e.id}`}
        icon={Store}
        tone="reglages"
        label={e.name}
        hint={where}
        value={value}
        data-edit-establishment={e.name}
      />
      {/* Audit 360° C07-001 : chaque partie de la fiche à un toucher (avant : ouvrir la fiche, puis l'onglet). */}
      {canTeam && (
        <nav aria-label={`Fiche ${deLieu(e.name)}`} className="flex flex-wrap gap-x-4 pb-2 pl-14 pr-4" data-fiche-links>
          {FICHE_PARTS.map((p) => (
            <Link
              key={p.label}
              href={`/administration/etablissements/${e.id}${p.query}`}
              aria-label={`${p.label}, ${e.name}`}
              className="inline-flex min-h-8 items-center text-meta font-semibold text-accent no-underline hover:underline pointer-coarse:min-h-11"
            >
              {p.label}
            </Link>
          ))}
        </nav>
      )}
    </div>
  ) : (
    <div className="flex min-h-[52px] items-center gap-3 px-4 py-2">
      <span className="min-w-0 flex-1">
        <span className="block text-body font-medium text-fg">{e.name}</span>
        <span className="block text-meta text-muted">{where}</span>
      </span>
    </div>
  );
  return { id: e.id, search: `${e.name} ${e.city ?? ""} ${e.siret ?? ""} ${companyName}`, node };
}
