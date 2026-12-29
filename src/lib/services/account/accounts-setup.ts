/**
 * « Comptes à relier » : l'écran unique de mise en route d'un nouveau restaurant. On relie ses comptes une fois,
 * ALTAIR remplit ensuite les modules tout seul. Chaque ligne affiche l'état réel (jamais une déclaration) :
 * - relié : un accès est enregistré et son dernier test a réussi ;
 * - en échec : l'accès existe mais le dernier test a échoué ;
 * - à relier : la connexion est possible tout de suite (un clic, un SIRET ou un jeton à coller une fois) ;
 * - en attente : l'éditeur n'a pas encore ouvert l'accès (registre des intégrations), le mode de secours est proposé ;
 * - secours actif : en attendant l'accès, les données arrivent déjà par le mode de secours (fichier exporté, lien).
 */
import { pathRemoved } from "@/lib/modules/removed";
import { pluriel } from "@/lib/format/pluriel";
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { establishmentIdentityMissing } from "@/lib/structure/identifiers";
import { listEstablishments } from "@/lib/services/account/structure";
import { PENNYLANE_PROVIDER } from "@/lib/services/finance/pennylane-commun";
import { MAIL_PROVIDER } from "@/lib/services/core/mail";
import { GOOGLE_ACCOUNT_PROVIDER, googleOAuthConfig } from "@/lib/services/account/google-account";

export type AccountState = "connected" | "failing" | "ready" | "waiting" | "fallback";
export const ACCOUNT_STATE_LABEL: Record<AccountState, string> = {
  connected: "Relié",
  failing: "En échec",
  ready: "À relier",
  waiting: "En attente de l'éditeur",
  fallback: "Secours actif",
};
export const ACCOUNT_STATE_TONE: Record<AccountState, "success" | "danger" | "warning" | "neutral"> = {
  connected: "success",
  failing: "danger",
  ready: "warning",
  waiting: "neutral",
  fallback: "success",
};

export interface AccountItem {
  key: string;
  name: string;
  /** Comment on relie ce compte (une phrase). */
  how: string;
  /** Ce qu'ALTAIR remplit tout seul une fois relié. */
  fills: string[];
  state: AccountState;
  /** Précision sur l'état (compte relié, raison de l'attente, erreur). */
  detail: string | null;
  action: { label: string; href: string } | null;
  fallback: { label: string; href: string } | null;
  /** Fiche du centre des connexions. */
  provider: string;
}

type Conn = typeof schema.integrationConnections.$inferSelect;
const connState = (rows: Conn[]): { state: AccountState | null; row: Conn | null } => {
  const live = rows.filter((r) => r.secretEnc && r.status !== "disabled");
  const ok = live.find((r) => r.status === "connected" && !r.lastError);
  if (ok) return { state: "connected", row: ok };
  if (live.length) return { state: "failing", row: live[0]! };
  return { state: null, row: null };
};

function compteEntreprise(ests: number, incomplets: { name: string; missing: string[] }[]): AccountItem {
  return {
    key: "entreprise",
    provider: "sirene_public",
    name: "Votre entreprise (SIRET)",
    how: "Tapez seulement le SIRET : adresse, code APE, convention collective, raison sociale et dirigeant sont repris de l'annuaire public des entreprises.",
    fills: ["Fiche de l'établissement", "Contrats et documents d'employeur", "Devis"],
    state: ests && !incomplets.length ? "connected" : "ready",
    detail:
      ests && !incomplets.length
        ? "Fiches complètes."
        : incomplets.map((x) => `${x.name} : ${x.missing.join(", ")}`).join(" · ") || "Aucun établissement.",
    action: null,
    fallback: null,
  };
}

function comptePennylane(conns: Conn[]): AccountItem {
  const pl = connState(conns);
  return {
    key: "pennylane",
    provider: PENNYLANE_PROVIDER,
    name: "Comptabilité : Pennylane",
    how: "Collez une seule fois un jeton « Lecture seule » créé dans Pennylane : ALTAIR lit, n'écrit jamais.",
    fills: [
      "Factures fournisseurs et clients",
      "Fournisseurs",
      "Trésorerie et règlements",
      "Contrôle des prix d'achat",
    ],
    state: pl.state ?? "ready",
    detail:
      pl.state === "failing"
        ? (pl.row?.lastError ?? "Dernier test en échec.")
        : pl.state === "connected"
          ? "Lecture automatique possible depuis le centre des connexions."
          : null,
    action: {
      label: pl.state === "connected" ? "Voir la connexion" : "Relier Pennylane",
      href: pl.state === "connected" ? `/connect/${PENNYLANE_PROVIDER}` : "/banque/pennylane",
    },
    fallback: null,
  };
}

function compteCaisse(recues: boolean): AccountItem {
  return {
    key: "caisse",
    provider: "cashpad",
    name: "Caisse : Cashpad ou autre",
    how: "Connexion directe dès que l'éditeur de la caisse ouvre son accès. En attendant, déposez l'export de la caisse : les colonnes sont reconnues et mémorisées.",
    fills: [
      "Ventes et tableau de bord",
      "Rentabilité de la carte",
      "Stock théorique",
      "Masse salariale rapportée au CA",
    ],
    state: recues ? "fallback" : "waiting",
    detail: recues
      ? "Ventes déjà reçues par fichier exporté de la caisse."
      : "Accès à l'API de Cashpad pas encore obtenu (aucune connexion simulée).",
    action: null,
    fallback: { label: "Importer un export de caisse", href: "/ventes" },
  };
}

