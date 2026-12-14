"""Host side: page RPC, slice capture, lifecycle and stale logic. Everything that calls `orca` lives here.

Threads (docs/spike.md): `on_message` and every lifecycle event except `SliceStarted` and `GCodeExportFinished`
arrive on the UI thread. Those two arrive on the slicing worker, where only `core.split_export_msg` and the stash
lock are used: no `orca` call, no file I/O. Spoolman requests run on a plugin thread.
Payload field names follow ui/src/state/types.ts; unknown values are None, never 0.
"""

import base64
import binascii
import json
import logging
import logging.handlers
import os
import re
import tempfile
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import orca

from . import core, mesh  # mesh: ui-foundation's plugin mesh (python/mesh.py), copied by scripts/build.py

log = logging.getLogger("orca_print_calculator")
MESH_ID = "print_calculator"
MESH_NAME = "Print Calculator"
# Spooler counts as present when the mesh sees it running: here (or stopped answering lately), or fresh in another
# window. OrcaSlicer 2.5 denies plugins its .install_state.json, so a Spooler that is not running reads "absent" whether
# it is turned off or not installed; files it left behind are never Spooler.
SPOOLER_PRESENT = ("running", "stale", "other_process")
STORE_KEYS = {core.SETTINGS_FILE: "settings", core.QUOTES_FILE: "quotes"}  # file -> the name the page uses
log.propagate = False

LOG_FILE = "plugin.log"
LOG_CAP = 512 * 1024
# A new name, not orca_print_calculator.png: OrcaSlicer drops the extension and tries .svg first, so the
# orca_print_calculator.svg older versions wrote would win.
ICON_FILE = "orca_print_calculator-icon.png"
IMPORT_CAP = 100 * 1024 * 1024  # ui/src/components/plates/importFlow.ts MAX_BYTES
B64_CAP = (IMPORT_CAP + 2) // 3 * 4
IMPORT_CODES = {"bad_zip": "not_zip"}  # core code -> code importFlow.ts maps

# PlateCreated: Orca has no plate move/reorder event; a new plate may shift indexes, so flag everything.
STALE_EVENTS = ("ObjectAdded", "ObjectDeleted", "ObjectTransformed", "ObjectChanged", "PresetSelected", "PresetSaved",
                "PlateCreated")
CLEAR_EVENTS = ("NewProject", "ProjectOpened", "ProjectClosed")
HOST_EVENTS = ("PresetSelected", "ProjectOpened", "NewProject", "ProjectClosed")
STASH_CAP = 8          # exports waiting for a SlicingJobComplete; a user "Export G-code" may never get one
STASH_MAX_AGE = 120    # seconds; an older export is not this job's
EVENTS = STALE_EVENTS + CLEAR_EVENTS + ("GCodeExportFinished", "SlicingJobComplete", "PlateDeleted", "SliceStarted", "PlateSelected")
_MISSING = object()
_ASYNC = object()  # handler answers later from its own thread

opener = None  # None = core.open_url (same-origin redirects only); replaced in tests
clock = time.monotonic  # replaced in tests


class BadArgs(Exception):
    pass


def _temp_base():
    """The system temp folder from the environment alone. Not tempfile.gettempdir(): its first call in a process writes
    a probe file in each candidate folder, OrcaSlicer's audit hook refuses writes before the permissions are granted,
    and activation then failed with "No usable temporary directory found". Windows order is GetTempPath()'s."""
    if os.name == "nt":
        names, fallback = ("TMP", "TEMP", "USERPROFILE"), "C:\\Windows\\Temp"
    else:
        names, fallback = ("TMPDIR", "TMP", "TEMP", "TEMPDIR"), "/tmp"
    return next((os.environ[n] for n in names if os.environ.get(n)), fallback)


def temp_read_root():
    """Orca's temp model tree (spike §1). macOS verified from source and on disk; Linux and Windows UNVERIFIED:
    wx GetTempDir() reads the same variables, but its fallbacks may differ."""
    base = _temp_base()
    if os.name != "nt":
        base = os.path.join(base, "orcaslicer_%d" % os.getuid())  # Windows: per_user_temp_id() is ""
    return os.path.join(base, "orcaslicer_model", "*")


def permissions():
    return {"threading": True, "fs_read": [temp_read_root()]}


TEMP_MODEL_DIR = os.path.dirname(temp_read_root())  # replaced in tests


# PartPlate::get_tmp_gcode_path (OrcaSlicer 2.5.3): ".<pid>.<counter>.gcode" in the project's temp folder. A user's
# "Export G-code" never has this name, so one outside the read tree means the computed temp root is wrong here.
ORCA_TEMP_GCODE = re.compile(r"\.\d+\.\d+\.gcode")


