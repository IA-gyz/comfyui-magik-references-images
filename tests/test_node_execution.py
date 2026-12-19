"""Node contracts and execution: registration, INPUT_TYPES, validation, IS_CHANGED, load()."""
import unittest

import torch

from base import PackTestCase

ALL_CLASSES = ('Magik4ReferencesImages', 'Magik6ReferencesImages',
               'Magik8ReferencesImages', 'Magik9ReferencesImages')


class TestRegistration(PackTestCase):
    def test_mappings(self):
        self.assertEqual(sorted(self.pack.NODE_CLASS_MAPPINGS), sorted(ALL_CLASSES))
        self.assertEqual(sorted(self.pack.NODE_DISPLAY_NAME_MAPPINGS), sorted(ALL_CLASSES))
        self.assertEqual(self.pack.NODE_DISPLAY_NAME_MAPPINGS['Magik4ReferencesImages'], 'Magik 4 References Images')
        self.assertEqual(self.pack.WEB_DIRECTORY, './web')

    def test_class_attributes(self):
        for name, ports in zip(ALL_CLASSES, (4, 6, 8, 9)):
            cls = self.pack.NODE_CLASS_MAPPINGS[name]
            with self.subTest(node=name):
                self.assertEqual(cls.PORT_COUNT, ports)
                self.assertEqual(cls.CATEGORY, 'Magik/IO')
                self.assertEqual(cls.FUNCTION, 'load')
                self.assertTrue(cls.OUTPUT_NODE)
                self.assertEqual(cls.RETURN_TYPES, ('IMAGE',) * ports + ('STRING', 'STRING'))
                self.assertEqual(cls.RETURN_NAMES,
                                 tuple(f'Image {i}' for i in range(1, ports + 1)) + ('description', 'Name'))

    def test_input_types_scale_with_port_count(self):
        for name, ports in zip(ALL_CLASSES, (4, 6, 8, 9)):
            cls = self.pack.NODE_CLASS_MAPPINGS[name]
            spec = cls.INPUT_TYPES()
            with self.subTest(node=name):
                required = spec['required']
                self.assertEqual([k for k in required if k.startswith('reference_')],
                                 [f'reference_{i}' for i in range(1, ports + 1)])
                self.assertEqual([k for k in required if k.startswith('output_')],
                                 [f'output_{i}' for i in range(1, ports + 1)])
                self.assertIn('extra_references', required)
                optional = spec['optional']
                self.assertEqual([k for k in optional if k.startswith('image_')],
                                 [f'image_{i}' for i in range(1, ports + 1)])
                # Added after the first release: optional so older API-format workflows still validate.
                for key in ('title', 'description', 'pinned_outputs'):
                    self.assertIn(key, optional)

    def test_subclasses_share_the_base_implementation(self):
        base = self.pack.NODE_CLASS_MAPPINGS['Magik4ReferencesImages']
        for name in ALL_CLASSES[1:]:
            self.assertTrue(issubclass(self.pack.NODE_CLASS_MAPPINGS[name], base))


class TestValidateInputs(PackTestCase):
    def setUp(self):
        super().setUp()
        self.cls = self.pack.NODE_CLASS_MAPPINGS['Magik4ReferencesImages']
        self.image = self.make_image()

    def base_kwargs(self, **overrides):
        kwargs = {'reference_1': self.image, 'reference_2': self.image,
                  'reference_3': '', 'reference_4': '',
                  'extra_references': '[]',
                  'output_1': 1, 'output_2': 2, 'output_3': 0, 'output_4': 0}
        kwargs.update(overrides)
        return kwargs

    def test_valid(self):
        self.assertIs(self.cls.VALIDATE_INPUTS(**self.base_kwargs()), True)

    def test_connected_inputs_report_their_types(self):
        self.assertIs(self.cls.VALIDATE_INPUTS(input_types={'image_1': 'IMAGE'}, **self.base_kwargs()), True)
        result = self.cls.VALIDATE_INPUTS(input_types={'image_2': 'LATENT'}, **self.base_kwargs())
        self.assertIn('image_2', result)

    def test_rejects_bad_selections(self):
        result = self.cls.VALIDATE_INPUTS(**self.base_kwargs(output_1=5))
        self.assertIsInstance(result, str)

    def test_missing_file_is_reported_only_for_outputs_that_use_it(self):
        result = self.cls.VALIDATE_INPUTS(**self.base_kwargs(reference_1='testdata/gone.png'))
        self.assertIn('missing', result)
        # The same missing file is fine when no output selects it.
        self.assertIs(self.cls.VALIDATE_INPUTS(**self.base_kwargs(reference_1='', output_1=0)), True)

    def test_connected_input_overrides_a_missing_file(self):
        # Output 1 selects a deleted file, but image_1 is wired: validation must pass.
        self.assertIs(
            self.cls.VALIDATE_INPUTS(input_types={'image_1': 'IMAGE'},
                                     **self.base_kwargs(reference_1='testdata/gone.png')),
            True)

    def test_six_port_validation(self):
        cls = self.pack.NODE_CLASS_MAPPINGS['Magik6ReferencesImages']
        kwargs = {f'reference_{i}': self.image for i in range(1, 7)}
        kwargs.update({'extra_references': '[]', **{f'output_{i}': i for i in range(1, 7)}})
        self.assertIs(cls.VALIDATE_INPUTS(**kwargs), True)
        self.assertIsInstance(cls.VALIDATE_INPUTS(**{**kwargs, 'output_1': 9}), str)


