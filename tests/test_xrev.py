"""Outside review findings (2026-12): first-run storage folder that does not exist yet; imported 3MF filament rows
with 0 g beside a positive length, or no use at all."""
import base64
import io
import logging
import shutil
import tempfile
import unittest
import zipfile
from pathlib import Path

from fakes import LifecycleEvent as LE, ctx, install_orca, load_plugin

SRC = Path(__file__).resolve().parents[1] / "src"


def sliced(filaments):
    info = ('<config><plate><metadata key="index" value="1"/><metadata key="prediction" value="600"/>%s</plate></config>'
            % filaments)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("Metadata/slice_info.config", info)
        z.writestr("3D/3dmodel.model", "<model/>")
    return base64.b64encode(buf.getvalue()).decode()


class Case(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root, True)

    def tearDown(self):
        logger = logging.getLogger("orca_print_calculator")
        for h in list(logger.handlers):
            h.close()
            logger.removeHandler(h)


class FirstRunFolder(Case):
    def test_storage_folder_not_created_yet_loads_and_saves(self):
        folder = self.root / "OrcaSlicer" / "orca_plugins" / "plugin_data" / "orca_print_calculator"
        install_orca(storage=folder)  # the folder itself does not exist
        h = load_plugin(SRC).host
        host = h.Host("t")
        state = h.cmd_get_state(host, {}, 1)
        self.assertEqual(state["unreadable"], [])
        h.cmd_save_settings(host, {"settings": {"currency": "USD"}, "base": {}}, 1)
        self.assertTrue((folder / "settings.json").is_file())


class ImportedFilaments(Case):
    def setUp(self):
        super().setUp()
        install_orca()
        self.h = load_plugin(SRC).host

    def plate(self, filaments):
        return self.h.cmd_import_sliced(self.h.Host("t"), {"name": "a.gcode.3mf", "b64": sliced(filaments)}, 1)["plates"][0]

    def test_zero_grams_beside_a_length_is_unknown_not_free(self):
        p = self.plate('<filament id="1" type="PLA" color="#FF0000" used_m="12.5" used_g="0"/>')
        self.assertEqual([(s["n"], s["grams"]) for s in p["slots"]], [(1, None)])

    def test_unused_rows_are_dropped(self):
        p = self.plate('<filament id="1" used_m="0" used_g="0"/><filament id="2" used_m="3" used_g="9"/>')
        self.assertEqual([(s["n"], s["grams"]) for s in p["slots"]], [(2, 9.0)])
        self.assertEqual(p["consumption"], "known")

    def test_only_unused_rows_is_zero_consumption(self):
        p = self.plate('<filament id="1" used_m="0" used_g="0"/>')
        self.assertEqual((p["slots"], p["consumption"]), ([], "zero"))

    def test_8_digit_rgba_colour_is_kept_as_rgb(self):
        p = self.plate('<filament id="1" type="PLA" color="#FF0000FF" used_m="3" used_g="9"/>')
        self.assertEqual(p["slots"][0]["color"], "#FF0000")


class RgbaColours(unittest.TestCase):
    """Round 2: live slices and Spoolman filaments keep an 8-digit RGBA colour as RGB too."""
    def test_live_slice_and_spoolman_colours(self):
        install_orca()
        pkg = load_plugin(SRC)
        self.assertEqual(pkg.host._hex("#ffffff80"), "#FFFFFF")
        self.assertEqual(pkg.host._hex("#00FF00"), "#00FF00")
        self.assertIsNone(pkg.host._hex("#FFFFF"))
        self.assertEqual(pkg.core._filament_row({"id": 1, "color_hex": "FF000080"})["color_hex"], "FF0000")
        self.assertIsNone(pkg.core._filament_row({"id": 2, "color_hex": "FF00008"})["color_hex"])
        if pkg.HOST.mesh is not None:
            pkg.HOST.mesh.leave()


class UnloadedPage(Case):
    def test_an_event_after_unload_does_not_bind_the_page_again(self):
        install_orca()
        pkg = load_plugin(SRC)
        page = pkg.CalculatorPage()
        page.on_load()
        page.on_unload()
        page.on_lifecycle_event(LE.ObjectAdded, ctx())
        page.on_lifecycle_event(LE.SliceStarted, ctx())
        self.assertIsNone(pkg.HOST.page)
        if pkg.HOST.mesh is not None:
            pkg.HOST.mesh.leave()


if __name__ == "__main__":
    unittest.main()
