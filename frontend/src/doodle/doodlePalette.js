// Recommends 12 colors for a guessed doodle, taken from its image in
// doodle-classifier/255x255/colorpalettes/<Class>/<Class>.jpg (or .jpeg).
//
// Unlike the K-means in GenerateColorPalette.jsx this one
//   - ignores white and black, so the white background doesn't end up in the palette. The greys
//     and pale tints where an outline fades into the background are ignored too
//   - compares colors in CIELAB with CIEDE2000, i.e. how different they look to the eye
//   - never returns two similar colors. If the image has fewer than 12 clearly different
//     colors, the rest are matching colors derived from the ones that were found.

// Vite finds the images when the app starts or is built. New images need no code change.
const imageFiles = import.meta.glob(
    "../../../doodle-classifier/255x255/colorpalettes/*/*.{jpg,jpeg,JPG,JPEG}",
    { query: "?url", import: "default" }
);

const normalizeName = (name) => name.trim().toLowerCase();

const imageLoaders = {}; // class name -> function that resolves to the image url
for (const [path, load] of Object.entries(imageFiles)) {
    const folder = normalizeName(path.split("/").at(-2));
    const file = normalizeName(path.split("/").at(-1).replace(/\.[^.]+$/, ""));
    if (!imageLoaders[folder] || file === folder) imageLoaders[folder] = load;
}

const PALETTE_SIZE = 12;
const MAX_IMAGE_SIDE = 140;     // the image is scaled down to this before clustering
const CLUSTERS = 28;            // more than 12, because similar clusters are dropped afterwards
const ITERATIONS = 15;
const MIN_CLUSTER_SHARE = 0.003; // smaller clusters are noise
const EDGE_DIFFERENCE = 12;     // neighbouring pixels that differ more than this are on an edge
const MIN_GREY_SHARE = 0.08;    // greys must cover this much of the image ...
const MAX_GREYS = 2;            // ... and there are never more than this many in a palette
const MIN_DIFFERENCE = 14;      // CIEDE2000; around 2 is barely visible

/* color conversions (sRGB, D65) */
const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const labF = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (t * 24389 / 27 + 16) / 116);
const labInverseF = (t) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) * 27 / 24389);

