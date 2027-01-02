import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS, type Permission } from "@/lib/auth/permissions";
import { fieldLabel, UNKNOWN_FIELD } from "@/lib/compliance/journal-fields";
import { changedFields } from "@/lib/compliance/journal-labels";
import { searchKey, searchPages } from "@/lib/search/pages";
import { holdingProblem } from "@/lib/services/account/structure";
import { MODULE_SETTINGS } from "@/lib/shell/module-settings";
import { SETTINGS, searchSettings, settingsFor, withSettings } from "@/lib/shell/settings-index";

// Audit 360° du 23/12/2026, chantier 07 (Réglages).
const owner = settingsFor(
  () => true,
  () => true,
  { owner: true },
);
const first = (q: string) => searchSettings(owner, q)?.items.map((i) => i.href) ?? [];

it("C07-291 : un réglage nommé n'est pas précédé de la page qui rassemble les réglages", () => {
  expect(first("configurer la caisse")).toEqual(["/ventes/caisse"]);
  expect(first("réglage de la caisse")).toEqual(["/ventes/caisse"]);
  expect(first("configurer")).toEqual(["/administration/modules"]);
  expect(first("configurer un module")[0]).toBe("/administration/modules");
  expect(first("configurer les congés")).toContain("/administration/modules");
});

