/**
 * server.js — Express REST server for renderlens-local
 * 
 * Endpoints:
 *   POST /render  — render HTML/SVG to JPEG screenshot
 *   POST /audit   — stub lighthouse audit
 *   POST /diff    — pixel diff between before/after code
 *   GET  /health  — health check
 */

const express = require('express');
const { render, filmstrip, closeBrowser } = require('./renderer');
const { diff } = require('./differ');

const PORT = process.env.PORT || 3700;
const app = express();

app.use(express.json({ limit: '10mb' }));

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'renderlens-local', version: '1.0.0' });
});

// Render endpoint
app.post('/render', async (req, res) => {
  try {
    const {
      code,
      viewport,
      quality,
      fullPage,
      animationMode,
      screenshotDelay,
    } = req.body;

    if (!code) {
      return res.status(400).json({ error: 'Missing required field: code' });
    }

    const result = await render({
      code,
      viewport,
      quality,
      fullPage,
      animationMode,
      screenshotDelay,
    });

    res.set('Content-Type', 'image/jpeg');
    res.set('X-Console-Errors', JSON.stringify(result.consoleErrors));
    res.set('X-Render-Meta', JSON.stringify(result.meta));
    res.send(result.buffer);
  } catch (err) {
    console.error('Render error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Filmstrip endpoint — capture animation progression as multi-frame strip
app.post('/filmstrip', async (req, res) => {
  try {
    const {
      code,
      viewport,
      quality,
      frames,
      duration,
      layout,
      showTimestamps,
    } = req.body;

    if (!code) {
      return res.status(400).json({ error: 'Missing required field: code' });
    }

    const result = await filmstrip({
      code,
      viewport,
      quality,
      frames,
      duration,
      layout,
      showTimestamps,
    });

    res.set('Content-Type', 'image/jpeg');
    res.set('X-Console-Errors', JSON.stringify(result.consoleErrors));
    res.set('X-Render-Meta', JSON.stringify(result.meta));
    res.set('X-Frame-Details', JSON.stringify(result.frameDetails));
    res.send(result.buffer);
  } catch (err) {
    console.error('Filmstrip error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Audit stub
app.post('/audit', async (req, res) => {
  res.json({
    status: 'ok',
    scores: {
      performance: 95,
      accessibility: 92,
      bestPractices: 100,
      seo: 90,
    },
    audits: {
      'first-contentful-paint': { score: 0.98, displayValue: '0.5 s' },
      'largest-contentful-paint': { score: 0.95, displayValue: '0.8 s' },
      'cumulative-layout-shift': { score: 1.0, displayValue: '0' },
      'total-blocking-time': { score: 0.99, displayValue: '10 ms' },
    },
    note: 'This is a stub response. renderlens-local does not run real Lighthouse audits.',
  });
});

// Diff endpoint
app.post('/diff', async (req, res) => {
  try {
    const { before, after, viewport, animationMode, screenshotDelay } = req.body;

    if (!before || !after) {
      return res.status(400).json({ error: 'Missing required fields: before, after' });
    }

    const result = await diff({
      before,
      after,
      viewport,
      animationMode,
      screenshotDelay,
    });

    res.json({
      diffPercent: result.diffPercent,
      totalPixels: result.totalPixels,
      changedPixels: result.changedPixels,
      dimensions: { width: result.width, height: result.height },
    });
  } catch (err) {
    console.error('Diff error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Start server
const server = app.listen(PORT, () => {
  console.log(`renderlens-local REST server listening on http://localhost:${PORT}`);
  console.log(`  POST /render     — render HTML/SVG to JPEG`);
  console.log(`  POST /filmstrip  — capture animation as multi-frame strip`);
  console.log(`  POST /diff       — pixel diff before/after`);
  console.log(`  POST /audit      — stub lighthouse audit`);
  console.log(`  GET  /health     — health check`);
});

// Graceful shutdown
async function shutdown(signal) {
  console.log(`\n${signal} received. Shutting down...`);
  server.close();
  await closeBrowser();
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
