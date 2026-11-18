import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "deploy" / "worker.sh"
IMAGE = "poorijak556/borrow-cmm-worker:dev-123"

FAKE_DOCKER = '''#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
with open(os.environ["DOCKER_TEST_LOG"], "a") as log:
    log.write(json.dumps({"args": args, "image": os.environ.get("WORKER_IMAGE")}) + "\\n")
mode = os.environ.get("DOCKER_TEST_MODE", "fresh")
if args[:2] == ["container", "inspect"]:
    sys.exit(0 if mode in ["managed", "legacy", "foreign", "unrelated"] else 1)
if args[:2] == ["inspect", "--format"]:
    if "Labels" in args[2]:
        print("borrow-worker-dev" if mode == "managed" else "another-project" if mode == "foreign" else "")
    else:
        print("another/repository:latest" if mode == "unrelated" else "poorijak556/borrow-cmm-worker:old")
if args and args[0] == "compose":
    if mode == "pull-fails" and "pull" in args: sys.exit(1)
    if mode == "up-fails" and "up" in args: sys.exit(1)
'''


class DeployTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.bin = self.root / "bin"
        self.bin.mkdir()
        docker = self.bin / "docker"
        docker.write_text(FAKE_DOCKER)
        docker.chmod(0o755)
        self.app = self.root / "app"
        self.app.mkdir()
        self.env_contents = "DATABASE_URL=private-config\nWORKER_IMAGE=old/image:old\n"
        (self.app / ".env").write_text(self.env_contents)
        self.log = self.root / "calls.jsonl"

    def run_deploy(self, mode="fresh", service="worker", image=IMAGE):
        environment = {
            **os.environ,
            "PATH": str(self.bin) + os.pathsep + os.environ["PATH"],
            "DOCKER_TEST_MODE": mode,
            "DOCKER_TEST_LOG": str(self.log),
        }
        return subprocess.run(
            ["sh", str(SCRIPT), str(self.app), image, service,
             "borrow-worker-dev", "borrow-worker-dev"],
            env=environment, capture_output=True, text=True,
        )

    def calls(self):
        return [json.loads(line) for line in self.log.read_text().splitlines()]

    def test_both_entry_points_deploy_with_requested_image_and_preserve_secrets(self):
        for service in ["worker", "worker-rag"]:
            with self.subTest(service=service):
                result = self.run_deploy(service=service)
                self.assertEqual(result.returncode, 0, result.stderr)
                release = (self.app / f".release-{service}.env").read_text()
                self.assertIn(f"WORKER_IMAGE={IMAGE}", release)
                self.assertEqual((self.app / ".env").read_text(), self.env_contents)
                calls = self.calls()
                pull = next(call for call in calls if "pull" in call["args"])
                self.assertEqual(pull["image"], IMAGE)
                self.assertFalse(any(call["args"][0] in ["stop", "rm"] for call in calls))

    def test_registry_failure_does_not_stop_existing_container(self):
        result = self.run_deploy(mode="pull-fails")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(any(call["args"][0] in ["stop", "rm"] or "up" in call["args"] for call in self.calls()))
        self.assertFalse((self.app / ".release-worker.env").exists())

    def test_legacy_migration_pulls_before_replacing_only_matching_container(self):
        result = self.run_deploy(mode="legacy")
        self.assertEqual(result.returncode, 0, result.stderr)
        args = [call["args"] for call in self.calls()]
        pull = next(i for i, call in enumerate(args) if "pull" in call)
        stop = next(i for i, call in enumerate(args) if call[0] == "stop")
        up = next(i for i, call in enumerate(args) if "up" in call)
        self.assertLess(pull, stop)
        self.assertLess(stop, up)
        self.assertIn(["stop", "--time", "300", "borrow-worker-dev"], args)
        self.assertIn(["rm", "borrow-worker-dev"], args)

    def test_managed_container_is_updated_by_compose(self):
        result = self.run_deploy(mode="managed")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(any(call["args"][0] in ["stop", "rm"] for call in self.calls()))

    def test_other_projects_and_unrelated_images_are_not_replaced(self):
        for mode in ["foreign", "unrelated"]:
            with self.subTest(mode=mode):
                result = self.run_deploy(mode=mode)
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(any(call["args"][0] in ["stop", "rm"] or "up" in call["args"] for call in self.calls()))

    def test_failed_start_does_not_overwrite_last_successful_release(self):
        release = self.app / ".release-worker.env"
        release.write_text("WORKER_IMAGE=last-successful\n")
        result = self.run_deploy(mode="up-fails")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(release.read_text(), "WORKER_IMAGE=last-successful\n")

    def test_missing_env_stops_before_docker(self):
        (self.app / ".env").unlink()
        result = self.run_deploy()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Missing", result.stderr)
        self.assertFalse(self.log.exists())

    def test_rollback_uses_selected_existing_tag(self):
        image = "poorijak556/borrow-cmm-worker:dev-100"
        result = self.run_deploy(image=image)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"WORKER_IMAGE={image}", (self.app / ".release-worker.env").read_text())


if __name__ == "__main__":
    unittest.main()
