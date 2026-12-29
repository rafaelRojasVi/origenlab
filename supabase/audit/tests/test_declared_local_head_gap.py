"""The declared gap between frozen Slice 0 and current local head.

`assert_declared_local_head_gap.py` is the only thing that lets CI accept a LOCAL_FAIL. It must
accept exactly the reviewed post-Slice-0 delta and refuse everything else: one function too many
or too few, a function that gained an EXECUTE grant or became SECURITY DEFINER, a foreign key
nobody declared.
"""

import copy
import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

import assert_declared_local_head_gap as gap

TABLES = ("opportunity_evidence", "opportunity_interest", "opportunity_organization", "campaign_block")
#: The shared Workspace sign-in tables carry fewer policies than four: auth_principal and
#: operator_profile one each (api select; their throttle is written by the definer
#: platform.finish_pin_attempt), auth_event two (api select, insert).
SIGN_IN_TABLES = ("auth_principal", "operator_profile", "auth_event")
SIGN_IN_POLICY_COUNTS = {"auth_principal": 1, "operator_profile": 1, "auth_event": 2}
#: ...and the session table three (api select, insert, update).
SESSION_TABLE = "auth_session"
#: slice-6 tables: campaign_content and campaign_content_message get 2 policies each (api+worker
#: select); note and organization_product_line get 4 each (api select/insert/update, worker select).
SLICE6_SELECT_ONLY_TABLES = ("campaign_content", "campaign_content_message")
SLICE6_FULL_TABLES = ("note", "organization_product_line")
#: slice-7 catalog and evidence tables: product_image and supplier_terms three each (api
#: select/insert/update); document_line five (api select/insert/update, worker select/insert —
#: the quote reader, 20261012100000); fx_rate and cost_parameter two each (api select, insert).
#: product_model_alias four (api select/insert/update, worker select — 20261016200000).
#: product_document four since the worker reads it (20261020100000).
SLICE7_POLICY_COUNTS = {"product_image": 3, "supplier_terms": 3, "opportunity_document": 4, "product_document": 4,
                        "fx_rate": 2, "cost_parameter": 2, "document_line": 5, "product_model_alias": 4}
SLICE7_TABLES = tuple(SLICE7_POLICY_COUNTS)
#: slice-4 mail triage: triage_review three (api select, insert; worker select); the case memory
#: subject_memory three (api select; worker select, insert — 20261015120000).
SLICE4_POLICY_COUNTS = {"triage_review": 3, "subject_memory": 3}
SLICE4_TABLES = tuple(SLICE4_POLICY_COUNTS)
#: the Cotizador: one API delete policy on the existing crm.quote_line (20261016100000)
QUOTE_LINE_TABLE = "quote_line"
#: tender bid preparation (20261020100000): bidder_profile three (api select/insert, worker select),
#: bidder_document four (api select/insert/update, worker select), bid_preparation four (api
#: select/insert, worker select/update), model_usage three (worker select/insert, api select); and
#: one API insert policy on the existing procurement.notice.
#: notice relevance review (20261020180000): notice_review three (api select/insert, worker select).
#: prospect findings (20261023100000): prospect_review three (api select/insert, worker select).
#: prospect edit (20261025100000): prospect_edit three (api select/insert, worker select).
TENDER_POLICY_COUNTS = {"bidder_profile": 3, "bidder_document": 4, "bid_preparation": 4, "model_usage": 3,
                        "notice_review": 3, "prospect_review": 3, "prospect_edit": 3, "prospect_search_run": 5, "todo": 3, "person_name": 4, "invoice": 3, "invoice_payment": 3, "consent": 2,
                        # 20261112100000_slice9_finance_schema.sql
                        "expense": 3, "supplier_order": 3, "monthly_target": 3, "partner_rule": 2,
                        # 20261205100000_slice9_purchase_register_tax_period.sql (+1 api update: 20261209100000_slice9_won_amount_reclassify.sql)
                        "purchase_document": 3, "tax_period": 3,
                        # 20261206100000_slice9_purchase_allocation.sql
                        "purchase_allocation": 3,
                        # 20261208100000_slice9_tax_giro.sql
                        "tax_giro": 3,
                        # 20261215100000_slice9_finance_transfers.sql
                        "partner_transfer": 3, "partner_transfer_allocation": 3, "finance_document": 3,
                        # 20261215100000_slice9_finance_transfers.sql
                        "supplier_order_document": 3,
                        # 20261215140000_slice9_finance_payments.sql
                        "row_payment": 3,
                        # 20261215150000_slice9_invoice_cession.sql
                        "invoice_cession": 3, "invoice_cession_payout": 3,
                        # 20261216100000_slice9_supplier_payee.sql
                        "supplier_payee": 3,
                        # 20261228100000_slice9_finance_facts.sql
                        "bank_balance": 3, "tgr_agreement": 3, "tgr_agreement_instalment": 3}
