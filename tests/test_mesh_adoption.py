"""The plugin mesh (ui-foundation python/mesh.py): the Calculator joins it as print_calculator, and Spooler counts as
present only when the mesh says so (running, in another window, or installed and on), never from files it left
behind. The mesh never writes a file for the Calculator."""
import json
import logging
import os
import shutil
import subprocess
import sys
import textwrap
import time
import unittest
from unittest import mock
from pathlib import Path

from fakes import install_orca, install_spooler, load_plugin, require_built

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
    """OrcaSlicer 2.5 denies plugins .install_state.json, so whether a stopped Spooler is installed can't be known:
    Spooler is there when it runs (here, or fresh in another window), else absent, whatever files it left."""

    def legacy(self, pid, age, state="active"):
        root = self.datadir / "spooler"
        root.mkdir(exist_ok=True)
        (root / "presence.json").write_text(json.dumps({
            "schema": "orca-plugin-presence", "version": 1, "plugin": "spooler", "plugin_version": "0.38.0",
            "session": "abc", "pid": pid, "started": 1, "ts": time.time() - age, "state": state}))

    def running_spooler(self, mesh_version=None):
        spooler = self.h.mesh.Mesh("spooler", "Spooler", "0.40.0", str(self.datadir))
        spooler.join(caps={"stock": {"v": 1}})
        self.addCleanup(spooler.leave)
        if mesh_version is not None:
            reg = sys.modules["orca_plugin_mesh"]
            reg.entries = {**reg.entries, "spooler": {**reg.entries["spooler"], "mesh": mesh_version}}
        return spooler

    def test_files_left_behind_are_not_spooler(self):
        self.spooler_files()
        install_spooler(self.datadir)   # OrcaSlicer's record is there, but plugins may not read it
        state = self.state()
        self.assertIsNone(state["spooler"])
        self.assertEqual(state["spoolerState"], "absent")

    def test_running_on_the_mesh_is_present_with_its_settings(self):
        self.spooler_files()
        self.running_spooler()
        state = self.state()
        self.assertEqual(state["spooler"]["url"], "http://192.0.2.10:7912")
        self.assertEqual(state["spoolerState"], "running")

    def test_running_before_it_wrote_files(self):
        self.running_spooler()
        state = self.state()
        self.assertEqual(state["spooler"], {"url": None, "presetToFilament": {}, "presetToSpool": {}})

    def test_an_old_presence_file_from_an_earlier_run_is_not_spooler(self):
        self.spooler_files()
        self.legacy(pid=1, age=30 * 86400, state="stopped")
        self.assertEqual((self.state()["spooler"], self.state()["spoolerState"]), (None, "absent"))
        self.legacy(pid=1, age=30 * 86400)           # active but long gone
        self.assertIsNone(self.state()["spooler"])

    def test_a_fresh_older_spooler_in_another_window_is_spooler(self):
        self.legacy(pid=1, age=2)
        state = self.state()
        self.assertEqual(state["spoolerState"], "other_process")
        self.assertIsNotNone(state["spooler"])

    def test_a_spooler_on_another_mesh_version_is_not_spooler(self):
        self.running_spooler(mesh_version=2)
        state = self.state()
        self.assertIsNone(state["spooler"])
        self.assertEqual(state["spoolerState"], "newer")

    def test_stops_and_starts_show_at_once(self):
        spooler = self.running_spooler()
        self.assertIsNotNone(self.state()["spooler"])
        spooler.leave()
        self.assertIsNone(self.state()["spooler"])

    def test_running_with_no_data_folder_reads_no_relative_path(self):
        spooler = self.h.mesh.Mesh("spooler", "Spooler", "0.40.0", "")
        spooler.join()
        self.addCleanup(spooler.leave)
        with mock.patch.object(self.h.Host, "spooler_folders", lambda host, ask_storage=True: []), \
                mock.patch.object(self.h.core, "read_spooler_files", side_effect=AssertionError("read a file")):
            self.assertEqual(self.host.spooler_state()["spooler"], {"url": None, "presetToFilament": {}, "presetToSpool": {}})


class DeniedInstallState(unittest.TestCase):
    """OrcaSlicer 2.5 lists .install_state.json among the names a plugin may never open, reads included."""

    CHILD = textwrap.dedent(r"""
        import json, os, sys
        sys.path.insert(0, sys.argv[1])
        from fakes import install_orca, install_spooler, load_plugin
        from pathlib import Path
        orca = install_orca()
        datadir = Path(orca.storage_dir).parents[2]
        install_spooler(datadir)
        touched = []
        def hook(event, args):
            if event in ("open", "os.listdir", "os.scandir") and args and ".install_state.json" in str(args[0]):
                touched.append(str(args[0]))
                raise PermissionError("denied filename")
        sys.addaudithook(hook)
        pkg = load_plugin(sys.argv[2])
        pkg.PrintCalculator().register_capabilities()
        page = pkg.CalculatorPage()
        page.on_load()
        state = pkg.host.cmd_get_state(pkg.HOST, {}, 1)
        again = pkg.host.cmd_check_requirements(pkg.HOST, {}, 1)
        page.on_unload()
        print(json.dumps({"touched": touched, "state": state["spoolerState"], "again": again["spoolerState"]}))
    """)

    def test_install_state_is_never_opened(self):
        r = subprocess.run([sys.executable, "-c", self.CHILD, str(ROOT / "tests"), str(SRC)],
                           capture_output=True, text=True, timeout=60, env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"})
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        out = json.loads(r.stdout.strip().splitlines()[-1])
        self.assertEqual(out, {"touched": [], "state": "absent", "again": "absent"})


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
        time.sleep(0.1)   # the old beat, woken by the stop, must not take the only beat down with it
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
    def test_mesh_is_the_foundations(self):
        require_built(FOUNDATION_MESH, "ui/node_modules (pnpm -C ui install)")
        self.assertEqual((SRC / "orca_print_calculator" / "mesh.py").read_bytes(), FOUNDATION_MESH.read_bytes())


if __name__ == "__main__":
    unittest.main()
