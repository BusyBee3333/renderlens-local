/**
 * renderer.js — Core Playwright rendering engine
 * 
 * Handles browser lifecycle, HTML/SVG wrapping, and animation-aware screenshots.
 * Shared by both REST server and MCP server.
 */

const { chromium } = require('playwright');

let browser = null;

const FREEZE_END_CSS = `
*, *::before, *::after {
  animation-delay: -9999s !important;
  animation-duration: 0.001s !important;
  animation-fill-mode: both !important;
  transition-duration: 0s !important;
  transition-delay: 0s !important;
}
`;

/**
 * Get or create the shared browser instance.
 */
async function getBrowser() {
  if (browser && browser.isConnected()) return browser;
  browser = await chromium.launch({
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });
  return browser;
}

/**
 * Shut down the browser cleanly.
 */
async function closeBrowser() {
  if (browser && browser.isConnected()) {
    await browser.close();
    browser = null;
  }
}

/**
 * Detect if input is raw SVG (starts with <svg).
 */
function isSvg(code) {
  return code.trimStart().toLowerCase().startsWith('<svg');
}

/**
 * Detect if input is a full HTML document (has <!doctype or <html).
 */
function isFullHtml(code) {
  const trimmed = code.trimStart().toLowerCase();
  return trimmed.startsWith('<!doctype') || trimmed.startsWith('<html');
}

/**
 * Wrap code in appropriate HTML boilerplate.
 */
