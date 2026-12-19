"""Preset database: schema, legacy migration, CRUD, favourites."""
import os
import sqlite3
import unittest

from base import PackTestCase

COLUMNS = {'name', 'images', 'outputs', 'title', 'description', 'excluded', 'favorite'}


class TestSchema(PackTestCase):
    def test_creates_table_with_all_columns(self):
        db = self.impl.database()
        try:
            self.assertEqual({row[1] for row in db.execute('PRAGMA table_info(presets)')}, COLUMNS)
        finally:
            db.close()

    def test_migrates_legacy_user_directory(self):
        legacy = os.path.join(self.impl.folder_paths.get_user_directory(), 'magik_4_references_images')
        os.makedirs(legacy)
        db = sqlite3.connect(os.path.join(legacy, 'presets.sqlite3'))
        db.execute('CREATE TABLE presets (name TEXT PRIMARY KEY, images TEXT NOT NULL)')
        db.execute('INSERT INTO presets VALUES (?, ?)', ('old preset', '["a.png"]'))
        db.commit()
        db.close()

        self.impl.database().close()
        self.assertFalse(os.path.exists(legacy))
        new_path = os.path.join(self.impl.folder_paths.get_user_directory(),
                                'magik_references_images', 'presets.sqlite3')
        self.assertTrue(os.path.isfile(new_path))
        db = self.impl.database()
        try:
            # The old row survives and the added columns get their defaults.
            row = db.execute('SELECT name, images, outputs, title, description, excluded, favorite '
                             'FROM presets WHERE name = ?', ('old preset',)).fetchone()
        finally:
            db.close()
        self.assertEqual(row, ('old preset', '["a.png"]', '[1,2,3,4]', '', '', '[]', 0))

    def test_existing_new_directory_wins_over_legacy(self):
        user = self.impl.folder_paths.get_user_directory()
        legacy = os.path.join(user, 'magik_4_references_images')
        os.makedirs(legacy)
        os.makedirs(os.path.join(user, 'magik_references_images'))
        self.impl.database().close()
        self.assertTrue(os.path.isdir(legacy))  # untouched when the new directory exists


