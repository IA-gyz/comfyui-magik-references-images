"""Storage side: uploads, server-folder loading, thumbnails, route table, handler smoke tests."""
import asyncio
import hashlib
import io
import json
import os
import unittest
from types import SimpleNamespace

from PIL import Image

import stubs
from base import PackTestCase, png_bytes


def jpeg_bytes(color=(10, 20, 30), size=(400, 300)):
    buffer = io.BytesIO()
    Image.new('RGB', size, color).save(buffer, format='JPEG')
    return buffer.getvalue()


class TestRouteTable(PackTestCase):
    def test_all_endpoints_registered(self):
        self.assertEqual(set(stubs.ROUTES.registered), {
            ('GET', '/magik/references-images/presets'),
            ('POST', '/magik/references-images/presets'),
            ('POST', '/magik/references-images/presets/manage'),
            ('GET', '/magik/references-images/presets/export'),
            ('POST', '/magik/references-images/presets/import'),
            ('GET', '/magik/references-images/thumbnail'),
            ('POST', '/magik/references-images/folder'),
            ('POST', '/magik/references-images/upload'),
        })


class TestRenameRegression(PackTestCase):
    def test_backend_uses_the_renamed_storage_root(self):
        self.assertEqual(self.impl.STORAGE_ROOT, 'magik_references_images')
        self.assertEqual(self.impl.SNAPSHOT_SUBFOLDER, 'magik_references_images/snapshots')
        source = open(os.path.join(stubs.PACK_DIR, 'magik_references_images_.py')).read()
        # The legacy name may only survive as the migration constant.
        self.assertNotIn("'magik_4_references/", source)
        self.assertIn("LEGACY_USER_DIR = 'magik_4_references_images'", source)
        self.assertEqual(source.count('magik_4_references'), 1)
        # The old route prefix is gone everywhere, including the package docstring.
        self.assertNotIn('4-references', source)
        package_source = open(os.path.join(stubs.PACK_DIR, '__init__.py')).read()
        self.assertNotIn('4-references', package_source)

    def test_frontend_uses_the_renamed_names(self):
        web = os.path.join(stubs.PACK_DIR, 'web')
        for name in os.listdir(web):
            if not name.endswith('.js'):
                continue
            with open(os.path.join(web, name)) as stream:
                source = stream.read()
            self.assertNotIn('magik_4_references', source, name)
            self.assertNotIn('4-references', source, name)


class TestUploadStorage(PackTestCase):
    def test_stores_content_addressed_png(self):
        payload = png_bytes((1, 2, 3))
        result = self.impl.store_uploaded_image(payload)
        self.assertEqual(result['subfolder'], 'magik_references_images/uploads')
        self.assertEqual(result['type'], 'input')
        self.assertEqual(result['name'], hashlib.sha256(payload).hexdigest() + '.png')
        self.assertTrue(os.path.isfile(self.input_path(f"{result['subfolder']}/{result['name']}")))

    def test_identical_bytes_reuse_the_same_file(self):
        payload = png_bytes()
        first = self.impl.store_uploaded_image(payload)
        second = self.impl.store_uploaded_image(payload)
        self.assertEqual(first['name'], second['name'])
        directory = self.input_path(first['subfolder'])
        self.assertEqual(len([n for n in os.listdir(directory) if n.endswith('.png')]), 1)

    def test_format_determines_the_suffix(self):
        result = self.impl.store_uploaded_image(jpeg_bytes())
        self.assertTrue(result['name'].endswith('.jpg'))

    def test_rejects_empty_and_unreadable_payloads(self):
        with self.assertRaises(ValueError):
            self.impl.store_uploaded_image(b'')
        with self.assertRaises((ValueError, OSError)):
            self.impl.store_uploaded_image(b'not an image')

    def test_size_limit(self):
        original = self.impl.MAX_IMAGE_UPLOAD
        self.impl.MAX_IMAGE_UPLOAD = 16
        self.addCleanup(setattr, self.impl, 'MAX_IMAGE_UPLOAD', original)
        with self.assertRaises(ValueError):
            self.impl.store_uploaded_image(png_bytes())

    def test_custom_subfolder(self):
        result = self.impl.store_uploaded_image(png_bytes(), subfolder='magik_references_images/snapshots')
        self.assertEqual(result['subfolder'], 'magik_references_images/snapshots')


