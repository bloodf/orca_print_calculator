"""Manual entries (typed filament weight and print time, no sliced file) are saved with a quote as plain plate snapshots.
The host must keep them byte for byte: save, read back, edit from another window, delete and duplicate.
Run: python3 -m unittest discover tests"""
import copy
import json
import logging
import tempfile
import unittest
from pathlib import Path

from fakes import install_orca, load_plugin

SRC = Path(__file__).resolve().parents[1] / "src"


def manual_plate(index, grams_mg, price_minor, seconds, name="Vase"):
    slots = [] if grams_mg == 0 else [{
        "n": 1, "label": "", "key": "local:%d:0" % index, "gramsMg": grams_mg, "pricePerKgMinor": price_minor,
        "color": None, "material": "PETG", "source": "manual", "priceSource": "manual", "gramsKnown": True, "priceKnown": True,
    }]
    return {"index": index, "name": name, "seconds": seconds, "secondsKnown": True,
            "consumption": "known" if slots else "zero", "manual": True, "slots": slots}


def quote(qid, plates, no=1):
    engine = [{k: v for k, v in p.items() if k in ("index", "name", "seconds")} | {
        "include": True, "copies": 1,
        "slots": [{k: s[k] for k in ("n", "label", "key", "gramsMg", "pricePerKgMinor")} for s in p["slots"]]} for p in plates]
    return {"id": qid, "no": no, "title": "Custom quote", "customer": "", "note": "", "currency": "BRL", "channelId": "direct",
            "createdAt": "2026-12-18T10:00:00Z", "updatedAt": "2026-12-18T10:00:00Z", "plates": plates,
            "input": {"plates": engine, "quantity": 1}, "summary": {"channelName": "Direct", "price": 1, "grandTotal": 1, "marginBp": 0, "quantity": 1}}


class ManualEntryQuotes(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.store = Path(tmp.name)
        install_orca(self.store)
        self.host = load_plugin(SRC).host
        self.a, self.b = self.host.Host("a"), self.host.Host("b")

    def tearDown(self):
        logger = logging.getLogger("orca_print_calculator")
        for handler in list(logger.handlers):
            handler.close()
            logger.removeHandler(handler)

    def save(self, host, rows, base):
        return self.host.cmd_save_quotes(host, {"quotes": rows, "base": base}, 1)["quotes"]

    def disk(self):
        return json.loads((self.store / "quotes.json").read_text("utf-8"))

    def test_manual_plates_survive_save_and_reload_unchanged(self):
        rows = [quote("A", [manual_plate(0, 125500, 12000, 9000), manual_plate(1, 0, 0, 1800, "Lid")])]
        saved = self.save(self.a, copy.deepcopy(rows), [])
        self.assertEqual(saved, rows)
        self.assertEqual(self.disk(), rows)
        state = self.host.cmd_get_state(self.b, {}, 1)
        self.assertEqual(state["quotes"], rows)
        self.assertIs(state["quotes"][0]["plates"][0]["manual"], True)
        self.assertEqual(state["quotes"][0]["plates"][1]["slots"], [])

    def test_editing_a_manual_entry_from_another_window_replaces_only_that_quote(self):
        first = [quote("A", [manual_plate(0, 125500, 12000, 9000)]), quote("B", [manual_plate(0, 50000, 9000, 600)], no=2)]
        self.save(self.a, copy.deepcopy(first), [])
        edited = copy.deepcopy(first)
        edited[0]["plates"][0] = manual_plate(0, 250000, 15000, 9000)
        self.save(self.b, copy.deepcopy(edited), first)
        self.assertEqual(self.disk()[0]["plates"][0]["slots"][0]["gramsMg"], 250000)
        self.assertEqual(self.disk()[1], first[1])
        # the first window, still on the old revision, cannot overwrite the edit
        stale = copy.deepcopy(first)
        stale[0]["plates"][0] = manual_plate(0, 1000, 12000, 9000)
        with self.assertRaises(self.host.core.CoreError) as caught:
            self.save(self.a, stale, first)
        self.assertEqual(caught.exception.code, "conflict")
        self.assertEqual(self.disk(), edited)

    def test_duplicate_and_delete_keep_the_entries(self):
        first = [quote("A", [manual_plate(0, 125500, 12000, 9000)])]
        self.save(self.a, copy.deepcopy(first), [])
        copy_row = copy.deepcopy(first[0]) | {"id": "C", "no": 2}
        both = self.save(self.a, first + [copy_row], first)
        self.assertEqual([q["plates"] for q in both], [first[0]["plates"]] * 2)
        left = self.save(self.a, [both[1]], both)
        self.assertEqual(self.disk(), left)
        self.assertEqual(left[0]["plates"][0]["manual"], True)


if __name__ == "__main__":
    unittest.main()