def _in_temp_tree(path):
    """Only Orca's own temp G-code is read: a user export elsewhere is outside the fs grant and would prompt."""
    try:
        root = os.path.realpath(TEMP_MODEL_DIR)
        return os.path.commonpath([root, os.path.realpath(path)]) == root
    except (OSError, ValueError):  # ValueError: different drives on Windows
        return False


# ------------------------------------------------------------------ small helpers

def _try(fn):
    try:
        return fn()
    except Exception as exc:
        log.info("host call failed: %s: %s", type(exc).__name__, exc)
        return None


def _text(value):
    if isinstance(value, (list, tuple)):
        value = value[0] if value else None
    if not isinstance(value, str):
        return None
    return value.strip().strip('"').strip() or None


def _at(items, i):
    return items[i] if items and 0 <= i < len(items) else None


def _price(value):
    """Cost per kg: positive number or None. Orca's default `filament_cost` 0 means "not set"."""
    try:
        value = float(value)
    except (TypeError, ValueError):
        return None
    return value if value > 0 and value != float("inf") else None


def _hex(value):
    # #RRGGBB, or #RRGGBBAA from a translucent preset: the page shows #RRGGBB (alpha dropped)
    return value[:7].upper() if isinstance(value, str) and re.fullmatch(r"#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?", value) else None


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _code(ctx):
    code = getattr(ctx, "code", None)
    return getattr(code, "name", None) or str(code)


def _plate_index(value):
    return isinstance(value, int) and not isinstance(value, bool) and value >= 0


def event_name(event):
    events = getattr(orca, "LifecycleEvent", None)
    for name in EVENTS:
        if event == getattr(events, name, _MISSING):
            return name
    return None


def slots_from(fields, slots, presets=(), at_start=()):
    """Only a matching preset may fill a gap. Configless G-code needs an unchanged slice-start snapshot."""
    rows = []
    for n, grams, color in slots:
        i = n - 1
        p = _at(presets, i) or {}
        name = _at(fields.get("filament_presets"), i)
        notes = _at(fields.get("filament_notes"), i)
        if not name and all(fields.get(k) is None for k in ("filament_presets", "filament_type", "filament_cost",
                                                             "filament_notes", "filament_colour")):
            start = _at(at_start, i)
            p = start if start and start == p else {}
        elif not name or name != p.get("preset"):
            p = {}
        rows.append({
            "n": n,
            "preset": name or p.get("preset") or "",
            "grams": grams,
            "color": color or _hex(_at(fields.get("filament_colour"), i)) or p.get("color"),
            "costPerKg": _price(_at(fields.get("filament_cost"), i)) or p.get("costPerKg"),
            "notes": notes if notes is not None else p.get("notes") or "",
            "material": _at(fields.get("filament_type"), i) or p.get("material"),
        })
    return rows


def plate(index, seconds, slots, source, file_name=None, consumption=None):
    """`consumption`: "known" (a slot reported a weight), "zero" (the file states 0 g) or "missing" (no usable weight
    data: the UI must not price it as free filament). Left unset it follows `slots`."""
    return {"index": index, "name": None, "seconds": seconds, "stale": False, "thumb": None,
            "slicedAt": _now() if source == "slice" else None, "source": source, "fileName": file_name,
            "slots": slots, "consumption": consumption or ("known" if slots else "missing")}


def spoolman_data(raw):
    """core.spoolman_fetch rows -> SpoolmanData (camelCase, match.ts)."""
    return {
        "currency": raw["currency"],
        "filaments": [{"id": f["id"], "name": f["name"] or "", "vendor": f["vendor"], "material": f["material"],
                       "price": f["price"], "weight": f["weight"],
                       "colorHex": "#" + f["color_hex"].upper() if f["color_hex"] else None,
                       "orcaPreset": f.get("orca_preset")} for f in raw["filaments"]],
        "spools": [{"id": s["id"], "filamentId": s["filament_id"], "price": s["price"],
                    "initialWeight": s["initial_weight"], "remainingWeight": s["remaining_weight"],
                    "archived": s["archived"], "lastUsed": s["last_used"], "orcaPreset": s.get("orca_preset")}
                   for s in raw["spools"]],
    }


def _app_language():
    """OrcaSlicer's UI language: app_info()["language"] (OrcaSlicer 2.5.x, PluginHostApp.cpp; UI thread only), else
    app_language() where a host has it (removed before 2.5.0). None when neither answers. ORG-001"""
    info = _try(lambda: orca.host.app_info())
    lang = _text(info.get("language")) if isinstance(info, dict) else None
    if lang:
        return lang
    return _text(_try(lambda: orca.host.app_language())) if hasattr(orca.host, "app_language") else None