class TestLoadServerFolder(PackTestCase):
    def make_server_folder(self):
        folder = os.path.join(self.tmp.name, 'server-pictures')
        os.makedirs(folder)
        colors = {'img1.png': (1, 1, 1), 'img2.png': (2, 2, 2), 'img10.png': (3, 3, 3)}
        for name, color in colors.items():
            with open(os.path.join(folder, name), 'wb') as stream:
                stream.write(png_bytes(color))
        with open(os.path.join(folder, 'notes.txt'), 'w') as stream:
            stream.write('ignored')
        return folder, colors

    def test_natural_order_limit_and_copy(self):
        folder, colors = self.make_server_folder()
        result = self.impl.load_server_folder(folder, limit=2, unrestricted=True)
        self.assertEqual(len(result['images']), 2)
        self.assertEqual(result['skipped'], 1)  # third image over the limit
        self.assertEqual(result['failed'], 0)
        # Natural order: img1 and img2 (2 before 10), copied under the renamed folders path.
        expected = ['magik_references_images/folders/' +
                    hashlib.sha256(png_bytes(colors[name])).hexdigest() + '.png'
                    for name in ('img1.png', 'img2.png')]
        self.assertEqual(result['images'], expected)
        for relative in expected:
            self.assertTrue(os.path.isfile(self.input_path(relative)))

    def test_symlinks_are_skipped(self):
        folder, _colors = self.make_server_folder()
        secret = os.path.join(self.tmp.name, 'secret.png')  # outside the walked folder
        with open(secret, 'wb') as stream:
            stream.write(png_bytes((9, 9, 9)))
        os.symlink(secret, os.path.join(folder, 'link.png'))
        result = self.impl.load_server_folder(folder, unrestricted=True)
        secret_relative = 'magik_references_images/folders/' + hashlib.sha256(png_bytes((9, 9, 9))).hexdigest() + '.png'
        self.assertNotIn(secret_relative, result['images'])
        self.assertEqual(len(result['images']), 3)  # only the three real images

    def test_symlinked_subfolders_are_not_followed(self):
        folder, _colors = self.make_server_folder()
        hidden = os.path.join(self.tmp.name, 'hidden')
        os.makedirs(hidden)
        with open(os.path.join(hidden, 'deep.png'), 'wb') as stream:
            stream.write(png_bytes((8, 8, 8)))
        os.symlink(hidden, os.path.join(folder, 'linked-dir'))
        result = self.impl.load_server_folder(folder, unrestricted=True)
        self.assertEqual(len(result['images']), 3)

    def test_missing_and_invalid_paths(self):
        with self.assertRaises(ValueError):
            self.impl.load_server_folder('')
        with self.assertRaises(ValueError):
            self.impl.load_server_folder(os.path.join(self.tmp.name, 'nope'), unrestricted=True)

    def test_remote_clients_are_restricted_to_allowed_roots(self):
        outside = os.path.join(self.tmp.name, 'elsewhere')  # does not exist: the allow-list is checked first
        with self.assertRaises(ValueError) as ctx:
            self.impl.load_server_folder(outside, unrestricted=False)
        self.assertIn('From a remote browser', str(ctx.exception))
        # A folder inside the input directory is allowed even for remote clients.
        inside = os.path.join(stubs.Config.input_dir, 'allowed')
        os.makedirs(inside)
        with open(os.path.join(inside, 'x.png'), 'wb') as stream:
            stream.write(png_bytes())
        result = self.impl.load_server_folder(inside, unrestricted=False)
        self.assertEqual(len(result['images']), 1)

    def test_env_roots_extend_the_allow_list(self):
        extra = os.path.join(self.tmp.name, 'extra-root')
        os.makedirs(extra)
        with open(os.path.join(extra, 'x.png'), 'wb') as stream:
            stream.write(png_bytes())
        os.environ['MAGIK_FOLDER_ROOTS'] = extra
        self.addCleanup(os.environ.pop, 'MAGIK_FOLDER_ROOTS', None)
        self.assertEqual(len(self.impl.load_server_folder(extra, unrestricted=False)['images']), 1)


