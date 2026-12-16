"""Edge cases for core.py: corrupt files, odd numbers, FS errors. Run: python3 -m unittest discover tests"""
import io
import json
import os
import shutil
import struct
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src" / "orca_print_calculator"))

import core  # noqa: E402


def zip_bytes(entries):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, data in entries.items():
            z.writestr(name, data)
    return buf.getvalue()


SLICE_INFO = '<config><plate><metadata key="index" value="1"/><filament id="1" used_g="5"/></plate></config>'


class TmpCase(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir, True)


class SpoolerFiles(TmpCase):
    def write(self, name, text):
        (self.dir / "spooler").mkdir(exist_ok=True)
        (self.dir / "spooler" / name).write_text(text, "utf-8")

    def test_nesting_bomb_profiles_never_raises(self):
        # read_spooler_files promises "Never raises"; json.loads raises RecursionError on deep nesting.
        self.write("profiles.json", "[" * 200000 + "]" * 200000)
        info = core.read_spooler_files(self.dir)
        self.assertTrue(info["detected"])
        self.assertEqual(info["preset_to_filament"], {})

    def test_non_ascii_digit_key_keeps_detection(self):
        # "²".isdigit() is True but int("²") raises: one odd key must not hide Spooler or the other rows.
        self.write("profiles.json", json.dumps({"filaments": {"²": {"a": "P"}, "3": {"a": "Q"}}}))
        info = core.read_spooler_files(self.dir)
        self.assertTrue(info["detected"])
        self.assertEqual(info["preset_to_filament"], {"Q": 3})

    def test_oversized_and_non_dict_files(self):
        self.write("profiles.json", "[1, 2]")
        self.write("spooler_settings.json", json.dumps({"spoolman_url": "ftp://x"}))
        info = core.read_spooler_files(self.dir)
        self.assertEqual((info["detected"], info["spoolman_url"], info["preset_to_filament"]), (True, None, {}))
        with mock.patch.object(core, "JSON_FILE_CAP", 1):
            self.assertIsNone(core._read_small_json(self.dir / "spooler" / "profiles.json"))

    def test_unicode_preset_names_and_empty_values(self):
        self.write("profiles.json", json.dumps({"filaments": {"7": {"a": "Vendor/PLA Ç 日本", "b": "", "c": 5}}}))
        self.assertEqual(core.read_spooler_files(self.dir)["preset_to_filament"],
                         {"Vendor/PLA Ç 日本": 7, "PLA Ç 日本": 7})

    def test_not_utf8_file_is_ignored(self):
        (self.dir / "spooler").mkdir()
        (self.dir / "spooler" / "profiles.json").write_bytes(b"\xff\xfe{")
        self.assertTrue(core.read_spooler_files(self.dir)["detected"])