describe("C07-001 : chaque réglage courant se trouve par son mot", () => {
  it.each([
    ["siret", "/administration/etablissements/courant"],
    // C07-310 : la demande telle qu'un gérant la tape.
    ["changer le nom de mon restaurant", "/administration/etablissements/courant"],
    ["changer de société", "/administration/etablissements/courant"],
    ["nouveau numéro de téléphone", "/profil"],
    ["enlever quelqu'un", "/administration/membres"],
    ["bloquer un salarié", "/administration/membres"],
    ["tampon", "/administration/etablissements/courant?onglet=signature"],
    ["représentant légal", "/administration/etablissements/courant?onglet=employeur"],
    ["urssaf", "/administration/etablissements/courant?onglet=employeur"],
    ["société", "/administration"],
    ["inviter", "/administration/membres"],
    ["rôle", "/administration/membres"],
    ["permissions", "/administration/membres"],
    ["tablette", "/haccp/appareils"],
    ["instagram", "/administration/connexions"],
    ["cashpad", "/ventes/caisse"],
    ["gmail", "/equipe/emails"],
    ["mot de passe", "/profil"],
    ["notifications", "/notifications/preferences"],
    ["exporter", "/administration/journal"],
    ["rgpd", "/administration/donnees/conservation"],
    ["fermer", "/administration/fermer"],
    ["photo pointage", "/pointeuse/reglages"],
    ["seuil", "/achats/reglages"],
    ["contrat", "/rh/trames"],
    ["logo", "/reputation/lien"],
    ["code postal", "/administration/etablissements/courant"],
    ["associé", "/administration/membres"],
    ["SMTP", "/equipe/emails"],
    ["imprimante", "/haccp/etiquettes"],
    // C07-139 : les mots d'un restaurateur.
    ["numéro de tva", "/administration"],
    ["ajouter un deuxième restaurant", "/administration"],
    ["signature du gérant", "/administration/etablissements/courant?onglet=signature"],
    ["vidéosurveillance", "/administration/etablissements/courant?onglet=employeur"],
    ["ajouter un manager", "/administration/membres"],
    ["téléphone volé", "/profil/appareils"],
    ["couper les notifications", "/notifications/preferences"],
    ["ne plus recevoir d'e-mails", "/notifications/preferences"],
    ["changer d'e-mail", "/profil"],
    ["qui a modifié", "/administration/journal"],
    ["mots interdits", "/reputation/reponses"],
    ["plats témoins", "/haccp/heures"],
    ["copier les réglages", "/administration/etablissements/courant"],
  ])("%s", (q, href) => expect(first(q)).toContain(href));

  // C07-171 : la phrase entière, comme on la dit ; le bon réglage doit être le premier.
  it.each([
    ["modifier mon mail", "/profil"],
    ["quelqu'un utilise mon compte", "/profil/appareils"],
    ["notifications sur mon téléphone", "/notifications/preferences"],
    ["créer un établissement", "/administration"],
    ["nouveau restaurant", "/administration"],
    ["supprimer un restaurant", "/administration/etablissements/courant"],
    ["transférer la direction", "/administration/membres"],
    ["changer de propriétaire", "/administration/membres"],
    ["renvoyer une invitation", "/administration/membres"],
    ["relier instagram", "/administration/connexions"],
    ["identifiants dpae", "/administration/etablissements/courant?onglet=employeur"],
    ["connecter pennylane", "/administration/connexions"],
    ["brancher la caisse", "/administration/connexions"],
    ["historique des modifications", "/administration/journal"],
    ["horaires prédéfinis", "/planning/modeles"],
    ["résilier mon abonnement", "/administration/fermer"],
  ])("« %s » ouvre le bon réglage en premier", (q, href) => expect(first(q)[0]).toBe(href));

  // C07-285 : un gérant pressé tape ce qu'il veut faire, pas le nom du réglage.
  it.each([
    ["réglages", "/administration/modules"],
    ["paramètres", "/administration/modules"],
    ["changer la raison sociale", "/administration"],
    ["forme juridique", "/administration"],
    ["mentions légales", "/administration/etablissements/courant?onglet=employeur"],
    ["rcs", "/administration/etablissements/courant?onglet=employeur"],
    ["signature sur les contrats", "/administration/etablissements/courant?onglet=signature"],
    ["vacances du restaurant", "/haccp/heures"],
    ["changer l'heure des relevés", "/haccp/heures"],
    ["rappel température", "/haccp/heures"],
    ["qui voit les salaires", "/administration/membres"],
    ["je reçois trop de mails", "/notifications/preferences"],
    ["arrêter les mails", "/notifications/preferences"],
    ["notifications le soir", "/notifications/preferences"],
    ["ne pas être dérangé la nuit", "/notifications/preferences"],
    ["clé api", "/administration/connexions"],
    ["adresse mail d'envoi", "/equipe/emails"],
    ["mails envoyés avec mon adresse", "/equipe/emails"],
    ["arrêter altair", "/administration/fermer"],
    ["photo à la pointeuse", "/pointeuse/reglages"],
    ["alerte prix", "/achats/reglages"],
    ["qui a changé ce réglage", "/administration/journal"],
    ["revenir en arrière", "/administration/journal"],
    ["je n'utilise pas le haccp", "/?modules=1#gerer-modules"],
    ["désactiver le marketing", "/?modules=1#gerer-modules"],
    ["masquer un module", "/?modules=1#gerer-modules"],
  ])("« %s » ouvre le bon réglage en premier", (q, href) => expect(first(q)[0]).toBe(href));

  it.each(["fermer pour travaux", "fermer une semaine", "fermer dimanche"])(
    "C08-273 : « %s » ouvre les jours de fermeture, jamais la fermeture du compte",
    (q) => {
      expect(first(q)[0]).toBe("/haccp/heures");
      expect(first(q)).not.toContain("/administration/fermer");
    },
  );

  it("C08-276 : « ma photo », « mon téléphone » ouvrent d'abord le compte de la personne", () => {
    const pages = { key: "pages", label: "Pages", items: [{ id: "p", title: "Photos", detail: "", href: "/photos" }] };
    for (const q of ["ma photo", "mon téléphone", "mon numéro"]) {
      const s = searchSettings(owner, q);
      expect(withSettings(pages, s, [], q)[0]?.items[0]?.href, q).toBe("/profil");
    }
    expect(first("personnaliser l'accueil")[0]).toBe("/?affichage=1#affichage");
    expect(withSettings(pages, searchSettings(owner, "photo"), [], "photo")[0]?.key).toBe("pages");
  });

  it("une faute de frappe est pardonnée, un mot sans rapport ne donne rien", () => {
    expect(first("tampn")).toContain("/administration/etablissements/courant?onglet=signature");
    expect(searchSettings(owner, "saumon")).toBeNull();
    expect(searchSettings(owner, "a")).toBeNull();
  });

  it("jamais un réglage refusé : droits du compte, propriétaire, console d'ALTAIR", () => {
    const hrefs = (role: keyof typeof ROLE_PERMISSIONS, opts = {}) =>
      settingsFor(
        () => true,
        (p: Permission) => ROLE_PERMISSIONS[role].includes(p),
        opts,
      ).map((e) => e.href);
    const chef = hrefs("chef");
    for (const h of [
      "/administration/membres",
      "/administration/fermer",
      "/administration/journal",
      "/banque/pennylane",
    ])
      expect(chef, h).not.toContain(h);
    expect(chef).toContain("/profil");
    expect(hrefs("owner")).not.toContain("/administration/fermer");
    const consoleHrefs = hrefs("owner", { console: true, owner: true });
    expect(consoleHrefs).not.toContain("/administration");
    expect(consoleHrefs.some((h) => h.startsWith("/haccp"))).toBe(false);
    expect(consoleHrefs).toContain("/administration/membres");
  });

  it("chaque réglage vise une page qui existe", () => {
    for (const e of [...SETTINGS, ...MODULE_SETTINGS.flatMap((c) => c.links)]) {
      const path = e.href.split("?")[0]!.replace("/courant", "/[id]");
      expect(existsSync(`src/app/(app)${path}/page.tsx`), e.href).toBe(true);
    }
  });

  it("le droit demandé par un lien de module est celui de sa page", () => {
    for (const l of MODULE_SETTINGS.flatMap((c) => c.links)) {
      const page = readFileSync(`src/app/(app)${l.href}/page.tsx`, "utf8");
      const guard = /requirePage\("([^"]+)"\)/.exec(page)?.[1];
      if (guard) expect(l.permission, l.href).toBe(guard);
    }
  });

  it("une page déjà proposée comme réglage n'est pas répétée dans « Pages »", () => {
    const pages = searchPages(
      [
        {
          code: "reglages",
          label: "Réglages",
          icon: "x",
          href: "/profil",
          entries: [{ href: "/administration/membres", label: "Équipe et accès", icon: "x", also: [] }],
        },
      ] as never,
      "équipe et accès",
    );
    const settings = searchSettings(owner, "équipe et accès");
    expect(withSettings(pages, settings, []).map((g) => g.key)).toEqual(["reglages"]);
    expect(withSettings(pages, null, []).map((g) => g.key)).toEqual(["pages"]);
    expect(withSettings(null, null, [])).toEqual([]);
  });

  it("C07-139 : un réglage qui porte toute la phrase passe avant une page qui n'en a qu'un mot", () => {
    const menu = [
      {
        code: "administratif",
        label: "Administratif",
        icon: "x",
        href: "/administratif",
        entries: [{ href: "/administratif/annuaire", label: "Téléphone", icon: "x", also: [] }],
      },
    ] as never;
    const order = (q: string) => withSettings(searchPages(menu, q), searchSettings(owner, q), [], q).map((g) => g.key);
    expect(order("téléphone volé")[0]).toBe("reglages");
    expect(order("téléphone")[0]).toBe("pages");
  });

  it("une fiche au nom tapé passe avant une page qui lui ressemble seulement (« camille » et « Familles »)", () => {
    const menu = [
      {
        code: "achats",
        label: "Achats",
        icon: "x",
        href: "/achats",
        entries: [{ href: "/stocks/categories", label: "Familles de produits", icon: "x", also: [] }],
      },
    ] as never;
    const team = (title: string) => [
      { key: "equipe", label: "Équipe", items: [{ id: "1", title, detail: "", href: "/equipe/1" }] },
    ];
    const order = (q: string, title: string) =>
      withSettings(searchPages(menu, q), searchSettings(owner, q), team(title), q).map((g) => g.key);
    expect(order("camille", "Zoé Camille")[0]).toBe("equipe");
    expect(order("camille", "Zoé Camille")).toContain("pages");
    expect([searchKey("Alex"), searchKey("Travaux"), searchKey("lots")]).toEqual(["alex", "travau", "lot"]);
    // Tour 35 : « Eva » commence « évacuation », un mot du registre de sécurité, mais c'est le prénom entier d'une personne.
    const safety = [
      {
        code: "administratif",
        label: "Administratif",
        icon: "x",
        href: "/administratif",
        entries: [{ href: "/administratif/securite", label: "Registre de sécurité", icon: "x", also: [] }],
      },
    ] as never;
    const eva = (q: string, title: string) => withSettings(searchPages(safety, q), null, team(title), q)[0]!.key;
    expect([eva("eva", "Eva Martin"), eva("eva", "Evan Petit"), eva("incendie", "Incendie Pro")]).toEqual([
      "equipe",
      "pages",
      "pages",
    ]);
    // Une vraie page reste devant, et une ressemblance aussi quand aucune fiche ne porte le mot.
    expect(order("familles", "Familles Martin")[0]).toBe("pages");
    expect(order("camille", "Zoé Martin")[0]).toBe("pages");
  });
});

