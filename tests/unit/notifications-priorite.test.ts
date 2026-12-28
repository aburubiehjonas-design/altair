import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CATEGORIES } from "@/lib/notify/catalog";
import { devicesForHref, deviceApp } from "@/lib/notify/devices";
import { nativeEndpoint } from "@/lib/notify/native-push";
import { createFlusher } from "@/lib/notify/flusher";
import { nightDays, nightDeferral, nightSummary, pushLevel, pushTag, showsUrgent } from "@/lib/notify/priority";
import { cutText } from "@/lib/format/couper";
import { STORE_APPS } from "@/lib/pwa/store-apps";
import {
  companyKey,
  companyKeyValid,
  companyReturnPath,
  companySwitchUrl,
  linksToCompany,
  linksToNotice,
  pageReturnPath,
  returnTarget,
} from "@/lib/notify/company-link";
import { safeReturnPath } from "@/lib/auth/return-path";
import { companyHref, openTarget } from "@/lib/notify/notification-href";
import { bellMayAsk } from "@/lib/notifications/bell-refresh";
import { notificationDay } from "@/lib/notifications/group";
import { planningOnlyPath } from "@/lib/team/planning-only";
import { deviceLabel } from "@/lib/notify/device-label";

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });

describe("priorité des notifications (audit 360°, chantier 16)", () => {
  it("urgent, normal ou discret selon ce qui se passe, l'essai sonne", () => {
    expect(pushLevel("hygiene", "temperature_hors_plage")).toBe("urgent");
    expect(pushLevel("hygiene", "thermometre_a_verifier")).toBe("normal");
    expect(pushLevel("maintenance", "panne_reparee")).toBe("normal");
    expect(pushLevel("systeme", "test")).toBe("normal");
    expect(pushLevel("rapports", "rapport")).toBe("discret");
    expect(pushLevel(undefined)).toBe("normal");
    expect(showsUrgent("hygiene", "temperature_hors_plage")).toBe(true);
    expect(showsUrgent("securite", "connexion_nouvel_appareil")).toBe(false);
  });

  it("« Urgent » : seulement ces alertes ; un nouveau type des sujets urgents doit être rangé ici ou dans NOT_URGENT", () => {
    const urgent = CATEGORIES.flatMap((c) => c.kinds.filter((k) => showsUrgent(c.code, k)));
    expect(urgent.sort()).toEqual(
      [
        "haccp_en_retard",
        "huile_non_conforme",
        "liste_controle_non_conforme",
        "panne_signalee",
        "rappel_fournisseur",
        "rappel_produit",
        "refroidissement_hors_delai",
        "refroidissement_non_conforme",
        "temperature_hors_plage",
        "temperature_produit_non_conforme",
        "tiac",
      ].sort(),
    );
  });

  it("deux alertes différentes ne se remplacent pas, la même oui", () => {
    const a = pushTag("hygiene", "Frigo 1 hors plage", "/haccp");
    expect(pushTag("hygiene", "Frigo 1 hors plage", "/haccp")).toBe(a);
    expect(pushTag("hygiene", "Frigo 2 hors plage", "/haccp")).not.toBe(a);
    // Même titre, autres frigos dans le texte : la première alerte reste affichée. L'heure écrite ne compte pas.
    expect(pushTag("hygiene", "Frigo 1 hors plage", "/haccp", "Bar : 9 °C")).not.toBe(a);
    expect(pushTag("hygiene", "T", null, "à 01:35")).toBe(pushTag("hygiene", "T", null, "à 01:36"));
    expect(a.length).toBeLessThanOrEqual(64);
    // Rappels qui donnent toute la liste : le nouveau remplace le précédent, un restaurant à la fois.
    for (const k of ["haccp_en_retard", "ecart_en_retard"]) {
      const t = pushTag("hygiene", "Sol", "/haccp?e=1", "Sol", k);
      expect(pushTag("hygiene", "Hotte et 1 autre", "/haccp?e=1", "Hotte · Sol", k)).toBe(t);
      expect(pushTag("hygiene", "Sol", "/haccp?e=2", "Sol", k)).not.toBe(t);
    }
  });

  it("la nuit (Paris), le push qui peut attendre part à 7 h, hiver comme été", () => {
    const at = (iso: string, kind = "ecart_ouvert") => nightDeferral(kind, new Date(iso))?.toISOString() ?? null;
    expect(["rappel_fournisseur", "tiac"].map((k) => at("2026-12-23T23:30:00Z", k))).toEqual([null, null]);
    expect(at("2026-12-23T01:10:00Z")).toBe("2026-12-23T06:00:00.000Z");
    expect(at("2026-12-22T22:30:00Z")).toBe("2026-12-23T06:00:00.000Z");
    expect(at("2026-07-01T22:00:00Z")).toBe("2026-07-02T05:00:00.000Z");
    expect(at("2026-12-23T06:00:00Z")).toBeNull();
    expect(at("2026-12-22T21:59:00Z")).toBeNull();
    expect(at("2026-12-23T01:10:00Z", "temperature_hors_plage")).toBeNull();
    expect(at("2026-12-23T01:10:00Z", "temperature_revenue")).toBeNull();
  });
  it("compte ou IBAN changé : prévenu tout de suite, même en pleine nuit (C13-065)", () => {
    for (const kind of [
      ...["compte_mot_de_passe", "compte_identifiant", "compte_email", "iban_modifie"],
      ...["essais_mot_de_passe", "connexion_nouvel_appareil", "appareil_relie", "boite_envoi_changee"],
      // Décisions graves sur le compte (C13-075, C13-076).
      ...["fermeture_demandee", "restaurant_supprime", "societe_supprimee", "direction_transferee", "mandat_signe"],
      ...["acces_direction", "archive_telechargee"],
    ])
      expect(nightDeferral(kind, new Date("2026-12-23T01:00:00Z")), kind).toBeNull();
  });
  it("résume la nuit en une ligne, et ouvre la page commune quand il y en a une", () => {
    const n = (title: string, href: string | null) => ({ title, href });
    expect(nightSummary([n("A", "/x"), n("B", "/x"), n("C", "/x"), n("D", "/x"), n("D", "/x")])).toEqual({
      title: "5 notifications de la nuit",
      body: "A · B · C et 1 autre",
      href: "/x",
    });
    expect(nightSummary([n("A", "/x"), n("B", null)]).href).toBe("/notifications");
  });
  it("texte trop long : coupé entre deux équipements ou deux mots, jamais au milieu d'une température", () => {
    const list = Array.from({ length: 20 }, (_, i) => `Frigo ${i + 1} : 15,2 °C`).join(" · ");
    const cut = cutText(list, 200);
    expect(cut.length).toBeLessThanOrEqual(200);
    expect(cut).toMatch(/ : 15,2 °C …$/);
    expect(cutText("un deux trois quatre", 14)).toBe("un deux …");
    expect(cutText("x".repeat(30), 10)).toBe("xxxxxxxx …");
    expect(cutText("court", 10)).toBe("court");
  });
  it("nuits du changement d'heure : 7 h à Paris, ni 6 h ni 8 h", () => {
    expect(nightDeferral("ecart_ouvert", new Date("2026-10-24T21:30:00Z"))?.toISOString()).toBe(
      "2026-10-25T06:00:00.000Z",
    );
    expect(nightDeferral("ecart_ouvert", new Date("2027-03-27T22:30:00Z"))?.toISOString()).toBe(
      "2027-03-28T05:00:00.000Z",
    );
  });
  it("horaires changés la nuit : le jour même et, après 17 h, le lendemain", () => {
    expect(nightDays(new Date("2026-12-22T22:30:00Z"))).toEqual(["2026-12-22", "2026-12-23"]);
    expect(nightDays(new Date("2026-12-23T01:00:00Z"))).toEqual(["2026-12-23"]);
  });
});

