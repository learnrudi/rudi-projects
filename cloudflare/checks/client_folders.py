"""V2 adoption uses only synthetic, private folders and temporary local files."""
import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("folders", Path(__file__).parents[1] / "client-folders.py")
folders = importlib.util.module_from_spec(spec)
spec.loader.exec_module(folders)


class ClientFolders(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.workspace = self.root / "workspace"
        self.workspace.mkdir()
        self.link = dict(version=1, client="sample", slug="outreach", type="campaign",
                         registration="1" * 64, url="https://sample.learnrudi.com/projects/outreach")
        self.leaf = self.workspace / "initiatives/campaigns/outreach"

    def preview(self):
        return folders.operate(self.root, self.link)

    def apply(self):
        return folders.operate(self.root, self.link, self.preview())

    def test_mapping_and_retry(self):
        original = self.workspace / "04-projects-work/other"
        original.mkdir(parents=True)
        (original / "notes").write_text("preserve")
        (self.workspace / "context.md").write_text("relationship only")
        plan = self.preview()
        self.assertEqual(len(plan["legacy"]), 2)
        self.assertFalse((self.root / "organization").exists())
        self.assertEqual(plan["folder"], "workspace/initiatives/campaigns/outreach")
        saved = self.apply()
        self.assertEqual(saved["missing"], [])
        for rel in ("organization/business-units", "relationship/finance", "apps", "managed-ai/skills",
                    "workspace/programs", "workspace/initiatives/operations", "workspace/initiatives/projects"):
            self.assertTrue((self.root / rel).is_dir())
        self.assertEqual((original / "notes").read_text(), "preserve")
        self.assertFalse((self.root / "relationship/context.md").exists())
        self.assertFalse((self.leaf / "initiative.rudi.json").exists())
        self.assertIn(self.link["url"], (self.leaf / "README.md").read_text())
        (self.leaf / "README.md").write_text("authored")
        (self.leaf / "research/sample").write_text("keep")
        self.assertEqual(saved, self.apply())
        self.assertEqual((self.leaf / "README.md").read_text(), "authored")
        self.assertEqual((self.leaf / "research/sample").read_text(), "keep")
        self.assertFalse((self.root / ".git").exists())

    def test_real_cli_recognizes_hosted_link(self):
        self.apply()
        root = Path(__file__).resolve().parents[2]
        cmd = ["node", root / "scripts/projects.mjs", "list", "--workspace-tree", "--direct",
               "--dir", self.workspace / "initiatives"]
        result = subprocess.run(cmd, capture_output=True, text=True, check=True, cwd=root)
        self.assertNotIn("outreach", result.stdout)
        self.assertTrue((self.leaf / "hosted.json").is_file())

    def test_stale_preview_and_replaced_parent(self):
        (self.root / "apps").mkdir()
        plan = self.preview()
        (self.root / "apps").rename(self.root / "old")
        (self.root / "apps").mkdir()
        with self.assertRaisesRegex(ValueError, "changed"):
            folders.operate(self.root, self.link, plan)
        self.assertFalse(self.leaf.exists())

    def test_conflicting_links_denied(self):
        self.apply()
        self.link["registration"] = "2" * 64
        with self.assertRaisesRegex(ValueError, "conflicts"):
            self.preview()

    def test_conflicting_plan_or_symlink(self):
        self.leaf.mkdir(parents=True)
        (self.leaf / "initiative.rudi.json").write_text("existing")
        with self.assertRaisesRegex(ValueError, "local initiative"):
            self.preview()
        (self.root / "organization").symlink_to(self.workspace)
        with self.assertRaisesRegex(ValueError, "links"):
            self.preview()

    def test_unmarked_empty_directory_is_not_adopted(self):
        self.leaf.mkdir(parents=True)
        with self.assertRaisesRegex(ValueError, "authority marker"):
            self.apply()
        self.assertEqual(list(self.leaf.iterdir()), [])
        self.assertFalse((self.root / "organization").exists())

    def test_legacy_collision(self):
        (self.workspace / "04-projects-work/outreach").mkdir(parents=True)
        with self.assertRaisesRegex(ValueError, "existing initiative"):
            self.apply()
        self.assertFalse(self.leaf.exists())

    def test_interrupted_setup(self):
        mkdir = folders.os.mkdir

        def interrupted(name, *args, **kwargs):
            if name == "handoffs":
                raise PermissionError()
            return mkdir(name, *args, **kwargs)

        with patch.object(folders.os, "mkdir", interrupted), self.assertRaises(PermissionError):
            self.apply()
        self.assertTrue((self.leaf / "hosted.json").is_file())
        self.assertEqual(self.apply()["missing"], [])

    def test_wrong_workspace_rejected_before_share(self):
        with self.assertRaisesRegex(ValueError, "registered"):
            folders.location("unregistered-test-client")


if __name__ == "__main__":
    unittest.main()
