import { describe, expect, it } from "vitest";
import { androidAssetLinks, appleAppSiteAssociation } from "@/lib/pwa/app-links";
import { STORE_APPS } from "@/lib/pwa/store-apps";

describe("liens universels des applis (AP2-03, lot 3)", () => {
  it("rien sans identifiant d'équipe Apple valable", () => {
    expect(appleAppSiteAssociation(undefined)).toBeNull();
    expect(appleAppSiteAssociation("abc")).toBeNull();
  });
  it("chaque appli ne prend que les pages de son module, jamais les fichiers signés", () => {
    const a = appleAppSiteAssociation("ABCDE12345")!;
    expect(a.webcredentials.apps).toHaveLength(STORE_APPS.length);
    const haccp = a.applinks.details.find((d) => d.appIDs[0] === "ABCDE12345.fr.ajm.altair.haccp")!;
    const paths = haccp.components.filter((c) => !("exclude" in c)).map((c) => c["/"]);
    expect(paths).toContain("/haccp/*");
    expect(paths).not.toContain("/achats/*");
    expect(haccp.components[0]).toEqual({ "/": "/ouvrir/*", exclude: true });
  });
  it("Android : empreintes SHA-256 valables seulement", () => {
    expect(androidAssetLinks("")).toBeNull();
    expect(androidAssetLinks("pas une empreinte")).toBeNull();
    const fp = Array.from({ length: 32 }, () => "ab").join(":");
    const r = androidAssetLinks(fp)!;
    expect(r).toHaveLength(STORE_APPS.length);
    expect(r[0]!.target.sha256_cert_fingerprints).toEqual([fp.toUpperCase()]);
  });
});
