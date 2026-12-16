"""Quote snapshots from independent pages can arrive after a successful save, a delete, or a lost reply."""
import json
import logging
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fakes import install_orca, load_plugin

SRC = Path(__file__).resolve().parents[1] / "src"


def quote(qid, no=1, title="original"):
    return {"id": qid, "no": no, "title": title}


class QuoteConflicts(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.store = Path(tmp.name)
        install_orca(self.store)
        self.host = load_plugin(SRC).host
        self.a, self.b = self.host.Host("a"), self.host.Host("b")
        self.first = [quote("A")]
        self.edit = [quote("A", title="new revision")]
        self.save(self.a, self.first, [])

    def tearDown(self):
        logger = logging.getLogger("orca_print_calculator")
        for handler in list(logger.handlers):
            handler.close()
            logger.removeHandler(handler)

    def save(self, host, rows, base):
        return self.host.cmd_save_quotes(host, {"quotes": rows, "base": base}, 1)["quotes"]

    def files(self):
        return {p.name: p.read_bytes() for p in self.store.glob("*.json*")}

    def conflict(self, host, rows, base):
        before = self.files()
        with self.assertRaises(self.host.core.CoreError) as caught:
            self.save(host, rows, base)
        self.assertEqual(caught.exception.code, "conflict")
        self.assertEqual(self.files(), before)  # including backup and both counters

    def fail_publish(self, host, rows, base, filename="quotes.json"):
        replace = os.replace

        def fail(src, dst):
            if Path(dst).name == filename:
                raise OSError("write failed")
            replace(src, dst)

        with mock.patch.object(os, "replace", fail), self.assertRaises(self.host.core.CoreError) as caught:
            self.save(host, rows, base)
        self.assertEqual(caught.exception.code, "io")

    def test_failed_edit_retry_and_delayed_delete_cannot_replace_new_revision(self):
        late = [quote("A", title="delayed")]
        self.fail_publish(self.a, late, self.first)
        self.save(self.b, self.edit, self.first)
        self.conflict(self.a, late, self.first)
        self.conflict(self.a, [], self.first)
        self.assertEqual(self.save(self.b, self.edit, self.first), self.edit)  # lost edit reply
        self.assertEqual(self.save(self.a, self.first + [quote("B")], self.first), self.edit + [quote("B", 2)])

    def test_retried_create_keeps_assigned_number_but_does_not_replace_an_edit(self):
        request = [quote("B")]
        saved = self.save(self.b, request, [])
        self.assertEqual(saved, [quote("B", 2)] + self.first)
        self.assertEqual(self.save(self.b, request, []), saved)
        self.save(self.a, [quote("B", 2, "updated")] + self.first, saved)
        self.conflict(self.b, request, [])

    def test_late_edit_and_foreign_undo_cannot_resurrect_deleted_quote(self):
        self.save(self.a, [], self.first)
        self.conflict(self.b, self.edit, self.first)
        self.conflict(self.b, [], self.first)
        self.conflict(self.b, self.first, [])
        self.assertEqual(self.save(self.a, [], self.first), [])  # lost delete reply
        self.conflict(self.a, self.edit, [])  # Undo is for the deleted revision only
        self.assertEqual(self.save(self.a, self.first, []), self.first)

    def test_replay_after_restart_and_backup_rotation_is_not_a_new_quote(self):
        self.save(self.a, [], self.first)
        second = self.save(self.b, [quote("B")], [])
        self.save(self.b, second, second)
        fresh = self.host.Host("restart")
        self.conflict(fresh, self.first, None)
        self.assertEqual(self.save(fresh, [quote("C")], []), [quote("C", 3)] + second)

    def test_failed_delete_does_not_grant_undo_and_failed_undo_does_not_consume_it(self):
        self.fail_publish(self.a, [], self.first)
        self.assertEqual(json.loads((self.store / "quotes.json").read_bytes()), self.first)
        self.save(self.b, [], self.first)
        self.conflict(self.a, self.first, [])
        self.fail_publish(self.b, self.first, [])
        self.assertEqual(self.save(self.b, self.first, []), self.first)
        self.save(self.a, [], self.first)
        self.conflict(self.b, self.first, [])

    def test_undo_does_not_outlive_the_page(self):
        self.save(self.a, [], self.first)
        self.a.new_page()
        self.conflict(self.a, self.first, [])

    def test_duplicate_id_cannot_publish_two_rows_with_one_number(self):
        self.conflict(self.b, [quote("B"), quote("B", 2, "different")], [])
        self.conflict(self.b, [quote("B"), {"id": "B", "no": "damaged"}], [])

    def test_cannot_publish_delete_if_its_record_cannot_be_written(self):
        self.fail_publish(self.a, [], self.first, "quote-deletions.json")
        self.assertEqual(self.save(self.b, self.edit, self.first), self.edit)

    def test_legacy_page_can_edit_what_it_read_but_cannot_replay_over_a_peer(self):
        self.host.cmd_get_state(self.b, {}, 1)
        args = {"quotes": self.edit}
        self.assertEqual(self.host.cmd_save_quotes(self.b, args, 2)["quotes"], self.edit)
        self.save(self.a, self.first, self.edit)
        with self.assertRaises(self.host.core.CoreError) as caught:
            self.host.cmd_save_quotes(self.b, args, 3)
        self.assertEqual(caught.exception.code, "conflict")
        self.assertEqual(self.host.cmd_get_state(self.a, {}, 4)["quotes"], self.first)

    def test_untouched_missing_row_cannot_consume_undo_or_claim_an_occupied_number(self):
        self.save(self.a, [], self.first)
        damaged = [{"no": 1, "broken": True}]
        self.assertEqual(self.save(self.a, self.first + damaged, self.first), damaged)
        self.conflict(self.a, self.first, [])
        self.save(self.b, [], damaged)
        self.assertEqual(self.save(self.a, self.first, []), self.first)

    def test_failed_backup_restoration_retries_on_restart(self):
        self.save(self.b, self.edit, self.first)
        (self.store / "quotes.json").write_text("[bad", "utf-8")
        with mock.patch.object(self.host.core, "_atomic_write", side_effect=self.host.core.CoreError("io")):
            self.assertEqual(self.host.cmd_get_state(self.a, {}, 1)["unreadable"], ["quotes"])
        recovered = self.host.cmd_get_state(self.host.Host("restart"), {}, 2)
        self.assertEqual(recovered["restored"], ["quotes"])
        self.assertEqual(recovered["quotes"], self.first)
        self.save(self.b, [], self.first)
        (self.store / "quotes.json").unlink()
        self.assertIsNone(self.host.cmd_get_state(self.b, {}, 3)["quotes"])  # historical damage is not pending

    def test_stale_list_cannot_implicitly_restore_a_deleted_quote_after_a_reset(self):
        self.save(self.b, [], self.first)
        for name in ("quotes.json", "quotes.json.bak"):
            (self.store / name).write_text("[bad", "utf-8")
        self.assertEqual(self.host.cmd_get_state(self.b, {}, 1)["reset"], ["quotes"])
        self.conflict(self.a, self.first + [quote("B", 2)], self.first)
