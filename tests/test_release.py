"""Release metadata: the version, the changelog section Orca Cloud receives, and the publish workflow's contract.
Run: python3 -m unittest discover tests"""
import os
import re
import sys
import tomllib
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import release_notes  # noqa: E402

PROJECT = tomllib.loads((ROOT / "pyproject.toml").read_text("utf-8"))["project"]
PUBLISH = (ROOT / ".github" / "workflows" / "publish-orcacloud.yml").read_text("utf-8")
CHANGELOG = (ROOT / "CHANGELOG.md").read_text("utf-8")


class ReleaseNotes(unittest.TestCase):
    def test_version_is_numeric_and_has_a_dated_section(self):
        version = PROJECT["version"]
        self.assertRegex(version, r"^\d+\.\d+\.\d+$")
        self.assertRegex(CHANGELOG, r"(?m)^## \[%s\] - \d{4}-\d{2}-\d{2}$" % re.escape(version))
        self.assertTrue(release_notes.section(CHANGELOG, version))

    def test_missing_or_empty_section_is_refused(self):
        self.assertIsNone(release_notes.section(CHANGELOG, "99.0.0"))
        self.assertEqual(release_notes.section("## [Unreleased]\n\n## [1.0.0] - 2026-01-01\n- x\n", "Unreleased"), "")

    def test_section_stops_at_the_next_version(self):
        text = "## [2.0.0] - 2026-02-01\n- new\n### Fixed\n- a\n\n## [1.0.0] - 2026-01-01\n- old\n"
        self.assertEqual(release_notes.section(text, "2.0.0"), "- new\n### Fixed\n- a")

    def test_orca_cloud_copy_fits_the_changelog_field(self):
        full = release_notes.section(CHANGELOG, PROJECT["version"])
        footer = "\n\n... Full notes: https://github.com/bloodf/orca_print_calculator/releases/tag/v%s" % PROJECT["version"]
        short = release_notes.fit(full, 3900, footer)
        self.assertLessEqual(len(short), 4000)
        self.assertLessEqual(len(short.encode("utf-8")), 3900)
        if short != full:
            self.assertTrue(short.endswith(footer))
            self.assertTrue(full.startswith(short[:-len(footer)]))
        self.assertEqual(release_notes.fit(full, 0, footer), full)


class SourceSizes(unittest.TestCase):
    """Orca Cloud's review reads each Python source and refuses one over 150 kB (Spooler's i18n.py hit it). The page
    (app.html, one file of ~1.4 MB) is not under that rule: 0.14.2 shipped it and passed review. CALC-002"""

    def test_every_module_is_under_the_review_limit(self):
        import build
        for path in sorted((ROOT / "src" / "orca_print_calculator").glob("*.py")):
            with self.subTest(path.name):
                self.assertLess(path.stat().st_size, build.PY_FILE_CAP, path.name)

    def test_build_refuses_an_oversized_module(self):
        import build
        build.check_sizes({"orca_print_calculator/core.py": b"x" * (build.PY_FILE_CAP - 1),
                           "orca_print_calculator/app.html": b"x" * (build.PY_FILE_CAP * 9)})
        with self.assertRaises(SystemExit) as caught:
            build.check_sizes({"orca_print_calculator/host.py": b"x" * build.PY_FILE_CAP})
        self.assertIn("host.py", str(caught.exception))


# ui-foundation 6's twelve notices: what the single file bundles (Vue, Reka UI and its dependencies Floating UI,
# TanStack Virtual, VueUse, aria-hidden and Ohash; Tailwind CSS, tailwind-merge, clsx, Lucide, Manrope)
NOTICES = ("AriaHidden.txt", "Clsx.txt", "FloatingUI.txt", "Lucide.txt", "Manrope.txt", "Ohash.txt", "RekaUI.txt",
           "TailwindCSS.txt", "TailwindMerge.txt", "TanStackVirtual.txt", "Vue.txt", "VueUse.txt")


