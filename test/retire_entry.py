"""Local archive checks on synthetic directories only."""
from pathlib import Path
from tempfile import TemporaryDirectory
import runpy
import unittest
import uuid

tool = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts" / "retire-entry.py"))
preview, apply = tool["preview"], tool["apply"]


class ArchiveEntry(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.entry = Path(tmp.name).resolve() / "Example · Operation"
        self.entry.mkdir()
        self.guide = self.entry / "AGENTS.md"
        uid = str(uuid.uuid4())
        self.guide.write_text(f"- Initiative ID `{uid}`\n")
        self.args = (self.entry, uid, "2026", str(uuid.uuid4()))

    def test_round_trip(self):
        original = self.guide.read_bytes()
        archive, digest, token = preview(*self.args)
        apply(*self.args, False, token)
        self.assertEqual(self.entry.resolve(), self.entry)
        self.assertNotEqual(self.entry, archive)
        self.assertEqual(list(self.entry.iterdir()), [self.guide])
        self.assertIn("read-only", self.guide.read_text())
        self.assertEqual((archive / "AGENTS.original.md").read_bytes(), original)
        self.assertRaises(ValueError, preview, *self.args)
        _, restored, token = preview(*self.args, True)
        self.assertEqual(restored, digest)
        apply(*self.args, True, token)
        self.assertFalse(self.entry.is_symlink())
        self.assertEqual(self.guide.read_bytes(), original)

    def test_restore_refuses_edit_or_new_content(self):
        archive, _, token = preview(*self.args)
        apply(*self.args, False, token)
        _, _, token = preview(*self.args, True)
        self.guide.write_text("New work")
        self.assertRaises(ValueError, apply, *self.args, True, token)
        self.assertEqual(self.guide.read_text(), "New work")
        self.assertTrue((archive / "AGENTS.original.md").exists())

    def test_hold_changes_and_mixed_material(self):
        archive, _, token = preview(*self.args)
        self.guide.write_text(self.guide.read_text() + "Edit\n")
        self.assertRaises(ValueError, apply, *self.args, False, token)
        for name in [".git", "notes", ".hidden"]:
            path = self.entry / name
            path.touch()
            self.assertRaises(ValueError, preview, *self.args)
            path.unlink()
        archive.mkdir(parents=True)
        self.assertRaises(ValueError, preview, *self.args)
        self.assertTrue(self.guide.is_file())

    def test_wrong_identity_and_symlinks(self):
        self.assertRaises(ValueError, preview, self.entry, str(uuid.uuid4()), "2026")
        (self.entry.parent / "_Archived").symlink_to(self.entry)
        self.assertRaises(ValueError, preview, *self.args)


if __name__ == "__main__":
    unittest.main()
