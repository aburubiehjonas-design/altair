# Test de charge LOCAL : recopie le dernier mois sur 11 mois en arrière (base altair_dev, superutilisateur). Jamais en production.
# Usage : python3 -I loadtest/vieillir-12-mois.py clock_events,shifts,temperature_readings,cleaning_records,trace_labels,purchase_orders,purchase_order_lines,audit_log
import subprocess, sys, time
def q(sql):
    return subprocess.run(["psql","-h","localhost","-U","altair","altair_dev","-tAc",sql],capture_output=True,text=True,env={"PGPASSWORD":__import__("os").environ["PGPASSWORD"],"PATH":"/usr/bin"})
def cols(t):
    r=q(f"select column_name||':'||data_type from information_schema.columns where table_name='{t}' and table_schema='public' order by ordinal_position").stdout.splitlines()
    return [c.split(':',1) for c in r]
def expr(t,c,ty,days,m,idmap=None):
    if c=='id': return "gen_random_uuid()" if not idmap else "mp.new_id"
    if c in('client_ref',): return f"case when {c} is null then null else gen_random_uuid() end"
    if c=='number' and t=='purchase_orders': return f"{c}||'-A{m}'"
    if t=='audit_log' and c in('chain_key','chain_seq','prev_hash','row_hash'): return "null" if c!='chain_key' else c
    if t=='purchase_order_lines' and c=='order_id': return "mp.new_id"
    if ty in('date','timestamp with time zone'): return f"{c} - interval '{days} days'"
    return c
TABLES=sys.argv[1].split(',')
for m in range(1,12):
    days=31*m
    for t in TABLES:
        cs=cols(t); t0=time.time()
        if t=='purchase_orders':
            q(f"create table if not exists age_map(old_id uuid, new_id uuid, m int)")
            q(f"insert into age_map select id, gen_random_uuid(), {m} from purchase_orders where number not like 'HIST%'")
            names=",".join(c for c,_ in cs);             vals=",".join("mp.new_id" if c=='id' else (f"'HIST{m}-'||o.number" if c=='number' else (f"o.{c} - interval '{days} days'" if ty in('date','timestamp with time zone') else f"o.{c}")) for c,ty in cs)
            r=q(f"insert into purchase_orders ({names}) select {vals} from purchase_orders o join age_map mp on mp.old_id=o.id and mp.m={m}")
        elif t=='purchase_order_lines':
            names=",".join(c for c,_ in cs)
            vals=",".join("gen_random_uuid()" if c=='id' else ("mp.new_id" if c=='order_id' else (f"l.{c} - interval '{days} days'" if ty in('date','timestamp with time zone') else f"l.{c}")) for c,ty in cs)
            r=q(f"set session_replication_role=replica; insert into purchase_order_lines ({names}) select {vals} from purchase_order_lines l join age_map mp on mp.old_id=l.order_id and mp.m={m}")
        else:
            keep=[(c,ty) for c,ty in cs if not (t=='audit_log' and c in('chain_seq','prev_hash','row_hash'))]
            names=",".join(c for c,_ in keep); vals=",".join(expr(t,c,ty,days,m) for c,ty in keep)
            r=q(f"insert into {t} ({names}) select {vals} from {t} where created_at > now() - interval '1 day'")
        print(m,t,r.stdout.strip(),r.stderr.strip()[:300],f"{time.time()-t0:.1f}s",flush=True)