TENDER_TABLES = tuple(TENDER_POLICY_COUNTS)
NOTICE_TABLE = "notice"


def _table(name):
    return json.dumps({"owner": "origenlab_owner", "rls_enabled": True, "rls_forced": False,
                       "schema": "crm", "table": name}, separators=(",", ":"), sort_keys=True)


def _policy(table, n):
    return json.dumps({"policy": f"p{n}", "schema": "crm", "table": table},
                      separators=(",", ":"), sort_keys=True)


def _removed(policy, command):
    return json.dumps({"command": command, "permissive": "PERMISSIVE", "policy": policy,
                       "roles": "{origenlab_api}", "schema": "platform", "table": "operator",
                       "using": "true", "with_check": "true"}, separators=(",", ":"), sort_keys=True)


REMOVED = "; ".join([_removed("origenlab_api_insert", "INSERT"), _removed("origenlab_api_update", "UPDATE")])


def _check(check_id, status="PASS", summary=None, findings=None, required=True):
    return {"id": check_id, "required": required, "status": status,
            "summary": summary or {}, "findings": findings or []}


def current_head_report():
    """The shape of a real local audit of current head (the 2026-12-15 order-document link run: crm.supplier_order_document +1 table, +3 policies, +4 FKs; the 2026-12-15 partner transfer run: crm.partner_transfer/partner_transfer_allocation/finance_document +3 tables, +9 policies, +12 FKs, +1 function; the 2026-12-08 tax giro run: crm.tax_giro +1 table, +3 policies, +0 FKs; the 2026-12-06 purchase allocation run: crm.purchase_allocation +1 table, +3 policies, +4 FKs; the 2026-12-05 purchase register + tax period run: crm.purchase_document/tax_period +2 tables, +5 policies, +4 FKs; the 2026-11-12 slice-9 finance run: crm.expense/supplier_order/monthly_target/partner_rule +4 tables, +11 policies, +6 FKs, +1 sequence; the 2026-11-08 web consent run: crm.consent +1 table, +2 policies, +1 foreign key; the 2026-10-31 abonos run: crm.invoice_payment +1 table, +3 policies, +2 foreign keys; the 2026-10-30 Pagos run: crm.invoice +1 table, +3 policies, +2 foreign keys; the 2026-10-29 person_name run: crm.person_name +1 table, +4 policies, +2 foreign keys; the 2026-10-27 Pendientes run: crm.todo
    +1 table, +3 policies, +2 foreign keys; the 2026-10-26 prospect search run:
    evidence.prospect_search_run +1 table, +5 policies, +2 foreign keys; the 2026-10-25 prospect
    edit run: crm.prospect_edit +1 table, +3 policies, +2 foreign keys; the 2026-10-23 prospect
    findings run: crm.prospect_review +1 table, +3 policies, +2 foreign keys; the 2026-10-20
    slice-7 runs: notice relevance and review +1 table, +3 policies, +2 foreign keys — on top of
    the tender bid preparation tables, the 2026-10-05 slice-7 catalog tables, the 2026-09-30
    slice-6 tables, the 2026-09-28 sign-in tables and the 2026-09-29 PIN attempt)."""
    policies = "; ".join([_policy(t, n) for t in TABLES for n in range(4)]
                         + [_policy(t, n) for t in SIGN_IN_TABLES for n in range(SIGN_IN_POLICY_COUNTS[t])]
                         + [_policy(SESSION_TABLE, n) for n in range(3)]
                         + [_policy(t, n) for t in SLICE6_SELECT_ONLY_TABLES for n in range(2)]
                         + [_policy(t, n) for t in SLICE6_FULL_TABLES for n in range(4)]
                         + [_policy(t, n) for t in SLICE7_TABLES for n in range(SLICE7_POLICY_COUNTS[t])]
                         + [_policy(t, n) for t in SLICE4_TABLES for n in range(SLICE4_POLICY_COUNTS[t])]
                         + [_policy(t, n) for t in TENDER_TABLES for n in range(TENDER_POLICY_COUNTS[t])]
                         + [_policy(QUOTE_LINE_TABLE, 0), _policy(NOTICE_TABLE, 0)])
    checks = [_check(f"a{i:02d}") for i in (1, 2, 3, 6, 7, 11, 12)] + [
        _check("s01"),
        _check("a13", status="CORROBORATED", required=False),
        _check("a04", "FAIL", {"relation_count": 89},
               ["relations in scope: observed 89, expected 34"]),
        _check("a05", "FAIL", {"function_count": 42, "security_definer_count": 3}, [
            "SECURITY DEFINER functions (the closed list of ARCHITECTURE.md §6.2): "
            "3 entr(y|ies) are present here and not in the baseline: " + gap.EXPECTED_SECURITY_DEFINER,
            "functions in scope: observed 42, expected 3"]),
        _check("a08", "FAIL", {"table_count": 87, "schema_count": 7}, [
            "tables: 54 entr(y|ies) are present here and not in the baseline: "
            + "; ".join(_table(t) for t in TABLES + SIGN_IN_TABLES + (SESSION_TABLE,)
                        + SLICE6_SELECT_ONLY_TABLES + SLICE6_FULL_TABLES + SLICE7_TABLES + SLICE4_TABLES
                        + TENDER_TABLES),
            "table count: observed 87, expected 33"]),
        _check("a09", "FAIL", {"policy_count": 294}, [
            "RLS policy count: observed 294, expected 127",
            "RLS policies: 2 entr(y|ies) in the baseline are absent here: " + REMOVED,
            "RLS policies: 169 entr(y|ies) are present here and not in the baseline: " + policies]),
        _check("a10", "FAIL",
               {"foreign_key_count": 257, "covered_count": 257, "covered_unconditionally": 205},
               ["foreign keys: observed 257, expected 102"]),
    ]
    return {
        "run": {"mode": "local", "simulated": False, "hosted_contacted": False},
        "verdict": {"verdict": "LOCAL_FAIL", "blocking_checks": ["a04", "a05", "a08", "a09", "a10"],
                    "incomplete_required_checks": []},
        "checks": checks,
    }


