"""Test bootstrap: stub the ComfyUI modules the pack imports, and load the pack.

The pack is loaded as a synthetic package so the relative import in
``__init__.py`` works. ``folder_paths`` and ``server`` are stubbed because the
tests must not require a ComfyUI checkout; Pillow, NumPy, aiohttp and Torch are
used for real (they ship with the dev environment).
"""
import importlib
import importlib.util
import os
import sys
import types

PACK_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PACKAGE_NAME = 'magik_refs_under_test'


class Config:
    """Mutable directories the folder_paths stub reports."""
    input_dir = ''
    user_dir = ''
    output_dir = ''


class RouteRecorder:
    """Stand-in for the aiohttp route table: records decorated handlers."""

    def __init__(self):
        self.registered = {}  # (method, path) -> handler

    def _decorator(self, method, path):
        def decorator(handler):
            self.registered[(method, path)] = handler
            return handler
        return decorator

    def get(self, path):
        return self._decorator('GET', path)

    def post(self, path):
        return self._decorator('POST', path)


ROUTES = RouteRecorder()


def install_stubs():
    if 'folder_paths' not in sys.modules:
        folder_paths = types.ModuleType('folder_paths')
        folder_paths.get_input_directory = lambda: Config.input_dir
        folder_paths.get_user_directory = lambda: Config.user_dir
        folder_paths.get_output_directory = lambda: Config.output_dir
        sys.modules['folder_paths'] = folder_paths
    if 'server' not in sys.modules:
        server = types.ModuleType('server')

        class PromptServer:
            instance = types.SimpleNamespace(routes=ROUTES)

        server.PromptServer = PromptServer
        sys.modules['server'] = server


def load_pack():
    """Import the pack once and return ``(package module, implementation module)``."""
    install_stubs()
    if PACKAGE_NAME not in sys.modules:
        spec = importlib.util.spec_from_file_location(
            PACKAGE_NAME, os.path.join(PACK_DIR, '__init__.py'),
            submodule_search_locations=[PACK_DIR])
        module = importlib.util.module_from_spec(spec)
        sys.modules[PACKAGE_NAME] = module
        spec.loader.exec_module(module)
    package = sys.modules[PACKAGE_NAME]
    impl = importlib.import_module(PACKAGE_NAME + '.magik_references_images_')
    return package, impl