function compteBanque(recus: boolean): AccountItem {
  return {
    key: "banque",
    provider: "bank_aggregator",
    name: "Banque",
    how: "Connexion directe par un agrégateur bancaire agréé, pas encore choisi. En attendant, déposez le relevé : les doublons sont écartés et les opérations classées.",
    fills: ["Trésorerie", "Rapprochement des factures", "Flux prévus"],
    state: recus ? "fallback" : "waiting",
    detail: recus ? "Relevés déjà importés." : "Aucun agrégateur bancaire retenu pour l'instant.",
    action: null,
    fallback: { label: "Importer un relevé", href: "/banque/import" },
  };
}

function compteGoogle(conns: Conn[], gcfg: ReturnType<typeof googleOAuthConfig>): AccountItem {
  const g = connState(conns);
  const gAccount = (g.row?.publicConfig as { account?: string } | undefined)?.account ?? null;
  return {
    key: "google",
    provider: GOOGLE_ACCOUNT_PROVIDER,
    name: "Google (fiche d'établissement et avis)",
    how: "Un clic sur « Se connecter avec Google », puis « Autoriser » sur la page de Google. Aucun mot de passe saisi dans ALTAIR.",
    fills: ["Avis Google", "Note et fiche d'établissement", "Bouton « Réserver » de la fiche"],
    state: g.state ?? (gcfg.ok ? "ready" : "waiting"),
    detail:
      g.state === "connected"
        ? `Compte ${gAccount ?? "Google"} relié. Choisissez la fiche de chaque établissement dans Réglages › Connexions : ses avis et ses chiffres arrivent ensuite tout seuls.`
        : g.state === "failing"
          ? (g.row?.lastError ?? "Dernier test en échec.")
          : gcfg.ok
            ? null
            : gcfg.reason,
    action:
      g.state === "connected"
        ? { label: "Voir la connexion", href: `/connect/${GOOGLE_ACCOUNT_PROVIDER}` }
        : gcfg.ok
          ? { label: "Se connecter avec Google", href: "/connect/oauth/google" }
          : null,
    fallback:
      g.state === "connected"
        ? { label: "Choisir les fiches (Réglages › Connexions)", href: "/administration/connexions" }
        : { label: "Avis importés en attendant", href: "/reputation" },
  };
}

function compteEmail(conns: Conn[]): AccountItem {
  const mail = connState(conns);
  return {
    key: "email",
    provider: MAIL_PROVIDER,
    name: "E-mail d'envoi (Gmail)",
    how: "Adresse Gmail et mot de passe d'application, saisis une fois : ALTAIR envoie invitations, plannings et rapports en votre nom.",
    fills: ["Invitations des salariés", "Plannings publiés", "Rapports programmés", "Signatures"],
    state: mail.state ?? "ready",
    detail: mail.state === "failing" ? (mail.row?.lastError ?? "Dernier test en échec.") : null,
    action: {
      label: mail.state === "connected" ? "Voir la connexion" : "Relier Gmail",
      href: mail.state === "connected" ? `/connect/${MAIL_PROVIDER}` : "/equipe/emails",
    },
    fallback: null,
  };
}

function compteBoites(
  boxes: { status: string; lastError: string | null }[],
  ouvertes: boolean,
  gcfg: ReturnType<typeof googleOAuthConfig>,
): AccountItem {
  const boxOk = boxes.filter((b) => b.status === "connected"),
    boxBad = boxes.filter((b) => b.status !== "connected");
  return {
    key: "boite_mail",
    provider: "gmail_inbox",
    name: "Boîte mail (factures reçues)",
    how: "Un clic sur « Se connecter avec Google » pour chaque boîte Gmail : ALTAIR lit les e-mails reçus, en lecture seule.",
    fills: [
      "Boîte de réception commune",
      "Factures et attestations reçues",
      "Factures retrouvées dans Pennylane",
      "Factures des pannes",
    ],
    state: boxOk.length && !boxBad.length ? "connected" : boxes.length ? "failing" : gcfg.ok ? "ready" : "waiting",
    detail: boxes.length
      ? `${pluriel(boxOk.length, "boîte reliée")}${boxBad.length ? `, ${boxBad.length} en échec : ${boxBad[0]!.lastError ?? "à relier à nouveau"}` : ""}.`
      : gcfg.ok
        ? "Lecture Gmail en attente de validation par Google : en mode test, adresses testeuses seulement."
        : gcfg.reason,
    action: ouvertes
      ? { label: boxes.length ? "Voir les boîtes" : "Relier une boîte Gmail", href: "/boite-mail/boites" }
      : null,
    fallback: { label: "Déposer une facture en PDF", href: "/administratif/documents" },
  };
}