class TestIsChanged(PackTestCase):
    def setUp(self):
        super().setUp()
        self.cls = self.pack.NODE_CLASS_MAPPINGS['Magik4ReferencesImages']
        self.image = self.make_image()

    def kwargs(self):
        return {'reference_1': self.image, 'reference_2': '', 'reference_3': '', 'reference_4': '',
                'extra_references': '[]', 'output_1': 1, 'output_2': 0, 'output_3': 0, 'output_4': 0}

    def test_stable_for_unchanged_content(self):
        self.assertEqual(self.cls.IS_CHANGED(**self.kwargs()), self.cls.IS_CHANGED(**self.kwargs()))

    def test_changes_with_file_content(self):
        before = self.cls.IS_CHANGED(**self.kwargs())
        self.write_input('testdata/' + self.image.split('/')[-1], b'\x89PNG different bytes')
        self.assertNotEqual(before, self.cls.IS_CHANGED(**self.kwargs()))

    def test_changes_with_selection(self):
        first = self.cls.IS_CHANGED(**self.kwargs())
        self.assertNotEqual(first, self.cls.IS_CHANGED(**{**self.kwargs(), 'output_1': 0}))

    def test_missing_file_does_not_raise(self):
        # VALIDATE_INPUTS reports it for outputs that use it; IS_CHANGED must not crash.
        kwargs = self.kwargs()
        kwargs['reference_1'] = 'testdata/gone.png'
        self.assertIsInstance(self.cls.IS_CHANGED(**kwargs), str)


class TestLoad(PackTestCase):
    def setUp(self):
        super().setUp()
        self.cls = self.pack.NODE_CLASS_MAPPINGS['Magik4ReferencesImages']
        self.image_a = self.make_image('a.png', (200, 30, 30), size=(4, 3))
        self.image_b = self.make_image('b.png', (30, 200, 30), size=(4, 3))

    def kwargs(self, **overrides):
        kwargs = {'reference_1': self.image_a, 'reference_2': self.image_b,
                  'reference_3': '', 'reference_4': '', 'extra_references': '[]',
                  'output_1': 1, 'output_2': 2, 'output_3': 0, 'output_4': 0,
                  'title': 'My title', 'description': 'My description', 'pinned_outputs': '[]'}
        kwargs.update(overrides)
        return kwargs

    def test_result_shape_and_pixel_values(self):
        output = self.cls().load(**self.kwargs())
        ui, result = output['ui'], output['result']
        self.assertEqual(len(result), 6)
        for tensor in result[:2]:
            self.assertEqual(tensor.shape, (1, 3, 4, 3))
            self.assertEqual(tensor.dtype, torch.float32)
        self.assertIsNone(result[2])  # outputs 3 and 4 select nothing
        self.assertIsNone(result[3])
        # The red reference (200, 30, 30) scaled to 0..1.
        self.assertAlmostEqual(result[0].max().item(), 200 / 255, places=5)
        self.assertAlmostEqual(result[0].min().item(), 30 / 255, places=5)
        self.assertEqual(result[4], 'My description')
        self.assertEqual(result[5], 'My title')
        self.assertEqual(len(ui['magik_inputs']), 4)

    def test_empty_outputs_return_none(self):
        result = self.cls().load(**self.kwargs())['result']
        self.assertIsNone(result[2])
        self.assertIsNone(result[3])

    def test_connected_input_wins_and_snapshots(self):
        connected = torch.full((2, 5, 6, 3), 0.25)  # batch of two
        output = self.cls().load(**self.kwargs(image_1=connected))
        result = output['result']
        # First batch image, channels untouched, no resizing.
        self.assertTrue(torch.equal(result[0], connected[:1]))
        self.assertEqual(result[0].shape, (1, 5, 6, 3))
        # The direct input is snapshotted for preview/preset capture.
        ui = output['ui']
        self.assertTrue(ui['magik_inputs'][0].startswith('magik_references_images/snapshots/'))
        self.assertEqual(ui['magik_inputs'][1], '')

    def test_connected_batch_of_one_is_accepted(self):
        connected = torch.zeros(1, 2, 2, 3)
        result = self.cls().load(**self.kwargs(image_2=connected))['result']
        self.assertTrue(torch.equal(result[1], connected))

    def test_rejects_empty_batch(self):
        with self.assertRaises(ValueError):
            self.cls().load(**self.kwargs(image_1=torch.zeros(0, 3, 4, 4)))

    def test_rejects_bad_tensor(self):
        with self.assertRaises(ValueError):
            self.cls().load(**self.kwargs(image_1=torch.zeros(3, 4)))  # 2-D: ndim != 4

    def test_shared_images_get_independent_tensors(self):
        # Both outputs show image A: editing one must not change the other.
        result = self.cls().load(**self.kwargs(output_2=1))['result']
        self.assertIsNot(result[0], result[1])
        result[0].add_(1.0)
        self.assertNotAlmostEqual(result[1].mean().item(), result[0].mean().item(), places=3)

    def test_pinned_output_overrides_selection(self):
        pinned = self.impl.json.dumps([self.image_b])
        result = self.cls().load(**self.kwargs(pinned_outputs=pinned))['result']
        self.assertTrue(torch.equal(result[0], result[1]))  # output 1 pinned to B, output 2 selects B

    def test_nine_port_node(self):
        cls = self.pack.NODE_CLASS_MAPPINGS['Magik9ReferencesImages']
        kwargs = {f'reference_{i}': self.image_a for i in range(1, 10)}
        kwargs.update({'extra_references': '[]',
                       **{f'output_{i}': (i if i <= 9 else 0) for i in range(1, 10)},
                       'title': '', 'description': '', 'pinned_outputs': '[]'})
        result = cls().load(**kwargs)['result']
        self.assertEqual(len(result), 11)
        self.assertIsNotNone(result[8])


if __name__ == '__main__':
    unittest.main()
