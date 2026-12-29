-- Test de charge LOCAL (jamais en production) : trois ans d'historique fictif pour UN restaurant (tour 175, C12-341 à 344).
-- Recopie le dernier mois 36 fois en arrière : planning, pointages, relevés, commandes, étiquettes, nettoyages, journal, pièces.
-- Usage (superutilisateur, ~1 minute) : psql -d altair_c1000 -v o=<société> -f loadtest/annees-historique.sql
-- Un seul passage par restaurant. Mesurer ensuite avec le rôle de l'application : l'isolation change les plans.
\set ON_ERROR_STOP on
begin;
select set_config('essai.o', :'o', true);
set session_replication_role=replica;
create temp table lot(t text,pas int default 31,nb int default 36);
insert into lot values('shifts'),('clock_events'),('temperature_readings'),('purchase_orders'),('purchase_order_lines'),('trace_labels'),('cleaning_records'),('absence_requests'),('haccp_corrective_actions'),('haccp_late_alerts'),('notifications'),('notification_deliveries'),('pennylane_records'),('sensitive_views'),('audit_log'),('supplier_offer_prices'),('integration_sync_runs');
update lot set pas=1,nb=1095 where t in ('trace_labels','cleaning_records','haccp_corrective_actions','pennylane_records');
do $$
declare r record; c record; names text; vals text; m int; n bigint; o uuid:=current_setting('essai.o'); e text; uq text;
begin
 for r in select * from lot loop
  names:='';vals:='';
  for c in select a.attname col, a.atttypid::regtype::text ty, a.attgenerated g,
     (select confrelid::regclass::text from pg_constraint k where k.contype='f' and k.conrelid=a.attrelid and a.attnum=any(k.conkey) and a.attname<>'organization_id' and confrelid::regclass::text in (select t from lot) limit 1) ref
     from pg_attribute a where a.attrelid=r.t::regclass and a.attnum>0 and not a.attisdropped loop
   if c.g<>'' then continue; end if;
   if r.t='audit_log' and c.col in ('chain_seq','prev_hash','row_hash') then continue; end if;
   e:=format('x.%I',c.col);
   if c.col='id' and c.ty='uuid' then e:='md5(x.id::text||$1)::uuid';
   elsif c.col='id' then continue;
   elsif c.ref is not null and c.ty='uuid' then e:=format('md5(x.%I::text||$1)::uuid',c.col);
   elsif c.col in ('client_ref','client_id','request_id','action_token') and c.ty='uuid' then e:=format('case when x.%I is null then null else gen_random_uuid() end',c.col);
   elsif c.col in ('number','external_id','dedupe_key','dedup_key','client_ref','row_hash','lot_number') and c.ty='text' then e:=format('x.%I||''-A''||$1',c.col);
   elsif c.ty in ('date') then e:=format('(x.%I - (r_pas*$1))::date',c.col);
   elsif c.ty like 'timestamp%' then e:=format('x.%I - make_interval(days=>r_pas*$1)',c.col);
   end if;
   names:=names||','||quote_ident(c.col); vals:=vals||','||e;
  end loop;
  n:=0;
  execute format('create temp table src on commit drop as select * from %I where organization_id=%L',r.t,o);
  for m in 1..r.nb loop
   begin
   execute format('insert into %I(%s) select %s from src x',r.t,substr(names,2),substr(replace(replace(vals,'$1',m::text),'r_pas',r.pas::text),2));
   exception when others then raise notice '% : %',r.t,sqlerrm; exit; end;
  end loop;
  drop table src;
  execute format('select count(*) from %I where organization_id=%L',r.t,o) into n; raise notice '% = %',r.t,n;
 end loop;
end $$;
-- Le passé est réglé : actions closes, absences acceptées, factures payées, montants tous différents.
update haccp_corrective_actions set closed_at=detected_at+interval '1 day', action_taken='Réglé', closed_by=(select user_id from memberships where organization_id=:'o' limit 1)
  where organization_id=:'o' and closed_at is null and detected_at<now()-interval '20 days';
update absence_requests set status='acceptee', decided_at=start_date where organization_id=:'o' and status='en_attente' and start_date<current_date;
delete from pennylane_records where organization_id=:'o' and kind='bank_account' and external_id like '%-A%';
with k as (select id, round((0.4+1.2*(('x'||substr(md5(external_id),1,6))::bit(24)::int%1000)/1000.0)::numeric,3) f from pennylane_records where organization_id=:'o' and external_id like '%-A%')
  update pennylane_records p set amount=round(amount*f,2), remaining=round(remaining*f,2) from k where k.id=p.id;
update pennylane_records set payment_status='paid', remaining=0 where organization_id=:'o' and kind in ('customer_invoice','supplier_invoice') and date<current_date-45;
commit;
vacuum analyze;
