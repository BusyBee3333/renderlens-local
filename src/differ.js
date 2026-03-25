/**
 * differ.js — Pixel diff logic using pixelmatch + pngjs
 * 
 * Renders two code strings and computes pixel-level difference.
 */

const { PNG } = require('pngjs');
const pixelmatchModule = require('pixelmatch');
const pixelmatch = pixelmatchModule.default || pixelmatchModule;
const { render } = require('./renderer');

/**
 * Convert a JPEG buffer to PNG raw pixels via Playwright page screenshot as PNG.
 * Since we need raw pixel data, we'll re-render as PNG internally.
 */
async function renderToPng({ code, viewport, animationMode, screenshotDelay }) {
  // We need PNG for pixelmatch, so we do a custom render
  const { chromium } = require('playwright');
  const { getBrowser, wrapCode } = require('./renderer');

  const b = await getBrowser();
  const context = await b.newContext({
    viewport: { width: viewport?.width || 1280, height: viewport?.height || 800 },
    deviceScaleFactor: 1, // 1x for diff to keep sizes consistent
  });
  const page = await context.newPage();
  const html = wrapCode(code);
  await page.setContent(html, { waitUntil: 'load' });

  switch (animationMode || 'natural') {
    case 'natural':
      await page.waitForTimeout(screenshotDelay || 800);
      break;
    case 'freeze-end':
      await page.addStyleTag({
        content: `*, *::before, *::after {
          animation-delay: -9999s !important;
          animation-duration: 0.001s !important;
          animation-fill-mode: both !important;
          transition-duration: 0s !important;
          transition-delay: 0s !important;
        }`
      });
      await page.waitForTimeout(100);
      break;
    case 'instant':
      break;
  }

  const buffer = await page.screenshot({ type: 'png', fullPage: false });
  await context.close();
  return buffer;
}

/**
 * Diff two code strings.
 * 
 * @param {Object} options
 * @param {string} options.before - Before HTML/SVG code
 * @param {string} options.after - After HTML/SVG code
 * @param {Object} [options.viewport] - { width, height }
 * @param {string} [options.animationMode] - Animation mode for both renders
 * @param {number} [options.screenshotDelay] - Delay in ms
 * @returns {Promise<{ diffPercent: number, totalPixels: number, changedPixels: number, diffBuffer: Buffer }>}
 */
async function diff({
  before,
  after,
  viewport = { width: 1280, height: 800 },
  animationMode = 'natural',
  screenshotDelay = 800,
} = {}) {
  const [beforePng, afterPng] = await Promise.all([
    renderToPng({ code: before, viewport, animationMode, screenshotDelay }),
    renderToPng({ code: after, viewport, animationMode, screenshotDelay }),
  ]);

  const img1 = PNG.sync.read(beforePng);
  const img2 = PNG.sync.read(afterPng);

  const width = Math.min(img1.width, img2.width);
  const height = Math.min(img1.height, img2.height);

  // Crop both images to the same size if needed
  const crop = (img, w, h) => {
    if (img.width === w && img.height === h) return img.data;
    const cropped = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y++) {
      img.data.copy(cropped, y * w * 4, y * img.width * 4, y * img.width * 4 + w * 4);
    }
    return cropped;
  };

  const data1 = crop(img1, width, height);
  const data2 = crop(img2, width, height);

  const diffImg = new PNG({ width, height });
  const changedPixels = pixelmatch(data1, data2, diffImg.data, width, height, {
    threshold: 0.1,
  });

  const totalPixels = width * height;
  const diffPercent = totalPixels > 0 ? (changedPixels / totalPixels) * 100 : 0;

  const diffBuffer = PNG.sync.write(diffImg);

  return {
    diffPercent: Math.round(diffPercent * 100) / 100,
    totalPixels,
    changedPixels,
    diffBuffer,
    width,
    height,
  };
}

module.exports = { diff };
