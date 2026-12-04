"""The plugin mesh (ui-foundation python/mesh.py): the Calculator joins it as print_calculator, and Spooler counts as
present only when the mesh says so (running, in another window, or installed and on), never from files it left
behind. The mesh never writes a file for the Calculator."""
import json
import logging
import shutil
import sys
import unittest
from pathlib import Path

from fakes import install_orca, install_spooler, load_plugin

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src"
FOUNDATION_MESH = ROOT / "ui" / "node_modules" / "@orca-plugins" / "ui-foundation" / "python" / "mesh.py"


class Case(unittest.TestCase):
    def setUp(self):
        sys.modules.pop("orca_plugin_mesh", None)   # the shared registry: one per test
        self.orca = install_orca()
        self.pkg = load_plugin(SRC)
        self.h = self.pkg.host
        self.datadir = Path(self.orca.storage_dir).parents[2]
        self.host = self.h.Host("1.2.3")

    def tearDown(self):
        for m in (getattr(self.pkg.HOST, "mesh", None), getattr(self.host, "mesh", None)):
            if m is not None:
                m.leave()
        sys.modules.pop("orca_plugin_mesh", None)
        logger = logging.getLogger("orca_print_calculator")
        for hd in list(logger.handlers):
            hd.close()
            logger.removeHandler(hd)
        shutil.rmtree(self.datadir, ignore_errors=True)

    def spooler_files(self):
        root = self.datadir / "spooler"
        root.mkdir(exist_ok=True)
        (root / "spooler_settings.json").write_text(json.dumps({"spoolman_url": "http://192.0.2.10:7912"}))
        (root / "presence.json").write_text(json.dumps({"schema": "orca-plugin-presence", "plugin": "spooler"}))

    def state(self):
        return self.h.cmd_get_state(self.host, {}, 1)


class SpoolerPresence(Case):
    def test_files_left_by_an_uninstalled_spooler_are_not_spooler(self):
        self.spooler_files()
        state = self.state()
        self.assertIsNone(state["spooler"])
        self.assertEqual(state["spoolerState"], "missing")

    def test_installed_and_on_is_present_with_its_settings(self):
        self.spooler_files()
        install_spooler(self.datadir)
        state = self.state()
        self.assertEqual(state["spooler"]["url"], "http://192.0.2.10:7912")
        self.assertEqual(state["spoolerState"], "not_loaded")

    def test_installed_but_turned_off_is_not_present(self):
        self.spooler_files()
        install_spooler(self.datadir, enabled=False)
        state = self.state()
        self.assertIsNone(state["spooler"])
        self.assertEqual(state["spoolerState"], "off")

    def test_running_on_the_mesh_is_present_even_before_it_wrote_files(self):
        spooler = self.h.mesh.Mesh("spooler", "Spooler", "0.40.0", str(self.datadir))
        spooler.join(caps={"stock": {"v": 1}})
        self.addCleanup(spooler.leave)
        state = self.state()
        self.assertEqual(state["spooler"], {"url": None, "presetToFilament": {}, "presetToSpool": {}})
        self.assertEqual(state["spoolerState"], "running")

    def legacy(self, pid, age, state="active"):
        root = self.datadir / "spooler"
        root.mkdir(exist_ok=True)
        import time
        (root / "presence.json").write_text(json.dumps({
            "schema": "orca-plugin-presence", "version": 1, "plugin": "spooler", "plugin_version": "0.38.0",
            "session": "abc", "pid": pid, "started": 1, "ts": time.time() - age, "state": state}))

    def test_an_old_presence_file_from_an_earlier_run_is_not_spooler(self):
        self.spooler_files()
        self.legacy(pid=1, age=30 * 86400, state="stopped")
        state = self.state()
        self.assertIsNone(state["spooler"])
        self.assertEqual(state["spoolerState"], "missing")
        self.legacy(pid=1, age=30 * 86400)           # active but long gone
        self.assertIsNone(self.state()["spooler"])

    def test_a_fresh_older_spooler_in_another_window_is_spooler(self):
        self.legacy(pid=1, age=2)
        state = self.state()
        self.assertEqual(state["spoolerState"], "other_process")
        self.assertIsNotNone(state["spooler"])

    def test_install_and_uninstall_show_at_once(self):
        self.spooler_files()
        self.assertIsNone(self.state()["spooler"])
        folder = install_spooler(self.datadir)
        self.assertIsNotNone(self.state()["spooler"])       # no 60 s wait
        shutil.rmtree(folder)
        self.assertIsNone(self.state()["spooler"])

    def test_running_with_no_data_folder_reads_no_relative_path(self):
        spooler = self.h.mesh.Mesh("spooler", "Spooler", "0.40.0", "")
        spooler.join()
        self.addCleanup(spooler.leave)
        from unittest import mock
        with mock.patch.object(self.h.Host, "spooler_folders", lambda host, ask_storage=True: []), \
                mock.patch.object(self.h.core, "read_spooler_files", side_effect=AssertionError("read a file")):
            self.assertEqual(self.host.spooler_state()["spooler"], {"url": None, "presetToFilament": {}, "presetToSpool": {}})

    def test_a_spooler_on_another_mesh_version_is_not_spooler(self):
        spooler = self.h.mesh.Mesh("spooler", "Spooler", "9.0.0", str(self.datadir))
        spooler.join()
        self.addCleanup(spooler.leave)
        reg = sys.modules["orca_plugin_mesh"]
        reg.entries = {**reg.entries, "spooler": {**reg.entries["spooler"], "mesh": 2}}
        state = self.state()
        self.assertIsNone(state["spooler"])
        self.assertEqual(state["spoolerState"], "newer")

    def test_check_again_sees_a_spooler_installed_since(self):
        self.spooler_files()
        self.assertIsNone(self.state()["spooler"])
        install_spooler(self.datadir)
        self.assertIsNotNone(self.h.cmd_check_requirements(self.host, {}, 1)["spooler"])


