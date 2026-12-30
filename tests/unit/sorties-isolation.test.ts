/**
 * `withoutTenant` retire la séparation des restaurants posée par la base (ADR-180). Les 226 endroits qui l'utilisent ont été relus
 * un par un (audit 360°, chantier 13, tour 103). Ici, chaque nouvel usage doit vérifier un droit dans la même fonction (ou dans celle
 * qu'elle enveloppe), ou avoir une ligne argumentée dans `SANS_CONTROLE` : l'oubli d'un filtre y montrerait un autre restaurant.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

/** Fonctions sans contrôle de droit, par raison. « fichier » : nom du fichier ; toutes ses sorties y sont listées. */
const SANS_CONTROLE: { raison: string; fonctions: Record<string, string> }[] = [
  {
    raison: "la personne elle-même : tout est filtré sur son compte, lu dans sa session, ou sur son appareil",
    fonctions: {
      "account.ts":
        "loadUser requireCurrentPassword apresMotDePasse changePassword changeLogin confirmTotpEnrollment completeMfaLogin",
      "connected-devices.ts": "listDevices disconnectDevices forgetDevice",
      "my-account.ts": "accountOverview renameAccount exportMyAccount deleteMyAccount",
      "profile-photo.ts": "saveProfilePhoto removeProfilePhoto readProfilePhoto",
      "login-devices.ts": "linkSessionDevice",
      "auth.ts":
        "createSession createVerifiedSession createFileReadSession login getSession keepAdminSessionUntil logout",
      "access.ts": "listUserOrganizations",
      "establishment-groups.ts": "managedGroupNames",
      "switch-groups.ts": "organizationSwitchGroups",
      "retenir-appareil.ts": "retenirAppareil reconnaitreSiReseauBloque",
      "clock-qr.ts": "qrOtherCompany",
      "feedback.ts": "nothingToRead unreadElsewhere doneOnDevice markTouchedNotification",
      "notification-appareils.ts":
        "releaseFromOthers attachToMyCompanies forgetPushAfterPassword keepPushDevice detachDevice pushNeedsRenewal",
      "notification-essai.ts": "sendTestNotification",
    },
  },
  {
    raison: "un secret remis à la personne ouvre une seule ligne : lien reçu, code de carte, jeton de tablette",
    fonctions: {
      "signup.ts": "loadVerify",
      "loyalty-cards.ts":
        "signupInfo existingCustomerReply publicSignup publicCard markWallet appleWalletUpdates registerWalletDevice unregisterWalletDevice walletSerialsForDevice walletPassBySerial",
      "tablets.ts": "loadTabletSession tabletServiceUser haccpPersonUser unpairOwnDevice",
      "platform-admin.ts": "endAssistance purgeLeftovers",
    },
  },
  {
    raison: "tâche automatique, ou suite d'un geste déjà contrôlé, limitée à la société donnée",
    fonctions: {
      "account-closure.ts": "runAccountClosures remindAccountClosures",
      "administratif-qcm.ts": "purgeOldQuizzes",
      "billing-run.ts": "runBilling",
      "einvoices.ts": "runEinvoices",
      "accounts.ts": "billingOpen refreshAfterDeletion",
      "subscription.ts": "noteFormerDebt",
      "mail.ts": "platformMail platformSender",
      "mail-envoi.ts": "boitesOuvertes deliverOutbox deliverOutboxUnscoped",
      "mail-after.ts": "deliverAfterResponse",
      "mail-retours.ts": "runBounces",
      "notification-envois.ts": "pushKeys schedulePushFlush scheduleMailFlush",
      "logos-after.ts": "logosApresReponse",
      "cartes-after.ts":
        "refreshCardsAfterResponse refreshProgramAfterResponse refreshCardAfterResponse closeCardsAfterResponse",
      "loyalty-cards.ts": "refreshApple",
      "price-list-inbox-traitement.ts": "mailsToRead processPriceListMail runPriceListInbox",
      "clock-preuves.ts": "purgeExpiredPunchProofs",
      "file-encryption.ts": "sealLegacyEmployeeFiles sealLegacySignaturePdfs",
      "preuves-pointage.ts": "deplacerPreuves nettoyerDossierPreuves",
      "security-alerts.ts": "alertAccountTargeted alertPlatformBurst",
      "actions.ts": "loginAction forgotAction",
      "google-account.ts": "revokeUnused",
      "feedback.ts": "notifyAltairTeam withdrawFeedback",
      "db-guard.ts": "runRegistryGuardCheck runDbGuard dbGuardCheck",
      "platform-incidents.ts": "recordIncidents noteSchedulerPass",
      "team-notice.ts": "tellTeam",
      "supervision.ts": "collectChecks",
      "product-photo-library.ts": "ecrire",
      "visibility.ts": "writePublicPage",
    },
  },
  {
    raison:
      "réglage d'ALTAIR lu par tous, sans donnée d'un restaurant, ou outil dont chaque appelant vérifie l'administrateur",
    fonctions: {
      "offer.ts": "countRealAccounts grantOffer",
      "settings.ts": "creditor",
      "session-organization.ts": "organizationModulePacks",
      "adresses-refusees.ts": "adressesRefusees",
      "platform-family-icons.ts": "listFamilyIcons",
      "platform-settings.ts": "platformMailOrganizationId",
      "promotion.ts": "readPromotion",
      "db-explorer.ts": "readOnly",
    },
  },
  {
    raison: "droits relus des deux côtés du transfert (`hasPermission` sur chaque société)",
    fonctions: { "employee-transfer.ts": "transferTargets" },
  },
];

