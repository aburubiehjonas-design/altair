// Cloisonnement entre deux restaurants d'une même société (audit multi-établissements du 23/12/2026).
// 1. copier la base de démonstration et marquer « ZQX2 » tout le texte de la Brasserie : psql <copie> -f perimetre-marquage.sql ;
// 2. lancer l'application construite sur cette copie ;
// 3. node scripts/audit-bugs/perimetre.mjs <url de la copie> http://127.0.0.1:3100 : la direction parcourt tout, puis le gérant du
//    Café ouvre les mêmes adresses. Toute ligne affichée montre une donnée de la Brasserie. Jamais contre la production.
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
const pg = createRequire(process.cwd() + "/package.json")("pg");
const [, , db, base, ...extra] = process.argv;
const pool = new pg.Pool({ connectionString: db });
const sess = async (mail) => {
  const t = crypto.randomBytes(32).toString("base64url");
  const id = crypto.createHash("sha256").update(t).digest("hex");
  await pool.query(
    `INSERT INTO sessions(id,user_id,organization_id,expires_at,ip,user_agent,last_seen_at) SELECT $1,u.id,m.organization_id,now()+interval '1 day','127.0.0.1','robot',now() FROM users u JOIN memberships m ON m.user_id=u.id WHERE u.email=$2`,
    [id, mail],
  );
  return "__Host-altair_session=" + t;
};
const pat = (u) =>
  u
    .split("?")[0]
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "*")
    .replace(/\d{4}-\d\d(-\d\d)?/g, "D") +
  "?" +
  [...new URL(u, "http://x").searchParams.keys()].sort().join("&");
const routes = JSON.parse(fs.readFileSync((process.env.AUDIT_DIR || "/tmp/audit-bugs") + "/routes.json"));
async function get(cookie, u) {
  const c = new AbortController();
  const to = setTimeout(() => c.abort(), 40000);
  try {
    const r = await fetch(base + u, {
      headers: { cookie, "x-forwarded-proto": "https" },
      redirect: "manual",
      signal: c.signal,
    });
    const ct = r.headers.get("content-type") || "";
    const buf = Buffer.from(await r.arrayBuffer());
    return {
      s: r.status,
      ct,
      b: /text|json|csv|javascript/.test(ct) ? buf.toString("utf8") : buf.toString("latin1"),
      loc: r.headers.get("location"),
    };
  } catch (e) {
    return { s: 0, ct: "", b: "", loc: String(e.message) };
  } finally {
    clearTimeout(to);
  }
}
async function crawl(mail, seed, follow, max) {
  const cookie = await sess(mail);
  const q = [...seed],
    seen = new Set(q),
    cnt = new Map(),
    out = [];
  let act = 0;
  await new Promise((done) => {
    const next = () => {
      while (act < 6 && q.length && out.length + act < max) {
        const u = q.shift();
        act++;
        get(cookie, u).then((r) => {
          out.push({
            u,
            s: r.s,
            loc: r.loc,
            ct: r.ct,
            hits: [...r.b.matchAll(/.{0,60}ZQX2.{0,20}/g)].slice(0, 3).map((m) => m[0]),
            n: (r.b.match(/ZQX2/g) || []).length,
          });
          if (follow && /html/.test(r.ct))
            for (const m of r.b.matchAll(/href="(\/[^"#]*)/g)) {
              const h = m[1].replace(/&amp;/g, "&");
              if (
                h.startsWith("/_next") ||
                /logout|deconnexion|\.(png|ico|svg|webmanifest|css|js)/.test(h) ||
                seen.has(h)
              )
                continue;
              const p = pat(h);
              const c = cnt.get(p) || 0;
              if (c >= 3) continue;
              cnt.set(p, c + 1);
              seen.add(h);
              q.push(h);
            }
          act--;
          next();
        });
      }
      if (!act && (!q.length || out.length >= max)) done();
    };
    next();
  });
  return out;
}
const own = await crawl("demo.direction@altair.local", routes, true, 2500);
fs.writeFileSync((process.env.AUDIT_DIR || "/tmp/audit-bugs") + "/own.json", JSON.stringify(own));
console.log(
  "direction",
  own.length,
  "marqués",
  own.filter((x) => x.n).length,
  "500:",
  own
    .filter((x) => x.s >= 500 || !x.s)
    .map((x) => x.u)
    .join(" "),
);
const g = await crawl("demo.gerant@altair.local", [...new Set([...own.map((x) => x.u)])], true, 4000);
fs.writeFileSync((process.env.AUDIT_DIR || "/tmp/audit-bugs") + "/ger.json", JSON.stringify(g));
console.log(
  "gerant",
  g.length,
  "200:",
  g.filter((x) => x.s === 200).length,
  "500:",
  g
    .filter((x) => x.s >= 500 || !x.s)
    .map((x) => x.u)
    .join(" "),
);
for (const x of g.filter((x) => x.n)) console.log(x.s, x.u, x.n, JSON.stringify(x.hits[0]));
await pool.end();
