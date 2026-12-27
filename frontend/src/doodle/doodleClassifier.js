// Runs the doodle classifier in the browser with TensorFlow.js (no backend needed).
//
// The model files are produced by doodle-classifier/255x255 (notebook / export_tfjs.py)
// into frontend/public/doodle-classifier/. Class names and the input size are read
// from those files, so retraining with more classes needs no change here.

import { preprocessDoodle } from "./preprocessDoodle";

const MODEL_DIR = "/doodle-classifier";

let loadingPromise = null; // the model is loaded once, on the first classification

const loadClassifier = () => {
    if (!loadingPromise) {
        loadingPromise = (async () => {
            // TensorFlow.js is only downloaded when the user first clicks "Classify Doodle".
            const tf = await import("@tensorflow/tfjs");
            const [model, classNames, meta] = await Promise.all([
                tf.loadLayersModel(`${MODEL_DIR}/model.json`),
                fetch(`${MODEL_DIR}/class_names.json`).then((res) => res.json()),
                fetch(`${MODEL_DIR}/model_meta.json`).then((res) => res.json()),
            ]);
            return { tf, model, classNames, meta };
        })();
        loadingPromise.catch(() => { loadingPromise = null; }); // allow a retry after a failure
    }
    return loadingPromise;
};

/**
 * Classify what is drawn on a canvas.
 * @param {HTMLCanvasElement} canvas
 * @param {number} topK number of guesses to return
 * @returns {Promise<{isBlank: boolean, predictions: {label: string, probability: number}[]}>}
 */
export async function classifyCanvas(canvas, topK = 5) {
    const { tf, model, classNames, meta } = await loadClassifier();

    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const { pixels, isBlank } = preprocessDoodle(data, width, height, {
        size: meta.image_size,
        margin: meta.margin,
        inkThreshold: meta.ink_threshold,
    });
    if (isBlank) {
        return { isBlank: true, predictions: [] };
    }

    const probabilities = tf.tidy(() => {
        const input = tf.tensor4d(pixels, [1, meta.image_size, meta.image_size, 1]);
        return model.predict(input).dataSync();
    });

    const predictions = Array.from(probabilities, (probability, index) => ({ label: classNames[index], probability }))
        .sort((a, b) => b.probability - a.probability)
        .slice(0, topK);
    return { isBlank: false, predictions };
}
