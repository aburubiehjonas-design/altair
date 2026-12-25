// Contrôle d'affichage avant mise en service (appelé par deploy.sh dans le conteneur candidat).
// Pour chaque organisation active (au plus RENDER_CHECK_MAX, les sociétés de test d'abord) et pour chaque compte
// super-administrateur, ouvre les pages connectées avec une session temporaire créée en base (jeton aléatoire jamais
// affiché, durée 10 minutes, supprimée à la fin). Échec si une page renvoie une erreur serveur.
// Sortie publique (journaux GitHub) : uniquement des numéros de cas, codes HTTP et références d'erreur (digest),
// jamais de nom, d'adresse e-mail ni d'identifiant.
"use strict";
const { createHash, randomBytes } = require("node:crypto");
const { Client } = require("pg");

const BASE = process.env.RENDER_CHECK_URL || "http://127.0.0.1:3000";
const PAGES = (process.env.RENDER_CHECK_PAGES || "/")
  .split(",")
  .map((p) => p.trim())
  .filter(Boolean);
const MAX = Number(process.env.RENDER_CHECK_MAX || 25);
// Préchauffage (deploy.sh, juste après la bascule) : autant de demandes à la fois que de copies de l'application. Une seule
// connexion ne préparait qu'une copie ; dans l'autre, la première page prenait 3 s à la première personne (vitesse, tour 29).
const COPIES = process.env.RENDER_CHECK_WARM === "1" ? Math.max(1, Number(process.env.ALTAIR_APP_WORKERS || 2)) : 1;
const COOKIE = process.env.NODE_ENV === "production" ? "__Host-altair_session" : "altair_session";
const UA = "altair-render-check";

async function main() {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const ids = [];
  let failures = 0,
    checked = 0;
  try {
    // Un compte par organisation (propriétaire d'abord), plus chaque appartenance des super-administrateurs.
    const { rows } = await db.query(
      `
      with ranked as (
        select m.user_id, m.organization_id, o.is_test, o.is_demo, o.created_at,
               row_number() over (partition by m.organization_id order by (m.role = 'owner') desc, (m.role = 'admin') desc, m.created_at) as rk
        from memberships m
        join organizations o on o.id = m.organization_id and o.suspended_at is null
        join users u on u.id = m.user_id and u.disabled_at is null
      ),
      per_org as (select user_id, organization_id from ranked where rk = 1 order by is_test desc, is_demo asc, created_at desc limit $1),
      admins as (
        select m.user_id, m.organization_id from memberships m
        join users u on u.id = m.user_id and u.platform_admin and u.disabled_at is null
        join organizations o on o.id = m.organization_id and o.suspended_at is null
      )
      select distinct user_id, organization_id from (select * from per_org union all select * from admins) t`,
      [MAX],
    );
    let n = 0;
    for (const r of rows) {
      n++;
      const token = randomBytes(32).toString("hex");
      const id = createHash("sha256").update(token).digest("hex");
      ids.push(id);
      await db.query(
        "insert into sessions (id, user_id, organization_id, expires_at, user_agent) values ($1, $2, $3, now() + interval '10 minutes', $4)",
        [id, r.user_id, r.organization_id, UA],
      );
      for (const page of PAGES) {
        checked++;
        let status = 0,
          body = "";
        try {
          const open = async () => {
            const res = await fetch(BASE + page, {
              headers: { cookie: `${COOKIE}=${token}`, "x-forwarded-proto": "https" },
              redirect: "manual",
              signal: AbortSignal.timeout(90_000),
            });
            return { status: res.status, body: await res.text() };
          };
          ({ status, body } = (await Promise.all(Array.from({ length: COPIES }, open)))[0]);
        } catch (e) {
          body = String(e && e.name);
        }
        const digest =
          /"digest":"([^"]+)"/.exec(body)?.[1] ?? /digest[^0-9A-Za-z]{1,20}([0-9A-Za-z]{6,})/.exec(body)?.[1] ?? null;
        const bad = status === 0 || status >= 500 || digest !== null;
        if (bad) failures++;
        console.log(
          `cas ${n} ${page} : ${status || "sans réponse"}${digest ? ` digest=${digest}` : ""}${bad ? " ÉCHEC" : " ok"}`,
        );
      }
    }
    // Site public (v0.314) : la page d'accueil sans session, telle que la voient un visiteur et Google.
    for (const page of ["/", "/sitemap.xml"]) {
      checked++;
      let status = 0;
      try {
        const res = await fetch(BASE + page, {
          headers: { "x-forwarded-proto": "https" },
          redirect: "manual",
          signal: AbortSignal.timeout(90_000),
        });
        status = res.status;
        await res.text();
      } catch {
        /* sans réponse */
      }
      const bad = status !== 200;
      if (bad) failures++;
      console.log(`public ${page} : ${status || "sans réponse"}${bad ? " ÉCHEC" : " ok"}`);
    }
  } finally {
    if (ids.length)
      await db.query("delete from sessions where id = any($1) and user_agent = $2", [ids, UA]).catch(() => {});
    await db.end().catch(() => {});
  }
  console.log(`Contrôle d'affichage : ${checked} page(s) ouvertes, ${failures} en échec`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(`Contrôle d'affichage impossible : ${e && e.name}`);
  process.exit(2);
});