def check_of(report, check_id):
    return next(c for c in report["checks"] if c["id"] == check_id)


class DeclaredGapTest(unittest.TestCase):
    def run_gap(self, report):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "report.json"
            path.write_text(json.dumps(report), encoding="utf-8")
            argv = gap.sys.argv
            gap.sys.argv = ["assert_declared_local_head_gap.py", str(path)]
            try:
                with redirect_stdout(io.StringIO()):
                    return gap.main()
            finally:
                gap.sys.argv = argv

    def assert_refused(self, report, fragment):
        with self.assertRaises(SystemExit) as caught:
            self.run_gap(report)
        self.assertIn(fragment, str(caught.exception))

    def test_current_head_is_accepted(self):
        self.assertEqual(0, self.run_gap(current_head_report()))

    def test_the_historical_guard_is_a_declared_post_slice0_function(self):
        self.assertIn("crm.quote_revision_historical_guard", gap.POST_SLICE0_FUNCTIONS)
        self.assertEqual(3, gap.SLICE0_FUNCTION_COUNT)
        self.assertEqual(42, gap.EXPECTED_FUNCTION_COUNT)

    def test_the_campaign_block_schema_is_declared(self):
        self.assertIn("campaign_block", gap.EXPECTED_EXTRA_TABLES)
        for name in ("outbound.campaign_block_guard", "outbound.campaign_hold_refusals",
                     "outbound.campaign_hold_guard"):
            self.assertIn(name, gap.POST_SLICE0_FUNCTIONS)
        for fk in ("outbound.campaign_block.campaign_id -> outbound.campaign.id",
                   "outbound.campaign_block.placed_by_operator_id -> platform.operator.id",
                   "outbound.campaign_block.lifted_by_operator_id -> platform.operator.id"):
            self.assertIn(fk, gap.POST_COMMERCIAL_CASE_FOREIGN_KEYS)

    def test_the_sign_in_schema_is_declared(self):
        for table in SIGN_IN_TABLES:
            self.assertIn(table, gap.EXPECTED_EXTRA_TABLES)
        for name in ("platform.operator_security_version", "platform.auth_principal_security_version",
                     "platform.operator_profile_security_version"):
            self.assertIn(name, gap.POST_SLICE0_FUNCTIONS)
        self.assertIn("platform.operator_profile.principal_id -> platform.auth_principal.id",
                      gap.POST_COMMERCIAL_CASE_FOREIGN_KEYS)

    def test_the_session_table_is_declared(self):
        self.assertIn(SESSION_TABLE, gap.EXPECTED_EXTRA_TABLES)
        self.assertIn("platform.auth_session_guard", gap.POST_SLICE0_FUNCTIONS)
        self.assertIn("platform.auth_event_actor_guard", gap.POST_SLICE0_FUNCTIONS)
        for fk in ("platform.auth_session.principal_id -> platform.auth_principal.id",
                   "platform.auth_session.operator_id -> platform.operator_profile.operator_id"):
            self.assertIn(fk, gap.POST_COMMERCIAL_CASE_FOREIGN_KEYS)

    def test_a09_policies_on_an_unreviewed_table_are_refused(self):
        report = current_head_report()
        a09 = check_of(report, "a09")
        a09["findings"][2] = a09["findings"][2].replace('"table":"auth_event"', '"table":"other_table"', 1)
        self.assert_refused(report, "a09 names policies on unreviewed tables: ['other_table']")

    def test_a09_policies_on_an_unreviewed_table_with_a_digit_are_refused(self):
        report = current_head_report()
        a09 = check_of(report, "a09")
        a09["findings"][2] = a09["findings"][2].replace('"table":"auth_event"', '"table":"other_table2"', 1)
        self.assert_refused(report, "a09 names policies on unreviewed tables: ['other_table2']")

    def test_a_truncated_a09_list_need_not_name_every_table(self):
        report = current_head_report()
        a09 = check_of(report, "a09")
        head, _, entries = a09["findings"][2].partition(": ")
        a09["findings"][2] = head + ": " + "; ".join(entries.split("; ")[:12]) + " ..."
        self.assertEqual(0, self.run_gap(report))

    @staticmethod
    def truncate_a09(report, keep=12, rename=None):
        """Render a09's extra policies the way the audit does past twelve: the first `keep`
        entries, then " ...". `rename` = (old, new) table name applied to the first kept entry
        that names it."""
        a09 = check_of(report, "a09")
        head, sep, entries = a09["findings"][2].partition("not in the baseline: ")
        kept = entries.split("; ")[:keep]
        if rename:
            i = next(i for i, e in enumerate(kept) if f'"table":"{rename[0]}"' in e)
            kept[i] = kept[i].replace(f'"table":"{rename[0]}"', f'"table":"{rename[1]}"')
        a09["findings"][2] = head + sep + "; ".join(kept) + " ..."
        return kept

    def test_a_truncated_a09_list_must_name_exactly_twelve_tables(self):
        # A name the pattern cannot read is not skipped: the truncated list then names eleven.
        report = current_head_report()
        kept = self.truncate_a09(report, rename=("opportunity_evidence", "Other-Table"))
        self.assertTrue(any('"table":"Other-Table"' in e for e in kept))
        self.assert_refused(report, "a09 is truncated but names 11 tables, expected twelve")

    def test_a_truncated_a09_list_with_an_entry_dropped_is_refused(self):
        report = current_head_report()
        self.truncate_a09(report, keep=11)
        self.assert_refused(report, "a09 is truncated but names 11 tables, expected twelve")

    def test_an_untruncated_a09_list_must_name_every_table(self):
        report = current_head_report()
        a09 = check_of(report, "a09")
        a09["findings"][2] = "; ".join(e for e in a09["findings"][2].split("; ")
                                       if '"table":"auth_session"' not in e)
        self.assert_refused(report, "a09 does not name expected table auth_session")

    def test_only_the_two_revoked_operator_policies_may_be_absent(self):
        report = current_head_report()
        a09 = check_of(report, "a09")
        a09["findings"][1] = a09["findings"][1].replace('"table":"operator"', '"table":"organization"', 1)
        self.assert_refused(report, "a09 reports unreviewed absent policies")

    def test_a_third_absent_policy_is_refused(self):
        report = current_head_report()
        a09 = check_of(report, "a09")
        a09["findings"][1] = (a09["findings"][1].replace("2 entr(y|ies)", "3 entr(y|ies)")
                              + "; " + _removed("origenlab_api_select", "SELECT"))
        self.assert_refused(report, "a09 does not report exactly the two reviewed absent policies")

    def test_the_revoked_policies_must_really_be_absent(self):
        report = current_head_report()
        a09 = check_of(report, "a09")
        del a09["findings"][1]
        self.assert_refused(report, "a09 has unexpected findings")

    def test_a_head_without_the_session_table_is_refused(self):
        report = current_head_report()
        a08 = check_of(report, "a08")
        a08["findings"][0] = a08["findings"][0].replace('"table":"auth_session"', '"table":"other_table"')
        self.assert_refused(report, "a08 does not name expected table auth_session")

    def test_a_head_without_a_sign_in_table_is_refused(self):
        report = current_head_report()
        a08 = check_of(report, "a08")
        a08["findings"][0] = a08["findings"][0].replace('"table":"operator_profile"', '"table":"other_table"')
        self.assert_refused(report, "a08 does not name expected table operator_profile")

    @staticmethod
    def truncate_a08(report, rename=None):
        """Render a08's extra tables the way the audit does past twelve: sorted, the first
        twelve, then " ...". `rename` = (old, new) table name applied to a kept entry."""
        a08 = check_of(report, "a08")
        head, sep, entries = a08["findings"][0].partition("not in the baseline: ")
        kept = sorted(entries.split("; "))[:12]
        if rename:
            kept = [e.replace(f'"table":"{rename[0]}"', f'"table":"{rename[1]}"') for e in kept]
        a08["findings"][0] = head + sep + "; ".join(kept) + " ..."
        return kept

    def test_a_truncated_a08_list_need_not_name_every_table(self):
        # The audit lists at most twelve entries, sorted, then " ..." — twenty-six do not fit.
        report = current_head_report()
        kept = self.truncate_a08(report)
        self.assertEqual(12, len(kept))
        self.assertNotIn('"table":"supplier_terms"', check_of(report, "a08")["findings"][0])
        self.assertEqual(0, self.run_gap(report))

    def test_a08_tables_on_an_unreviewed_table_are_refused_even_when_truncated(self):
        report = current_head_report()
        self.truncate_a08(report, rename=("auth_event", "other_table"))
        self.assert_refused(report, "a08 names unreviewed tables: ['other_table']")

    def test_a08_tables_with_a_digit_are_read_and_refused_when_truncated(self):
        report = current_head_report()
        self.truncate_a08(report, rename=("auth_event", "other_table2"))
        self.assert_refused(report, "a08 names unreviewed tables: ['other_table2']")

    def test_a_truncated_a08_list_must_name_exactly_twelve_tables(self):
        # A name the pattern cannot read is not skipped: the truncated list then names eleven.
        report = current_head_report()
        self.truncate_a08(report, rename=("auth_event", "Other-Table"))
        self.assert_refused(report, "a08 is truncated but names 11 tables, expected twelve")

    def test_a_truncated_a08_list_with_an_entry_dropped_is_refused(self):
        report = current_head_report()
        a08 = check_of(report, "a08")
        head, sep, _ = a08["findings"][0].partition("not in the baseline: ")
        kept = self.truncate_a08(report)
        a08["findings"][0] = head + sep + "; ".join(kept[1:]) + " ..."
        self.assert_refused(report, "a08 is truncated but names 11 tables, expected twelve")

    def test_a_fifty_fifth_extra_table_is_refused(self):
        report = current_head_report()
        a08 = check_of(report, "a08")
        a08["findings"][0] = a08["findings"][0].replace("54 entr(y|ies)", "55 entr(y|ies)", 1)
        self.assert_refused(report, "a08 does not report exactly fifty-four extra tables")

    def test_a_head_without_a_catalog_table_is_refused(self):
        report = current_head_report()
        a08 = check_of(report, "a08")
        a08["findings"][0] = a08["findings"][0].replace('"table":"supplier_terms"', '"table":"other_table"')
        self.assert_refused(report, "a08 does not name expected table supplier_terms")

    def test_a_head_without_the_campaign_block_table_is_refused(self):
        report = current_head_report()
        a08 = check_of(report, "a08")
        a08["findings"][0] = a08["findings"][0].replace('"table":"campaign_block"', '"table":"other_table"')
        self.assert_refused(report, "a08 does not name expected table campaign_block")

    def test_the_slice6_schema_is_declared(self):
        for table in SLICE6_SELECT_ONLY_TABLES + SLICE6_FULL_TABLES:
            self.assertIn(table, gap.EXPECTED_EXTRA_TABLES)
        for name in ("outbound.campaign_content_immutable", "crm.note_guard"):
            self.assertIn(name, gap.POST_SLICE0_FUNCTIONS)
        for fk in ("outbound.campaign_content.campaign_content_campaign_id_fkey",
                   "crm.note.note_author_operator_id_fkey",
                   "crm.organization_product_line.organization_product_line_organization_id_fkey"):
            self.assertIn(fk, gap.POST_COMMERCIAL_CASE_FOREIGN_KEYS)

    def test_the_slice7_catalog_schema_is_declared(self):
        for table in SLICE7_TABLES:
            self.assertIn(table, gap.EXPECTED_EXTRA_TABLES)
        for fk in ("catalog.product.product_content_confirmed_by_operator_id_fkey",
                   "catalog.product_image.product_image_product_id_fkey",
                   "catalog.product_image.product_image_created_by_operator_id_fkey",
                   "catalog.supplier_product.supplier_product_recorded_by_operator_id_fkey",
                   "catalog.supplier_terms.supplier_terms_supplier_organization_id_fkey",
                   "catalog.supplier_terms.supplier_terms_updated_by_operator_id_fkey"):
            self.assertIn(fk, gap.POST_COMMERCIAL_CASE_FOREIGN_KEYS)

    def test_the_slice7_pricing_and_document_line_schema_is_declared(self):
        for table in ("fx_rate", "cost_parameter", "document_line"):
            self.assertIn(table, gap.EXPECTED_EXTRA_TABLES)
        self.assertIn("evidence.document_line_review_guard", gap.POST_SLICE0_FUNCTIONS)
        for fk in ("catalog.fx_rate.fx_rate_recorded_by_operator_id_fkey",
                   "catalog.cost_parameter.cost_parameter_set_by_operator_id_fkey",
                   "evidence.document_line.document_line_source_record_id_fkey",
                   "evidence.document_line.document_line_reviewed_by_operator_id_fkey"):
            self.assertIn(fk, gap.POST_COMMERCIAL_CASE_FOREIGN_KEYS)

    def test_the_notice_review_schema_is_declared(self):
        self.assertIn("notice_review", gap.EXPECTED_EXTRA_TABLES)
        for fk in ("crm.notice_review.notice_review_notice_id_fkey",
                   "crm.notice_review.notice_review_reviewed_by_operator_id_fkey"):
            self.assertIn(fk, gap.POST_COMMERCIAL_CASE_FOREIGN_KEYS)

    def test_a_head_without_a_document_line_table_is_refused(self):
        report = current_head_report()
        a08 = check_of(report, "a08")
        a08["findings"][0] = a08["findings"][0].replace('"table":"document_line"', '"table":"other_table"')
        self.assert_refused(report, "a08 does not name expected table document_line")

    def test_the_w10_functions_are_declared(self):
        for name in ("outbound.unsubscribe_permanent", "outbound.marketing_contact_refusals",
                     "outbound.add_contact_control"):
            self.assertIn(name, gap.POST_SLICE0_FUNCTIONS)
        self.assertIn('"name":"add_contact_control"', gap.EXPECTED_SECURITY_DEFINER)
        self.assertIn('"owner":"origenlab_owner"', gap.EXPECTED_SECURITY_DEFINER)
        self.assertIn('"proconfig":"search_path=pg_catalog"', gap.EXPECTED_SECURITY_DEFINER)

    def test_the_pin_attempt_definers_are_declared(self):
        self.assertNotIn("platform.record_pin_attempt", gap.POST_SLICE0_FUNCTIONS)
        for name in ("platform.begin_pin_attempt", "platform.finish_pin_attempt", "platform.hmac_sha256"):
            self.assertIn(name, gap.POST_SLICE0_FUNCTIONS)
        self.assertEqual(3, len(gap.EXPECTED_SECURITY_DEFINERS))
        self.assertEqual(sorted(gap.EXPECTED_SECURITY_DEFINERS), list(gap.EXPECTED_SECURITY_DEFINERS),
                         "in the order the audit renders them: sorted as JSON text")
        begin = next(e for e in gap.EXPECTED_SECURITY_DEFINERS if '"name":"begin_pin_attempt"' in e)
        finish = next(e for e in gap.EXPECTED_SECURITY_DEFINERS if '"name":"finish_pin_attempt"' in e)
        self.assertIn('"name":"begin_pin_attempt"', begin)
        self.assertIn('"arguments":"p_principal_id uuid, p_operator_id uuid, OUT attempt_id uuid, '
                      'OUT refused boolean, OUT memory_kib integer, OUT iterations integer, '
                      'OUT lanes integer, OUT salt text, OUT hash_length integer, OUT nonce bytea"', begin)
        self.assertIn('"name":"finish_pin_attempt"', finish)
        self.assertIn('"arguments":"p_attempt_id uuid, p_principal_id uuid, p_operator_id uuid, '
                      'p_candidate_proof bytea, OUT selected boolean, '
                      'OUT reason text"', finish)
        for entry in (begin, finish):
            self.assertIn('"schema":"platform"', entry)
            self.assertIn('"owner":"origenlab_owner"', entry)
            self.assertIn('"proconfig":"search_path=pg_catalog"', entry)
        self.assertNotIn("record_pin_attempt", gap.EXPECTED_SECURITY_DEFINER)

    def test_a_head_without_a_pin_attempt_definer_is_refused(self):
        report = current_head_report()
        a05 = check_of(report, "a05")
        a05["summary"]["security_definer_count"] = 2
        self.assert_refused(report, "a05.security_definer_count: observed 2, expected 3")

    def test_a_head_that_still_has_the_caller_declared_success_is_refused(self):
        report = current_head_report()
        a05 = check_of(report, "a05")
        a05["findings"][0] = a05["findings"][0].replace('"name":"finish_pin_attempt"', '"name":"record_pin_attempt"')
        self.assert_refused(report, "a05 findings changed")

    def test_the_throttle_update_policies_must_really_be_gone(self):
        report = current_head_report()
        a09 = check_of(report, "a09")
        a09["findings"][2] = a09["findings"][2].replace("169 entr(y|ies)", "171 entr(y|ies)")
        a09["summary"]["policy_count"] = 240
        self.assert_refused(report, "a09.policy_count: observed 240, expected 294")

    def test_the_historical_origin_foreign_key_is_declared(self):
        self.assertEqual(139, len(gap.POST_COMMERCIAL_CASE_FOREIGN_KEYS))
        self.assertEqual(257, gap.EXPECTED_FOREIGN_KEY_COUNT)
        self.assertEqual(205, gap.EXPECTED_COVERED_UNCONDITIONALLY)
        self.assertIn("platform.auth_session.(account_operator_id, sign_in_kind)"
                      " -> platform.operator.(id, sign_in_kind)", gap.POST_COMMERCIAL_CASE_FOREIGN_KEYS)

    def test_the_previous_head_count_is_refused(self):
        report = current_head_report()
        a05 = check_of(report, "a05")
        a05["summary"]["function_count"] = 41
        self.assert_refused(report, "a05.function_count: observed 41, expected 42")

    def test_an_undeclared_forty_third_function_is_refused(self):
        report = current_head_report()
        a05 = check_of(report, "a05")
        a05["summary"]["function_count"] = 43
        self.assert_refused(report, "a05.function_count: observed 43, expected 42")

    def test_a_fourth_security_definer_function_is_refused(self):
        report = current_head_report()
        check_of(report, "a05")["summary"]["security_definer_count"] = 4
        self.assert_refused(report, "a05.security_definer_count: observed 4, expected 3")

    def test_a_different_security_definer_function_is_refused(self):
        report = current_head_report()
        a05 = check_of(report, "a05")
        a05["findings"][0] = a05["findings"][0].replace('"owner":"origenlab_owner"', '"owner":"postgres"')
        self.assert_refused(report, "a05 findings changed")

    def test_the_security_definer_finding_is_required(self):
        report = current_head_report()
        a05 = check_of(report, "a05")
        a05["findings"] = a05["findings"][1:]
        self.assert_refused(report, "a05 findings changed")

    def test_a_forbidden_execute_grant_is_refused(self):
        report = current_head_report()
        check_of(report, "a05")["findings"].append(
            'a forbidden EXECUTE grant: {"function":"quote_revision_historical_guard","grantee":"PUBLIC"}')
        self.assert_refused(report, "a05 findings changed")

    def test_an_effective_execute_is_refused(self):
        report = current_head_report()
        check_of(report, "a05")["findings"].append(
            'a Data-API-facing role effectively holds EXECUTE: {"role":"anon"}')
        self.assert_refused(report, "a05 findings changed")

    def test_an_undeclared_foreign_key_is_refused(self):
        report = current_head_report()
        a10 = check_of(report, "a10")
        a10["summary"].update(foreign_key_count=202, covered_count=202)
        a10["findings"] = ["foreign keys: observed 202, expected 102"]
        self.assert_refused(report, "a10.foreign_key_count: observed 202, expected 257")

    def test_another_required_check_failing_is_refused(self):
        report = current_head_report()
        check_of(report, "a06")["status"] = "FAIL"
        self.assert_refused(report, "required check a06 is FAIL, expected PASS")

    def test_a_local_pass_is_refused(self):
        report = copy.deepcopy(current_head_report())
        report["verdict"]["verdict"] = "LOCAL_PASS"
        self.assert_refused(report, "expected the frozen baseline to reject current local head")


if __name__ == "__main__":
    unittest.main()