class Sliced3mf(unittest.TestCase):
    def test_lying_central_directory_offset_is_bad_zip(self):
        # A central-directory offset past its real place makes zipfile seek to a negative local header: ValueError.
        data = bytearray(zip_bytes({"Metadata/slice_info.config": SLICE_INFO}))
        end = data.rfind(b"PK\x05\x06")
        offset = struct.unpack_from("<I", data, end + 16)[0]
        struct.pack_into("<I", data, end + 16, offset + 1000)
        with self.assertRaises(core.CoreError) as cm:
            core.read_sliced_3mf(bytes(data))
        self.assertEqual(cm.exception.code, "bad_zip")

    def test_not_bytes_and_truncated(self):
        for data in ("text", None, b"", b"PK\x05\x06", b"\x00" * 30):
            with self.subTest(data=data), self.assertRaises(core.CoreError):
                core.read_sliced_3mf(data)

    def test_too_many_entries_after_open(self):
        data = zip_bytes({"a": "1", "b": "2"})
        with mock.patch.object(core, "ZIP_ENTRY_CAP", 1), self.assertRaises(core.CoreError) as cm:
            # the end record says 2 > 1 too; patch the record check out to reach the post-open count
            with mock.patch.object(core.struct, "unpack_from", return_value=(0, 0)):
                core.read_sliced_3mf(data)
        self.assertEqual(cm.exception.code, "bad_zip")

    def test_slice_info_header_lies_about_size(self):
        data = zip_bytes({"Metadata/slice_info.config": SLICE_INFO})
        with mock.patch.object(core, "SLICE_INFO_CAP", 10), self.assertRaises(core.CoreError) as cm:
            core.read_sliced_3mf(data)
        self.assertEqual(cm.exception.code, "too_large")
        real = zipfile.ZipFile.getinfo

        def small(self, name):  # header says tiny, the stream is bigger: the bounded read still refuses it
            info = real(self, name)
            info.file_size = 1
            return info
        with mock.patch.object(core, "SLICE_INFO_CAP", 10), mock.patch.object(zipfile.ZipFile, "getinfo", small), \
                self.assertRaises(core.CoreError) as cm:
            core.read_sliced_3mf(data)
        self.assertIn(cm.exception.code, ("too_large", "bad_zip"))

    def test_slice_info_not_utf8(self):
        with self.assertRaises(core.CoreError) as cm:
            core.read_sliced_3mf(zip_bytes({"Metadata/slice_info.config": b"\xff\xfe<config/>"}))
        self.assertEqual(cm.exception.code, "bad_xml")

    def test_slice_info_bom_and_unicode(self):
        xml = '\ufeff<config><plate><metadata key="index" value="2"/><filament id="1" used_g="1.5" type="PLA ç"/>' \
              '</plate></config>'
        plates, fields = core.read_sliced_3mf(zip_bytes({"Metadata/slice_info.config": xml.encode("utf-8")}))
        self.assertEqual((plates[0]["index"], plates[0]["filaments"][0]["type"]), (1, "PLA ç"))
        self.assertEqual(fields, {})

    def test_project_settings_bad_shapes(self):
        for project in ("[]", "{", "\xff", json.dumps({"filament_cost": "24", "filament_colour": [1, "#FFFFFF"]})):
            with self.subTest(project=project):
                _, fields = core.read_sliced_3mf(zip_bytes({"Metadata/slice_info.config": SLICE_INFO,
                                                            "Metadata/project_settings.config": project}))
                self.assertIsInstance(fields, dict)
        self.assertEqual(fields["filament_colour"], ["", "#FFFFFF"])
        self.assertIsNone(fields["filament_cost"])

    def test_slice_info_odd_numbers(self):
        xml = ('<config><plate><metadata key="index" value="nan"/><metadata key="prediction" value="inf"/>'
               '<filament id="-1" used_g="-3" used_m="1e999" color="#12345"/></plate>'
               '<plate><metadata key="index" value="1e3"/><metadata key="prediction" value="59.6"/></plate></config>')
        plates = core.parse_slice_info(xml)
        self.assertEqual([p["index"] for p in plates], [0, 999])
        self.assertIsNone(plates[0]["prediction"])
        self.assertEqual(plates[0]["filaments"][0], {"id": -1, "used_g": None, "used_m": None, "type": None,
                                                     "color": None})
        self.assertEqual(plates[1]["prediction"], 60)

    def test_slice_info_text_checks(self):
        with self.assertRaises(core.CoreError) as cm:
            core.parse_slice_info(b"<config/>")
        self.assertEqual(cm.exception.code, "bad_xml")
        with mock.patch.object(core, "SLICE_INFO_CAP", 3), self.assertRaises(core.CoreError) as cm:
            core.parse_slice_info("<config/>")
        self.assertEqual(cm.exception.code, "too_large")


class Gcode(unittest.TestCase):
    def test_crlf_lines(self):
        head = "; HEADER_BLOCK_START\r\n; HEADER_BLOCK_END\r\n"
        tail = ("; filament used [g] = 1.5,0\r\n; estimated printing time (normal mode) = 1h 2m 3s\r\n"
                "; filament_settings_id = \"A;B\";\"C\"\r\n; printer_model = U1\r\n")
        parsed = core.parse_gcode(head, tail)
        self.assertEqual(parsed["seconds"], 3723)
        self.assertEqual(parsed["slots"], [{"n": 1, "grams": 1.5, "mm": None, "cm3": None}])
        self.assertEqual(parsed["filament_presets"], ["A;B", "C"])
        self.assertEqual(parsed["printer_model"], "U1")

    def test_locale_commas_nan_inf_negative(self):
        tail = "; filament used [g] = 1,5\n; filament used [mm] = nan,inf,-4\n; total filament used [g] = -2\n"
        parsed = core.parse_gcode("", tail)
        # "1,5" is two slots (Orca vectors use commas); nan/inf/negative are unknown, never a number
        self.assertEqual([s["grams"] for s in parsed["slots"]], [1.0, 5.0])
        self.assertEqual([s["mm"] for s in parsed["slots"]], [None, None])
        self.assertEqual(parsed["consumption"], "missing")  # the negative total contradicts the split
        self.assertEqual(core.parse_gcode("", tail.replace("= -2", "= 6"))["consumption"], "known")

    def test_none_and_unicode_input(self):
        parsed = core.parse_gcode(None, "; printer_model =   \n; filament_notes = \"Ç\\n日\"\n")
        self.assertIsNone(parsed["printer_model"])
        self.assertEqual(parsed["filament_notes"], ["Ç\n日"])
        self.assertEqual(parsed["consumption"], "missing")

    def test_huge_duration_and_split_msg(self):
        self.assertEqual(core.parse_duration("99999d"), 99999 * 86400)
        self.assertIsNone(core.parse_duration("-1h"))
        self.assertEqual(core.split_export_msg(None), ("", None))
        self.assertEqual(core.split_export_msg("C:\\t\\a.gcode\n \n"), ("C:\\t\\a.gcode", None))

    def test_read_permission_denied(self):
        with mock.patch("builtins.open", side_effect=PermissionError("audit")), self.assertRaises(core.CoreError) as cm:
            core.read_gcode_parts("/x.gcode")
        self.assertEqual(cm.exception.code, "denied")

    def test_head_without_markers_stops_at_eof(self):
        d = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, d, True)
        p = d / "a.gcode"
        p.write_bytes(b"G1 X1\n" * 20000)   # no block markers: reads to EOF/cap, never loops
        head, tail = core.read_gcode_parts(str(p))
        self.assertTrue(head.startswith("G1"))
        self.assertTrue(tail.endswith("G1 X1\n"))

    def test_config_block_end_without_newline(self):
        head = "; CONFIG_BLOCK_START\n; printer_model = X1\n; CONFIG_BLOCK_END"
        self.assertTrue(core._read_head(io.BytesIO(head.encode())).endswith("CONFIG_BLOCK_END"))


