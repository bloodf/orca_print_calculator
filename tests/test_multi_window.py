"""Two OrcaSlicer windows (two processes, one storage folder) each hold their own copy of settings and quotes and
save the whole document. A save re-reads the file under a sidecar lock and merges, so neither window loses the
other's change, and two windows never keep the same quote number. A damaged store falls back to its .bak."""
import errno
import json
import logging
import os
import shutil
import threading
import unittest
from pathlib import Path
from unittest import mock

from fakes import install_orca, load_plugin

SRC = Path(__file__).resolve().parents[1] / "src"


def quote(qid, no, title=""):
    return {"id": qid, "no": no, "title": title}


class TwoWindows(unittest.TestCase):
    def setUp(self):
        self.orca = install_orca()
        self.pkg = load_plugin(SRC)
        self.h = self.pkg.host
        self.store = Path(self.orca.storage_dir)
        self.a, self.b = self.h.Host("t"), self.h.Host("t")

    def tearDown(self):
        logger = logging.getLogger("orca_print_calculator")
        for hd in list(logger.handlers):
            hd.close()
            logger.removeHandler(hd)
        shutil.rmtree(self.store.parents[2], ignore_errors=True)

    def disk(self, name):
        return json.loads((self.store / name).read_text("utf-8"))

    def quotes(self, host, qs, base):
        return self.h.cmd_save_quotes(host, {"quotes": qs, "base": base}, 1)

    def settings(self, host, s, base):
        return self.h.cmd_save_settings(host, {"settings": s, "base": base}, 1)

    def load(self, *hosts):
        return [self.h.cmd_get_state(x, {}, 1) for x in hosts]

    def test_quotes_added_in_both_windows_are_both_kept_and_numbered_apart(self):
        self.quotes(self.a, [quote("qa", 1)], [])
        res = self.quotes(self.b, [quote("qb", 1)], [])
        got = {q["id"]: q["no"] for q in self.disk("quotes.json")}
        self.assertEqual(got, {"qa": 1, "qb": 2})
        self.assertEqual({q["id"]: q["no"] for q in res["quotes"]}, got)  # the window shows the number it got

    def test_stale_create_after_delete_never_reissues_a_number_and_undo_keeps_it(self):
        initial = {"sheet": {"nextNo": 1}}
        self.settings(self.a, initial, {})
        a, b = self.load(self.a, self.b)
        first = self.quotes(self.a, [quote("a", 1)], a["quotes"])["quotes"]
        self.settings(self.a, {"sheet": {"nextNo": 2}}, initial)
        path = self.h.cmd_export_file(self.a, {"name": "quote-0001.csv", "text": "First"}, 1)["path"]
        self.quotes(self.a, [], first)
        second = self.quotes(self.b, [quote("b", b["settings"]["sheet"]["nextNo"])], b["quotes"])["quotes"]
        self.assertEqual(second, [quote("b", 2)])
        self.assertEqual(self.quotes(self.b, [quote("b", 1)], [])["quotes"], second)  # reply lost
        restored = self.quotes(self.a, first, [])["quotes"]
        self.assertEqual(restored, first + second)
        other = self.h.cmd_export_file(self.b, {"name": "quote-0001.csv", "text": "Second"}, 1)["path"]
        self.assertNotEqual(path, other)
        self.assertEqual((Path(path).read_text(), Path(other).read_text()), ("First", "Second"))

    def test_host_counter_survives_deletes_settings_reset_and_process_restart(self):
        self.settings(self.a, {"sheet": {"nextNo": 37}}, {})
        rows = self.quotes(self.a, [quote("first", 1)], [])["quotes"]
        self.assertEqual(rows, [quote("first", 37)])
        self.quotes(self.a, [], rows)
        self.settings(self.a, {"sheet": {"nextNo": 1}}, {"sheet": {"nextNo": 37}})
        self.assertEqual(self.quotes(self.h.Host("t"), [quote("second", 1)], [])["quotes"], [quote("second", 38)])

    def test_missing_counter_is_seeded_from_quarantine_even_on_delete(self):
        damaged = [{"no": 70, "broken": True}, quote("old", 2)]
        (self.store / "quotes.json").write_text(json.dumps(damaged))
        self.quotes(self.a, [], damaged)
        self.assertEqual(self.quotes(self.b, [quote("next", 1)], [])["quotes"], [quote("next", 71)])

    def test_crash_between_reservation_and_publication_can_only_leave_a_gap(self):
        core = self.h.core
        write = core.save_json
        def stopped(path, data):
            if Path(path).name == core.QUOTES_FILE:
                raise core.CoreError("io", "lost power")
            write(path, data)
        with mock.patch.object(core, "save_json", side_effect=stopped):
            with self.assertRaises(core.CoreError):
                self.quotes(self.a, [quote("reserved", 1)], [])
        self.assertFalse((self.store / core.QUOTES_FILE).exists())
        self.assertEqual(self.quotes(self.b, [quote("other", 1)], [])["quotes"], [quote("other", 2)])

    def test_damaged_number_copy_is_repaired_without_rewinding_and_both_damaged_refuse_save(self):
        core = self.h.core
        rows = self.quotes(self.a, [quote("first", 5)], [])["quotes"]
        self.quotes(self.a, [], rows)
        counter = self.store / core.QUOTE_NUMBER_FILE
        counter.write_text("oops")
        self.assertEqual(self.quotes(self.b, [quote("next", 1)], [])["quotes"], [quote("next", 6)])
        self.assertEqual(self.disk(core.QUOTE_NUMBER_FILE), 7)
        counter.write_text("1" + " " * 128 + "2")
        (self.store / (core.QUOTE_NUMBER_FILE + core.BAK_SUFFIX)).write_text("null")
        with self.assertRaises(core.CoreError) as error:
            self.quotes(self.a, [quote("no", 1)], [])
        self.assertEqual(error.exception.code, "unreadable")
        self.assertEqual(self.disk(core.QUOTES_FILE), [quote("next", 6)])

    def test_simultaneous_exports_never_replace_a_file_and_stay_within_name_limit(self):
        self.load(self.a, self.b)
        paths, failed = [], []
        def export(i):
            try:
                payload = {"name": "x" * 100 + ".csv", "text": str(i)}
                path = Path(self.h.cmd_export_file((self.a, self.b)[i % 2], payload, 1)["path"])
                paths.append((path, str(i)))
            except Exception as exc:  # pragma: no cover - reported below
                failed.append(exc)
        threads = [threading.Thread(target=export, args=(i,)) for i in range(6)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(failed, [])
        self.assertEqual(len({path for path, _ in paths}), 6)
        for path, text in paths:
            self.assertLessEqual(len(path.name), self.h.core.EXPORT_NAME_MAX)
            self.assertEqual(path.read_text(), text)

    def test_same_minute_and_symlink_collisions_return_actual_filename(self):
        self.load(self.a, self.b)
        name = "quotes-2026-12-14-0915.csv"
        write = self.h.core.write_export
        first = Path(write(self.store, name, "filtered A"))
        first.with_name(first.stem + "-2.csv").symlink_to(first.with_name("missing.csv"))
        other = Path(write(self.store, name, "filtered B"))
        self.assertEqual(other.name, first.stem + "-3.csv")
        self.assertEqual((first.read_text(), other.read_text()), ("filtered A", "filtered B"))

    def test_delete_in_one_window_is_not_undone_by_the_other(self):
        seen = self.quotes(self.a, [quote("q1", 1), quote("q2", 2)], [])["quotes"]
        self.quotes(self.a, [quote("q1", 1)], seen)
        self.quotes(self.b, [quote("q1", 1), quote("q2", 2), quote("q3", 3)], seen)
        self.assertEqual([q["id"] for q in self.disk("quotes.json")], ["q1", "q3"])

    def test_own_delete_is_kept_and_other_windows_edit_survives(self):
        seen = self.quotes(self.a, [quote("q1", 1), quote("q2", 2)], [])["quotes"]
        self.quotes(self.a, [quote("q1", 1, "edited"), quote("q2", 2)], seen)
        self.quotes(self.b, [quote("q1", 1)], seen)   # b deletes q2, never touched q1
        self.assertEqual(self.disk("quotes.json"), [quote("q1", 1, "edited")])

    def test_settings_changes_from_both_windows_are_kept(self):
        base = {"currency": "USD", "sheet": {"shopName": "", "nextNo": 1}}
        self.settings(self.a, base, {})
        self.settings(self.a, {"currency": "EUR", "sheet": {"shopName": "", "nextNo": 5}}, base)
        self.settings(self.b, {"currency": "USD", "sheet": {"shopName": "Shop", "nextNo": 3}}, base)
        self.assertEqual(self.disk("settings.json"), {"currency": "EUR", "sheet": {"shopName": "Shop", "nextNo": 5}})

    def test_older_page_without_base_drops_nothing(self):
        self.quotes(self.a, [quote("q1", 1)], [])
        self.h.cmd_save_quotes(self.b, {"quotes": [quote("q2", 2)]}, 1)
        self.assertEqual([q["id"] for q in self.disk("quotes.json")], ["q2", "q1"])

    def test_concurrent_saves_lose_nothing(self):
        hosts = [self.h.Host("t") for _ in range(4)]
        self.load(*hosts)  # the fake storage() answers on the UI thread only: read it here first
        errors, seen = [], [[] for _ in hosts]

        def run(i, host):
            try:
                for n in range(10):
                    mine = seen[i] + [quote("w%d-%d" % (i, n), 1)]
                    seen[i] = self.quotes(host, mine, seen[i])["quotes"]
            except Exception as exc:  # pragma: no cover - reported below
                errors.append(exc)
        threads = [threading.Thread(target=run, args=(i, x)) for i, x in enumerate(hosts)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(errors, [])
        saved = self.disk("quotes.json")
        self.assertEqual(len(saved), 40)
        self.assertEqual(len({q["no"] for q in saved}), 40)

    def test_damaged_store_comes_back_from_bak_and_says_so(self):
        self.settings(self.a, {"currency": "USD"}, {})
        self.settings(self.a, {"currency": "EUR"}, {"currency": "USD"})   # the USD version is now settings.json.bak
        (self.store / "settings.json").write_text("{oops", "utf-8")
        state = self.load(self.b)[0]
        self.assertEqual(state["settings"], {"currency": "USD"})
        self.assertEqual(state["restored"], ["settings"])
        self.assertEqual(self.disk("settings.json"), {"currency": "USD"})
        self.assertTrue(any(p.name.startswith("settings.json.corrupt-") for p in self.store.iterdir()))
        self.assertEqual(self.load(self.b)[0]["restored"], [])   # said once

    def test_damaged_store_without_bak_is_reported_not_silently_reset(self):
        (self.store / "quotes.json").write_text("[oops", "utf-8")
        state = self.load(self.a)[0]
        self.assertIsNone(state["quotes"])
        self.assertEqual(state["reset"], ["quotes"])
        self.assertTrue(any(p.name.startswith("quotes.json.corrupt-") for p in self.store.iterdir()))

    def test_save_over_a_damaged_file_keeps_it_aside(self):
        (self.store / "quotes.json").write_text("[oops", "utf-8")
        self.quotes(self.a, [quote("q1", 1)], [])
        self.assertEqual(self.disk("quotes.json"), [quote("q1", 1)])
        self.assertTrue(any(p.name.startswith("quotes.json.corrupt-") for p in self.store.iterdir()))

    def test_wrong_type_store_is_set_aside(self):
        (self.store / "settings.json").write_text("[1]", "utf-8")
        state = self.load(self.a)[0]
        self.assertIsNone(state["settings"])
        self.assertEqual(state["reset"], ["settings"])


    def test_channel_rows_from_both_windows_are_kept(self):
        ch = lambda i, fee=0: {"id": i, "name": i, "taxBp": fee}
        base = {"channels": [ch("direct")]}
        self.settings(self.a, base, {})
        self.settings(self.a, {"channels": [ch("direct"), ch("etsy")]}, base)
        self.settings(self.b, {"channels": [ch("direct", 500)]}, base)
        self.assertEqual(self.disk("settings.json")["channels"], [ch("direct", 500), ch("etsy")])

    def test_next_number_lowered_on_purpose_is_kept(self):
        base = {"sheet": {"nextNo": 50}}
        self.settings(self.a, base, {})
        self.settings(self.a, {"sheet": {"nextNo": 10}}, base)
        self.assertEqual(self.disk("settings.json")["sheet"]["nextNo"], 10)

    def test_renumbered_quote_the_page_never_heard_of_stays_apart(self):
        self.quotes(self.a, [quote("qa", 1)], [])
        self.quotes(self.b, [quote("qb", 1)], [])          # qb became 2, but say the answer never reached b
        self.quotes(self.b, [quote("qb", 1), quote("qc", 3)], [])
        got = {q["id"]: q["no"] for q in self.disk("quotes.json")}
        self.assertEqual(len(set(got.values())), 3, got)

    def test_damage_found_while_saving_is_told_next_load(self):
        self.quotes(self.a, [quote("q1", 1)], [])
        self.quotes(self.a, [quote("q1", 1), quote("q2", 2)], [quote("q1", 1)])
        (self.store / "quotes.json").write_text("[oops", "utf-8")
        self.quotes(self.a, [quote("q1", 1), quote("q2", 2), quote("q3", 3)], [quote("q1", 1), quote("q2", 2)])
        self.assertEqual(self.load(self.a)[0]["restored"], ["quotes"])

    def test_folder_that_cannot_lock_refuses_the_save(self):  # never written unlocked: another window could lose data
        self.quotes(self.a, [quote("q1", 1)], [])
        core = self.h.core
        with mock.patch.object(core.fcntl, "flock", side_effect=OSError(errno.ENOTSUP, "no locks")):
            with self.assertRaises(core.CoreError) as cm:
                self.quotes(self.a, [quote("q1", 1), quote("q2", 2)], [quote("q1", 1)])
        self.assertEqual(cm.exception.code, "no_lock")
        self.assertEqual(self.disk("quotes.json"), [quote("q1", 1)])

    def test_lock_held_elsewhere_times_out_without_writing(self):
        self.quotes(self.a, [quote("q1", 1)], [])
        core = self.h.core
        held = os.open(str(self.store / "quotes.json") + ".lock", os.O_RDWR)
        self.addCleanup(os.close, held)
        core.fcntl.flock(held, core.fcntl.LOCK_EX)   # another window holds the lock and never lets go
        with mock.patch.object(core, "LOCK_WAIT", 0.3):
            with self.assertRaises(core.CoreError) as cm:
                self.quotes(self.a, [quote("q1", 1), quote("q2", 2)], [quote("q1", 1)])
        self.assertEqual(cm.exception.code, "timeout")
        self.assertEqual(self.disk("quotes.json"), [quote("q1", 1)])
        core.fcntl.flock(held, core.fcntl.LOCK_UN)
        self.quotes(self.a, [quote("q1", 1), quote("q2", 2)], [quote("q1", 1)])   # free again: saves
        self.assertEqual(len(self.disk("quotes.json")), 2)

    def test_lock_errors_are_reported_as_store_errors(self):
        core = self.h.core
        with mock.patch.object(core.fcntl, "flock", side_effect=OSError(errno.EIO, "io")):
            with self.assertRaises(core.CoreError) as cm:
                self.quotes(self.a, [quote("q1", 1)], [])
        self.assertEqual(cm.exception.code, "io")
        with mock.patch.object(core.os, "open", side_effect=PermissionError("no")):
            with self.assertRaises(core.CoreError) as cm:
                self.quotes(self.a, [quote("q1", 1)], [])
        self.assertEqual(cm.exception.code, "denied")
        with mock.patch.object(core.os, "open", side_effect=OSError("disk")):
            with self.assertRaises(core.CoreError) as cm:
                self.quotes(self.a, [quote("q1", 1)], [])
        self.assertEqual(cm.exception.code, "io")

class Merges(unittest.TestCase):
    def setUp(self):
        install_orca()
        self.core = load_plugin(SRC).core

    def test_settings_edges(self):
        m = self.core.merge_settings
        self.assertEqual(m({}, {"a": 1}, None), {"a": 1})                       # no file yet
        self.assertEqual(m(None, {"a": 1}, {"a": 2, "b": 3}), {"a": 1, "b": 3})  # never read: this window wins its keys
        self.assertEqual(m({"a": 1, "b": 2}, {"a": 1}, {"a": 1, "b": 2}), {"a": 1})            # removed here
        self.assertEqual(m({"a": 1, "b": 2}, {"a": 1}, {"a": 1, "b": 9}), {"a": 1, "b": 9})    # changed there: kept
        self.assertEqual(m({"a": 1}, {"a": 1}, {}), {})                                         # removed there
        self.assertEqual(m({"l": [1]}, {"l": [1, 2]}, {"l": [3]}), {"l": [1, 2]})               # a list is one value
        self.assertEqual(m({"sheet": 1}, {"sheet": {"nextNo": 4}}, {"sheet": {"nextNo": 9}}), {"sheet": {"nextNo": 9}})

    def test_picks_follow_the_server(self):
        """Review r3: spool picks never merge across a Spoolman server switch made in one window."""
        m = self.core.merge_settings
        def doc(url, picks, **kw):
            return {"spoolman": {"url": url, **kw}, "slotSpools": picks, "slotOverrides": {}, "x": 1}
        a, b = "http://a.example:7912", "http://b.example:7912"
        base = doc(a, {"P#1": {"spoolId": 1}})
        other_edit = doc(a, {"P#1": {"spoolId": 2}, "P#2": {"spoolId": 3}})
        # this window switched to B (and cleared its picks); another window edited A's picks meanwhile: none of A's survive
        out = m(base, doc(b, {}), other_edit)
        self.assertEqual((out["spoolman"]["url"], out["slotSpools"]), (b, {}))
        # the other way round: another window switched to B; this window's later A pick edit is dropped, not saved under B
        out = m(base, doc(a, {"P#1": {"spoolId": 9}}), doc(b, {}))
        self.assertEqual((out["spoolman"]["url"], out["slotSpools"]), (b, {}))
        # the same server written differently, or cleared (the picks' server remembered), still merges row by row
        for same in ("http://A.example:7912/", "http://a.example:7912/api/v1"):
            out = m(base, doc(same, {"P#1": {"spoolId": 1}, "P#3": {"spoolId": 4}}), other_edit)
            self.assertEqual(sorted(out["slotSpools"]), ["P#1", "P#2", "P#3"])
        out = m(base, doc("", {"P#1": {"spoolId": 1}}, picksUrl=a), other_edit)
        self.assertEqual(out["slotSpools"]["P#1"], {"spoolId": 2})
        self.assertEqual(m(doc("http://a", {}), doc("http://a:80", {"P#1": 1}), doc("http://a", {}))["slotSpools"], {"P#1": 1})
        # the address goes with the picks: this window rewrote or cleared A while another switched to C -> C and C's picks
        c = "http://c.example:7912"
        for mine in (doc("http://A.example:7912/", {"P#1": {"spoolId": 1}}), doc("", {"P#1": {"spoolId": 1}}, picksUrl=a)):
            out = m(base, mine, doc(c, {"P#5": {"spoolId": 5}}))
            self.assertEqual((out["spoolman"], out["slotSpools"]), ({"url": c}, {"P#5": {"spoolId": 5}}))
        # this window switched to B while another cleared A (picksUrl A): no stale picksUrl next to B
        out = m(base, doc(b, {}), doc("", {"P#1": {"spoolId": 1}}, picksUrl=a))
        self.assertEqual((out["spoolman"], out["slotSpools"]), ({"url": b}, {}))
        # both windows moved to the same new server: its picks merge row by row
        self.assertEqual(m(base, doc(b, {}), doc(b, {"P#5": 5}))["slotSpools"], {"P#5": 5})
        # review r4: "Reset all settings" forgets the server (no url, no picksUrl); in either save order no pick of A's
        # survives next to an empty address that could later price them against another server
        reset, picked = doc("", {}), doc(a, {"P#1": {"spoolId": 1}, "P#2": {"spoolId": 20}})
        for out in (m(base, reset, picked), m(base, picked, reset)):
            self.assertEqual((out["spoolman"], out["slotSpools"]), ({"url": ""}, {}))
        # review r5: no server yet, then two windows each connect a different one: picks stay with their server
        none = doc("", {})
        a_picks = doc(a, {"P#1": {"filamentId": 1, "spoolId": 3}})
        for mine, disk, want in ((doc(b, {}), a_picks, (b, {})), (doc(b, {"P#2": {"spoolId": 7}}), a_picks, (b, {"P#2": {"spoolId": 7}})), (a_picks, doc(b, {}), (a, a_picks["slotSpools"]))):
            out = m(none, mine, disk)
            self.assertEqual((out["spoolman"]["url"], out["slotSpools"]), want)
        # no server yet and only one window picked one: its picks merge as usual
        self.assertEqual(m(none, doc("", {"P#2": 2}), a_picks)["slotSpools"], {"P#1": {"filamentId": 1, "spoolId": 3}, "P#2": 2})
        # never-written file: this window's document as it is, unchanged
        mine = doc(b, {})
        self.assertIs(m(base, mine, None), mine)

    def test_quotes_edges(self):
        m = self.core.merge_quotes
        self.assertEqual(m([], [quote("a", 1)], None), [quote("a", 1)])
        junk = {"no": "x"}
        self.assertEqual(m([junk], [junk], [junk, 5]), [junk, 5])               # rows without an id keep by content
        self.assertEqual(m(None, [quote("a", 1)], [quote("a", 1), quote("b", 2)]), [quote("a", 1), quote("b", 2)])
        self.assertEqual([q["no"] for q in m([], [quote("n1", 3), quote("n2", 3)], [quote("o", 3)])], [4, 5, 3])



class BusyOrUnlockable(unittest.TestCase):
    """A store another window holds is busy, never unreadable: the page keeps what it shows and asks again. A folder
    that cannot lock says so with its own code, so the page can tell the user what to do."""

    def setUp(self):
        self.orca = install_orca()
        self.h = load_plugin(SRC).host
        self.core = self.h.core
        self.store = Path(self.orca.storage_dir)
        self.host = self.h.Host("t")
        self.h.cmd_save_quotes(self.host, {"quotes": [quote("q1", 1)], "base": []}, 1)

    def tearDown(self):
        logger = logging.getLogger("orca_print_calculator")
        for hd in list(logger.handlers):
            hd.close()
            logger.removeHandler(hd)
        shutil.rmtree(self.store.parents[2], ignore_errors=True)

    def test_load_on_a_busy_lock_is_busy_not_unreadable_and_loads_once_free(self):
        held = os.open(str(self.store / "quotes.json") + ".lock", os.O_RDWR)
        self.addCleanup(os.close, held)
        self.core.fcntl.flock(held, self.core.fcntl.LOCK_EX)
        with mock.patch.object(self.core, "LOAD_WAIT", 0.2):
            state = self.h.cmd_get_state(self.host, {}, 1)
        self.assertEqual(state["busy"], ["quotes"])
        self.assertIn("quotes", state["unloaded"])     # never saved over until read
        self.assertIsNone(state["quotes"])
        with self.assertRaises(self.core.CoreError):
            self.h.cmd_save_quotes(self.host, {"quotes": [], "base": []}, 1)
        self.core.fcntl.flock(held, self.core.fcntl.LOCK_UN)
        state = self.h.cmd_get_state(self.host, {}, 1)
        self.assertEqual((state["busy"], state["unloaded"], state["unreadable"]), ([], [], []))
        self.assertEqual(state["quotes"], [quote("q1", 1)])

    def test_load_waits_less_than_the_page_waits_for_get_state(self):
        self.assertLess(2 * self.core.LOAD_WAIT, 10)   # two files, inside the page's 10 s get_state timeout

    def test_folder_that_cannot_lock_has_its_own_code(self):
        with mock.patch.object(self.core.fcntl, "flock", side_effect=OSError(errno.ENOTSUP, "no locks")):
            with self.assertRaises(self.core.CoreError) as cm:
                self.h.cmd_save_quotes(self.host, {"quotes": [], "base": []}, 1)
            self.assertEqual(cm.exception.code, "no_lock")
            state = self.h.cmd_get_state(self.h.Host("t"), {}, 1)
        self.assertEqual(state["noLock"], ["settings", "quotes"])

    def test_busy_then_failing_load_is_no_longer_busy(self):
        held = os.open(str(self.store / "quotes.json") + ".lock", os.O_RDWR)
        self.addCleanup(os.close, held)
        self.core.fcntl.flock(held, self.core.fcntl.LOCK_EX)
        with mock.patch.object(self.core, "LOAD_WAIT", 0.1):
            self.assertEqual(self.h.cmd_get_state(self.host, {}, 1)["busy"], ["quotes"])
        self.core.fcntl.flock(held, self.core.fcntl.LOCK_UN)
        with mock.patch.object(self.core, "load_store", side_effect=self.core.CoreError("io", "disk")):
            state = self.h.cmd_get_state(self.host, {}, 1)
        self.assertEqual(state["busy"], [])                  # the page stops polling
        self.assertNotIn("quotes", state["unloaded"])        # and shows the unreadable notice, not "loading soon"
        self.assertIn("quotes", state["unreadable"])

    def test_unlock_error_closes_the_descriptor_and_keeps_the_bodys_error(self):
        core = self.core
        closed = []
        real_close = os.close
        with mock.patch.object(core.os, "close", side_effect=lambda fd: (closed.append(fd), real_close(fd))), \
                mock.patch.object(core.fcntl, "flock", side_effect=[None, OSError(errno.EIO, "unlock")]):
            with self.assertRaises(KeyError):
                with core.store_lock(self.store / "quotes.json"):
                    raise KeyError("body")
        self.assertEqual(len(closed), 1)
        with mock.patch.object(core.fcntl, "flock", side_effect=[None, OSError(errno.EIO, "unlock")]):
            with core.store_lock(self.store / "quotes.json"):
                pass   # an unlock error with no body error is not raised: closing the descriptor releases the lock


if __name__ == "__main__":
    unittest.main()