class FoundationLicenses(unittest.TestCase):
    def test_build_refuses_each_missing_or_empty_license(self):
        import build
        import tempfile
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as tmp, patch.object(build, "UI", Path(tmp)):
            foundation = build.UI / "node_modules" / "@orca-plugins" / "ui-foundation"
            (foundation / "licenses").mkdir(parents=True)
            sources = [foundation / "LICENSE", *(foundation / "licenses" / name for name in NOTICES)]
            for source in sources:
                source.write_bytes(b"notice")
            build.dist_info(PROJECT, {})
            for source in sources:
                for content in (None, b"", b"  \n"):
                    with self.subTest(source.name, content=content):
                        if content is None:
                            source.unlink()
                        else:
                            source.write_bytes(content)
                        with self.assertRaisesRegex(SystemExit, re.escape(str(source))):
                            build.dist_info(PROJECT, {})
                source.write_bytes(b"notice")


class WheelPackaging(unittest.TestCase):
    """The wheel scripts/build.py made (CI builds before the tests; the tests never build). CALC-010"""
    WHEEL = ROOT / "dist" / "orca_print_calculator_any.whl"

    @classmethod
    def setUpClass(cls):
        import zipfile
        from fakes import require_built
        require_built(cls.WHEEL, "dist/orca_print_calculator_any.whl")
        cls.zip = zipfile.ZipFile(cls.WHEEL)
        cls.addClassCleanup(cls.zip.close)

    def test_every_module_is_under_the_review_limit(self):  # CALC-002: the gate build.py applies, on the shipped bytes
        import build
        for name in self.zip.namelist():
            if name.endswith(".py"):
                self.assertLess(self.zip.getinfo(name).file_size, build.PY_FILE_CAP, name)

    def test_licenses_travel_with_the_wheel(self):
        di = "orca_print_calculator-%s.dist-info/licenses/" % PROJECT["version"]
        foundation = ROOT / "ui" / "node_modules" / "@orca-plugins" / "ui-foundation"
        self.assertCountEqual((p.name for p in (foundation / "licenses").glob("*.txt")), NOTICES)
        sources = {"LICENSE": ROOT / "LICENSE", "Orca-UI-Foundation.txt": foundation / "LICENSE"}
        sources.update({name: foundation / "licenses" / name for name in NOTICES})
        names = self.zip.namelist()
        self.assertCountEqual((n[len(di):] for n in names if n.startswith(di)), sources.keys())
        for name, source in sources.items():
            with self.subTest(name):
                data = self.zip.read(di + name)
                self.assertTrue(data.strip())
                self.assertEqual(data, source.read_bytes())
        for name in ("PrimeVue.txt", "PrimeUIX.txt"):  # PrimeVue is no longer in the page
            self.assertNotIn(di + name, names)

    def test_icon_is_shipped_for_an_offline_start(self):
        """OrcaSlicer may ask for the tab icon only at load, before an Orca Cloud install started offline has a
        storage folder: the installed package answers with its own copy."""
        import tempfile
        from fakes import install_orca, load_plugin
        folder = tempfile.mkdtemp()
        self.zip.extractall(folder)
        orca = install_orca()

        def offline():
            raise RuntimeError("Cloud plugin storage is unavailable before networking is initialized")
        orca.host.plugin.storage = offline
        icon = load_plugin(folder).CalculatorPage().get_icon()
        self.assertTrue(icon.startswith(os.path.realpath(folder)) or icon.startswith(folder), icon)
        self.assertTrue(icon.endswith("orca_print_calculator-icon.png"), icon)
        self.assertEqual(Path(icon).read_bytes(), (ROOT / "brand" / "plugin-icon.png").read_bytes())

    def test_page_ships_as_a_plain_file_the_installed_plugin_serves(self):
        import tempfile
        from fakes import install_orca, load_plugin
        folder = tempfile.mkdtemp()
        self.zip.extractall(folder)
        install_orca()
        built = (ROOT / "ui" / "dist" / "index.html").read_text("utf-8")
        self.assertEqual(self.zip.read("orca_print_calculator/app.html").decode("utf-8"), built)
        self.assertEqual(load_plugin(folder).CalculatorPage().get_ui(), built)
        self.assertNotIn("APP_HTML", self.zip.read("orca_print_calculator/_assets.py").decode("utf-8"))

    def test_page_is_offline(self):
        page = self.zip.read("orca_print_calculator/app.html").decode("utf-8")
        # A real @import is followed by a quote or url(; a library may only name "@import\s+" in a regex.
        self.assertIsNone(re.search(r"<script[^>]+src=|<link[^>]+href=.?https?:|@import\s*(?:url\(|['\"])|url\(https?:|\bnew Function\b|\beval\(", page))