function wrapCode(code) {
  const trimmed = code.trim();

  if (isSvg(trimmed)) {
    return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;background:transparent;display:flex;align-items:center;justify-content:center;min-height:100vh">
${trimmed}
</body>
</html>`;
  }

  if (isFullHtml(trimmed)) {
    return trimmed;
  }

  // HTML snippet — wrap with Tailwind CDN
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body style="margin:0">
${trimmed}
</body>
</html>`;
}

/**
 * Render HTML/SVG code to a screenshot buffer.
 * 
 * @param {Object} options
 * @param {string} options.code - HTML or SVG string
 * @param {Object} [options.viewport] - { width, height }
 * @param {number} [options.quality] - JPEG quality 1-100
 * @param {boolean} [options.fullPage] - Capture full page
 * @param {string} [options.animationMode] - "natural" | "freeze-end" | "instant"
 * @param {number} [options.screenshotDelay] - ms to wait (natural mode)
 * @returns {Promise<{ buffer: Buffer, consoleErrors: string[], meta: Object }>}
 */
async function render({
  code,
  viewport = { width: 1280, height: 800 },
  quality = 85,
  fullPage = false,
  animationMode = 'natural',
  screenshotDelay = 800,
} = {}) {
  const startTime = Date.now();
  const b = await getBrowser();
  const context = await b.newContext({
    viewport: { width: viewport.width || 1280, height: viewport.height || 800 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  const consoleErrors = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  page.on('pageerror', (err) => {
    consoleErrors.push(err.message);
  });

  const html = wrapCode(code);

  await page.setContent(html, { waitUntil: 'load' });

  // Animation mode handling
  switch (animationMode) {
    case 'natural':
      // Wait for animations to play, then capture mid-state
      if (screenshotDelay > 0) {
        await page.waitForTimeout(screenshotDelay);
      }
      break;

    case 'freeze-end':
      // Inject CSS to force all animations to their end state
      await page.addStyleTag({ content: FREEZE_END_CSS });
      await page.waitForTimeout(100); // Let DOM settle
      break;

    case 'instant':
      // No wait — screenshot immediately (t=0, the RenderLens bug behavior)
      break;

    default:
      // Default to natural
      if (screenshotDelay > 0) {
        await page.waitForTimeout(screenshotDelay);
      }
      break;
  }

  const buffer = await page.screenshot({
    type: 'jpeg',
    quality,
    fullPage,
  });

  const elapsed = Date.now() - startTime;

  await context.close();

  return {
    buffer,
    consoleErrors,
    meta: {
      width: viewport.width || 1280,
      height: viewport.height || 800,
      animationMode,
      screenshotDelay: animationMode === 'natural' ? screenshotDelay : 0,
      renderTimeMs: elapsed,
      sizeBytes: buffer.length,
    },
  };
}

/**
 * Capture a filmstrip of N frames at evenly-spaced intervals.
 * Returns a composite image (horizontal or vertical strip) showing animation progression.
 *
 * @param {Object} options
 * @param {string} options.code - HTML or SVG string
 * @param {Object} [options.viewport] - { width, height }
 * @param {number} [options.quality] - JPEG quality 1-100
 * @param {number} [options.frames] - Number of frames to capture (default 6)
 * @param {number} [options.duration] - Total animation duration to capture in ms (default 2000)
 * @param {string} [options.layout] - "horizontal" | "vertical" | "grid" (default "horizontal")
 * @param {boolean} [options.showTimestamps] - Overlay timestamp labels (default true)
 * @returns {Promise<{ buffer: Buffer, consoleErrors: string[], meta: Object, frameDetails: Object[] }>}
 */
async function filmstrip({
  code,
  viewport = { width: 800, height: 600 },
  quality = 85,
  frames = 6,
  duration = 2000,
  layout = 'horizontal',
  showTimestamps = true,
} = {}) {
  const sharp = require('sharp');
  const startTime = Date.now();
  const b = await getBrowser();
  const vw = viewport.width || 800;
  const vh = viewport.height || 600;
  const context = await b.newContext({
    viewport: { width: vw, height: vh },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  const consoleErrors = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(err.message));

  const html = wrapCode(code);
  await page.setContent(html, { waitUntil: 'load' });

  // Capture frames at evenly-spaced intervals
  const interval = frames > 1 ? duration / (frames - 1) : 0;
  const frameBuffers = [];
  const frameDetails = [];

  for (let i = 0; i < frames; i++) {
    const targetMs = Math.round(i * interval);

    if (i > 0) {
      // Wait the delta since last frame
      const prevMs = Math.round((i - 1) * interval);
      const delta = targetMs - prevMs;
      if (delta > 0) await page.waitForTimeout(delta);
    }

    const frameBuf = await page.screenshot({ type: 'png', fullPage: false });
    frameBuffers.push(frameBuf);
    frameDetails.push({
      frame: i + 1,
      timestampMs: targetMs,
      sizeBytes: frameBuf.length,
    });
  }

  await context.close();

  // Get dimensions of a single frame
  const firstMeta = await sharp(frameBuffers[0]).metadata();
  const fw = firstMeta.width;
  const fh = firstMeta.height;

  // Add timestamp labels if requested
  const labelledFrames = [];
  for (let i = 0; i < frameBuffers.length; i++) {
    if (showTimestamps) {
      const label = `${frameDetails[i].timestampMs}ms`;
      // Create a label bar below each frame
      const labelHeight = 40;
      const labelSvg = `<svg width="${fw}" height="${labelHeight}">
        <rect width="${fw}" height="${labelHeight}" fill="#1a1a2e"/>
        <text x="${fw/2}" y="${labelHeight/2 + 6}" 
              text-anchor="middle" 
              font-family="SF Mono, Monaco, Consolas, monospace" 
              font-size="22" 
              font-weight="bold"
              fill="#00d4ff">t = ${label}</text>
      </svg>`;
      const labelBuf = await sharp(Buffer.from(labelSvg)).png().toBuffer();

      // Stack frame + label vertically
      const combined = await sharp(frameBuffers[i])
        .extend({ bottom: labelHeight, background: { r: 26, g: 26, b: 46, alpha: 1 } })
        .composite([{ input: labelBuf, top: fh, left: 0 }])
        .png()
        .toBuffer();
      labelledFrames.push(combined);
    } else {
      labelledFrames.push(frameBuffers[i]);
    }
  }

  // Get dimensions of labelled frames
  const labelledMeta = await sharp(labelledFrames[0]).metadata();
  const lfw = labelledMeta.width;
  const lfh = labelledMeta.height;

  // Compose the filmstrip based on layout
  let compositeWidth, compositeHeight, composites;
  const gap = 4; // gap between frames

  if (layout === 'vertical') {
    compositeWidth = lfw;
    compositeHeight = lfh * frames + gap * (frames - 1);
    composites = labelledFrames.map((buf, i) => ({
      input: buf,
      top: i * (lfh + gap),
      left: 0,
    }));
  } else if (layout === 'grid') {
    const cols = Math.ceil(Math.sqrt(frames));
    const rows = Math.ceil(frames / cols);
    compositeWidth = lfw * cols + gap * (cols - 1);
    compositeHeight = lfh * rows + gap * (rows - 1);
    composites = labelledFrames.map((buf, i) => ({
      input: buf,
      top: Math.floor(i / cols) * (lfh + gap),
      left: (i % cols) * (lfw + gap),
    }));
  } else {
    // horizontal (default)
    compositeWidth = lfw * frames + gap * (frames - 1);
    compositeHeight = lfh;
    composites = labelledFrames.map((buf, i) => ({
      input: buf,
      top: 0,
      left: i * (lfw + gap),
    }));
  }

  // Create the composite image
  const strip = await sharp({
    create: {
      width: compositeWidth,
      height: compositeHeight,
      channels: 4,
      background: { r: 26, g: 26, b: 46, alpha: 1 },
    },
  })
    .composite(composites)
    .jpeg({ quality })
    .toBuffer();

  const elapsed = Date.now() - startTime;

  return {
    buffer: strip,
    consoleErrors,
    meta: {
      width: compositeWidth,
      height: compositeHeight,
      frames,
      duration,
      layout,
      renderTimeMs: elapsed,
      sizeBytes: strip.length,
      frameWidth: fw,
      frameHeight: fh,
    },
    frameDetails,
  };
}

module.exports = { render, filmstrip, getBrowser, closeBrowser, wrapCode, isSvg };
