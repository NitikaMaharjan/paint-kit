"""Export the trained Keras model to TensorFlow.js for the web app.

    python export_tfjs.py                       # models/ -> frontend/public/doodle-classifier/
    python export_tfjs.py --out some/other/dir

Writes
  model.json               TF.js "layers-model" (topology + weights manifest)
  group1-shard1of1.bin     float32 weights
  class_names.json         label order (index -> class name)
  model_meta.json          image size + preprocessing settings the browser must use

Why a hand-written exporter instead of the `tensorflowjs` pip package: that package
pulls in heavy, version-pinned dependencies that are awkward to install on Apple
Silicon, while this model only uses a handful of standard layers. The training-only
augmentation layers (aug_*) are skipped: they do nothing at inference time and
TF.js does not implement them. Works for any number of classes / image size.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

import config

WEIGHTS_FILE = "group1-shard1of1.bin"


def _pair(v):
    return list(v) if isinstance(v, (list, tuple)) else [v, v]


def _layer_spec(layer) -> dict | None:
    """Keras layer -> TF.js layer config (None = skip the layer)."""
    kind = type(layer).__name__
    cfg = layer.get_config()
    base = {"name": layer.name, "trainable": False, "dtype": "float32"}

    if kind == "InputLayer" or layer.name.startswith("aug_") or kind.startswith("Random"):
        return None
    if kind == "Rescaling":
        return {"class_name": "Rescaling", "config": {**base, "scale": float(cfg["scale"]),
                                                      "offset": float(cfg["offset"])}}
    if kind == "Conv2D":
        return {"class_name": "Conv2D", "config": {
            **base, "filters": cfg["filters"], "kernel_size": _pair(cfg["kernel_size"]),
            "strides": _pair(cfg["strides"]), "padding": cfg["padding"],
            "data_format": "channels_last", "dilation_rate": _pair(cfg["dilation_rate"]),
            "activation": cfg["activation"], "use_bias": cfg["use_bias"]}}
    if kind == "BatchNormalization":
        axis = cfg["axis"]
        axis = axis[0] if isinstance(axis, (list, tuple)) else axis
        return {"class_name": "BatchNormalization", "config": {
            **base, "axis": int(axis), "momentum": float(cfg["momentum"]),
            "epsilon": float(cfg["epsilon"]), "center": cfg["center"], "scale": cfg["scale"]}}
    if kind == "Activation":
        return {"class_name": "Activation", "config": {**base, "activation": cfg["activation"]}}
    if kind == "MaxPooling2D":
        return {"class_name": "MaxPooling2D", "config": {
            **base, "pool_size": _pair(cfg["pool_size"]), "strides": _pair(cfg["strides"]),
            "padding": cfg["padding"], "data_format": "channels_last"}}
    if kind == "GlobalAveragePooling2D":
        return {"class_name": "GlobalAveragePooling2D", "config": {**base, "data_format": "channels_last"}}
    if kind == "Dropout":
        return {"class_name": "Dropout", "config": {**base, "rate": float(cfg["rate"])}}
    if kind == "Dense":
        return {"class_name": "Dense", "config": {
            **base, "units": cfg["units"], "activation": cfg["activation"], "use_bias": cfg["use_bias"]}}
    raise ValueError(f"export_tfjs: layer type {kind} ({layer.name}) is not supported - add it to _layer_spec")


def _weight_short_name(weight) -> str:
    # Keras 2: "block1_conv/kernel:0"; Keras 3: name "kernel" / path "block1_conv/kernel"
    return weight.name.split(":")[0].split("/")[-1]


def export(model_path: Path | None = None, out_dir: Path | None = None) -> Path:
    from tensorflow import keras

    model_path = Path(model_path) if model_path else config.output_paths()["models"] / config.MODEL_FILENAME
    out_dir = Path(out_dir) if out_dir else config.FRONTEND_MODEL_DIR
    out_dir.mkdir(parents=True, exist_ok=True)

    model = keras.models.load_model(model_path)
    class_names = config.load_json(model_path.parent / "class_names.json")
    info_path = model_path.parent / "model_info.json"
    info = config.load_json(info_path) if info_path.exists() else {}
    image_size = int(model.input_shape[1])

    layers_json, manifest, blobs = [], [], []
    for layer in model.layers:
        spec = _layer_spec(layer)
        if spec is None:
            continue
        if not layers_json:  # first layer carries the input shape
            spec["config"]["batch_input_shape"] = [None, image_size, image_size, 1]
        layers_json.append(spec)
        for weight, value in zip(layer.weights, layer.get_weights()):
            value = np.asarray(value, dtype="<f4")
            manifest.append({"name": f"{layer.name}/{_weight_short_name(weight)}",
                             "shape": list(value.shape), "dtype": "float32"})
            blobs.append(value.tobytes(order="C"))

    if layers_json[-1]["config"].get("units") != len(class_names):
        raise ValueError("Output size of the model does not match class_names.json")

    model_json = {
        "format": "layers-model",
        "generatedBy": "doodle-classifier/255x255/export_tfjs.py",
        "convertedBy": None,
        "modelTopology": {
            "class_name": "Sequential",
            "config": {"name": model.name, "layers": layers_json},
            "keras_version": "2.15.0",
            "backend": "tensorflow",
        },
        "weightsManifest": [{"paths": [WEIGHTS_FILE], "weights": manifest}],
    }
    with open(out_dir / "model.json", "w", encoding="utf-8") as f:
        json.dump(model_json, f)
    with open(out_dir / WEIGHTS_FILE, "wb") as f:
        for blob in blobs:
            f.write(blob)
    config.save_json(class_names, out_dir / "class_names.json")
    config.save_json({
        "image_size": image_size,
        "margin": info.get("margin", config.MARGIN),
        "ink_threshold": info.get("ink_threshold", config.INK_THRESHOLD),
        "num_classes": len(class_names),
        "input": "black doodle on white background, float32 0-255, shape [1, size, size, 1]",
    }, out_dir / "model_meta.json")

    size_kb = sum(len(b) for b in blobs) / 1024
    print(f"Exported {len(class_names)}-class, {image_size}px model ({size_kb:.0f} KB of weights) -> {out_dir}")
    return out_dir


def main(argv=None) -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--model", default=None, help="path to the .keras model (default: models/)")
    parser.add_argument("--out", default=None, help=f"output folder (default: {config.FRONTEND_MODEL_DIR})")
    args = parser.parse_args(argv)
    export(args.model, args.out)


if __name__ == "__main__":
    main()