class TestThumbnails(PackTestCase):
    def make_jpeg(self):
        relative = 'testdata/thumb.jpg'
        return self.write_input(relative, jpeg_bytes())

    def test_renders_jpeg_and_caches(self):
        relative = self.make_jpeg()
        path = self.input_path(relative)
        stat = os.stat(path)
        first = self.impl.cached_thumbnail(path, stat)
        second = self.impl.cached_thumbnail(path, os.stat(path))
        self.assertEqual(first[:2], b'\xff\xd8')  # JPEG magic
        self.assertEqual(first, second)
        self.assertEqual(self.impl._thumbnail_cache[(str(path), stat.st_mtime_ns, stat.st_size)], first)

    def test_missing_file_raises(self):
        fake_stat = SimpleNamespace(st_mtime_ns=0, st_size=0)
        with self.assertRaises((ValueError, OSError)):
            self.impl.cached_thumbnail(self.input_path('testdata/gone.jpg'), fake_stat)


class FakeRequest:
    def __init__(self, query=None, headers=None, remote='127.0.0.1', json_body=None):
        self.query = query or {}
        self.headers = headers or {}
        self.remote = remote
        self._json = json_body

    async def json(self):
        if self._json is None:
            raise ValueError('no body')
        return self._json


class TestHandlerSmoke(PackTestCase):
    def run_handler(self, key, request):
        handler = stubs.ROUTES.registered[key]
        return asyncio.run(handler(request))

    @staticmethod
    def body(response):
        return json.loads(response.body)

    def test_list_presets(self):
        self.impl._save_preset({'name': 'Alpha', 'images': [self.make_image()]})
        response = self.run_handler(('GET', '/magik/references-images/presets'), FakeRequest(query={'q': 'alp'}))
        self.assertEqual(response.status, 200)
        self.assertEqual([p['name'] for p in self.body(response)['presets']], ['Alpha'])

    def test_folder_import_local_request(self):
        folder = os.path.join(self.tmp.name, 'server-folder')
        os.makedirs(folder)
        with open(os.path.join(folder, 'x.png'), 'wb') as stream:
            stream.write(png_bytes())
        response = self.run_handler(('POST', '/magik/references-images/folder'),
                                    FakeRequest(json_body={'path': folder, 'limit': 128}))
        self.assertEqual(response.status, 200)
        self.assertEqual(len(self.body(response)['images']), 1)

    def test_folder_import_remote_request_is_restricted(self):
        response = self.run_handler(('POST', '/magik/references-images/folder'),
                                    FakeRequest(remote='10.0.0.5', headers={'X-Forwarded-For': '1.2.3.4'},
                                                json_body={'path': self.tmp.name}))
        self.assertEqual(response.status, 400)
        self.assertIn('From a remote browser', self.body(response)['error'])

    def test_thumbnail_etag_round_trip(self):
        relative = self.make_jpeg_for_thumbnail()
        path = self.input_path(relative)
        first = self.run_handler(('GET', '/magik/references-images/thumbnail'),
                                 FakeRequest(query={'image': relative}))
        self.assertEqual(first.status, 200)
        etag = first.headers['ETag']
        again = self.run_handler(('GET', '/magik/references-images/thumbnail'),
                                 FakeRequest(query={'image': relative}, headers={'If-None-Match': etag}))
        self.assertEqual(again.status, 304)

    def make_jpeg_for_thumbnail(self):
        return self.write_input('testdata/thumb.jpg', jpeg_bytes())

    def test_thumbnail_missing_image(self):
        response = self.run_handler(('GET', '/magik/references-images/thumbnail'),
                                    FakeRequest(query={'image': 'testdata/gone.jpg'}))
        self.assertEqual(response.status, 404)


if __name__ == '__main__':
    unittest.main()
