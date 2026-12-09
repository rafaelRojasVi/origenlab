-- Slice 9 — a giro inside a TGR «convenio de pago» (instalment plan), owner decision 2026-12-09.
--
--   * crm.tax_giro.convenio (text, nullable): the TGR resolution number(s) of the plan that covers the giro
--     (e.g. '300001, 300002'); null = not in a plan. Written only by `import-sii-giros` (a TGR read sends it;
--     the daily SII read omits it and leaves it as stored). Finanzas stops asking to pay a giro that has one.
--   * Column-level update grant for the one new column: the table grants update per column (20261208100000).

set role origenlab_owner;

alter table crm.tax_giro
  add column convenio text,
  add constraint tax_giro_convenio_shape check (convenio is null or (convenio = btrim(convenio) and char_length(convenio) between 1 and 120));

comment on column crm.tax_giro.convenio is
  'TGR convenio de pago resolution number(s) covering this giro (1-120 chars, trimmed); null = not in a plan.';

grant update (convenio) on crm.tax_giro to origenlab_api;

reset role;
