"""Preset ZIP export/import: round trips, dedup, limits, rejection of bad archives."""
import io
import json
import os
import unittest
import zipfile

from base import PackTestCase


class TestExportImport(PackTestCase):
    def setUp(self):
        super().setUp()
        self.image_a = self.make_image('a.png', (200, 30, 30))
        self.image_b = self.make_image('b.png', (30, 200, 30))
        self.impl._save_preset({'name': 'alpha', 'images': [self.image_a, self.image_b, ''],
                                'outputs': [1, 2, 0, 0], 'title': 'A', 'description': 'first',
                                'excluded': [1]})
        self.impl._save_preset({'name': 'beta', 'images': [self.image_a],
                                'outputs': [1, 0, 0, 0], 'favorite': 0})
        self.impl._manage_preset({'action': 'favorite', 'name': 'beta', 'value': True})

    def test_round_trip_preserves_everything(self):
        payload = self.impl.export_presets()
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            names = archive.namelist()
            # Two distinct images, shared by both presets, stored once each + manifest.
            self.assertEqual(len(names), 3)
            self.assertIn('manifest.json', names)
            manifest = json.loads(archive.read('manifest.json'))
        self.assertEqual(manifest['format'], 'magik-four-references')
        self.assertEqual(manifest['version'], 2)
        self.assertEqual([p['name'] for p in manifest['presets']], ['alpha', 'beta'])
        alpha = manifest['presets'][0]
        self.assertEqual(alpha['title'], 'A')
        self.assertEqual(alpha['description'], 'first')
        self.assertEqual(alpha['excluded'], [1])
        self.assertEqual(alpha['outputs'], [1, 2, 0, 0])
        self.assertEqual(alpha['images'][2], '')
        self.assertTrue(all(key.startswith('images/') for key in alpha['images'][:2]))

        imported = self.impl.import_presets(payload)
        self.assertEqual(imported, ['alpha (2)', 'beta (2)'])
        data = self.impl._list_presets('')
        self.assertEqual(len(data['presets']), 4)
        by_name = {p['name']: p for p in data['presets']}
        # Imported images are re-stored under the renamed folder with the same content hash.
        imported_images = by_name['alpha (2)']['images']
        self.assertEqual(imported_images[2], '')
        for key, stored in zip(alpha['images'][:2], imported_images[:2]):
            self.assertTrue(stored.startswith('magik_references_images/imported/'))
            self.assertEqual(os.path.basename(stored), os.path.basename(key))
            self.assertTrue(os.path.isfile(self.input_path(stored)))
        # Favourite positions survive: imported favourites are appended after the existing ones.
        favourites = [p['name'] for p in data['favorites']]
        self.assertEqual(favourites, ['beta', 'beta (2)'])

    def test_export_single_preset(self):
        payload = self.impl.export_presets(name='beta')
        manifest = json.loads(zipfile.ZipFile(io.BytesIO(payload)).read('manifest.json'))
        self.assertEqual([p['name'] for p in manifest['presets']], ['beta'])

    def test_export_missing_preset(self):
        with self.assertRaises(ValueError):
            self.impl.export_presets(name='ghost')

    def test_export_rejects_missing_image_file(self):
        # Bypass save-time validation to simulate a file deleted after the preset was saved.
        db = self.impl.database()
        with db:
            db.execute('INSERT INTO presets (name, images) VALUES (?, ?)',
                       ('broken', json.dumps(['testdata/gone.png'])))
        db.close()
        with self.assertRaises(ValueError):
            self.impl.export_presets()

    def test_import_rejects_foreign_or_corrupt_archives(self):
        with self.assertRaises(zipfile.BadZipFile):
            self.impl.import_presets(b'not a zip file')

        empty = io.BytesIO()
        with zipfile.ZipFile(empty, 'w') as archive:
            archive.writestr('readme.txt', 'no manifest here')
        with self.assertRaises(KeyError):
            self.impl.import_presets(empty.getvalue())

        wrong = io.BytesIO()
        with zipfile.ZipFile(wrong, 'w') as archive:
            archive.writestr('manifest.json', json.dumps({'format': 'other', 'version': 1, 'presets': []}))
        with self.assertRaises(ValueError):
            self.impl.import_presets(wrong.getvalue())

        duplicates = io.BytesIO()
        with zipfile.ZipFile(duplicates, 'w') as archive:
            archive.writestr('manifest.json', json.dumps({'format': 'magik-four-references', 'version': 1, 'presets': []}))
            archive.writestr('images/x.png', b'dup')
            archive.writestr('images/x.png', b'dup')
        with self.assertRaises(ValueError):
            self.impl.import_presets(duplicates.getvalue())

    def test_import_rejects_traversal_keys(self):
        payload = io.BytesIO()
        manifest = {'format': 'magik-four-references', 'version': 2,
                    'presets': [{'name': 'evil', 'images': ['../escape.png'], 'outputs': [1, 2, 3, 4]}]}
        with zipfile.ZipFile(payload, 'w') as archive:
            archive.writestr('manifest.json', json.dumps(manifest))
        with self.assertRaises(ValueError):
            self.impl.import_presets(payload.getvalue())

    def test_version_one_archives_import_without_favourites(self):
        payload = io.BytesIO()
        manifest = {'format': 'magik-four-references', 'version': 1,
                    'presets': [{'name': 'v1', 'images': [''], 'outputs': [0, 0, 0, 0]}]}
        with zipfile.ZipFile(payload, 'w') as archive:
            archive.writestr('manifest.json', json.dumps(manifest))
        self.assertEqual(self.impl.import_presets(payload.getvalue()), ['v1'])


if __name__ == '__main__':
    unittest.main()
