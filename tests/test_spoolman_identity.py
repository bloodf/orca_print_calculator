"""Inventory identity at the Spoolman read boundary, using only in-memory JSON."""
import io
import json
import sys
import unittest
from itertools import permutations
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src" / "orca_print_calculator"))

import core  # noqa: E402

FILAMENT = {"id": 71, "price": 75, "weight": 1000}
ACTIVE = {"id": 413, "filament": {"id": 71}, "price": 80, "initial_weight": 1000, "remaining_weight": 60}
OTHER = {"id": 413, "filament_id": 71, "price": 70, "initial_weight": 500, "remaining_weight": 70}
ARCHIVED = dict(ACTIVE, archived=True, price=240, remaining_weight=400)


def fetch(spools, filaments=(FILAMENT,)):
    bodies = {"/api/v1/info": {"version": "test"}, "/api/v1/setting/currency": {"value": "BRL"},
              "/api/v1/filament": filaments, "/api/v1/spool?allow_archived=true": spools}

    def opener(request, timeout):
        return io.BytesIO(json.dumps(bodies[request.selector]).encode())

    return core.spoolman_fetch("https://inventory.invalid", opener=opener)


class SpoolmanIdentity(unittest.TestCase):
    def assert_ambiguous(self, *args):
        with self.assertRaises(core.CoreError) as ctx:
            fetch(*args)
        self.assertEqual(ctx.exception.code, "bad_json")

    def test_multiple_active_rows_reject_the_whole_inventory(self):
        self.assert_ambiguous([ACTIVE, ACTIVE])
        self.assert_ambiguous([ACTIVE, dict(OTHER, filament_id=72)], [FILAMENT, {"id": 72}])
        for rows in permutations([ACTIVE, OTHER, ARCHIVED]):
            with self.subTest(prices=[r["price"] for r in rows]):
                self.assert_ambiguous([dict(ACTIVE, id=414), *rows])

    def test_only_the_active_row_survives_in_its_original_position(self):
        expected = fetch([ACTIVE])
        self.assertEqual(fetch([ARCHIVED, ACTIVE]), expected)
        self.assertEqual(fetch([ACTIVE, ARCHIVED]), expected)
        self.assertEqual(fetch([ARCHIVED, ARCHIVED, ACTIVE]), expected)
        result = fetch([ARCHIVED, dict(OTHER, id=414), ACTIVE])
        self.assertEqual([s["id"] for s in result["spools"]], [414, 413])

    def test_archived_only(self):
        result = fetch([ARCHIVED])
        self.assertEqual([(s["id"], s["archived"]) for s in result["spools"]], [(413, True)])
        self.assert_ambiguous([ARCHIVED, dict(ARCHIVED, price=100)])

    def test_duplicate_filament_prices_are_never_resolved_by_order(self):
        for rows in permutations([FILAMENT, dict(FILAMENT, price=120)]):
            with self.subTest(prices=[r["price"] for r in rows]):
                self.assert_ambiguous([], rows)
        self.assert_ambiguous([], [FILAMENT, FILAMENT])

    def test_invalid_ids_are_skipped_before_checking_uniqueness(self):
        spool = {"id": 1, "filament_id": 1}
        for bad in (True, 1.0, "1", None, [], {}):
            with self.subTest(bad=bad):
                result = fetch([dict(spool, id=bad), dict(spool, filament_id=bad),
                                spool, {"id": 1, "filament": {"id": bad}}],
                               [{"id": bad}, {"id": 1}])
                self.assertEqual(result, dict(fetch([spool], [{"id": 1}]), skipped=4))

    def test_a_clean_read_after_failure_replaces_the_inventory(self):
        first = fetch([ACTIVE])
        self.assert_ambiguous([ACTIVE, OTHER])
        self.assert_ambiguous([OTHER, ACTIVE])
        refill = fetch([dict(OTHER, remaining_weight=500, price=50)])
        self.assertEqual([(s["id"], s["price"], s["remaining_weight"]) for s in refill["spools"]],
                         [(413, 50, 500)])
        self.assertEqual(first["spools"][0]["remaining_weight"], 60)


if __name__ == "__main__":
    unittest.main()
