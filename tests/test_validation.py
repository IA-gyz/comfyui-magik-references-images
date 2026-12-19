"""Input helpers: path validation, format suffixes, pixel decoding, choice parsing."""
import unittest

from base import ImplTestCase, PackTestCase


class TestImagePath(PackTestCase):
    def test_accepts_file_inside_input(self):
        relative = self.make_image()
        path = self.impl.image_path(relative)
        self.assertEqual(path, self.impl.Path(self.input_path(relative)).resolve())
        self.assertTrue(path.is_file())

    def test_rejects_empty_and_non_strings(self):
        for value in ('', '   ', None, 5):
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.impl.image_path(value)

    def test_rejects_missing_file(self):
        with self.assertRaises(ValueError):
            self.impl.image_path('testdata/gone.png')

    def test_rejects_traversal_and_outside_paths(self):
        outside = self.impl.Path(self.tmp.name, 'outside.png')
        for value in ('../outside.png', 'testdata/../../outside.png', str(outside)):
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.impl.image_path(value)


class TestImageSuffix(ImplTestCase):
    def test_known_formats(self):
        self.assertEqual(self.impl.image_suffix('JPEG'), '.jpg')
        self.assertEqual(self.impl.image_suffix('PNG'), '.png')
        self.assertEqual(self.impl.image_suffix('WEBP'), '.webp')

    def test_falls_back_to_registered_extensions(self):
        # PPM is readable by Pillow but not in the explicit mapping; the first
        # registered extension for the format wins (.pbm/.pgm/.ppm share a plugin).
        self.assertIn(self.impl.image_suffix('PPM'), {'.pbm', '.pgm', '.ppm'})

    def test_unknown_format_is_none(self):
        self.assertIsNone(self.impl.image_suffix('NOT-A-FORMAT'))


class TestToFloatRgb(PackTestCase):
    def test_rgb_scales_to_unit_float(self):
        from PIL import Image
        image = Image.new('RGB', (2, 2), (255, 128, 0))
        array = self.impl.to_float_rgb(image)
        self.assertEqual(array.shape, (2, 2, 3))
        self.assertEqual(array[0, 0, 0], 1.0)
        self.assertAlmostEqual(array[0, 0, 1], 128 / 255)
        self.assertEqual(array[0, 0, 2], 0.0)

    def test_eight_bit_mode_i_scales_by_255(self):
        from PIL import Image
        image = Image.new('I', (2, 2), 255)
        array = self.impl.to_float_rgb(image)
        self.assertEqual(array.shape, (2, 2, 3))
        self.assertEqual(array[0, 0, 0], 1.0)

    def test_wide_mode_i_scales_by_65535(self):
        import numpy as np
        from PIL import Image
        image = Image.fromarray(np.array([[65535, 0]], dtype=np.int32), mode='I')
        array = self.impl.to_float_rgb(image)
        self.assertEqual(array[0, 0, 0], 1.0)
        self.assertEqual(array[0, 1, 0], 0.0)

    def test_sixteen_bit_grayscale_is_stacked(self):
        import numpy as np
        from PIL import Image
        image = Image.fromarray(np.array([[65535, 32768]], dtype='uint16'), mode='I;16')
        array = self.impl.to_float_rgb(image)
        self.assertEqual(array.shape, (1, 2, 3))
        self.assertEqual(array[0, 0, 0], 1.0)
        self.assertAlmostEqual(array[0, 1, 0], 32768 / 65535)
        # All three channels carry the same gray value.
        self.assertTrue((array[..., 0] == array[..., 1]).all())


class TestReferences(ImplTestCase):
    def test_combines_ports_and_extras(self):
        kwargs = {'reference_1': 'a.png', 'reference_3': 'c.png', 'extra_references': '["d.png"]'}
        self.assertEqual(self.impl.references(kwargs, 4), ['a.png', '', 'c.png', '', 'd.png'])

    def test_missing_keys_become_empty(self):
        self.assertEqual(self.impl.references({}, 4), ['', '', '', ''])

    def test_rejects_bad_extras(self):
        cases = {
            'not json': '{',
            'not a list': '{"a": 1}',
            'non-string entry': '[1, 2]',
        }
        for label, value in cases.items():
            with self.subTest(label=label), self.assertRaises(ValueError):
                self.impl.references({'extra_references': value}, 4)

    def test_rejects_more_than_remaining_slots(self):
        extra = self.impl.json.dumps(['x'] * (self.impl.MAX_SLOTS - 4 + 1))
        with self.assertRaises(ValueError):
            self.impl.references({'extra_references': extra}, 4)

    def test_six_port_capacity(self):
        extra = self.impl.json.dumps(['x'] * (self.impl.MAX_SLOTS - 6))
        self.assertEqual(len(self.impl.references({'extra_references': extra}, 6)), self.impl.MAX_SLOTS)


class TestOutputChoices(ImplTestCase):
    def test_accepts_valid(self):
        self.assertEqual(self.impl.output_choices([1, 2, 3, 4], 4, 4), [1, 2, 3, 4])
        self.assertEqual(self.impl.output_choices([0, 2, 0, 1], 4, 4), [0, 2, 0, 1])

    def test_rejects_wrong_length_without_expected(self):
        for value in ([1, 2, 3], [1, 2, 3, 4, 5], []):
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.impl.output_choices(value, 4)

    def test_rejects_expected_length_mismatch(self):
        with self.assertRaises(ValueError):
            self.impl.output_choices([1, 2, 3, 4, 5, 6], 6, 4)

    def test_rejects_out_of_range_and_bad_types(self):
        for value in ([5, 2, 3, 4], [-1, 2, 3, 4], [1.0, 2, 3, 4], [True, 2, 3, 4], 'no'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.impl.output_choices(value, 4, 4)

    def test_index_may_point_beyond_current_count_up_to_cap(self):
        # A 9-value list (valid for the 9-port default) may reference images beyond a 4-slot pool.
        self.assertEqual(self.impl.output_choices([1, 2, 3, 4, 5, 6, 7, 8, 9], 4), [1, 2, 3, 4, 5, 6, 7, 8, 9])
        with self.assertRaises(ValueError):
            self.impl.output_choices([1, 2, 3, 200], 4, 4)


class TestPinnedReferences(ImplTestCase):
    def test_pads_to_slot_count(self):
        self.assertEqual(self.impl.pinned_references({'pinned_outputs': '["a.png"]'}, 4), ['a.png', None, None, None])
        self.assertEqual(self.impl.pinned_references({}, 4), [None, None, None, None])

    def test_rejects_bad_entries(self):
        for value in ('["a.png", 5]', '["a.png", "b", "c", "d", "e"]', '{'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.impl.pinned_references({'pinned_outputs': value}, 4)


class TestPresetExcluded(ImplTestCase):
    def test_sorts_and_dedupes(self):
        self.assertEqual(self.impl.preset_excluded([3, 1, 1, 0], 4), [0, 1, 3])

    def test_rejects_bad_indices(self):
        for value in ([4], [-1], [1.5], [True], 'no', list(range(200))):
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.impl.preset_excluded(value, 4)


class TestPresetTitle(ImplTestCase):
    def test_accepts_strings_up_to_limit(self):
        self.assertEqual(self.impl.preset_title('x' * 512), 'x' * 512)
        self.assertEqual(self.impl.preset_title(''), '')

    def test_rejects_long_and_non_strings(self):
        for value in ('x' * 513, None, 5):
            with self.subTest(value=type(value)), self.assertRaises(ValueError):
                self.impl.preset_title(value)


if __name__ == '__main__':
    unittest.main()