class PublishWorkflow(unittest.TestCase):
    def test_runs_on_published_release_only(self):
        self.assertRegex(PUBLISH, r"(?m)^on:\n  release:\n    types: \[published\]\n")
        self.assertNotRegex(PUBLISH, r"(?m)^  workflow_dispatch")
        self.assertNotRegex(PUBLISH, r"(?m)^  push:")

    def test_tag_version_and_audience(self):
        self.assertIn("github.event.release.tag_name", PUBLISH)
        self.assertIn('"$TAG" != "v$version"', PUBLISH)
        self.assertIn("--release-tag", PUBLISH)
        self.assertIn("audience=orcacloud", PUBLISH)
        self.assertIn("api/v1/plugin-publish/releases", PUBLISH)
        self.assertIn("add-mask", PUBLISH)

    def test_same_gates_as_ci(self):
        ci = (ROOT / ".github" / "workflows" / "ci.yml").read_text("utf-8")
        for step in ("pnpm -C ui install --frozen-lockfile", "pnpm -C ui lint",
                     "pnpm -C ui typecheck", "pnpm -C ui test:coverage", "scripts/gen_contract.py --check",
                     "python -m unittest discover tests", "-le 1410000"):
            self.assertIn(step, ci, step)
            self.assertIn(step, PUBLISH, step)

    def test_pinned_actions_match_ci(self):
        ci = (ROOT / ".github" / "workflows" / "ci.yml").read_text("utf-8")
        uses = lambda text: set(re.findall(r"uses: (\S+@[0-9a-f]{40})", text))
        self.assertTrue(uses(PUBLISH))
        # actions/attest only belongs in the release: it attests the wheel the release ships.
        self.assertEqual({u for u in uses(PUBLISH) if not u.startswith("actions/attest@")}, uses(ci))
        self.assertEqual(len(re.findall(r"uses: \S+", PUBLISH)), len(re.findall(r"uses: \S+@[0-9a-f]{40}", PUBLISH)))

    def test_permissions_allow_attesting(self):
        for permission in ("id-token: write", "attestations: write", "artifact-metadata: write"):
            self.assertRegex(PUBLISH, rf"(?m)^  {permission}", permission)

    def test_wheel_is_attested_after_the_build_and_before_the_release_upload(self):
        # A downloaded wheel is checked with: gh attestation verify orca_print_calculator_any.whl -R bloodf/orca_print_calculator
        attest = PUBLISH.index("uses: actions/attest@")
        self.assertIn("subject-path: dist/orca_print_calculator_any.whl\n", PUBLISH[attest:])
        self.assertLess(PUBLISH.index('run: python3 scripts/build.py --release-tag "$TAG"'), attest)
        self.assertLess(PUBLISH.index("sha256sum -c SHA256SUMS"), attest)
        self.assertLess(attest, PUBLISH.index('gh release upload "$TAG"'))

    def test_python_is_the_one_orcaslicer_bundles(self):
        # OrcaSlicer runs plugins on the Python it bundles (3.12, deps/python3/python3.cmake), so CI tests that one.
        ci = (ROOT / ".github" / "workflows" / "ci.yml").read_text("utf-8")
        for text in (ci, PUBLISH):
            self.assertEqual(re.findall(r'python-version: "([^"]+)"', text), ["3.12"])


if __name__ == "__main__":
    unittest.main()