class Storage(TmpCase):
    def test_load_denied_and_io(self):
        p = self.dir / "s.json"
        p.write_text("{}")
        for exc, code in ((PermissionError("audit"), "denied"), (IsADirectoryError("dir"), "io")):
            with self.subTest(code=code), mock.patch.object(Path, "read_bytes", side_effect=exc), \
                    self.assertRaises(core.CoreError) as cm:
                core.load_json(p, {})
            self.assertEqual(cm.exception.code, code)

    def test_load_oversized_is_set_aside(self):
        p = self.dir / "s.json"
        p.write_text("{}")
        with mock.patch.object(core, "STORE_LOAD_CAP", 1):
            self.assertEqual(core.load_json(p, {"d": 1}), {"d": 1})
        self.assertFalse(p.exists())
        self.assertEqual(len(list(self.dir.glob("s.json.corrupt-*"))), 1)

    def test_load_nesting_bomb_and_default_is_copied(self):
        p = self.dir / "q.json"
        p.write_text("[" * 200000)
        default = {"a": []}
        got = core.load_json(p, default)
        got["a"].append(1)
        self.assertEqual(default, {"a": []})

    def test_set_aside_twice_same_second_and_failure(self):
        p = self.dir / "s.json"
        with mock.patch.object(core.time, "strftime", return_value="T"):
            for _ in range(3):
                p.write_text("x")
                core._set_aside(p)
        self.assertEqual(sorted(x.name for x in self.dir.iterdir()),
                         ["s.json.corrupt-T", "s.json.corrupt-T-1", "s.json.corrupt-T-2"])
        p.write_text("x")
        with mock.patch.object(core.os, "replace", side_effect=PermissionError("audit")), \
                self.assertRaises(core.CoreError) as cm:
            core._set_aside(p)
        self.assertEqual(cm.exception.code, "io")

    def test_save_nan_cycle_and_too_large(self):
        p = self.dir / "s.json"
        cyc = []
        cyc.append(cyc)
        for obj in ({"x": float("nan")}, {"x": float("inf")}, cyc, {"x": object()}):
            with self.subTest(obj=type(obj)), self.assertRaises(core.CoreError) as cm:
                core.save_json(p, obj)
            self.assertEqual(cm.exception.code, "bad_json")
        with mock.patch.object(core, "STORE_SAVE_CAP", 2), self.assertRaises(core.CoreError) as cm:
            core.save_json(p, {"a": 1})
        self.assertEqual(cm.exception.code, "too_large")
        self.assertFalse(p.exists())

    def test_atomic_write_errors_leave_no_temp(self):
        p = self.dir / "s.json"
        for exc, code in ((PermissionError("audit"), "denied"), (OSError(28, "No space"), "io")):
            with self.subTest(code=code), mock.patch.object(core.os, "replace", side_effect=exc), \
                    self.assertRaises(core.CoreError) as cm:
                core.save_json(p, {"a": "ç"})
            self.assertEqual(cm.exception.code, code)
            self.assertEqual(list(self.dir.iterdir()), [])
        with mock.patch.object(core.os, "replace", side_effect=OSError("x")), \
                mock.patch.object(core.os, "unlink", side_effect=OSError("gone")), self.assertRaises(core.CoreError):
            core.save_json(p, {})

    def test_save_unicode_round_trip(self):
        p = self.dir / "s.json"
        obj = {"name": "Orçamento 日本 🧵", "n": -0.0}
        core.save_json(p, obj)
        self.assertEqual(core.load_json(p, None), obj)