function compteReseaux(conns: Conn[]): AccountItem {
  const meta = connState(conns);
  return {
    key: "reseaux",
    provider: "meta",
    name: "Instagram et Facebook",
    how: "Connexion en un clic avec Facebook dès que l'application Meta d'ALTAIR est validée par Meta.",
    fills: ["Publications planifiées", "Statistiques des réseaux", "Bouton « Réserver » d'Instagram"],
    state: meta.state ?? "waiting",
    detail: meta.state
      ? null
      : "Application Meta d'ALTAIR en attente de validation : rien n'est lu ni publié pour l'instant.",
    action: meta.state === "connected" ? { label: "Voir la connexion", href: "/connect/meta" } : null,
    fallback: null,
  };
}

function compteReservations(lien: boolean): AccountItem {
  return {
    key: "reservations",
    provider: "thefork",
    name: "Réservations : TheFork, OpenTable, Zenchef",
    how: "Accès partenaire à obtenir auprès de chaque plateforme. En attendant, notez vos réservations dans Marketing › Réservations.",
    fills: ["Bouton « Réserver »", "Statistiques de clics par origine"],
    state: lien ? "fallback" : "waiting",
    detail: lien
      ? "Lien de votre page de plateforme enregistré."
      : "Accès partenaire non obtenu : aucune réservation n'est lue chez les plateformes.",
    action: null,
    fallback: { label: "Noter mes réservations", href: "/reservations-google" },
  };
}

export async function accountsToConnect(
  ctx: AccessContext,
  dbx: DB = defaultDb,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{
  items: AccountItem[];
  linked: number;
  total: number;
  incompleteEstablishments: { id: string; name: string; missing: string[] }[];
}> {
  assertPermission(ctx, "connect.view");
  const org = ctx.organizationId;
  const IC = schema.integrationConnections;
  const scope =
    ctx.establishmentIds === null
      ? undefined
      : or(
          isNull(IC.establishmentId),
          ctx.establishmentIds.length ? inArray(IC.establishmentId, [...ctx.establishmentIds]) : sql`false`,
        );
  const [conns, ests, sales, bank, booking] = await Promise.all([
    dbx
      .select()
      .from(IC)
      .where(and(eq(IC.organizationId, org), scope)),
    listEstablishments(ctx, dbx),
    dbx
      .select({ id: schema.salesImportBatches.id })
      .from(schema.salesImportBatches)
      .where(and(eq(schema.salesImportBatches.organizationId, org), eq(schema.salesImportBatches.status, "completed")))
      .limit(1),
    dbx
      .select({ id: schema.bankImports.id })
      .from(schema.bankImports)
      .where(eq(schema.bankImports.organizationId, org))
      .limit(1),
    dbx
      .select({ id: schema.bookingChannels.establishmentId })
      .from(schema.bookingChannels)
      .where(
        and(
          eq(schema.bookingChannels.organizationId, org),
          or(
            isNotNull(schema.bookingChannels.theforkUrl),
            isNotNull(schema.bookingChannels.opentableUrl),
            isNotNull(schema.bookingChannels.zenchefUrl),
          ),
        ),
      )
      .limit(1),
  ]);
  const by = (p: string) => conns.filter((c) => c.provider === p);
  const incompleteEstablishments = ests
    .map(({ e }) => ({ id: e.id, name: e.name, missing: establishmentIdentityMissing(e) }))
    .filter((x) => x.missing.length > 0);

  const items: AccountItem[] = [];
  items.push(compteEntreprise(ests.length, incompleteEstablishments));

  items.push(comptePennylane(by(PENNYLANE_PROVIDER)));

  items.push(compteCaisse(sales.length > 0));

  items.push(compteBanque(bank.length > 0));

  const gcfg = googleOAuthConfig(env);
  items.push(compteGoogle(by(GOOGLE_ACCOUNT_PROVIDER), gcfg));

  items.push(compteEmail(by(MAIL_PROVIDER)));

  // ALTAIR Mail (v0.160) : boîtes Gmail reliées en lecture (une ou plusieurs), factures reçues repérées automatiquement.
  const boxes = (
    await dbx
      .select({
        email: schema.mailAccounts.email,
        status: schema.mailAccounts.status,
        lastError: schema.mailAccounts.lastError,
        establishmentId: schema.mailAccounts.establishmentId,
      })
      .from(schema.mailAccounts)
      .where(eq(schema.mailAccounts.organizationId, org))
  ).filter((b) =>
    b.establishmentId === null
      ? ctx.establishmentIds === null
      : ctx.establishmentIds === null || ctx.establishmentIds.includes(b.establishmentId),
  );
  // Module Boîte mail retiré (v0.747) : on ne propose plus d'en relier une, « Relier » ouvrait l'accueil (C07-054).
  const boitesOuvertes = !pathRemoved("/boite-mail/boites");
  if (boitesOuvertes || boxes.length) items.push(compteBoites(boxes, boitesOuvertes, gcfg));

  items.push(compteReseaux(by("meta")));

  items.push(compteReservations(booking.length > 0));

  const linked = items.filter((i) => i.state === "connected" || i.state === "fallback").length;
  return { items, linked, total: items.length, incompleteEstablishments };
}