def _orca_data_dir(path):
    """OrcaSlicer's data folder above `path`: the parent of the nearest orca_plugins folder, only when it holds the
    system/ preset folder OrcaSlicer makes at startup before any plugin loads. A source checkout that merely sits in a
    folder named orca_plugins has none, so it is never taken for one. None when not found."""
    plugins = next((p for p in Path(path).parents if p.name == "orca_plugins"), None)
    return plugins.parent if plugins is not None and (plugins.parent / "system").is_dir() else None


def _setup_log(folder):
    if log.handlers:
        return
    try:
        handler = logging.handlers.RotatingFileHandler(os.path.join(folder, LOG_FILE), maxBytes=LOG_CAP,
                                                       backupCount=1, encoding="utf-8")
    except OSError:
        return
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s [%(threadName)s] %(message)s"))
    log.addHandler(handler)
    log.setLevel(logging.INFO)


# ------------------------------------------------------------------ host state

class Host:
    def __init__(self, version):
        self.version = version
        self.page = None
        self.storage_dir = None
        self.lock = threading.Lock()
        self.stash = []          # [(path, failed, time, plate, presets)] from GCodeExportFinished, guarded by lock
        self.presets = self.job_presets = ()  # UI snapshots, replaced whole so the worker never calls Orca
        self.selected = None     # the plate selected in Orca as last seen on the UI thread; guarded by lock
        self.job_plate = None    # self.selected when the running slice started (SliceStarted); guarded by lock
        self.denied = set()      # Spoolman bases a worker was denied: next fetch probes on the UI thread first
        self.inflight = {}       # Spoolman base -> [(request id, page_gen)] waiting on the one running fetch; guarded by lock
        self.page_gen = 0        # bumped when a page loads, unloads or (re)starts: an answer for an older one is dropped
        self.plates = {}         # plate index -> HostPlate; UI thread only
        self.path_index = {}     # temp G-code path -> plate index (Orca keeps one path per plate); UI thread only
        self.quote_undo = {}  # id -> (deletion token, revision digest) for this page's successful deletes
        self.quote_versions = {}  # last observed revisions for older pages without a base
        self.unreadable = set()  # store files that could neither be read nor set aside: never overwritten
        self.unloaded = set()    # store files not read because storage was unavailable: never overwritten until read
        self.storage_warned = False
        self.mesh = None         # joined while the tab is loaded (join_mesh, leave_mesh)
        self.mesh_reader = None  # reads the mesh before the tab joins
        self.notes = {"restored": [], "reset": []}  # store files restored from .bak or reset; told once
        self.busy = set()        # store files another window held at the last load: unloaded, asked again
        self.no_lock = set()     # store files on a folder that cannot lock: never written

    # -- UI thread
    def storage(self):
        """The plugin's storage folder, or "" while OrcaSlicer can't give one yet (an Orca Cloud install started
        offline: "Cloud plugin storage is unavailable before networking is initialized"). Never raises; asked
        again on every use until it answers, and the plugin runs on built-in defaults meanwhile."""
        if self.storage_dir is None:
            try:
                folder = orca.host.plugin.storage()
            except Exception as exc:
                if not self.storage_warned:   # once: it is asked again on every use
                    self.storage_warned = True
                    log.warning("storage not available yet: %s", exc)
                return ""
            if not folder:
                return ""
            self.storage_dir = folder
            _setup_log(folder)
        return self.storage_dir

    def storage_or_raise(self):
        folder = self.storage()
        if not folder:
            raise core.CoreError("io", "plugin storage not available yet")
        return folder

    def new_page(self):
        """A page loaded, unloaded or started over: its request ids start again, so answers still running are not its."""
        with self.lock:
            self.page_gen += 1
            self.quote_undo.clear()
            self.quote_versions.clear()

    def post(self, msg):
        page = self.page
        if page is None:
            return
        try:
            page.post_message(msg)
        except Exception:
            log.exception("post_message failed")

    def event(self, name, data):
        self.post({"type": "event", "name": name, "data": data})

    def icon_path(self, png_b64):
        if not self.storage():   # the copy shipped in the package (OrcaSlicer may ask for the icon only at load)
            shipped = os.path.join(os.path.dirname(os.path.abspath(__file__)), ICON_FILE)
            return shipped if os.path.isfile(shipped) else ""
        path = os.path.join(self.storage(), ICON_FILE)
        try:
            png = base64.b64decode(png_b64)
            if not os.path.isfile(path) or Path(path).read_bytes() != png:
                core._atomic_write(path, png)
        except (OSError, ValueError, core.CoreError) as exc:
            log.warning("icon not written: %s", exc)
            return ""
        return path

    def host_info(self):
        bundle = _try(orca.host.preset_bundle)
        printer = _try(bundle.current_printer_preset) if bundle else None
        cfg = (lambda k: _text(_try(lambda: printer.config_value(k)))) if printer else (lambda k: None)
        model = cfg("printer_model") or (_text(_try(lambda: bundle.full_config_value("printer_model"))) if bundle else None)
        path = _text(_try(lambda: orca.host.plater().project_path()))
        name = re.sub(r"\.3mf$", "", os.path.basename(path), flags=re.I) if path else None
        preset = _text(_try(lambda: printer.name)) if printer else None  # slot spool picks are kept per printer preset
        return {"projectName": name or None, "printerModel": model, "printerVendor": cfg("printer_vendor"), "printerPreset": preset,
                "pluginVersion": self.version, "appLanguage": _app_language()}

    def preset_slots(self):
        bundle = _try(orca.host.preset_bundle)
        presets = (_try(bundle.current_filament_presets) if bundle else None) or []
        colours = _text(_try(lambda: bundle.full_config_value("filament_colour"))) if bundle else None
        colours = colours.split(";") if colours else []
        rows = []
        for i, p in enumerate(presets):
            cfg = (lambda k, p=p: _text(_try(lambda: p.config_value(k)))) if p is not None else (lambda k: None)
            rows.append({"preset": getattr(p, "name", None) or "", "costPerKg": _price(cfg("filament_cost")),
                         "notes": cfg("filament_notes") or "", "material": cfg("filament_type"),
                         "color": _hex(_at(colours, i))})
        return rows

    def plate_list(self):
        return [self.plates[i] for i in sorted(self.plates)]

    def push_plates(self, **extra):
        self.event("plates", {"plates": self.plate_list(), **extra})

    def spooler_folders(self, ask_storage=True):
        """Where Spooler keeps its files: <data folder>/spooler, the data folder being the one above orca_plugins.
        Found from the storage folder (orca_plugins/plugin_data/[_subscribed/<user>/]<key>) and from this package's
        own folder (orca_plugins/[_subscribed/<user>/<uuid>/__whl_extracted__/]...), known before storage is."""
        out = []
        for start in (self.storage() if ask_storage else "", os.path.dirname(os.path.abspath(__file__))):
            datadir = _orca_data_dir(start) if start else None
            if datadir and datadir / "spooler" not in out:
                out.append(datadir / "spooler")
        return out

    def data_root(self, ask_storage=True):
        """OrcaSlicer's data folder (the one above orca_plugins), or "" when neither storage nor this package tells.
        ask_storage False: from this package's folder only (on_load never asks for storage, see CalculatorPage)."""
        folders = self.spooler_folders(ask_storage)
        return str(folders[0].parent) if folders else ""

    def mesh_view(self):
        """The Calculator's mesh handle (joined while the tab is loaded), else a reader that never joins."""
        if self.mesh is None and self.mesh_reader is None:
            self.mesh_reader = mesh.Mesh(MESH_ID, MESH_NAME, self.version, log=log.info)
        view = self.mesh or self.mesh_reader
        root = self.data_root()
        view.root = root
        return view

    def spooler_companion(self):
        """Spooler's state on the mesh: running, stale, other_process, newer, incompatible, update or absent."""
        return self.mesh_view().companions(ids=["spooler"])[0]["state"]

    def spooler(self, state):
        if state not in SPOOLER_PRESENT:
            return None
        infos = [core.read_spooler_files(folder.parent) for folder in self.spooler_folders()]
        info = next((i for i in infos if i["detected"]), None) or (infos[0] if infos else None)
        if info is None:   # no data folder known: nothing to read (never a path relative to OrcaSlicer's own folder)
            return {"url": None, "presetToFilament": {}, "presetToSpool": {}}
        out = {"url": info["spoolman_url"], "presetToFilament": info["preset_to_filament"],
               "presetToSpool": info["preset_to_spool"]}
        if info.get("read_error"):   # refused (OrcaSlicer's audit hook, or the system): the page says so, not "Connected"
            log.warning("Spooler's files not read: %s", info["read_error"])
            out["readError"] = info["read_error"]
        return out

    def spooler_state(self):
        """`spooler` (None unless the mesh sees it running), `spoolerState` (its mesh state) and `spoolerLooked`, the
        folders searched for its files."""
        state = self.spooler_companion()
        return {"spooler": self.spooler(state), "spoolerState": state,
                "spoolerLooked": [str(f) for f in self.spooler_folders()]}

    def join_mesh(self):
        """On the tab's load: publish the Calculator on the mesh, with a beat thread. ready() is never called, so the
        mesh writes no file for the Calculator (it needs no legacy presence: no older plugin reads one)."""
        if self.mesh is None:
            self.mesh = mesh.Mesh(MESH_ID, MESH_NAME, self.version, self.data_root(False), log=log.info)
        if not self.mesh._joined:
            self.mesh.join(page={"kind": "tab"})
            beat = self.mesh._beat
            if beat is not None and beat.is_alive():   # unloaded and loaded again: the old beat, woken by the stop, is exiting
                beat.join(1.0)   # clearing the stop does not hold it (Event.wait already returned True); its beat is in-memory
            if beat is not None and beat.is_alive():   # stuck in a beat: it waits again on the cleared stop and keeps going
                self.mesh._stop.clear()
            else:
                self.mesh.start()

    def leave_mesh(self):
        if self.mesh is not None:
            self.mesh.leave()

    def load(self, name, kind):
        """Parsed file or None. Wrong JSON type is set aside like a corrupt file. A file that can be neither
        read nor set aside degrades to None (the rest of the state still loads) and is locked against saves."""
        if not self.storage():   # built-in defaults until storage is available; the file is not saved over meanwhile
            self.unloaded.add(name)
            return None
        path = os.path.join(self.storage(), name)
        for marks in (self.unreadable, self.unloaded, self.busy, self.no_lock):   # each load says afresh what is wrong
            marks.discard(name)
        try:
            with core.store_lock(path, core.LOAD_WAIT):   # not while another window saves (Windows refuses os.replace on an open file)
                data, note = core.load_store(path, kind)
        except core.CoreError as exc:
            if exc.code == "timeout":   # another window holds it: busy, not unreadable; read again on the next ask
                log.info("%s busy in another window: loading it later", name)
                self.unloaded.add(name)
                self.busy.add(name)
                return None
            if exc.code == "no_lock":
                self.no_lock.add(name)
            log.warning("%s unreadable (%s): loading without it, saves refused", name, exc.code)
            self.unreadable.add(name)
            return None
        if note:
            log.warning("%s was damaged: set aside, %s", name, "restored from .bak" if note == "restored" else "no .bak to restore")
            self.notes[note].append(STORE_KEYS[name])
        if name == core.QUOTES_FILE:
            self.quote_versions = core.quote_versions(data)
        return data

    def save(self, name, obj, base=None, *, legacy=False):
        """Re-read under the store lock and merge with what other windows saved since this page last read the file
        (`base`, sent by the page: only it knows which reply it took in), keep the file being replaced as `.bak`,
        write. Returns the document as saved."""
        if name in self.unreadable or name in self.unloaded:   # unloaded: the page holds defaults, not the file
            raise core.CoreError("unreadable", name)
        path = os.path.join(self.storage_or_raise(), name)
        kind = list if name == core.QUOTES_FILE else dict
        with core.store_lock(path):   # serializes this process's saves too: each holds its own descriptor
            disk, note = core.load_store(path, kind)
            if note:
                log.warning("%s was damaged when saving: set aside, %s", name, note)
                self.notes[note].append(STORE_KEYS[name])
            if kind is list:
                # Always take locks in this order. Settings saves never acquire the quote lock.
                settings_path = os.path.join(os.path.dirname(path), core.SETTINGS_FILE)
                with core.store_lock(settings_path):
                    settings, note = core.load_store(settings_path, dict)
                    if note:
                        self.notes[note].append(STORE_KEYS[core.SETTINGS_FILE])
                    merged, pending = core.prepare_quotes(path, base, obj, disk, settings, self.quote_undo,
                                                          self.quote_versions if legacy else None)
            else:
                merged = core.merge_settings(base, obj, disk)
            if disk is not None:
                core.save_json(path + core.BAK_SUFFIX, disk)
            core.save_json(path, merged)
            if kind is list:
                self.quote_undo = pending  # only grant or consume Undo after successful publication
                if legacy:
                    self.quote_versions = core.quote_versions(merged)
        return merged

    def state(self):
        settings, quotes = self.load(core.SETTINGS_FILE, dict), self.load(core.QUOTES_FILE, list)
        unreadable = [key for key, name in (("settings", core.SETTINGS_FILE), ("quotes", core.QUOTES_FILE))
                      if name in self.unreadable or name in self.unloaded]  # null + listed here = "can't read", not "first run"
        notes, self.notes = self.notes, {"restored": [], "reset": []}
        unloaded = [key for key, name in (("settings", core.SETTINGS_FILE), ("quotes", core.QUOTES_FILE))
                    if name in self.unloaded]  # no storage folder yet: the page reads them again before saving
        return {"host": self.host_info(), "plates": self.plate_list(), "settings": settings, "quotes": quotes,
                **self.spooler_state(), "unreadable": unreadable, "unloaded": unloaded, **notes,
                "busy": [STORE_KEYS[n] for n in (core.SETTINGS_FILE, core.QUOTES_FILE) if n in self.busy],
                "noLock": [STORE_KEYS[n] for n in (core.SETTINGS_FILE, core.QUOTES_FILE) if n in self.no_lock],
                # where export_file writes (core.write_export); None until OrcaSlicer gives a storage folder
                "exportsDir": os.path.join(self.storage(), core.EXPORT_DIR) if self.storage() else None}

    def on_message(self, page, data):
        self.page = page
        self.storage()   # first use: opens the log file once OrcaSlicer has a storage folder; never raises
        if isinstance(data, str):
            try:
                data = json.loads(data)
            except (ValueError, RecursionError):  # RecursionError: nesting bomb
                return
        if not isinstance(data, dict):
            return
        if data.get("type") == "ready":  # a page (re)started: it only binds the page, which loads through get_state
            self.new_page()
        if data.get("type") != "cmd":
            return
        rid, cmd, args = data.get("id"), data.get("cmd"), data.get("args")
        handler = COMMANDS.get(cmd) if isinstance(cmd, str) else None
        try:
            if handler is None:
                raise core.CoreError("unknown_command")
            if not isinstance(args, dict):
                raise BadArgs()
            result = handler(self, args, rid)
            if result is not _ASYNC:
                self.post({"type": "res", "id": rid, "ok": True, "data": result})
        except BadArgs:
            self.reply_error(rid, "bad_args")
        except core.CoreError as exc:
            log.info("cmd %s failed: %s", cmd, exc.code)
            self.reply_error(rid, exc.code)
        except Exception:
            log.exception("cmd %s raised", cmd)
            self.reply_error(rid, "host_error")

    def reply_error(self, rid, code):
        self.post({"type": "res", "id": rid, "ok": False, "error": code})

    def on_event(self, page, event, ctx):
        name = event_name(event)
        if name == "GCodeExportFinished":
            self.stash_export(ctx)  # slicing worker: nothing else
            return
        if name == "SliceStarted":
            with self.lock:  # slicing worker: the job slices the plate selected now
                self.job_plate = self.selected
                self.job_presets = self.presets
            return
        if name is None:
            return
        self.track_plate(getattr(ctx, "index", None) if name == "PlateSelected" else None)
        _try(self.storage)  # log file; a failure here must not block capture
        if name == "SlicingJobComplete":
            self.capture(ctx)
        elif name == "PlateDeleted":
            self.plate_deleted(getattr(ctx, "index", -1))
        elif name in CLEAR_EVENTS:
            self.clear()
        elif name in STALE_EVENTS:
            if name == "PlateCreated":
                self.path_index = {}  # a plate inserted before others may renumber them: re-learn from scratch
            self.mark_stale()
        if name in HOST_EVENTS:
            self.event("host", {"kind": name, "host": self.host_info()})

    # -- slicing worker
    def stash_export(self, ctx):
        """Slicing worker: no orca call, no logging (the log file is written on the UI thread only)."""
        path, error = core.split_export_msg(getattr(ctx, "msg", ""))
        failed = bool(error) or _code(ctx) != "Ok" or not path
        with self.lock:
            plate = self.job_plate if self.job_plate is not None else self.selected
            self.job_plate = None
            self.stash = (self.stash + [(path, failed, clock(), plate, self.job_presets)])[-STASH_CAP:]
            self.job_presets = ()

    # -- UI thread: capture and plate bookkeeping
    def track_plate(self, index=None):
        """Remember the selected plate for the slicing worker, which may not ask Orca: PlateSelected's index, else Orca's."""
        if not _plate_index(index):
            index = _try(lambda: orca.host.model().current_plate_index())
        presets = _try(self.preset_slots) or ()
        with self.lock:
            self.selected = index if _plate_index(index) else None
            self.presets = presets

    def pick_export(self, ctx):
        """(temp G-code path, plate, slice-start presets), or None (logged)."""
        with self.lock:
            stash, self.stash = self.stash, []
        code, now = _code(ctx), clock()
        fresh = [e for e in stash if now - e[2] <= STASH_MAX_AGE]
        if len(fresh) < len(stash):
            log.info("%d stale export(s) dropped", len(stash) - len(fresh))
        if code != "Ok":   # code only: the message can hold a user export's path (home and customer folders)
            log.info("slicing job %s: %d export(s) dropped", code, len(fresh))
            return None
        if not fresh:
            log.info("slicing job complete with no export stashed")
            return None
        if len(fresh) > 1:
            log.warning("slicing job complete with %d exports stashed; pairing the last", len(fresh))
        path, failed, _, job_plate, presets = fresh[-1]
        if failed:
            log.warning("G-code export failed; plate not updated")
            return None
        if not _in_temp_tree(path):
            if ORCA_TEMP_GCODE.fullmatch(os.path.basename(path)):
                # Orca's own slice, written where this plugin was not granted to read: say so on the page.
                log.warning("slice written outside the temp folder this plugin may read (%s); not read", TEMP_MODEL_DIR)
                self.read_failed(self.path_index.get(path, job_plate), "outside_temp")
            else:
                log.info("export outside Orca's temp tree (user export?); not read")
            return None
        return path, job_plate, presets

    def plate_for(self, path, job_plate):
        """Known path -> its plate (Orca keeps one path per plate); else the plate selected when the job started.
        Never the plate selected now: the user may have switched plates while the job ran."""
        known = self.path_index.get(path)
        index = known if known is not None else job_plate
        if index is not None:
            self.path_index = {**{p: i for p, i in self.path_index.items() if i != index}, path: index}
        return index

    def capture(self, ctx):
        picked = self.pick_export(ctx)
        if picked is None:
            return
        path, job_plate, presets = picked
        index = self.plate_for(path, job_plate)
        if index is None:
            log.warning("the sliced plate is unknown; plate not updated")
            return
        try:
            head, tail = core.read_gcode_parts(path)
        except core.CoreError as exc:
            # The page says so and flags the plate's old numbers as out of date, instead of keeping them silently.
            log.warning("G-code read failed: %s", exc.code)
            self.read_failed(index, exc.code)
            return
        parsed = core.parse_gcode(head, tail)
        slots = slots_from(parsed, [(s["n"], s["grams"], None) for s in parsed["slots"]], self.presets, presets)
        self.plates = {**self.plates, index: plate(index, parsed["seconds"], slots, "slice", consumption=parsed["consumption"])}
        log.info("plate %d captured: seconds=%s slots=%d", index, parsed["seconds"], len(slots))
        self.push_plates()

    def read_failed(self, index, code):
        """The page says the new slice wasn't read and flags the plate's old numbers as out of date, instead of keeping
        them silently. `index` None: the plate is unknown."""
        if index in self.plates:
            self.plates = {**self.plates, index: {**self.plates[index], "stale": True}}
        self.push_plates(readError={"plate": index, "code": code})

    def mark_stale(self):
        if all(p["stale"] for p in self.plates.values()):
            return
        self.plates = {i: {**p, "stale": True} for i, p in self.plates.items()}
        self.push_plates()

    def plate_deleted(self, index):
        if not isinstance(index, int) or index < 0:
            self.mark_stale()  # which plate is unknown: keep the data, flag all of it
            return
        shift = lambda i: i - 1 if i > index else i  # noqa: E731
        self.plates = {shift(i): {**p, "index": shift(i)} for i, p in self.plates.items() if i != index}
        self.path_index = {p: shift(i) for p, i in self.path_index.items() if i != index}
        self.push_plates(deleted=index)  # lets the page shift its per-plate controls the same way

    def clear(self):
        with self.lock:
            self.stash = []
            self.job_plate = None
            self.job_presets = ()
        had = bool(self.plates)
        self.plates = {}
        self.path_index = {}
        if had:
            self.push_plates()