class Joining(Case):
    def test_joins_as_print_calculator_on_load_and_leaves_on_unload(self):
        self.pkg.PrintCalculator().register_capabilities()
        page = self.pkg.CalculatorPage()
        page.on_load()
        spooler = self.h.mesh.Mesh("spooler", "Spooler", "0.40.0", str(self.datadir))
        peer = spooler.peer("print_calculator", legacy=False)
        self.assertEqual((peer.state, peer.name, peer.version), ("running", "Print Calculator", self.pkg.VERSION))
        page.on_unload()
        self.assertIsNone(spooler.peer("print_calculator", legacy=False))
        page.on_load()   # the tab opened again
        self.assertEqual(spooler.peer("print_calculator", legacy=False).state, "running")
        page.on_unload()
        page.on_load()   # unloaded and loaded again at once: still one beat thread
        import threading
        self.assertEqual(sum(1 for t in threading.enumerate() if t.name == "print_calculator-mesh" and t.is_alive()), 1)

    def test_the_mesh_writes_no_file(self):
        before = {p for p in self.datadir.rglob("*")}
        self.pkg.PrintCalculator().register_capabilities()
        page = self.pkg.CalculatorPage()
        page.on_load()
        self.pkg.HOST.mesh.beat()
        page.on_unload()
        made = {p for p in self.datadir.rglob("*")} - before
        self.assertEqual({p for p in made if "plugin_data" not in p.parts}, set())


class Vendored(unittest.TestCase):
    @unittest.skipUnless(FOUNDATION_MESH.is_file(), "ui/node_modules not installed")
    def test_mesh_is_the_foundations(self):
        self.assertEqual((SRC / "orca_print_calculator" / "mesh.py").read_bytes(), FOUNDATION_MESH.read_bytes())


if __name__ == "__main__":
    unittest.main()