class Exports(TmpCase):
    def test_windows_names(self):
        cases = {"C:\\Docs\\x\\quote.HTML": "quote.html", "..\\..\\a.csv": "a.csv", "LPT1.csv": "_LPT1.csv",
                 "con.x.html": "_con.x.html", "Orçamento 日本.html": "Or_amento.html", "a" * 200 + ".csv":
                 "a" * 76 + ".csv"}
        for name, want in cases.items():
            with self.subTest(name=name):
                self.assertEqual(core.safe_export_name(name), want)
        for name, code in ((None, "name"), ("a.exe", "extension"), ("._-.html", "name"), ("secrets.csv", "denied")):
            with self.subTest(name=name), self.assertRaises(ValueError) as cm:
                core.safe_export_name(name)
            self.assertEqual(str(cm.exception), code)

    def test_write_export_checks(self):
        with self.assertRaises(core.CoreError) as cm:
            core.write_export(self.dir, "a.html", b"bytes")
        self.assertEqual(cm.exception.code, "bad_text")
        with mock.patch.object(core, "EXPORT_CAP", 1), self.assertRaises(core.CoreError) as cm:
            core.write_export(self.dir, "a.html", "ab")
        self.assertEqual(cm.exception.code, "too_large")
        (self.dir / "real").mkdir()
        os.symlink(self.dir / "real", self.dir / "exports")
        with self.assertRaises(core.CoreError) as cm:
            core.write_export(self.dir, "a.html", "x")
        self.assertEqual(cm.exception.code, "denied")

    def test_write_export_name_escaping_folder(self):
        with mock.patch.object(core, "safe_export_name", return_value="../a.html"), \
                self.assertRaises(core.CoreError) as cm:
            core.write_export(self.dir, "x", "x")
        self.assertEqual(cm.exception.code, "bad_name")


class Urls(unittest.TestCase):
    def test_normalize_edges(self):
        ok = {"LOCALHOST:7912/api/v1/": "http://localhost:7912", "https://[::1]:8000/sm/API/V1": "https://[::1]:8000/sm",
              "http://ünï.example": "http://ünï.example"}
        for text, want in ok.items():
            with self.subTest(text=text):
                self.assertEqual(core.normalize_base_url(text), want)
        bad = {None: "empty", "  ": "empty", "a b": "invalid", "ftp://x": "scheme", "http://u:p@x": "credentials",
               "http://x:99999": "port", "http://:80": "host", "x\x00": "invalid"}
        for text, code in bad.items():
            with self.subTest(text=text), self.assertRaises(ValueError) as cm:
                core.normalize_base_url(text)
            self.assertEqual(str(cm.exception), code)

    def test_origin_bad_port(self):
        self.assertEqual(core._origin("http://x:99999/"), ("http", "x", -1))

    def test_deadline_already_passed(self):
        with self.assertRaises(core.CoreError) as cm:
            core._get_json("http://x", "/a", lambda *a, **k: None, 5, core.clock() - 1)
        self.assertEqual(cm.exception.code, "timeout")

    def test_currency_errors(self):
        def raise_(code):
            def opener(req, timeout=None):
                raise core.CoreError(code)
            return opener
        self.assertIsNone(core._currency("http://x", raise_("http_404"), 5, core.clock() + 5))
        with self.assertRaises(core.CoreError):
            core._currency("http://x", raise_("http_500"), 5, core.clock() + 5)
        for payload in ({"value": '"BR'}, {"value": "EURO"}, [], {"is_set": False}):
            with self.subTest(payload=payload), \
                    mock.patch.object(core, "_get_json", return_value=payload):
                self.assertIsNone(core._currency("http://x", None, 5, 0))

    def test_extra_text_bad_json(self):
        self.assertIsNone(core._extra_text({"extra": {core.ORCA_PRESET_FIELD: '"broken'}}, core.ORCA_PRESET_FIELD))
        self.assertIsNone(core._extra_text({"extra": "nope"}, core.ORCA_PRESET_FIELD))
        self.assertIsNone(core._extra_text({"extra": {core.ORCA_PRESET_FIELD: '"  "'}}, core.ORCA_PRESET_FIELD))


if __name__ == "__main__":
    unittest.main()