# ------------------------------------------------------------------ commands

def _arg(args, key, kind):
    value = args.get(key)
    if not isinstance(value, kind) or isinstance(value, bool):
        raise BadArgs()
    return value


def cmd_get_state(host, args, rid):
    return host.state()


def cmd_check_requirements(host, args, rid):
    """Settings › Requirements › Check again: re-read Spooler's files."""
    return host.spooler_state()


def _base(args, kind):
    """The document as the page last took it from the host; None (older page, or never read) keeps the file's rows."""
    value = args.get("base")
    return value if isinstance(value, kind) else None


def cmd_save_settings(host, args, rid):
    """Answers the settings as saved, merged with what other windows changed meanwhile."""
    return {"settings": host.save(core.SETTINGS_FILE, _arg(args, "settings", dict), _base(args, dict))}


def cmd_save_quotes(host, args, rid):
    """Answers the list as saved: with other windows' quotes and, for a quote whose number was taken, its new one."""
    return {"quotes": host.save(core.QUOTES_FILE, _arg(args, "quotes", list), _base(args, list), legacy="base" not in args)}


def cmd_spoolman_fetch(host, args, rid):
    """One fetch per base on a worker; later requests for the same base join it. After a worker was
    denied, a single bounded /api/v1/info probe runs here on the UI thread so Orca can show its prompt."""
    url = _arg(args, "url", str)
    try:
        base = core.normalize_base_url(url)
    except ValueError as exc:
        raise core.CoreError("bad_url", str(exc)) from exc
    with host.lock:
        probe = base in host.denied
    if probe:
        core.spoolman_probe(base, opener=opener)  # raises: the reply carries the code, base stays on the probe path
        with host.lock:
            host.denied.discard(base)
    with host.lock:
        waiter = (rid, host.page_gen)
        if base in host.inflight:
            host.inflight[base].append(waiter)
            return _ASYNC
        host.inflight[base] = [waiter]

    def finish(reply):
        with host.lock:
            waiting, gen = host.inflight.pop(base, []), host.page_gen
        for wid, wgen in waiting:
            if wgen == gen:  # a reloaded page reuses ids: an answer for the page before it would resolve the wrong request
                host.post({"type": "res", "id": wid, **reply})

    def run():
        reply = {"ok": False, "error": "host_error"}
        try:
            raw = core.spoolman_fetch(base, opener=opener)
            if raw["skipped"]:
                log.info("spoolman_fetch: %d malformed row(s) skipped", raw["skipped"])
            reply = {"ok": True, "data": spoolman_data(raw)}
        except core.CoreError as exc:
            log.info("spoolman_fetch failed: %s", exc.code)  # code only: the detail can name the host
            if exc.code == "denied":
                with host.lock:
                    host.denied.add(base)
            reply = {"ok": False, "error": exc.code}
        except Exception as exc:
            log.error("spoolman_fetch raised %s", type(exc).__name__)
        finally:
            finish(reply)  # every exit path frees the base and answers every waiting id

    try:
        threading.Thread(target=run, name="opc-spoolman", daemon=True).start()
    except Exception as exc:  # threading denied or exhausted: nobody may stay joined to a dead fetch
        log.error("spoolman_fetch: thread not started (%s)", type(exc).__name__)
        finish({"ok": False, "error": "host_error"})
    return _ASYNC


