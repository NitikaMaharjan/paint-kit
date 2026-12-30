// Quick check of the canvas before the doodle classifier runs. It is synchronous, so the
// right navbar only switches to the classification view when there is something to classify.

const INK_THRESHOLD = 20;       // darker than this counts as drawn, same as ink_threshold in model_meta.json
const COLOR_TOLERANCE = 24;     // max difference between r, g and b for a pixel to still count as grey
const MAX_STRAY_PIXELS = 8;     // ignore a few odd pixels, e.g. jpeg noise
const BLACK_INK = 100;          // the darkest pixel of a black doodle is at least this dark (0 = white, 255 = black)
const MAX_FLAT_GREY_SHARE = 0.05; // of the drawn pixels; soft edges of real doodles stay around 0.01
const MAX_DARK_SHARE = 0.5;     // more dark pixels than this means a black background

/**
 * @param {HTMLCanvasElement} canvas
 * @returns {"blank" | "not-black-and-white" | "ok"}
 */
export function inspectCanvas(canvas) {
    const { width, height } = canvas;
    const { data } = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, width, height);

    const ink = new Uint8Array(width * height); // 0 = white, 255 = black
    let coloredPixels = 0, drawnPixels = 0, darkPixels = 0, darkest = 0;
    for (let i = 0, p = 0; i < ink.length; i++, p += 4) {
        const alpha = data[p + 3] / 255; // see-through pixels are shown on white
        const r = 255 - (255 - data[p]) * alpha;
        const g = 255 - (255 - data[p + 1]) * alpha;
        const b = 255 - (255 - data[p + 2]) * alpha;
        if (Math.max(r, g, b) - Math.min(r, g, b) > COLOR_TOLERANCE) coloredPixels++;
        ink[i] = Math.round(255 - (0.299 * r + 0.587 * g + 0.114 * b));
        if (ink[i] > darkest) darkest = ink[i];
        if (ink[i] > INK_THRESHOLD) drawnPixels++;
        if (ink[i] > 127) darkPixels++;
    }

    if (coloredPixels > MAX_STRAY_PIXELS) return "not-black-and-white";
    if (darkest <= INK_THRESHOLD) return "blank";
    if (darkest < BLACK_INK || darkPixels > ink.length * MAX_DARK_SHARE) return "not-black-and-white";

    // The soft edges of a black stroke are grey too, but only 1-2 pixels wide. A grey pixel
    // surrounded by the same grey is most likely part of a grey stroke or fill.
    let flatGreyPixels = 0;
    for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
            const i = y * width + x;
            const value = ink[i];
            if (value <= INK_THRESHOLD || value > 190) continue;
            let flat = true;
            for (let dy = -1; dy <= 1 && flat; dy++) {
                for (let dx = -1; dx <= 1 && flat; dx++) {
                    flat = Math.abs(ink[i + dy * width + dx] - value) <= 6;
                }
            }
            if (flat) flatGreyPixels++;
        }
    }
    return flatGreyPixels > drawnPixels * MAX_FLAT_GREY_SHARE ? "not-black-and-white" : "ok";
}
