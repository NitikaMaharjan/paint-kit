# Doodle classifier – 255×255, black doodle on white background

A small CNN for black-on-white doodles. It powers the **Classify Doodle** button in
the web app. It is fully separate from the `../28x28` model (white-on-black Quick
Draw bitmaps) and doesn't touch any of its files.

## How it fits together

```
doodles/ + unseen_doodles/  ──notebook──▶  models/doodle_classifier_255.keras
                                   │
                                   └──export──▶  frontend/public/doodle-classifier/
                                                 (model.json, weights, class_names.json, model_meta.json)

Browser: draw ─▶ Classify Doodle ─▶ src/doodle/preprocessDoodle.js ─▶ TensorFlow.js ─▶ right navbar
```

The model runs **in the browser** with TensorFlow.js, so the backend needs no changes.
TensorFlow.js only downloads the first time someone clicks the button.

## Data layout

```
255x255/
  class_names.txt          one class per line; this order defines the label ids
  doodles/<Class>/*.png    training data (~100 per class)
  unseen_doodles/<Class>/  final hold-out set (never used for training or model selection)
```

The source images are 254×254 8-bit grayscale PNGs. Any size, colour mode, or transparent PNG works.

## Train and update the web app (notebook)

```bash
cd doodle-classifier/255x255
source ../.venv/bin/activate
pip install -r requirements.txt   # only if something is missing
caffeinate -i jupyter notebook doodle_classifier_255.ipynb
```

Or open the notebook in VS Code with the `.venv` kernel, as with the 28×28 notebook. If you do,
run `caffeinate -i` in a separate terminal while it trains.

Run all cells. The notebook builds the dataset, trains, evaluates, and in its last cell
**exports the model into the frontend**. Refresh the web app and the button uses the new model.
Then commit `models/`, `reports/` and `frontend/public/doodle-classifier/`.

`caffeinate -i` stops the Mac from sleeping; sleep made some epochs of the 128 px
run take 16 minutes instead of 30 s. Training at 255 px uses about 2 GB of RAM (measured), so close the browser if
memory is tight. Expect roughly 1–2 hours for 70 classes on an M1 (estimate: about 4× the 128 px run).

The same steps also work from a terminal:

```bash
python build_dataset.py && python train.py && python export_tfjs.py
python predict.py path/to/drawing.png     # classify image files
```

## Adding classes

1. Add `doodles/<Class>/` (~100 images) and `unseen_doodles/<Class>/` (~5 images).
2. Append the name to `class_names.txt`. The order defines the label ids, so append rather than reorder.
3. Run the notebook again.

No code changes are needed, in Python or in the frontend. The web app reads the class list
and image size from the exported `class_names.json` / `model_meta.json`.

## Recommended color palettes

`colorpalettes/<Class>/<Class>.jpg` (or `.jpeg`) is the image behind the 12 colors shown under each guess.
The folder names must match `class_names.txt`; upper and lower case don't matter. The web app reads
the images from this folder (`frontend/src/doodle/doodlePalette.js`), so commit it, and add an image when
you add a class. A class without an image is still guessed, just without a palette.

## Settings (`config.py`)

| Setting | Value | Notes |
|---|---|---|
| `IMAGE_SIZE` | 255 | network input; the source PNGs are 254 px |
| `MAX_EPOCHS` | 50 | the best epoch (lowest validation loss) is kept, even if it isn't the last one |
| `BATCH_SIZE` | 32 | lower to 16 if you run out of memory |
| `EARLY_STOP_PATIENCE` | 12 | stop when validation loss hasn't improved for this many epochs |

After changing `IMAGE_SIZE`, re-run the whole notebook (dataset, training, export).

## Design decisions

**Preprocessing** (`preprocessing.py`, ported line by line to `frontend/src/doodle/preprocessDoodle.js`):
flatten transparency onto white → grayscale → crop to the ink → pad to a square with a 10%
margin → resize (Pillow BOX) → stretch contrast so the darkest ink is black.
Cropping makes the doodle's position and size on the 918×498 canvas irrelevant. The contrast stretch
makes grey dataset strokes and black or coloured canvas strokes look alike.
**If you change one of these files, change the other too.** They were checked to give identical
pixels on 30 test images, and the TF.js model matches Keras to within 1e-6.

**Model** (~395k parameters, 1.5 MB): `Rescaling(-1/255, +1)` (inverts black-on-white,
so the background is 0) → augmentation (flip, ±11° rotation, shift, zoom; training only) →
6 × [Conv3×3 → BatchNorm(momentum 0.9) → ReLU → MaxPool] (255 → 3 px) → GlobalAveragePooling
→ Dropout 0.4 → softmax. Also: random stroke thickening, L2, label smoothing,
ReduceLROnPlateau and early stopping.

*BatchNorm momentum 0.9, not the default 0.99:* with few steps per epoch the default running
statistics don't catch up, and the model then predicts one class for everything.

**Saved files:** `models/` holds the Keras model, `class_names.json` and `model_info.json`.
`reports/` holds metrics, confusion matrices, training curves and the split file list.
`processed/` holds the NumPy bitmaps, memory-mapped during training and regenerable at any time.

**Web export** (`export_tfjs.py`): a small hand-written converter to the TF.js "layers-model"
format instead of the `tensorflowjs` pip package, which has heavy dependencies that are hard to
install on M1 Macs. It skips the training-only augmentation layers.

**Windows note:** Keras 2.15 on Windows can't load `.keras` files saved on macOS or Linux
(it looks for `layers\conv2d` instead of `layers/conv2d`). Train and export on the Mac.

## Results so far

| Model | Test split | Unseen |
|---|---|---|
| 128 px, 70 classes (Mac, last epoch of 80) | 96.4% (1,050 images) | 98.0% (350 images) |
| 255 px, 5 classes (dev run, best epoch 44 of 50) | 97.3% (75 images) | 100% (25 images) |

The 255 px model hasn't been trained on all 70 classes yet. Run the notebook on the Mac to do that.
