"""Fake `orca` module for host tests. Every `orca.host` call must happen on the "UI thread"
(the test's main thread); a call from any other thread is recorded in `orca.violations` and raises."""

import enum
import importlib
import importlib.util
import os
import sys
import tempfile
import threading
import types
import unittest
from pathlib import Path


class LifecycleEvent(enum.Enum):
    NewProject = 1
    ProjectOpened = 2
    ProjectClosed = 3
    GCodeExportFinished = 4
    SlicingJobComplete = 5
    ObjectAdded = 6
    ObjectDeleted = 7
    ObjectTransformed = 8
    ObjectChanged = 9
    PlateDeleted = 10
    PresetSelected = 11
    PresetSaved = 12
    PlateSelected = 13
    PlateCreated = 14
    SliceStarted = 15


class LifecycleEvtCode(enum.Enum):
    Ok = 0
    Error = 1
    Warn = 2


def ctx(msg="", name="", index=-1, code=LifecycleEvtCode.Ok):
    return types.SimpleNamespace(msg=msg, name=name, previous_name="", index=index, code=code)


class Preset:
    def __init__(self, name, cfg):
        self.name, self.cfg = name, cfg

    def config_value(self, key):
        return self.cfg.get(key)


def install_orca(storage=None):
    """Register a fake `orca` in sys.modules and return it. `orca.state` drives what the host sees."""
    sys.modules.pop("orca_plugin_mesh", None)   # a fresh OrcaSlicer: no plugin on the mesh yet
    orca = types.ModuleType("orca")
    orca.violations = []
    orca.registered = []
    orca.permissions = []
    orca.state = {
        "plate": 0,
        "project": "/example/user/Projects/Desk organizer.3mf",
        "printer": {"printer_model": "Snapmaker U1", "printer_vendor": "Snapmaker"},
        "printer_name": "Snapmaker U1 (0.4 nozzle)",
        "filaments": [Preset("Generic PLA @U1", {"filament_cost": "24", "filament_notes": "", "filament_type": "PLA"}),
                      Preset("Generic PETG (#12)", {"filament_cost": "30", "filament_notes": "Spoolman filament 12",
                                                    "filament_type": "PETG"})],
        "colours": "#E8E8E8;#2E6FBF",
    }
    if storage is None:
        root = Path(tempfile.mkdtemp())
        storage = root / "OrcaSlicer" / "orca_plugins" / "plugin_data" / "orca_print_calculator"
        storage.mkdir(parents=True)
    orca.storage_dir = str(storage)
    plugins = next((p for p in Path(storage).parents if p.name == "orca_plugins"), None)
    if plugins is not None:   # OrcaSlicer makes <data>/system at startup, before any plugin loads
        (plugins.parent / "system").mkdir(parents=True, exist_ok=True)

    def ui(fn):
        def wrapper(*a, **k):
            if threading.current_thread() is not threading.main_thread():
                orca.violations.append(fn.__name__)
                raise RuntimeError("%s() must be called from the UI thread" % fn.__name__)
            return fn(*a, **k)
        wrapper.__name__ = fn.__name__
        return wrapper

    class Base:
        def __init__(self):
            self.posted = []
            self.posted_cv = threading.Condition()

        def post_message(self, data):  # callable from any thread, like the real host
            with self.posted_cv:
                self.posted.append(data)
                self.posted_cv.notify_all()

        def wait_for(self, pred, timeout=5):
            """Block until `pred(posted)` is true (event-driven, no sleep polling); returns its value."""
            with self.posted_cv:
                return self.posted_cv.wait_for(lambda: pred(self.posted), timeout)

    @ui
    def storage_fn():
        return orca.storage_dir

    @ui
    def preset_bundle():
        st = orca.state
        return types.SimpleNamespace(
            current_printer_preset=lambda: Preset(st["printer_name"], st["printer"]),
            current_filament_presets=lambda: list(st["filaments"]),
            full_config_value=lambda k: st["colours"] if k == "filament_colour" else st["printer"].get(k))

    @ui
    def model():
        return types.SimpleNamespace(current_plate_index=lambda: orca.state["plate"])

    @ui
    def plater():
        return types.SimpleNamespace(project_path=lambda: orca.state["project"])

    orca.pages = types.SimpleNamespace(PagesPluginCapabilityBase=Base)
    orca.PluginType = types.SimpleNamespace(Pages="Pages")
    orca.LifecycleEvent = LifecycleEvent
    orca.LifecycleEvtCode = LifecycleEvtCode
    orca.base = object
    orca.plugin = lambda cls: cls
    orca.register_capability = orca.registered.append
    orca.request_permissions = lambda **kw: orca.permissions.append(kw)
    orca.host = types.SimpleNamespace(plugin=types.SimpleNamespace(storage=storage_fn), preset_bundle=preset_bundle,
                                      model=model, plater=plater)
    sys.modules["orca"] = orca
    return orca


def install_spooler(datadir, enabled=True, version="0.39.17"):
    """OrcaSlicer's record of an installed Spooler (.install_state.json beside the installed plugin)."""
    folder = Path(datadir) / "orca_plugins" / "spooler_pkg"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / ".install_state.json").write_text(
        '{"plugin_name": "Spooler", "installed_version": "%s", "enabled": %s}' % (version, "true" if enabled else "false"))
    return folder


def run_spooler(datadir, version="0.40.0"):
    """A Spooler running in this OrcaSlicer: its entry on the plugin mesh (the shared registry install_orca resets).
    The mesh module is the foundation's, loaded from the source tree; the entry is plain data, so any copy reads it."""
    src = Path(__file__).resolve().parents[1] / "src" / "orca_print_calculator" / "mesh.py"
    spec = importlib.util.spec_from_file_location("_fake_spooler_mesh", src)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    m = mod.Mesh("spooler", "Spooler", version, str(datadir))
    m.join(caps={"stock": {"v": 1}})
    return m


def require_built(path, what):
    """Tests that need a build output (scripts/build.py): skipped on a fresh checkout, a failure in CI (which builds
    first), so a missing file can't pass there unnoticed. The tests never build: that needs pnpm, Node and the network,
    and rewrites the tree."""
    if Path(path).is_file():
        return
    if os.environ.get("CI"):
        raise AssertionError("%s missing: CI runs python3 scripts/build.py before the tests" % what)
    raise unittest.SkipTest("%s missing: run python3 scripts/build.py first" % what)


def load_plugin(path):
    """Import package `orca_print_calculator` fresh from `path` (src dir or extracted wheel). Call after install_orca().
    `_assets.py` is generated by scripts/build.py (gitignored); on a clean checkout a stub stands in for it."""
    old = sys.modules.get("orca_print_calculator")
    if old is not None and getattr(getattr(old, "HOST", None), "mesh", None) is not None:
        old.HOST.leave_mesh()   # stop the previous load's mesh beat thread and drop its registry entry
    for name in [n for n in sys.modules if n == "orca_print_calculator" or n.startswith("orca_print_calculator.")]:
        del sys.modules[name]
    if not (Path(path) / "orca_print_calculator" / "_assets.py").is_file():
        stub = types.ModuleType("orca_print_calculator._assets")
        stub.ICON_PNG = "iVBORw0KGgo="
        sys.modules[stub.__name__] = stub
    sys.path[:] = [p for p in sys.path if p != str(path)]
    sys.path.insert(0, str(path))
    importlib.invalidate_caches()
    # The host also looks for Spooler above the package's own folder; a checkout has no OrcaSlicer system/ folder
    # above it (tests/test_data_dir_guard.py), so only the fake Orca's storage path finds one.
    return importlib.import_module("orca_print_calculator")