describe("passes d'envoi", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const setup = (next: () => Promise<number | null> = async () => null, run = vi.fn(async () => {})) => {
    vi.useFakeTimers();
    return { run, ask: createFlusher({ run, next, first: 2000, onError: () => {} }) };
  };
  it("trois passes après une demande, pour une transaction finie en retard, puis plus rien", async () => {
    const { run, ask } = setup();
    ask();
    ask();
    await vi.advanceTimersByTimeAsync(2000);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3600_000);
    expect(run).toHaveBeenCalledTimes(3);
  });
  it("une alerte urgente n'attend pas le nouvel essai déjà prévu dans 30 minutes", async () => {
    const { run, ask } = setup(async () => 30 * 60_000);
    ask();
    await vi.advanceTimersByTimeAsync(100_000);
    expect(run).toHaveBeenCalledTimes(3);
    ask();
    await vi.advanceTimersByTimeAsync(2000);
    expect(run).toHaveBeenCalledTimes(4);
  });
  it("une passe en erreur n'arrête pas les demandes suivantes", async () => {
    const run = vi.fn(async () => {
      throw new Error("base coupée");
    });
    const { ask } = setup(undefined, run as never);
    ask();
    await vi.advanceTimersByTimeAsync(2000);
    ask();
    await vi.advanceTimersByTimeAsync(2000);
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe("catalogue des notifications", () => {
  it("chaque type envoyé par le code a son sujet : aucun ne tombe dans « Tests et messages », impossible à couper", () => {
    const known = new Set(CATEGORIES.flatMap((c) => [c.code, ...c.kinds]));
    const missing = new Set<string>();
    for (const f of files("src/lib")) {
      const s = readFileSync(f, "utf8");
      for (const m of s.matchAll(/(?:dispatchNotification|\bnotify)\(/g)) {
        const call = s.slice(m.index, m.index + 700).split(/\n\s*\}\);/)[0]!;
        const kind = /\bkind: "([a-z_]+)"/.exec(call)?.[1];
        if (kind && !known.has(kind)) missing.add(`${kind} (${f})`);
      }
    }
    expect([...missing]).toEqual([]);
  });
  it("un type n'appartient qu'à un sujet", () => {
    const kinds = CATEGORIES.flatMap((c) => c.kinds);
    expect(new Set(kinds).size).toBe(kinds.length);
  });
});

describe("appareils prévenus", () => {
  const app = (code: string) => STORE_APPS.find((a) => a.code === code)!;
  const ios = (code: string) => ({
    endpoint: nativeEndpoint("ios", "a".repeat(64), app(code).bundleId)!,
    label: `${app(code).storeName} sur iPhone/iPad`,
  });
  const android = (code: string) => ({
    endpoint: nativeEndpoint("android", `${"b".repeat(22)}:${"c".repeat(140)}`, app(code).bundleId)!,
    label: `${app(code).storeName} sur Android`,
  });
  const web = { endpoint: "https://fcm.googleapis.com/fcm/send/x", label: "Chrome sur Windows" };

  it("une alerte HACCP va dans l'application HACCP et les navigateurs, pas dans les autres applications", () => {
    const all = [ios("haccp"), ios("planning"), android("commande"), web];
    expect(devicesForHref(all, "/haccp/temperatures?e=1")).toEqual([all[0], web]);
    expect(deviceApp(all[2]!)?.code).toBe("commande");
    expect(deviceApp(web)).toBeNull();
  });
  it("aucune application ne contient la page, ou pas de lien : tous les appareils", () => {
    const all = [ios("planning"), web];
    expect(devicesForHref(all, "/haccp")).toEqual(all);
    expect(devicesForHref(all, null)).toEqual(all);
  });
  it("nom du navigateur", () => {
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537 Edg/140")).toBe("Edge sur Windows");
    expect(deviceLabel("Mozilla/5.0 (iPhone) Version/18 Safari/604")).toBe("Safari sur iPhone/iPad");
    expect(deviceLabel("x")).toBe("Navigateur sur appareil");
  });
});

describe("cloche et liste", () => {
  it("la cloche redemande son nombre en changeant de page, et chaque minute seulement si la personne est là", () => {
    const v = { why: "page" as const, now: 1_000_000, asked: 900_000, active: 900_000, visible: true };
    expect(bellMayAsk(v)).toBe(true);
    expect(bellMayAsk({ ...v, asked: 998_000 })).toBe(false);
    expect(bellMayAsk({ ...v, visible: false })).toBe(false);
    expect(bellMayAsk({ ...v, why: "minute" })).toBe(true);
    expect(bellMayAsk({ ...v, why: "minute", active: 1_000_000 - 6 * 60_000 })).toBe(false);
  });
  it("titre du jour à l'heure de Paris", () => {
    const now = new Date("2026-12-23T09:00:00Z");
    expect(notificationDay(new Date("2026-12-22T23:30:00Z"), now)).toBe("Aujourd'hui");
    expect(notificationDay(new Date("2026-12-22T22:30:00Z"), now)).toBe("Hier");
    expect(notificationDay(new Date("2026-12-21T12:00:00Z"), now)).toBe("lundi 21 décembre");
  });
  it("compte « Mon planning » seul : la page équivalente de Mon espace", () => {
    expect(planningOnlyPath("/mon-planning/absences")).toBe("/mon-planning/absences");
    expect(planningOnlyPath("/notifications/preferences")).toBe("/mon-planning/notifications/reglages");
    expect(planningOnlyPath("/profil")).toBe("/mon-planning/compte");
    expect(planningOnlyPath("/profil/appareils")).toBe("/mon-planning/compte/appareils");
    expect(planningOnlyPath("/aide")).toBe("/mon-planning/aide");
    expect(planningOnlyPath("/haccp")).toBeNull();
    const back = companyReturnPath(null, "/mon-planning/absences", "77777777-2222-4333-8444-555555555555")!;
    expect(planningOnlyPath(back)).toBe(back);
  });
});

describe("lien d'une alerte vers sa société (v0.935)", () => {
  it("garde la page et ses paramètres, accents compris", () => {
    const vers = new URLSearchParams(companyHref("org", "/planning?d=2026-12-24&q=cœur").split("?")[1]).get("vers");
    expect(openTarget(vers)).toBe("/planning?d=2026-12-24&q=c%C5%93ur");
    expect(openTarget(null)).toBe("/notifications");
  });
  it.each([
    "//evil.test",
    "https://evil.test",
    "/\\evil.test",
    "/.//evil.test",
    "/a/..//evil.test",
    "/api/x",
    "/a/../api/x",
    "/\t/evil.test",
  ])("refuse %j", (raw) => expect(openTarget(raw)).toBe("/notifications"));
});

describe("lien d'un e-mail pour une personne de plusieurs sociétés", () => {
  const org = "11111111-2222-4333-8444-555555555555";
  const soc = `soc=${org}.${companyKey(org)}`;
  const site = "https://altair.test";
  it("garde la page et la ponctuation, laisse les liens à jeton et les autres sites", () => {
    expect(linksToCompany(`Ouvrir : ${site}/planning?d=2026-12-24. Ou ${site}/haccp`, site, org)).toBe(
      `Ouvrir : ${site}/planning?d=2026-12-24&${soc}. Ou ${site}/haccp?${soc}`,
    );
    for (const same of [`${site}/bienvenue#jeton=x`, "https://exemple.fr/haccp", `${site}/`, site])
      expect(linksToCompany(same, site, org)).toBe(same);
  });
  it("lien vers un endroit de la page : il ouvre aussi la bonne société, et l'alerte devient lue", () => {
    const id = "77777777-2222-4333-8444-555555555555";
    const page = "/administratif/pannes/1?noter=1#interventions";
    const said = linksToNotice(`Voir ${site}${page}.`, site, page, id);
    expect(said).toBe(`Voir ${site}/administratif/pannes/1?noter=1&avis=${id}#interventions.`);
    expect(linksToCompany(`${site}/facebook#en-echec`, site, org)).toBe(`${site}/facebook?${soc}#en-echec`);
    // Après une connexion : la page, son ancre et l'alerte.
    const back = companyReturnPath(null, "/facebook#en-echec", id)!;
    expect(returnTarget(back.split("/").at(-1)!)).toEqual({ to: "/facebook#en-echec", notice: id });
  });
  it("l'adresse reçue ouvre la société puis la même page", () => {
    const u = new URL(linksToCompany(`${site}/planning?d=2026-12-24`, site, org));
    const q = new URL(companySwitchUrl(u.pathname, u.searchParams)!, site).searchParams;
    expect([q.get("societe"), q.get("vers")]).toEqual([org, "/planning?d=2026-12-24"]);
    expect(companyKeyValid(org, q.get("cle"))).toBe(true);
    expect(companyKeyValid("99999999-2222-4333-8444-555555555555", q.get("cle"))).toBe(false);
    expect(companyKeyValid(org, null)).toBe(false);
    for (const bad of ["", "soc=x", `soc=${org}`, `soc=${org}.court`])
      expect(companySwitchUrl("/planning", new URLSearchParams(bad))).toBeNull();
  });
  it("lien vers la page de l'alerte : elle devient lue, avec ou sans changement de société", () => {
    const id = "77777777-2222-4333-8444-555555555555";
    const text = `Voir ${site}/planning?d=2026-12-24. Réglages : ${site}/notifications/preferences`;
    const said = linksToNotice(text, site, "/planning?d=2026-12-24", id);
    expect(said).toBe(`Voir ${site}/planning?d=2026-12-24&avis=${id}. Réglages : ${site}/notifications/preferences`);
    expect(linksToNotice(`${site}/bienvenue#jeton=x`, site, "/bienvenue", id)).toBe(`${site}/bienvenue#jeton=x`);
    const ask = (t: string) => {
      const u = new URL(/https\S*?(?=\.? Réglages)/.exec(t)![0]);
      return Object.fromEntries(new URL(companySwitchUrl(u.pathname, u.searchParams)!, site).searchParams);
    };
    expect(ask(said)).toEqual({ avis: id, vers: "/planning?d=2026-12-24" });
    expect(ask(linksToCompany(said, site, org))).toEqual({
      societe: org,
      cle: companyKey(org),
      avis: id,
      vers: "/planning?d=2026-12-24",
    });
    expect(companySwitchUrl("/planning", new URLSearchParams("avis=x"))).toBeNull();
  });
  it("après une connexion : retour accepté par la page de connexion, jamais vers un autre site", () => {
    const to = `/haccp/actions-correctives?e=${org}`;
    const back = companyReturnPath(org, to)!;
    expect(safeReturnPath(back)).toBe(back);
    expect(returnTarget(back.split("/").at(-1)!)).toEqual({ to, notice: null });
    const notice = "77777777-2222-4333-8444-555555555555";
    const alone = companyReturnPath(null, "/planning?d=2026-12-24", notice)!;
    expect(safeReturnPath(alone)).toBe(alone);
    expect(alone).toMatch(/^\/notifications\/ouvrir\/-\/-\//);
    expect(returnTarget(alone.split("/").at(-1)!)).toEqual({ to: "/planning?d=2026-12-24", notice });
    expect(pageReturnPath("/planning", "")).toBe("/planning");
    expect(pageReturnPath("/planning", "?_rsc=abc")).toBe("/planning");
    expect(pageReturnPath("/planning", `?x=${"a".repeat(600)}`)).toBe("/planning");
    expect(returnTarget(pageReturnPath("/planning", "?d=2026-12-24&_rsc=a").split("/").at(-1)!).to).toBe(
      "/planning?d=2026-12-24",
    );
    // Société et alerte tiennent ensemble ; restaurant, jour et salarié aussi (C16-362).
    expect(returnTarget(companyReturnPath(org, to, notice)!.split("/").at(-1)!)).toEqual({ to, notice });
    const long = `/pointeuse?e=${org}&d=2026-12-03&s=${notice}`;
    const full = companyReturnPath(org, long, notice)!;
    expect(safeReturnPath(full)).toBe(full);
    expect(returnTarget(full.split("/").at(-1)!)).toEqual({ to: long, notice });
    // Plus la place pour l'alerte : la page et ses paramètres passent d'abord.
    const plein = `/x?${"a".repeat(360)}`;
    expect(companyReturnPath(org, plein, notice)).toBe(companyReturnPath(org, plein));
    expect(companyReturnPath(org, `/x?${"a".repeat(600)}`)).toBeNull();
    expect(returnTarget(Buffer.from("//evil.test").toString("base64url")).to).toBe("/notifications");
  });
});
