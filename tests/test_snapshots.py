"""Connected-image snapshots: storage, retention pruning, freshness."""
import os
import time
import unittest

import torch

from base import PackTestCase, png_bytes


class TestSnapshotStorage(PackTestCase):
    def test_subfolder_uses_the_renamed_storage_root(self):
        self.assertEqual(self.impl.SNAPSHOT_SUBFOLDER, 'magik_references_images/snapshots')

    def test_stores_first_batch_image_as_png(self):
        tensor = torch.zeros(2, 3, 4, 3)  # batch of two: only the first is kept
        relative = self.impl.snapshot_connected_image(tensor)
        self.assertTrue(relative.startswith('magik_references_images/snapshots/'))
        self.assertTrue(relative.endswith('.png'))
        self.assertTrue(os.path.isfile(self.input_path(relative)))
        # Different bytes get a different content-addressed name.
        other = self.impl.snapshot_connected_image(torch.full((1, 2, 2, 3), 0.5))
        self.assertNotEqual(other, relative)
        self.assertTrue(os.path.isfile(self.input_path(other)))
        # Same bytes again -> the same name is reused.
        self.assertEqual(self.impl.snapshot_connected_image(torch.zeros(1, 3, 4, 3)), relative)

    def test_failure_never_aborts_the_run(self):
        self.assertEqual(self.impl.snapshot_connected_image('not a tensor'), '')

    def test_nan_pixels_do_not_break_the_snapshot(self):
        tensor = torch.full((1, 2, 2, 3), float('nan'))
        relative = self.impl.snapshot_connected_image(tensor)
        self.assertTrue(relative.startswith('magik_references_images/snapshots/'))


class TestSnapshotRetention(PackTestCase):
    def make_snapshot(self, name, age_days):
        relative = f'{self.impl.SNAPSHOT_SUBFOLDER}/{name}.png'
        path = self.write_input(relative, png_bytes())
        old = time.time() - age_days * 86400
        os.utime(self.input_path(path), (old, old))
        return relative

    def test_removes_only_old_unreferenced_snapshots(self):
        old_free = self.make_snapshot('old_free', 10)
        new_free = self.make_snapshot('new_free', 1)
        old_protected = self.make_snapshot('old_protected', 10)
        self.impl._save_preset({'name': 'keeper', 'images': [old_protected]})

        removed = self.impl.prune_snapshots(retention_days=7)
        self.assertEqual(removed, 1)
        self.assertFalse(os.path.exists(self.input_path(old_free)))
        self.assertTrue(os.path.exists(self.input_path(new_free)))
        self.assertTrue(os.path.exists(self.input_path(old_protected)))

    def test_retention_zero_never_deletes(self):
        old_free = self.make_snapshot('old_free', 365)
        self.assertEqual(self.impl.prune_snapshots(retention_days=0), 0)
        self.assertTrue(os.path.exists(self.input_path(old_free)))

    def test_maybe_prune_snapshots_is_throttled(self):
        self.make_snapshot('old_free', 10)
        self.impl._last_prune = 0.0
        self.impl.maybe_prune_snapshots()  # runs immediately
        self.assertFalse(os.path.exists(self.input_path(f'{self.impl.SNAPSHOT_SUBFOLDER}/old_free.png')))

        self.make_snapshot('old_free_again', 10)
        self.impl.maybe_prune_snapshots()  # within the hour: skipped
        self.assertTrue(os.path.exists(self.input_path(f'{self.impl.SNAPSHOT_SUBFOLDER}/old_free_again.png')))

    def test_touch_snapshots_refreshes_age(self):
        relative = self.make_snapshot('touched', 30)
        path = self.input_path(relative)
        os.utime(path, (time.time() - 30 * 86400,) * 2)
        self.impl.touch_snapshots([relative, 'testdata/not-a-snapshot.png', 'missing/snapshot.png', 5])
        self.assertGreater(os.path.getmtime(path), time.time() - 86400)

    def test_retention_env_override(self):
        os.environ['MAGIK_SNAPSHOT_RETENTION_DAYS'] = '30'
        self.addCleanup(os.environ.pop, 'MAGIK_SNAPSHOT_RETENTION_DAYS', None)
        self.assertEqual(self.impl.snapshot_retention_days(), 30.0)
        os.environ['MAGIK_SNAPSHOT_RETENTION_DAYS'] = 'not-a-number'
        self.assertEqual(self.impl.snapshot_retention_days(), 7.0)


if __name__ == '__main__':
    unittest.main()
