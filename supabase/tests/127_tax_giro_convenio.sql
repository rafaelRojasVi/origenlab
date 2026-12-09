-- Slice 9 — a giro in a TGR convenio (20261211100000): crm.tax_giro.convenio. Fictitious fixtures only; rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

grant origenlab_api to session_user with set true, inherit false;

create function pg_temp.run_as(p_role text, p_sql text) returns text
language plpgsql as $f$
begin
  execute format('set role %I', p_role);
  execute p_sql;
  reset role;
  return 'ok';
exception when others then
  reset role;
  return sqlstate;
end;
$f$;

select has_column('crm', 'tax_giro', 'convenio', 'convenio: the column exists');
select col_is_null('crm', 'tax_giro', 'convenio', 'convenio: nullable (null = not in a plan)');
select ok(has_column_privilege('origenlab_api', 'crm.tax_giro', 'convenio', 'update'), 'convenio: the API may write the column');

select is(pg_temp.run_as('origenlab_api', $$ insert into crm.tax_giro
  (folio, period, form, issued_on, due_on, balance, first_seen_on, last_seen_on)
  values (900401, date '2026-10-01', 29, date '2026-11-02', date '2026-11-20', 1000, date '2026-11-03', date '2026-11-03') $$),
  'ok', 'convenio: a giro is inserted without one');
select is(pg_temp.run_as('origenlab_api', $$ update crm.tax_giro set convenio = '300001, 300002' where folio = 900401 $$),
  'ok', 'convenio: the API sets the resolution numbers');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.tax_giro set convenio = '' where folio = 900401 $$), 5),
  '23514', 'convenio: empty text is refused (null means no plan)');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.tax_giro set convenio = ' 300001' where folio = 900401 $$), 5),
  '23514', 'convenio: untrimmed text is refused');
select is(left(pg_temp.run_as('origenlab_api', $$ update crm.tax_giro set convenio = repeat('9', 121) where folio = 900401 $$), 5),
  '23514', 'convenio: more than 120 characters is refused');

select * from finish();
rollback;
