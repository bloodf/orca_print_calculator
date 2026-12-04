"""OrcaSlicer's audit hook refuses file writes until the plugin's permissions are granted. tempfile.gettempdir()'s
first call in a process writes a probe file in each candidate folder; under that hook it finds none and raises
FileNotFoundError ("No usable temporary directory found"), and OrcaSlicer shows "Failed to activate".
Import, register and on_load must write nothing before request_permissions."""
import os
import subprocess
import sys
import textwrap
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

CHILD = textwrap.dedent(r"""
    import os, sys, tempfile
    sys.path.insert(0, sys.argv[1])
    from fakes import install_orca, load_plugin
    orca = install_orca()           # makes its own temp folder: before the hook, like OrcaSlicer's own setup
    tempfile.tempdir = None          # a fresh process: gettempdir() has not probed yet
    granted = []
    WRITE = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_APPEND | os.O_TRUNC

    def hook(event, args):
        if granted:
            return
        if event == "open" and args and args[0] is not None:
            mode, flags = args[1], args[2]
            if (isinstance(mode, str) and any(c in mode for c in "wax+")) or (isinstance(flags, int) and flags & WRITE):
                raise PermissionError("audit: write before permissions: %r" % (args[0],))
        if event in ("os.mkdir", "os.rename", "os.remove"):
            raise PermissionError("audit: %s before permissions" % event)
    real = orca.request_permissions
    orca.request_permissions = lambda **kw: (granted.append(1), real(**kw))
    sys.addaudithook(hook)
    pkg = load_plugin(sys.argv[2])
    pkg.PrintCalculator().register_capabilities()
    assert granted, "request_permissions was not called"
    page = pkg.CalculatorPage()
    page.on_load()
    print("ok", pkg.PERMISSIONS["fs_read"])
""")


class NoWriteBeforePermissions(unittest.TestCase):
    def test_import_and_register_write_nothing_before_permissions(self):
        env = {k: v for k, v in os.environ.items() if k not in ("TMPDIR", "TMP", "TEMP", "TEMPDIR")}
        env["PYTHONDONTWRITEBYTECODE"] = "1"  # a stale .pyc rewrite is not what this test is about
        r = subprocess.run([sys.executable, "-c", CHILD, str(ROOT / "tests"), str(ROOT / "src")],
                           capture_output=True, text=True, env=env, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        self.assertTrue(r.stdout.startswith("ok"), r.stdout)


if __name__ == "__main__":
    unittest.main()