def cmd_import_sliced(host, args, rid):
    name, b64 = _arg(args, "name", str), _arg(args, "b64", str)
    if len(b64) > B64_CAP:
        raise core.CoreError("too_big")
    try:
        data = base64.b64decode(b64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise core.CoreError("bad_b64") from exc
    try:
        infos, fields = core.read_sliced_3mf(data)
    except core.CoreError as exc:
        raise core.CoreError(IMPORT_CODES.get(exc.code, exc.code), exc.detail) from exc
    if not infos:
        raise core.CoreError("no_slice_info")
    plates = []
    for info in infos:
        # Drop only a stated zero without positive length. A missing/bad mass remains unknown.
        used = [((f["id"] if f["id"] is not None else pos), f["used_g"] if (f["used_g"] or 0) > 0 else None, f["color"],
                 f["type"]) for pos, f in enumerate(info["filaments"], start=1)
                if f["used_g"] != 0 or (f["used_m"] or 0) > 0]
        slots = slots_from(fields, [(n, g, c) for n, g, c, _ in used])
        for row, (_, _, _, kind) in zip(slots, used):
            row["material"] = kind or row["material"]
        stated = [f["used_g"] for f in info["filaments"]]
        plates.append(plate(info["index"], info["prediction"], slots, "file", name,
                            core.consumption_state(slots, None, stated)))
    log.info("imported %d plate(s)", len(plates))
    return {"plates": plates}


def cmd_export_file(host, args, rid):
    name, text = _arg(args, "name", str), _arg(args, "text", str)
    try:
        return {"path": core.write_export(host.storage_or_raise(), name, text)}
    except ValueError as exc:
        raise core.CoreError("bad_name", str(exc)) from exc


COMMANDS = {
    "get_state": cmd_get_state,
    "check_requirements": cmd_check_requirements,
    "save_settings": cmd_save_settings,
    "save_quotes": cmd_save_quotes,
    "spoolman_fetch": cmd_spoolman_fetch,
    "import_sliced": cmd_import_sliced,
    "export_file": cmd_export_file,
}
