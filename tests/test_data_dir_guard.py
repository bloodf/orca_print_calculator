"""OrcaSlicer's data folder is the parent of the nearest orca_plugins folder only when it holds system/ (made at Orca's
startup, before any plugin loads). A source checkout inside a folder that happens to be named orca_plugins is never
taken for one, so the plugin neither reads nor writes beside it."""
import logging
import shutil
import tempfile
import unittest
from pathlib import Path

from fakes import install_orca, load_plugin

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src"
KEY = "orca_print_calculator"


def snapshot(folder):
    """Names + mtimes directly in `folder`, plus everything under `folder/<plugin>` (the old leak's target)."""
    if folder is None or not folder.is_dir():
        return {}
    out = {p.name: p.stat().st_mtime_ns for p in folder.iterdir()}
    sub = folder / KEY
    if sub.is_dir():
        out.update({str(p): p.stat().st_mtime_ns for p in sub.rglob("*")})
    return out


class DataDirRule(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        orca = install_orca()
        self.addCleanup(shutil.rmtree, Path(orca.storage_dir).parents[3], True)
        self.h = load_plugin(SRC).host

    def tearDown(self):
        logger = logging.getLogger(KEY)
        for hd in list(logger.handlers):
            hd.close()
            logger.removeHandler(hd)

    def layouts(self, data):
        plugins = data / "orca_plugins"
        return [plugins / KEY / "host.py",                                                    # local install
                plugins / "_subscribed" / "u" / "k" / "__whl_extracted__" / KEY / "host.py",  # Orca Cloud wheel
                plugins / "plugin_data" / KEY,                                                # storage
                plugins / "plugin_data" / "_subscribed" / "u" / KEY]                          # cloud storage

    def test_real_install_paths_resolve_to_the_data_dir(self):
        data = self.tmp / "OrcaSlicer"
        (data / "system").mkdir(parents=True)
        for path in self.layouts(data):
            self.assertEqual(self.h._orca_data_dir(str(path)), data, path)

    def test_checkout_without_system_is_not_found(self):
        data = self.tmp / "OrcaSlicer"
        (data / "orca_plugins").mkdir(parents=True)
        for path in self.layouts(data):
            self.assertIsNone(self.h._orca_data_dir(str(path)), path)

    def test_this_checkout_is_not_a_data_dir(self):
        self.assertIsNone(self.h._orca_data_dir(str(SRC / KEY / "host.py")))
        self.assertIsNone(self.h._orca_data_dir(str(ROOT / "orca_plugins" / "plugin_data" / KEY)))


class NothingBesideTheCheckout(unittest.TestCase):
    def flow(self, src, parent):
        """Load the package from `src`, run get_state, unload: nothing changes in `parent` (the checkout root's)."""
        before = snapshot(parent)
        orca = install_orca()
        self.addCleanup(shutil.rmtree, Path(orca.storage_dir).parents[3], True)
        pkg = load_plugin(src)
        pkg.PrintCalculator().register_capabilities()
        page = pkg.CalculatorPage()
        page.on_load()
        try:
            page.on_message({"type": "cmd", "id": 1, "cmd": "get_state", "args": {}})
            self.assertEqual(page.posted[-1]["data"]["spoolerLooked"],
                             [str(Path(orca.storage_dir).parents[2] / "spooler")])   # the fake Orca's only
        finally:
            page.on_unload()
            logger = logging.getLogger(KEY)
            for hd in list(logger.handlers):
                hd.close()
                logger.removeHandler(hd)
        self.assertEqual(snapshot(parent), before)

    def test_this_checkout(self):
        plugins = next((p for p in ROOT.parents if p.name == "orca_plugins"), None)
        self.flow(SRC, plugins.parent if plugins is not None else None)

    def test_a_checkout_inside_a_folder_named_orca_plugins(self):   # runs everywhere, CI included
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, True)
        src = tmp / "orca_plugins" / "checkout" / "src"
        shutil.copytree(SRC, src, ignore=shutil.ignore_patterns("__pycache__"))
        (tmp / KEY).mkdir()   # a stray folder from before the fix: compared before/after, not asserted absent
        self.flow(src, tmp)

if __name__ == "__main__":
    unittest.main()
