"""A quote's optional part photo: the host stores only a small PNG/JPEG data URI and never blocks unrelated saves."""
import json
import logging
import tempfile
import threading
import unittest
from pathlib import Path

from fakes import install_orca, load_plugin

SRC = Path(__file__).resolve().parents[1] / "src"
PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ=="


def quote(qid, no=1, **extra):
    return {"id": qid, "no": no, "title": "Vase", **extra}


class QuoteImage(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.store = Path(tmp.name)
        install_orca(self.store)
        self.host = load_plugin(SRC).host
        self.core = self.host.core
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

    def refused(self, host, rows, base):
        before = {p.name: p.read_bytes() for p in self.store.glob("*.json*")}
        with self.assertRaises(self.core.CoreError) as caught:
            self.save(host, rows, base)
        self.assertEqual(caught.exception.code, "bad_image")
        self.assertEqual({p.name: p.read_bytes() for p in self.store.glob("*.json*")}, before)

    def test_valid_quote_image(self):
        ok = self.core.valid_quote_image
        self.assertTrue(ok(PNG))
        self.assertTrue(ok(JPEG))
        longest = "data:image/jpeg;base64,/9j/" + "A" * (self.core.QUOTE_IMAGE_MAX - 28)  # base64 comes in fours
        self.assertEqual(len(longest), self.core.QUOTE_IMAGE_MAX - 1)
        self.assertTrue(ok(longest))
        for bad in (longest + "AAAA", "", None, 3, ["x"], {"src": PNG},
                    "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
                    "https://example.com/vase.jpg", "/media/photos/vase.jpg", "file:///C:/vase.png",
                    "data:image/png;base64,/9j/4AAQSkZJRgABAQ==",   # PNG label, JPEG bytes
                    "data:image/jpeg;base64,iVBORw0KGgo=",           # JPEG label, PNG bytes
                    "data:image/jpeg;base64,/9j/4AAQ*kZJRgABAQ==",   # not base64
                    "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ",     # bad padding
                    JPEG + '"><script>', " " + JPEG):
            self.assertFalse(ok(bad), bad)

    def test_saved_read_changed_and_removed(self):
        saved = self.save(self.a, [quote("A", image=JPEG)], [])
        self.assertEqual(saved[0]["image"], JPEG)
        self.assertEqual(self.disk()[0]["image"], JPEG)
        self.assertEqual(self.a.state()["quotes"][0]["image"], JPEG)
        changed = self.save(self.a, [quote("A", image=PNG)], saved)
        self.assertEqual(self.disk()[0]["image"], PNG)
        removed = self.save(self.a, [quote("A")], changed)
        self.assertNotIn("image", removed[0])
        self.assertNotIn("image", self.disk()[0])

    def test_invalid_photo_on_a_new_or_edited_row_is_refused_and_nothing_is_written(self):
        saved = self.save(self.a, [quote("A", image=JPEG)], [])
        self.refused(self.a, saved + [quote("B", image="file:///media/photos/vase.jpg")], saved)
        self.refused(self.a, [quote("A", image="https://example.com/x.jpg")], saved)
        self.refused(self.a, [quote("A", image="data:image/jpeg;base64,/9j/" + "A" * self.core.QUOTE_IMAGE_MAX)], saved)

    def test_an_older_or_damaged_row_sent_back_untouched_does_not_block_other_saves(self):
        bad = quote("Q", 7, image="not a photo")
        (self.store / "quotes.json").write_text(json.dumps([quote("A"), bad]), "utf-8")
        rows = self.a.state()["quotes"]
        saved = self.save(self.a, [quote("A", image=JPEG), bad, quote("B")], rows)
        self.assertEqual([r["id"] for r in saved], ["A", "Q", "B"])
        self.assertEqual(saved[1], bad)
        self.assertEqual(saved[0]["image"], JPEG)

    def test_two_windows_keep_each_others_photos(self):
        first = self.save(self.a, [quote("A")], [])
        mine = self.save(self.a, [quote("A", image=JPEG)], first)
        theirs = self.save(self.b, first + [quote("B", image=PNG)], first)
        self.assertEqual({r["id"]: r.get("image") for r in theirs}, {"A": JPEG, "B": PNG})
        self.assertEqual(mine[0]["image"], JPEG)

    def test_concurrent_saves_from_two_windows_both_land(self):
        first = self.save(self.a, [quote("A")], [])
        self.b.state()  # the fake storage() answers on the UI thread only: read it here first
        errors = []

        def run(host, rows):
            try:
                self.save(host, rows, first)
            except Exception as exc:  # noqa: BLE001 - reported below
                errors.append(exc)

        threads = [threading.Thread(target=run, args=(self.a, first + [quote("B", image=JPEG)])),
                   threading.Thread(target=run, args=(self.b, first + [quote("C", image=PNG)]))]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(errors, [])
        self.assertEqual({r["id"]: r.get("image") for r in self.disk()}, {"A": None, "B": JPEG, "C": PNG})


if __name__ == "__main__":
    unittest.main()
