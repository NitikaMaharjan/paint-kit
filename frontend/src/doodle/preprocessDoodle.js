// Turns canvas pixels into the exact input format the doodle model was trained on.
//
// This is a line-by-line port of doodle-classifier/255x255/preprocessing.py
// (preprocess_image). Training and prediction MUST use the same steps, so if you
// change one, change the other too.
//
// Output: Float32Array of size*size values, black doodle on white background,
// 0 (ink) .. 255 (background) - the model inverts/normalises internally.

// RGBA -> grayscale exactly like Pillow's convert("L") (ITU-R 601-2 luma, fixed-point).
const toGray = (r, g, b) => (r * 19595 + g * 38470 + b * 7471 + 0x8000) >> 16;

// Pillow's BOX resample for one axis (ImagingResample precompute_coeffs + box filter).
const boxCoefficients = (inSize, outSize) => {
    const scale = inSize / outSize;
    const filterScale = Math.max(scale, 1);
    const support = 0.5 * filterScale;
    const coeffs = [];
    for (let xx = 0; xx < outSize; xx++) {
        const center = (xx + 0.5) * scale;
        const xmin = Math.max(Math.trunc(center - support + 0.5), 0);
        const xmax = Math.min(Math.trunc(center + support + 0.5), inSize);
        const idx = [];
        for (let x = xmin; x < xmax; x++) {
            const t = (x - center + 0.5) / filterScale;
            if (t > -0.5 && t <= 0.5) idx.push(x);
        }
        coeffs.push(idx);
    }
    return coeffs;
};

// Area-average resize of a square uint8 image (two passes, rounding in between, like Pillow).
const resizeBox = (src, side, size) => {
    const coeffs = boxCoefficients(side, size);
    const tmp = new Uint8ClampedArray(side * size); // horizontal pass: side rows x size cols
    for (let y = 0; y < side; y++) {
        for (let xx = 0; xx < size; xx++) {
            const idx = coeffs[xx];
            let sum = 0;
            for (let k = 0; k < idx.length; k++) sum += src[y * side + idx[k]];
            tmp[y * size + xx] = Math.floor(sum / idx.length + 0.5);
        }
    }
    const out = new Uint8ClampedArray(size * size); // vertical pass
    for (let yy = 0; yy < size; yy++) {
        const idx = coeffs[yy];
        for (let x = 0; x < size; x++) {
            let sum = 0;
            for (let k = 0; k < idx.length; k++) sum += tmp[idx[k] * size + x];
            out[yy * size + x] = Math.floor(sum / idx.length + 0.5);
        }
    }
    return out;
};

/**
 * @param {Uint8ClampedArray} rgba  pixels from ctx.getImageData(...).data
 * @param {number} width
 * @param {number} height
 * @param {{size: number, margin: number, inkThreshold: number}} options (from model_meta.json)
 * @returns {{pixels: Float32Array, isBlank: boolean}}
 */
export function preprocessDoodle(rgba, width, height, { size, margin, inkThreshold }) {
    // 1. flatten transparency onto white, grayscale, convert to "ink" (0 = paper)
    const ink = new Uint8ClampedArray(width * height);
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let i = 0, p = 0; i < ink.length; i++, p += 4) {
        const a = rgba[p + 3];
        let r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
        if (a < 255) { // composite over white
            r = Math.round((r * a + 255 * (255 - a)) / 255);
            g = Math.round((g * a + 255 * (255 - a)) / 255);
            b = Math.round((b * a + 255 * (255 - a)) / 255);
        }
        const value = 255 - toGray(r, g, b);
        ink[i] = value;
        if (value > inkThreshold) { // 2. bounding box of the ink
            const x = i % width, y = (i - x) / width;
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
        }
    }

    if (x1 < 0) { // nothing drawn
        return { pixels: new Float32Array(size * size).fill(255), isBlank: true };
    }

    // 3. crop and pad to a square with a margin, doodle centred
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const side = Math.round(Math.max(w, h) * (1 + 2 * margin));
    const square = new Uint8ClampedArray(side * side);
    const offY = Math.floor((side - h) / 2), offX = Math.floor((side - w) / 2);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            square[(y + offY) * side + (x + offX)] = ink[(y + y0) * width + (x + x0)];
        }
    }

    // 4. resize to the model's input size
    const small = resizeBox(square, side, size);

    // 5. stretch contrast so the darkest ink becomes pure black, back to black-on-white
    let peak = 0;
    for (let i = 0; i < small.length; i++) if (small[i] > peak) peak = small[i];
    const pixels = new Float32Array(size * size);
    const gain = peak > 0 ? 255 / peak : 1;
    for (let i = 0; i < small.length; i++) {
        const v = Math.min(Math.max(small[i] * gain, 0), 255);
        pixels[i] = Math.floor(255 - v);
    }
    return { pixels, isBlank: false };
}
