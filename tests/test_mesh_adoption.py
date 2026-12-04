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