describe("C07-005 : participations possibles", () => {
  const link = (parentCompanyId: string, childCompanyId: string, ownershipPct: string) => ({
    parentCompanyId,
    childCompanyId,
    ownershipPct,
  });
  it("jamais plus de 100 % d'une société, au centième près", () => {
    expect(holdingProblem([link("a", "c", "60.0000")], link("b", "c", "60"))).toMatch(/60 % de cette société/);
    expect(holdingProblem([link("a", "c", "33.3")], link("b", "c", "66.7"))).toBeNull();
    expect(holdingProblem([link("a", "c", "33.3")], link("b", "c", "66.71"))).toMatch(/supérieur à 100/);
  });
  it("pas de boucle de contrôle, même par une société intermédiaire ; une petite participation croisée reste possible", () => {
    const chain = [link("a", "b", "80"), link("b", "c", "51")];
    expect(holdingProblem(chain, link("c", "a", "60"))).toMatch(/Boucle impossible/);
    expect(holdingProblem(chain, link("c", "a", "5"))).toBeNull();
    expect(holdingProblem(chain, link("a", "d", "60"))).toBeNull();
  });
});

describe("C07-008 : le journal parle français", () => {
  it("les informations courantes sont traduites, les autres jamais montrées en anglais", () => {
    expect(changedFields({ expiryLots: 1, receivedHt: "1" }, { expiryLots: 2, receivedHt: "2" }).names).toEqual([
      "dates limites par lot",
      "montant reçu HT",
    ]);
    expect(changedFields({ zzInternal: 1, foo: 1, name: "a" }, { zzInternal: 2, foo: 2, name: "b" }).names).toEqual([
      "nom",
      UNKNOWN_FIELD,
    ]);
    expect(fieldLabel("constructor")).toBe(UNKNOWN_FIELD);
  });
});
