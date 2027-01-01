"""Run with the robot packer's Python: python -m unittest discover -s tests -p test_robot_cad_cache.py."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tools.robots import pack


class RobotCacheTest(unittest.TestCase):
    def test_export_revisions(self):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            first = work / "A" / "robot.step"
            second = work / "B" / "robot.step"
            for file, length in [(first, "220"), (second, "020")]:
                file.parent.mkdir()
                file.write_text(length)
                os.utime(file, (42, 42))

            # Stand in for the expensive tessellation. Exercise the entire cache path.
            def read(path, **settings):
                return int(path.read_text())

            with (
                patch.object(pack, "CACHE", work / "cache"),
                patch("shared.cad.coloured.read", side_effect=read) as transfer,
            ):
                self.assertEqual(pack.load(first), 220)
                self.assertEqual(pack.load(second), 20)
                self.assertEqual(pack.load(first), 220)
                self.assertEqual(transfer.call_count, 2)

                # Sync tools can preserve timestamps on an in-place replacement.
                first.write_text("125")
                os.utime(first, (42, 42))
                self.assertEqual(pack.load(first), 125)
                self.assertEqual(pack.load(first), 125)
                self.assertEqual(transfer.call_count, 3)