const rgbToLab = (red, green, blue) => {
    const r = toLinear(red / 255), g = toLinear(green / 255), b = toLinear(blue / 255);
    const x = labF((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
    const y = labF(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const z = labF((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};

const labToRgb = ([l, a, b]) => { // values outside 0..255 mean the color cannot be shown on a screen
    const fy = (l + 16) / 116;
    const x = labInverseF(fy + a / 500) * 0.95047, y = labInverseF(fy), z = labInverseF(fy - b / 200) * 1.08883;
    return [
        3.2406 * x - 1.5372 * y - 0.4986 * z,
        -0.9689 * x + 1.8758 * y + 0.0415 * z,
        0.0557 * x - 0.2040 * y + 1.0570 * z,
    ].map((v) => Math.round(toGamma(v) * 255));
};

const rgbToHex = (rgb) => "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();

const chroma = (lab) => Math.hypot(lab[1], lab[2]);

const isGrey = (lab) => chroma(lab) < 9;

const isWhiteOrBlack = (lab) => lab[0] < 18 || (lab[0] < 28 && chroma(lab) < 12) || (lab[0] > 88 && chroma(lab) < 14);

// CIEDE2000 color difference
export const colorDifference = (lab1, lab2) => {
    const rad = Math.PI / 180;
    const meanC = (chroma(lab1) + chroma(lab2)) / 2;
    const g = 0.5 * (1 - Math.sqrt(meanC ** 7 / (meanC ** 7 + 25 ** 7)));
    const a1 = lab1[1] * (1 + g), a2 = lab2[1] * (1 + g);
    const c1 = Math.hypot(a1, lab1[2]), c2 = Math.hypot(a2, lab2[2]);
    const h1 = c1 === 0 ? 0 : (Math.atan2(lab1[2], a1) / rad + 360) % 360;
    const h2 = c2 === 0 ? 0 : (Math.atan2(lab2[2], a2) / rad + 360) % 360;

    let dh = c1 * c2 === 0 ? 0 : h2 - h1;
    if (dh > 180) dh -= 360;
    if (dh < -180) dh += 360;
    let meanH = h1 + h2;
    if (c1 * c2 !== 0) {
        if (Math.abs(h1 - h2) <= 180) meanH /= 2;
        else meanH = meanH < 360 ? (meanH + 360) / 2 : (meanH - 360) / 2;
    }

    const dL = lab2[0] - lab1[0], dC = c2 - c1;
    const dH = 2 * Math.sqrt(c1 * c2) * Math.sin(dh / 2 * rad);
    const l = (lab1[0] + lab2[0]) / 2, c = (c1 + c2) / 2;
    const t = 1 - 0.17 * Math.cos((meanH - 30) * rad) + 0.24 * Math.cos(2 * meanH * rad)
        + 0.32 * Math.cos((3 * meanH + 6) * rad) - 0.2 * Math.cos((4 * meanH - 63) * rad);
    const sL = 1 + 0.015 * (l - 50) ** 2 / Math.sqrt(20 + (l - 50) ** 2);
    const sC = 1 + 0.045 * c;
    const sH = 1 + 0.015 * c * t;
    const rT = -2 * Math.sqrt(c ** 7 / (c ** 7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((meanH - 275) / 25) ** 2)) * rad);
    return Math.sqrt((dL / sL) ** 2 + (dC / sC) ** 2 + (dH / sH) ** 2 + rT * (dC / sC) * (dH / sH));
};

const squaredDistance = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;

// K-means in CIELAB. The first centroid is the average pixel and each next one is the pixel
// farthest from the centroids so far, so the same image always gives the same palette.
const runKMeansClustering = (pixels) => {
    const average = [0, 1, 2].map((k) => pixels.reduce((sum, p) => sum + p[k], 0) / pixels.length);
    const centroids = [average];
    const nearest = pixels.map((p) => squaredDistance(p, average));
    while (centroids.length < CLUSTERS) {
        let farthest = 0;
        for (let i = 1; i < pixels.length; i++) if (nearest[i] > nearest[farthest]) farthest = i;
        if (nearest[farthest] < 1) break; // the image has fewer colors than clusters
        const centroid = pixels[farthest];
        centroids.push(centroid);
        for (let i = 0; i < pixels.length; i++) nearest[i] = Math.min(nearest[i], squaredDistance(pixels[i], centroid));
    }

    let counts = [];
    for (let iteration = 0; iteration < ITERATIONS; iteration++) {
        const sums = centroids.map(() => [0, 0, 0]);
        counts = centroids.map(() => 0);
        for (const p of pixels) {
            let best = 0, bestDistance = Infinity;
            for (let c = 0; c < centroids.length; c++) {
                const distance = squaredDistance(p, centroids[c]);
                if (distance < bestDistance) { bestDistance = distance; best = c; }
            }
            counts[best]++;
            for (let k = 0; k < 3; k++) sums[best][k] += p[k];
        }
        let movement = 0;
        for (let c = 0; c < centroids.length; c++) {
            if (counts[c] === 0) continue;
            const moved = sums[c].map((sum) => sum / counts[c]);
            movement += squaredDistance(moved, centroids[c]);
            centroids[c] = moved;
        }
        if (movement < 0.5) break;
    }
    return centroids.map((lab, c) => ({ lab, share: counts[c] / pixels.length }));
};

/**
 * @param {Uint8ClampedArray} rgba pixels from ctx.getImageData(...).data
 * @param {number} width image width in pixels
 * @returns {string[]} 12 hex colors, the most dominant one last because palettes are shown in reverse
 */
export function generatePalette(rgba, width) {
    const labs = [];
    for (let p = 0; p < rgba.length; p += 4) labs.push(rgbToLab(rgba[p], rgba[p + 1], rgba[p + 2]));

    const isOnEdge = (i) => [i - 1, i + 1, i - width, i + width].some((n) => (
        labs[n] && squaredDistance(labs[i], labs[n]) > EDGE_DIFFERENCE ** 2
    ));
    const usable = labs.map((lab, i) => i).filter((i) => rgba[i * 4 + 3] >= 128 && !isWhiteOrBlack(labs[i]));
    const smooth = usable.filter((i) => !isOnEdge(i));
    // a very detailed image can be almost only edges, then all of its colors are used
    const pixels = (smooth.length >= usable.length * 0.15 ? smooth : usable.filter((i) => !isGrey(labs[i]))).map((i) => labs[i]);

    const palette = [];
    const addIfDifferent = (lab) => {
        const rgb = labToRgb(lab);
        if (palette.length >= PALETTE_SIZE || rgb.some((v) => v < 0 || v > 255)) return;
        const shown = rgbToLab(...rgb);
        if (isGrey(shown) && palette.filter((color) => isGrey(color.lab)).length >= MAX_GREYS) return;
        if (isWhiteOrBlack(shown) || palette.some((color) => colorDifference(color.lab, shown) < MIN_DIFFERENCE)) return;
        palette.push({ lab: shown, hex: rgbToHex(rgb) });
    };

    // 1. colors of the image: large areas and vivid colors first
    if (pixels.length >= 30) {
        runKMeansClustering(pixels)
            .filter((cluster) => cluster.share >= (isGrey(cluster.lab) ? MIN_GREY_SHARE : MIN_CLUSTER_SHARE))
            .map((cluster) => ({ ...cluster, score: Math.sqrt(cluster.share) * (0.3 + chroma(cluster.lab) / 60) }))
            .sort((a, b) => b.score - a.score)
            .forEach((cluster) => addIfDifferent(cluster.lab));
    }

    // 2. not enough different colors: add matching ones, starting with the closest hues
    if (palette.length < PALETTE_SIZE) {
        const vivid = palette.filter((color) => chroma(color.lab) >= 15).slice(0, 3).map((color) => color.lab);
        const bases = vivid.length !== 0 ? vivid : [[60, -10, -38]]; // a soft blue for images without any color
        for (const turn of [0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180]) {
            for (const base of bases) {
                const hue = Math.atan2(base[2], base[1]) + turn * Math.PI / 180;
                for (const l of [base[0], 72, 48, 84, 34]) {
                    for (const c of [Math.max(chroma(base), 35), 28]) {
                        addIfDifferent([l, c * Math.cos(hue), c * Math.sin(hue)]);
                    }
                }
            }
        }
    }
    return palette.map((color) => color.hex).reverse();
}

const loadImage = (url) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load " + url));
    img.src = url;
});

const paletteCache = {}; // class name -> colors

/**
 * @param {string} label class name of the guessed doodle
 * @returns {Promise<string[]>} 12 hex colors, or an empty array when the class has no usable image
 */
export async function getDoodlePalette(label) {
    const name = normalizeName(label);
    if (paletteCache[name]) return paletteCache[name];
    if (!imageLoaders[name]) return [];
    try {
        const img = await loadImage(await imageLoaders[name]());
        const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        paletteCache[name] = generatePalette(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width);
        return paletteCache[name];
    } catch {
        return []; // the guess is still shown, just without a palette
    }
}
