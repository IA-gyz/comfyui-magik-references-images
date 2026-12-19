"""Shared TestCase: fresh temporary ComfyUI directories and image helpers."""
import hashlib
import io
import os
import tempfile
import unittest

import stubs


def png_bytes(color=(200, 30, 30), size=(4, 3), mode='RGB'):
    from PIL import Image
    buffer = io.BytesIO()
    Image.new(mode, size, color).save(buffer, format='PNG')
    return buffer.getvalue()


class ImplTestCase(unittest.TestCase):
    """For tests that only need the pack module (no temporary directories)."""
    @classmethod
    def setUpClass(cls):
        cls.pack, cls.impl = stubs.load_pack()


class PackTestCase(ImplTestCase):
    def setUp(self):
        self.tmp = temporary = tempfile.TemporaryDirectory()
        root = temporary.name
        stubs.Config.input_dir = os.path.join(root, 'input')
        stubs.Config.user_dir = os.path.join(root, 'user')
        stubs.Config.output_dir = os.path.join(root, 'output')
        for path in (stubs.Config.input_dir, stubs.Config.user_dir, stubs.Config.output_dir):
            os.makedirs(path, exist_ok=True)
        self.addCleanup(temporary.cleanup)

    # -- helpers ---------------------------------------------------------
    def input_path(self, relative):
        return os.path.join(stubs.Config.input_dir, relative.replace('/', os.sep))

    def write_input(self, relative, data):
        path = self.input_path(relative)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as stream:
            stream.write(data)
        return relative

    def make_image(self, name='ref.png', color=(200, 30, 30), size=(4, 3), mode='RGB'):
        """Create a PNG inside the input folder; returns its input-relative path."""
        return self.write_input('testdata/' + name, png_bytes(color, size, mode))

    @staticmethod
    def relative_hash(relative, suffix='.png'):
        with open(os.path.join(stubs.Config.input_dir, relative.replace('/', os.sep)), 'rb') as stream:
            digest = hashlib.sha256(stream.read()).hexdigest()
        return 'magik_references_images/folders/' + digest + suffix
