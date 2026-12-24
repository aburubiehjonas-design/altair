-- Test de charge LOCAL (jamais en production) : trois ans d'historique fictif pour UN restaurant (audit 360°, C12-033).
-- 985 000 lignes de ventes, 330 000 paiements, 20 000 clients, 60 000 réservations, 33 600 pièces Pennylane.
-- Le restaurant doit déjà avoir quelques pièces Pennylane et un import de ventes (loadtest/seed-20.ts).
-- Usage : psql -d altair_dev -v o=<société> -v e=<établissement> -v ow=<compte du directeur> -f loadtest/gros-restaurant.sql
set session_replication_role=replica;
insert into sales_import_batches select (jsonb_populate_record(b, jsonb_build_object('id',gen_random_uuid(),'organization_id',:'o','establishment_id',:'e','file_name','gros.csv','file_hash',md5(random()::text)))).* from sales_import_batches b where status='completed' limit 1;
select id as b from sales_import_batches where organization_id=:'o' order by created_at desc limit 1 \gset
-- 900 lignes par jour, 3 ans, 80 plats
insert into sales_entries(organization_id,establishment_id,batch_id,business_date,ticket_ref,category,amount_ht,vat_rate,vat_amount,amount_ttc,covers,payment_method,data_status,row_hash,format_version,sold_time,service,product,quantity,server_name,channel,discount_ttc,comp_ttc)
select :'o',:'e',:'b',current_date-j, 'T'||j||'-'||(l/3), (array['Cuisine','Vins','Boissons sans alcool','Desserts'])[1+l%4], 10+(l%80)/4.0,0.1,1+(l%80)/40.0,11+(l%80)/4.0+(l%80)/40.0, case when l%3=0 then 2 else 0 end,null,'real_unvalidated',md5('g'||j||'-'||l),2,time '12:00'+((l%600)||' minutes')::interval,case when l%600<240 then 'Midi' else 'Soir' end,'Plat n° '||(l%80),1,'Lou','sur_place',0,0
from generate_series(0,1094) j, generate_series(1,900) l;
insert into sales_payments(organization_id,establishment_id,batch_id,business_date,ticket_ref,method,amount_ttc,row_hash,data_status)
select :'o',:'e',:'b',current_date-j,'T'||j||'-'||l,(array['CB','Espèces','Titre-restaurant'])[1+l%3],45,md5('p'||j||'-'||l),'real_unvalidated' from generate_series(0,1094) j, generate_series(0,300) l;
insert into customers(organization_id,first_name,last_name,phone,email,created_at) select :'o','Prénom'||i,'Fictif'||i,'06'||lpad(i::text,8,'0'),'c'||i||'@example.test',now()-(i%1000||' days')::interval from generate_series(1,20000) i;
insert into reservations(organization_id,establishment_id,customer_id,day,time,starts_at,ends_at,covers,status,source,name,created_by)
select :'o',:'e',c.id,d.d,'20:00',d.d+time '20:00',d.d+time '22:00',2+(n%5),(array['terminee','terminee','no_show','annulee','terminee'])[1+n%5],'telephone',c.last_name,:'ow'
from (select id,last_name,row_number() over() r from customers where organization_id=:'o') c, generate_series(1,3) n, lateral (select current_date-((c.r*7+n*331)%1095)::int d) d;
insert into notifications(organization_id,user_id,kind,title,created_at,read_at) select :'o',:'ow','alerte','Alerte fictive '||i,now()-(i||' hours')::interval,now() from generate_series(1,12000) i;
insert into pennylane_records(organization_id,establishment_id,kind,external_id,number,label,third_party,date,due_date,amount,remaining,payment_status,currency,raw,lines,categories,tax)
select :'o',:'e',p.kind,p.external_id||'-g'||i,p.number||'-'||i,case when i%3=0 then p.label||' '||i else 'VIR '||i end,coalesce(p.third_party,'Fournisseur')||' '||(i%60),current_date-(i%1095),current_date-(i%1095)+30,case when p.kind='transaction' and (i%5=0 or i%7<>0) then -1 else 1 end*round(50+i*0.37,2),case when p.kind='transaction' or i%1095>60 then 0 else round(50+i*0.37,2) end,case when i%1095>60 then 'paid' else p.payment_status end,p.currency,p.raw||jsonb_build_object('rempli',repeat(md5(i::text),30)),p.lines,p.categories,p.tax
from (select distinct on(kind) * from pennylane_records where kind<>'bank_account' and organization_id=(select organization_id from pennylane_records where kind='transaction' limit 1) order by kind) p, generate_series(1,24000) i where p.kind='transaction' or i%5=0;
insert into supplier_offer_prices select (jsonb_populate_record(x,jsonb_build_object('id',gen_random_uuid(),'effective_date',(x.effective_date-g*7)::text))).* from supplier_offer_prices x, generate_series(1,150) g where x.organization_id=:'o';
set session_replication_role=origin;
analyze;
