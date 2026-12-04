"""Edge cases for the host and the plugin entry points against the fake `orca`. Run: python3 -m unittest discover tests"""
import json
import logging
import os
import types
import unittest
from pathlib import Path
from unittest import mock

from fakes import LifecycleEvent as LE, LifecycleEvtCode as Code, ctx, install_spooler
from test_host import HostCase, gcode_file, sliced_3mf


class Messages(HostCase):
    def test_nesting_bomb_string_is_ignored(self):
        # A JSON string the page could never mean: json.loads raises RecursionError, which must not reach OrcaSlicer.
        self.page.on_message("[" * 200000 + "]" * 200000)
        self.assertEqual(self.page.posted, [])

    def test_non_string_command_and_list_args(self):
        self.page.on_message({"type": "cmd", "id": 1, "cmd": ["get_state"], "args": {}})
        self.assertEqual(self.page.posted[-1]["error"], "unknown_command")
        self.page.on_message(json.dumps({"type": "cmd", "id": 2, "cmd": "get_state", "args": []}))
        self.assertEqual(self.page.posted[-1]["error"], "bad_args")

    def test_get_state_survives_spooler_nesting_bomb(self):
        spooler = Path(self.orca.storage_dir).parents[2] / "spooler"
        spooler.mkdir()
        install_spooler(spooler.parent)
        (spooler / "profiles.json").write_text("[" * 200000 + "]" * 200000)
        res = self.cmd("get_state")
        self.assertTrue(res["ok"])
        self.assertEqual(res["data"]["spooler"]["presetToFilament"], {})

    def test_post_without_page_or_failing_page(self):
        host = self.pkg.HOST
        host.page = None
        host.post({"x": 1})   # nothing to post to: no error
        broken = types.SimpleNamespace(post_message=mock.Mock(side_effect=RuntimeError("webview gone")))
        host.page = broken
        host.post({"x": 1})
        broken.post_message.assert_called_once()


class Entry(HostCase):
    def test_get_icon_failure_is_empty(self):
        with mock.patch.object(self.pkg.HOST, "icon_path", side_effect=RuntimeError("x")):
            self.assertEqual(self.page.get_icon(), "")

    def test_on_unload_only_unbinds_itself(self):
        other = self.pkg.CalculatorPage()
        other.on_unload()
        self.assertIs(self.pkg.HOST.page, self.page)
        self.page.on_unload()
        self.assertIsNone(self.pkg.HOST.page)

    def test_lifecycle_failure_is_contained(self):
        with mock.patch.object(self.pkg.HOST, "on_event", side_effect=RuntimeError("x")):
            self.page.on_lifecycle_event(LE.NewProject, ctx())   # does not raise into OrcaSlicer

    def test_get_type_without_plugin_type(self):
        del self.orca.PluginType
        self.assertIsNone(self.page.get_type())


class Icon(HostCase):
    def test_icon_written_once_then_reused(self):
        host = self.pkg.HOST
        png = "iVBORw0KGgo="
        path = host.icon_path(png)
        self.assertTrue(os.path.isfile(path))
        with mock.patch.object(self.host_mod.core, "_atomic_write") as write:
            self.assertEqual(host.icon_path(png), path)
        write.assert_not_called()

    def test_icon_bad_b64_and_denied(self):
        host = self.pkg.HOST
        self.assertEqual(host.icon_path("not base64!"), "")
        with mock.patch.object(self.host_mod.core, "_atomic_write",
                               side_effect=self.host_mod.core.CoreError("denied")):
            self.assertEqual(host.icon_path("iVBORw0KGgo="), "")


class StorageAndLog(HostCase):
    def test_empty_storage_answer_is_not_cached(self):
        host = self.host_mod.Host("t")
        with mock.patch.object(self.orca.host.plugin, "storage", return_value=""):
            self.assertEqual(host.storage(), "")
            self.assertIsNone(host.storage_dir)
            with self.assertRaises(self.host_mod.core.CoreError):
                host.storage_or_raise()

    def test_export_without_storage(self):
        self.pkg.HOST.storage_dir = None
        with mock.patch.object(self.orca.host.plugin, "storage", return_value=""):
            self.assertEqual(self.cmd("export_file", {"name": "a.html", "text": "x"})["error"], "io")

    def test_log_file_not_openable(self):
        logger = logging.getLogger("orca_print_calculator")
        for h in list(logger.handlers):
            h.close()
            logger.removeHandler(h)
        with mock.patch.object(self.host_mod.logging.handlers, "RotatingFileHandler", side_effect=PermissionError("x")):
            self.host_mod._setup_log(self.orca.storage_dir)
        self.assertEqual(logger.handlers, [])

    def test_log_handler_added_once(self):
        logger = logging.getLogger("orca_print_calculator")
        self.host_mod._setup_log(self.orca.storage_dir)
        count = len(logger.handlers)
        self.host_mod._setup_log(self.orca.storage_dir)
        self.assertEqual((count, len(logger.handlers)), (1, 1))

    def test_set_aside_failure_marks_unreadable(self):
        (Path(self.orca.storage_dir) / "quotes.json").write_text("{}")   # wrong type: set aside
        with mock.patch.object(self.host_mod.core, "_set_aside", side_effect=self.host_mod.core.CoreError("io")):
            state = self.cmd("get_state")["data"]
        self.assertEqual(state["unreadable"], ["quotes"])
        self.assertEqual(self.cmd("save_quotes", {"quotes": []})["error"], "unreadable")


