"""Run the whole suite:  python tests/run_all.py [-v]

Backend: unittest discovery (stubbed folder_paths/server; real Pillow, NumPy,
aiohttp, Torch). Frontend: tests/js/run_all.mjs under node (skipped when node
is not on PATH). No extra packages are required.
"""
import os
import shutil
import subprocess
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)


def run_backend(verbosity):
    suite = unittest.defaultTestLoader.discover(HERE, pattern='test_*.py')
    result = unittest.TextTestRunner(verbosity=verbosity).run(suite)
    return result.wasSuccessful()


def run_frontend():
    node = shutil.which('node')
    if not node:
        print('SKIP: frontend tests need node on PATH.')
        return True
    print('\n--- frontend tests (node) ---')
    result = subprocess.run([node, os.path.join(HERE, 'js', 'run_all.mjs')])
    return result.returncode == 0


if __name__ == '__main__':
    verbosity = 2 if '-v' in sys.argv else 1
    ok = run_backend(verbosity) and run_frontend()
    sys.exit(0 if ok else 1)