class TestPresetCrud(PackTestCase):
    def setUp(self):
        super().setUp()
        self.image_a = self.make_image('a.png', (200, 30, 30))
        self.image_b = self.make_image('b.png', (30, 200, 30))

    def test_save_and_list_round_trip(self):
        name = self.impl._save_preset({'name': ' My set ', 'images': [self.image_a, self.image_b, ''],
                                       'outputs': [1, 2, 0, 0], 'title': 'T', 'description': 'D',
                                       'excluded': [1]})
        self.assertEqual(name, 'My set')
        data = self.impl._list_presets('')
        self.assertEqual(len(data['presets']), 1)
        preset = data['presets'][0]
        self.assertEqual(preset['name'], 'My set')
        self.assertEqual(preset['images'], [self.image_a, self.image_b, ''])
        self.assertEqual(preset['outputs'], [1, 2, 0, 0])
        self.assertEqual(preset['title'], 'T')
        self.assertEqual(preset['description'], 'D')
        self.assertEqual(preset['excluded'], [1])
        self.assertEqual(preset['favorite'], 0)

    def test_search_is_case_insensitive(self):
        self.impl._save_preset({'name': 'Sunrise pool', 'images': [self.image_a]})
        self.impl._save_preset({'name': 'other', 'images': [self.image_a]})
        self.assertEqual([p['name'] for p in self.impl._list_presets('sun')['presets']], ['Sunrise pool'])

    def test_validates_name_and_images(self):
        with self.assertRaises(ValueError):
            self.impl._save_preset({'name': '  ', 'images': [self.image_a]})
        with self.assertRaises(ValueError):
            self.impl._save_preset({'name': 'x', 'images': []})
        with self.assertRaises(ValueError):
            self.impl._save_preset({'name': 'x', 'images': [self.image_a] * 129})
        with self.assertRaises(ValueError):
            # The image must exist inside the input folder.
            self.impl._save_preset({'name': 'x', 'images': ['testdata/gone.png']})

    def test_overwrite_updates_in_place_and_keeps_favourite(self):
        self.impl._save_preset({'name': 'set', 'images': [self.image_a]})
        self.impl._manage_preset({'action': 'favorite', 'name': 'set', 'value': True})
        self.impl._save_preset({'name': 'set', 'images': [self.image_b], 'overwrite': True})
        data = self.impl._list_presets('')
        self.assertEqual(len(data['presets']), 1)
        self.assertEqual(data['presets'][0]['images'], [self.image_b])
        self.assertEqual(data['favorites'][0]['name'], 'set')

    def test_duplicate_name_raises_integrity_error(self):
        self.impl._save_preset({'name': 'dup', 'images': [self.image_a]})
        with self.assertRaises(sqlite3.IntegrityError):
            self.impl._save_preset({'name': 'dup', 'images': [self.image_a]})

    def test_rename_delete_and_missing(self):
        self.impl._save_preset({'name': 'old', 'images': [self.image_a]})
        self.assertTrue(self.impl._manage_preset({'action': 'rename', 'name': 'old', 'new_name': ' new '}))
        self.assertEqual(self.impl._list_presets('')['presets'][0]['name'], 'new')
        self.assertFalse(self.impl._manage_preset({'action': 'rename', 'name': 'ghost', 'new_name': 'x'}))
        self.assertTrue(self.impl._manage_preset({'action': 'delete', 'name': 'new'}))
        self.assertEqual(self.impl._list_presets('')['presets'], [])
        self.assertFalse(self.impl._manage_preset({'action': 'delete', 'name': 'new'}))

    def test_rename_rejects_bad_names(self):
        self.impl._save_preset({'name': 'old', 'images': [self.image_a]})
        with self.assertRaises(ValueError):
            self.impl._manage_preset({'action': 'rename', 'name': 'old', 'new_name': ''})
        with self.assertRaises(ValueError):
            self.impl._manage_preset({'action': 'unknown', 'name': 'old'})

    def test_favourite_lands_at_the_end_and_keeps_position_on_rename(self):
        for name in ('a', 'b', 'c'):
            self.impl._save_preset({'name': name, 'images': [self.image_a]})
        self.impl._manage_preset({'action': 'favorite', 'name': 'c', 'value': True})
        self.impl._manage_preset({'action': 'favorite', 'name': 'a', 'value': True})
        self.impl._manage_preset({'action': 'favorite', 'name': 'c', 'value': True})  # already favourite: no move
        self.assertEqual([p['name'] for p in self.impl._list_presets('')['favorites']], ['c', 'a'])
        self.impl._manage_preset({'action': 'rename', 'name': 'c', 'new_name': 'z'})
        self.assertEqual([p['name'] for p in self.impl._list_presets('')['favorites']], ['z', 'a'])

    def test_unfavorite(self):
        self.impl._save_preset({'name': 'a', 'images': [self.image_a]})
        self.impl._manage_preset({'action': 'favorite', 'name': 'a', 'value': True})
        self.assertTrue(self.impl._manage_preset({'action': 'favorite', 'name': 'a', 'value': False}))
        self.assertEqual(self.impl._list_presets('')['favorites'], [])

    def test_reorder_favorites(self):
        for name in ('a', 'b', 'c'):
            self.impl._save_preset({'name': name, 'images': [self.image_a]})
            self.impl._manage_preset({'action': 'favorite', 'name': name, 'value': True})
        self.impl._manage_preset({'action': 'reorder_favorites', 'names': ['c', 'ghost', 'c', 'a']})
        self.assertEqual([p['name'] for p in self.impl._list_presets('')['favorites']], ['c', 'a', 'b'])

    def test_reorder_rejects_bad_payload(self):
        with self.assertRaises(ValueError):
            self.impl._manage_preset({'action': 'reorder_favorites', 'names': 'no'})

    def test_favorite_requires_boolean(self):
        self.impl._save_preset({'name': 'a', 'images': [self.image_a]})
        with self.assertRaises(ValueError):
            self.impl._manage_preset({'action': 'favorite', 'name': 'a', 'value': 'yes'})


if __name__ == '__main__':
    unittest.main()