class Paths(HostCase):
    def test_temp_root_windows_has_no_uid(self):
        with mock.patch.object(self.host_mod.os, "name", "nt"), mock.patch.dict(os.environ, {"TMP": "/T"}):
            self.assertEqual(self.host_mod.temp_read_root(), os.path.join("/T", "orcaslicer_model", "*"))

    def test_temp_base_from_environment_only(self):
        clear = {n: "" for n in ("TMPDIR", "TMP", "TEMP", "TEMPDIR", "USERPROFILE")}
        cases = [("posix", {"TMPDIR": "/a", "TMP": "/b"}, "/a"), ("posix", {"TEMP": "/c"}, "/c"), ("posix", {"TEMPDIR": "/d"}, "/d"),
                 ("posix", {}, "/tmp"), ("nt", {"TMP": "X:\\t", "TEMP": "Y:\\t"}, "X:\\t"), ("nt", {"TEMP": "Y:\\t"}, "Y:\\t"),
                 ("nt", {"USERPROFILE": "C:\\Users\\u"}, "C:\\Users\\u"), ("nt", {"TMPDIR": "/ignored"}, "C:\\Windows\\Temp")]
        for name, env, want in cases:
            with self.subTest(name=name, env=env), mock.patch.object(self.host_mod.os, "name", name), \
                    mock.patch.dict(os.environ, {**clear, **env}), \
                    mock.patch.object(self.host_mod.tempfile, "gettempdir", side_effect=AssertionError("probes the disk")):
                self.assertEqual(self.host_mod._temp_base(), want)

    def test_null_byte_path_is_outside_tree(self):
        self.assertFalse(self.host_mod._in_temp_tree(os.path.join(self.tmp, "a\x00.gcode")))

    def test_host_info_list_values_and_missing_printer(self):
        self.orca.state["printer"] = {"printer_model": ['"U1"'], "printer_vendor": []}
        info = self.cmd("get_state")["data"]["host"]
        self.assertEqual((info["printerModel"], info["printerVendor"]), ("U1", None))

    def test_preset_slots_with_none_preset_and_short_colours(self):
        self.orca.state["filaments"] = [None] + self.orca.state["filaments"]
        self.orca.state["colours"] = "#abcdef"
        rows = self.pkg.HOST.preset_slots()
        self.assertEqual(rows[0], {"preset": "", "costPerKg": None, "notes": "", "material": None, "color": "#ABCDEF"})
        self.assertIsNone(rows[2]["color"])


class Capture(HostCase):
    def test_two_exports_pairs_the_last(self):
        first = gcode_file(self.tmp, name="a.gcode")
        last = gcode_file(self.tmp, name="b.gcode")
        self.on_worker(LE.GCodeExportFinished, ctx(msg=first))
        self.on_worker(LE.GCodeExportFinished, ctx(msg=last))
        self.page.on_lifecycle_event(LE.SlicingJobComplete, ctx())
        self.assertEqual(self.pkg.HOST.path_index, {last: 0})

    def test_no_current_plate_index(self):
        path = gcode_file(self.tmp)
        for plate in (None, True, -1):
            with self.subTest(plate=plate):
                self.slice(plate, path)
                self.assertEqual(self.pkg.HOST.plates, {})

    def test_failed_export_and_error_code(self):
        path = gcode_file(self.tmp)
        self.on_worker(LE.GCodeExportFinished, ctx(msg=path + "\nDisk full"))
        self.page.on_lifecycle_event(LE.SlicingJobComplete, ctx())
        self.slice(0, path, code=Code.Error)
        self.assertEqual(self.pkg.HOST.plates, {})

    def test_crlf_windows_gcode(self):
        path = Path(self.tmp) / "w.gcode"
        path.write_bytes(b"; HEADER_BLOCK_START\r\n; HEADER_BLOCK_END\r\n" + b"G1\r\n" * 100 +
                         b"; filament used [g] = 2.5\r\n; estimated printing time (normal mode) = 1m 5s\r\n"
                         b"; filament_settings_id = \"Generic PLA @U1\"\r\n; filament_cost = 20\r\n")
        self.slice(0, str(path))
        p = self.pkg.HOST.plates[0]
        self.assertEqual((p["seconds"], p["slots"][0]["grams"], p["slots"][0]["costPerKg"]), (65, 2.5, 20.0))


class Import(HostCase):
    def b64(self, data):
        import base64
        return base64.b64encode(data).decode()

    def test_lying_zip_is_not_zip(self):
        import struct
        data = bytearray(sliced_3mf('<config><plate><metadata key="index" value="1"/></plate></config>'))
        end = data.rfind(b"PK\x05\x06")
        struct.pack_into("<I", data, end + 16, struct.unpack_from("<I", data, end + 16)[0] + 1000)
        res = self.cmd("import_sliced", {"name": "a.gcode.3mf", "b64": self.b64(bytes(data))})
        self.assertEqual(res["error"], "not_zip")

    def test_unicode_name_and_zero_id(self):
        xml = ('<config><plate><metadata key="index" value="1"/><filament id="0" used_g="3" type="PLA"/>'
               '</plate></config>')
        res = self.cmd("import_sliced", {"name": "Peça 日本.gcode.3mf", "b64": self.b64(sliced_3mf(xml))})
        plate = res["data"]["plates"][0]
        self.assertEqual((plate["fileName"], plate["slots"][0]["n"], plate["slots"][0]["preset"]),
                         ("Peça 日本.gcode.3mf", 0, ""))


if __name__ == "__main__":
    unittest.main()