const CONTROLE =
  /\b(?:assertPlatformAdmin|assertPermission|assertMember|assertCatalogManager|assertDbAdmin|assertAdmin|isPlatformAdmin)\(/;
const permise = (fichier: string, nom: string) =>
  SANS_CONTROLE.some((x) => x.fonctions[fichier]?.split(" ").includes(nom));

interface Bloc {
  fichier: string;
  nom: string;
  corps: string;
  sort: boolean;
}

/** Les déclarations de premier niveau d'un fichier, et celles qui appellent `withoutTenant`. */
function blocs(fichier: string, source: string): Bloc[] {
  const s = ts.createSourceFile(fichier, source, ts.ScriptTarget.Latest, true);
  const out: Bloc[] = [];
  const ajoute = (nom: string, n: ts.Node) => {
    let sort = false;
    const voir = (x: ts.Node): void => {
      if (ts.isCallExpression(x) && x.expression.getText() === "withoutTenant") sort = true;
      else x.forEachChild(voir);
    };
    voir(n);
    out.push({ fichier: path.basename(fichier), nom, corps: n.getText(), sort });
  };
  s.forEachChild((n) => {
    if (ts.isFunctionDeclaration(n) && n.name) ajoute(n.name.text, n);
    else if (ts.isVariableStatement(n)) for (const d of n.declarationList.declarations) ajoute(d.name.getText(), d);
    else ajoute("(hors fonction)", n);
  });
  return out;
}

/** Sorties sans contrôle ni raison écrite. Le contrôle peut être dans une fonction du même fichier, ou dans l'`…Unscoped` enveloppée. */
function sansControle(fichiers: { fichier: string; source: string }[]): string[] {
  const par = fichiers.map((f) => blocs(f.fichier, f.source));
  const enveloppees = new Map(par.flat().flatMap((b) => (b.nom.endsWith("Unscoped") ? [[b.nom, b.corps]] : [])));
  return par.flatMap((liste) => {
    const ici = new Map(liste.map((b) => [b.nom, b.corps]));
    return liste
      .filter((b) => b.sort && !permise(b.fichier, b.nom))
      .filter((b) => {
        const appels = [...b.corps.matchAll(/\b(\w+)(?=[(>])/g)].map((m) => m[1]!).filter((n) => n !== b.nom);
        return ![b.corps, ...appels.map((n) => ici.get(n) ?? enveloppees.get(n) ?? "")].some((c) => CONTROLE.test(c));
      })
      .map((b) => `${b.fichier}#${b.nom}`);
  });
}

it("chaque sortie de l'isolation vérifie un droit ou dit pourquoi elle n'en a pas besoin (C13-222)", () => {
  const fichiers = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && f !== path.join("lib", "db", "tenant.ts"))
    .map((f) => ({ fichier: f, source: readFileSync(path.join("src", f), "utf8") }))
    .filter((f) => f.source.includes("withoutTenant") || f.source.includes("Unscoped"));
  expect(fichiers.length).toBeGreaterThan(50);
  expect(sansControle(fichiers)).toEqual([]);
});

it("un oubli se voit : fonction directe, enveloppe et sortie hors d'une fonction", () => {
  const lire = (source: string) => sansControle([{ fichier: "essai.ts", source }]);
  expect(lire("export async function tout(){ return withoutTenant(() => db.select()); }")).toEqual(["essai.ts#tout"]);
  expect(
    lire("async function xUnscoped(){ return 1; } export const x = () => withoutTenant(() => xUnscoped());"),
  ).toEqual(["essai.ts#x"]);
  expect(lire("export default withoutTenant(() => db.select());")).toEqual(["essai.ts#(hors fonction)"]);
  expect(
    lire(
      "async function xUnscoped(u){ await assertPlatformAdmin(u); } export const x = (u) => withoutTenant(() => xUnscoped(u));",
    ),
  ).toEqual([]);
});
