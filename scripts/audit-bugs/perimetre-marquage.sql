CREATE TEMP TABLE res(t text, c text, n int);
DO $$
DECLARE r record; n int; b uuid; 
BEGIN
 PERFORM set_config('session_replication_role','replica',false);
 SELECT id INTO b FROM establishments WHERE name='Brasserie Démo';
 -- tables avec établissement, puis tables rattachées à un salarié de la Brasserie
 FOR r IN SELECT c.table_name t, c.column_name col,
   CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns x WHERE x.table_schema='public' AND x.table_name=c.table_name AND x.column_name='establishment_id')
     THEN format('establishment_id=%L',b) ELSE format('employee_id IN (SELECT id FROM employees WHERE establishment_id=%L)',b) END w
   FROM information_schema.columns c JOIN information_schema.tables tt USING(table_schema,table_name)
   WHERE c.table_schema='public' AND tt.table_type='BASE TABLE' AND c.data_type='text' AND c.table_name NOT IN ('integration_connections','establishments')
   AND EXISTS (SELECT 1 FROM information_schema.columns x WHERE x.table_schema='public' AND x.table_name=c.table_name AND x.column_name IN ('establishment_id','employee_id'))
   AND c.column_name !~ '(hash|token|_enc$|mime|status|kind|sha|url|href|_key$|currency|unit|source|period|timezone)'
 LOOP
  BEGIN
   EXECUTE format('UPDATE %I SET %I = %I || ''ZQX2'' WHERE %s AND %I IS NOT NULL AND %I <> '''' AND %I ~ ''[A-Za-z]{3}''', r.t,r.col,r.col,r.w,r.col,r.col,r.col);
   GET DIAGNOSTICS n = ROW_COUNT; IF n>0 THEN INSERT INTO res VALUES(r.t,r.col,n); END IF;
  EXCEPTION WHEN others THEN NULL; END;
 END LOOP;
 UPDATE establishments SET name='Brasserie ZQX2' WHERE id=b;
END $$;
SELECT count(*), count(distinct t), sum(n) FROM res; SELECT string_agg(distinct t,' ') FROM res;
SELECT (SELECT count(*) FROM employees WHERE establishment_id=(SELECT id FROM establishments WHERE name='Café Démo'));
