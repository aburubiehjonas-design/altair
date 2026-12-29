/**
 * Pose, dans une base d'essai, un restaurant fantôme (tour 189) : chaque fiche créée par un essai reçoit une jumelle dans ce
 * restaurant, tenue par des déclencheurs. Une jumelle qu'ALTAIR modifie ou supprime ensuite, ou une fiche qui s'y rattache, est
 * notée dans zz.viol avec la requête. Lancé par `scripts/essais-restaurant-fantome.sh`, jamais sur une autre base que `*_test*`.
 *
 *   node scripts/restaurant-fantome.mjs poser|retirer
 */
import pg from "pg";

const url = process.env.TEST_DATABASE_URL ?? "";
if (!/\/altair_test\w*$/.test(url))
  throw new Error("Base d'essai seulement (TEST_DATABASE_URL se termine par altair_test…).");
const c = new pg.Client({ connectionString: url });
await c.connect();
if (process.argv[2] === "retirer")
  // L'empreinte de la base d'essai part aussi : le prochain essai la reconstruit, contrôles de lien compris.
  await c.query("DROP SCHEMA IF EXISTS zz CASCADE; DROP SCHEMA IF EXISTS _test_baseline CASCADE");
else await poser();
await c.end();

async function poser() {
  const q = async (s, p) => (await c.query(s, p)).rows;
  await c.query(`DROP SCHEMA IF EXISTS zz CASCADE; CREATE SCHEMA zz; GRANT USAGE ON SCHEMA zz TO PUBLIC;
      CREATE UNLOGGED TABLE zz.ombres (orig uuid PRIMARY KEY, twin uuid UNIQUE, t text);
      CREATE UNLOGGED TABLE zz.viol (t text, op text, q text, ids text, pile text);
      CREATE UNLOGGED TABLE zz.rate (t text, m text);`);
  const cols = await q(
    `SELECT table_name t, column_name c, udt_name u, is_nullable='YES' n, is_generated='ALWAYS' g FROM information_schema.columns WHERE table_schema='public' ORDER BY ordinal_position`,
  );
  const T = {};
  for (const x of cols) (T[x.t] ??= []).push(x);
  const base = (
    await q(
      `SELECT relname t FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE nspname='public' AND relkind='r'`,
    )
  ).map((r) => r.t);
  const uniq = await q(
    `SELECT i.indrelid::regclass::text t, pg_get_indexdef(i.indexrelid) d FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE i.indisunique AND NOT i.indisprimary AND nspname='public'`,
  );
  await c.query(`CREATE FUNCTION zz.miroir() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET session_replication_role = replica SET search_path = public AS $f$
      DECLARE j jsonb; k text; v text; w uuid; oid uuid; tw uuid; lie boolean := false; oblig text := TG_ARGV[1]; vus text := '';
      BEGIN
        j := to_jsonb(CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END);
        oid := nullif(j->>'id','')::uuid;
        IF EXISTS (SELECT 1 FROM zz.ombres WHERE twin = oid) THEN
          INSERT INTO zz.viol VALUES (TG_TABLE_NAME, TG_OP, current_query(), oid::text, NULL); RETURN NULL;
        END IF;
        IF TG_TABLE_NAME = 'establishments' THEN
          IF TG_OP='INSERT' THEN INSERT INTO zz.ombres VALUES (oid, md5(oid::text||'copie')::uuid, 'establishments') ON CONFLICT DO NOTHING; END IF;
          RETURN NULL;
        END IF;
        SELECT twin INTO tw FROM zz.ombres WHERE orig = oid;
        IF TG_OP <> 'INSERT' THEN
          IF tw IS NOT NULL THEN EXECUTE format('DELETE FROM public.%I WHERE id=$1', TG_TABLE_NAME) USING tw; END IF;
          IF TG_OP='DELETE' THEN DELETE FROM zz.ombres WHERE orig = oid; RETURN NULL; END IF;
          IF tw IS NULL THEN RETURN NULL; END IF;
        END IF;
        FOREACH k IN ARRAY string_to_array(TG_ARGV[0], ',') LOOP
          v := j->>k; CONTINUE WHEN v IS NULL;
          SELECT twin INTO w FROM zz.ombres WHERE orig = v::uuid;
          IF FOUND THEN j := jsonb_set(j, ARRAY[k], to_jsonb(w)); IF position(','||k||',' in oblig) > 0 THEN lie := true; END IF;
          ELSIF TG_OP='INSERT' AND EXISTS (SELECT 1 FROM zz.ombres WHERE twin = v::uuid) THEN vus := vus||k||' ';
          END IF;
        END LOOP;
        IF vus <> '' THEN INSERT INTO zz.viol VALUES (TG_TABLE_NAME, 'INSERT>', current_query(), vus, NULL); RETURN NULL; END IF;
        IF NOT lie THEN RETURN NULL; END IF;
        FOREACH k IN ARRAY string_to_array(TG_ARGV[2], ',') LOOP
          IF j->>k IS NOT NULL THEN j := jsonb_set(j, ARRAY[k], CASE WHEN jsonb_typeof(j->k)='number' THEN to_jsonb((j->>k)::bigint+100000) ELSE to_jsonb(CASE WHEN k ~ 'hash|token' THEN left(md5(j->>k)||md5('c'||(j->>k)), greatest(8,length(j->>k))) WHEN (j->>k) ~ '^[A-Z]+-?[0-9]{4}' THEN 'Z'||substr(j->>k,2) ELSE (j->>k)||' ombre' END) END); END IF;
        END LOOP;
        tw := md5(oid::text||'copie')::uuid; j := jsonb_set(j, '{id}', to_jsonb(tw));
        BEGIN
          EXECUTE format('INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I, $1) ', TG_TABLE_NAME, TG_ARGV[3], TG_ARGV[3], TG_TABLE_NAME) USING j;
          INSERT INTO zz.ombres VALUES (oid, tw, TG_TABLE_NAME) ON CONFLICT DO NOTHING;
        EXCEPTION WHEN OTHERS THEN INSERT INTO zz.rate VALUES (TG_TABLE_NAME, SQLERRM); DELETE FROM zz.ombres WHERE orig = oid; END;
        RETURN NULL;
      END $f$;`);
  const fk = await q(
    `SELECT c.conrelid::regclass::text t, a.attname c, c.confrelid::regclass::text r FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey) WHERE c.contype='f' AND a.attname<>'organization_id'`,
  );
  const duResto = (t) => t === "establishments" || (T[t] ?? []).some((x) => x.c === "establishment_id");
  const change = (t, c) =>
    c === "establishment_id" || fk.some((k) => k.t === t && k.c === c && k.r !== t && duResto(k.r));
  let nb = 0;
  for (const t of base) {
    if (t === "audit_log" || t.startsWith("__")) continue;
    const cs = T[t];
    if (!cs.some((x) => x.c === "id" && x.u === "uuid")) continue;
    const u = cs.filter((x) => x.u === "uuid" && x.c !== "id" && x.c !== "organization_id").map((x) => x.c);
    if (t !== "establishments" && !u.length) continue;
    const est = cs.some((x) => x.c === "establishment_id");
    const oblig = est ? ["establishment_id"] : cs.filter((x) => u.includes(x.c) && !x.n).map((x) => x.c);
    const suff = new Set();
    for (const x of uniq.filter((x) => x.t === t)) {
      const cle = x.d.split(" btree ")[1].split(" WHERE ")[0];
      const dans = cs.filter((y) => new RegExp(`\\b${y.c}\\b`).test(cle));
      if (dans.some((y) => u.includes(y.c) && change(t, y.c))) continue;
      const te = dans.filter(
        (y) => y.u === "text" && !/status|kind|type|category|provider|^part$|day|month/.test(y.c),
      )[0];
      const en = dans.filter((y) => /^int/.test(y.u) && !/day|year|month|week/.test(y.c))[0];
      if (te) suff.add(te.c);
      else if (en) suff.add(en.c);
    }
    const liste = cs
      .filter((x) => !x.g)
      .map((x) => `"${x.c}"`)
      .join(",");
    await c.query(
      `CREATE TRIGGER zzz_miroir AFTER INSERT OR UPDATE OR DELETE ON public."${t}" FOR EACH ROW EXECUTE FUNCTION zz.miroir('${u.join(",")}', ',${oblig.join(",")},', '${[...suff].join(",")}', '${liste}')`,
    );
    nb++;
  }
  // Le restaurant fantôme n'est pas dans la table des restaurants : ce seul lien n'est pas contrôlé, sinon l'écriture de trop serait annulée avant d'être vue.
  for (const r of await q(
    `SELECT g.tgname, g.tgrelid::regclass::text t FROM pg_trigger g JOIN pg_constraint c ON c.oid=g.tgconstraint WHERE c.contype='f' AND c.confrelid='public.establishments'::regclass AND g.tgrelid=c.conrelid`,
  ))
    await c.query(`ALTER TABLE ${r.t} DISABLE TRIGGER "${r.tgname}"`);
  console.log(`${nb} tables suivies`);
}
