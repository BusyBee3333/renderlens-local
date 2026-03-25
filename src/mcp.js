/**
 * mcp.js — MCP stdio server for renderlens-local
 * 
 * Tools:
 *   render     — render HTML/SVG to base64 screenshot
 *   render_svg — convenience SVG wrapper
 *   diff       — pixel diff between before/after
 */

const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const { render, filmstrip, closeBrowser } = require('./renderer');
const { diff } = require('./differ');

const server = new McpServer({
  name: 'renderlens-local',
  version: '1.0.0',
});

// Tool: render
server.tool(
  'render',
  'Render HTML or SVG code to a screenshot image. Supports animation-aware capture modes: "natural" (waits for animations, default), "freeze-end" (forces animations to final state), "instant" (immediate capture at t=0).',
  {
    code: z.string().describe('HTML or SVG string to render'),
    viewport_width: z.number().optional().default(1280).describe('Viewport width in pixels'),
    viewport_height: z.number().optional().default(800).describe('Viewport height in pixels'),
    quality: z.number().optional().default(85).describe('JPEG quality (1-100)'),
    fullPage: z.boolean().optional().default(false).describe('Capture full scrollable page'),
    animationMode: z.enum(['natural', 'freeze-end', 'instant']).optional().default('natural').describe('Animation capture mode'),
    screenshotDelay: z.number().optional().default(800).describe('Delay in ms before screenshot (natural mode)'),
  },
  async ({ code, viewport_width, viewport_height, quality, fullPage, animationMode, screenshotDelay }) => {
    try {
      const result = await render({
        code,
        viewport: { width: viewport_width, height: viewport_height },
        quality,
        fullPage,
        animationMode,
        screenshotDelay,
      });

      return {
        content: [
          {
            type: 'image',
            data: result.buffer.toString('base64'),
            mimeType: 'image/jpeg',
          },
          {
            type: 'text',
            text: JSON.stringify({
              meta: result.meta,
              consoleErrors: result.consoleErrors,
            }, null, 2),
          },
        ],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Render error: ${err.message}` }],
        isError: true,
      };
    }
  }
);

// Tool: render_svg
server.tool(
  'render_svg',
  'Convenience tool for rendering raw SVG. Wraps SVG in HTML boilerplate and renders with animationMode "natural" and screenshotDelay 1000ms — perfect for capturing CSS-animated SVGs as users actually see them.',
  {
    svg: z.string().describe('Raw SVG string (starting with <svg...)'),
    viewport_width: z.number().optional().default(1280).describe('Viewport width in pixels'),
    viewport_height: z.number().optional().default(800).describe('Viewport height in pixels'),
    quality: z.number().optional().default(85).describe('JPEG quality (1-100)'),
    screenshotDelay: z.number().optional().default(1000).describe('Delay in ms before screenshot'),
  },
  async ({ svg, viewport_width, viewport_height, quality, screenshotDelay }) => {
    try {
      const result = await render({
        code: svg,
        viewport: { width: viewport_width, height: viewport_height },
        quality,
        fullPage: false,
        animationMode: 'natural',
        screenshotDelay,
      });

      return {
        content: [
          {
            type: 'image',
            data: result.buffer.toString('base64'),
            mimeType: 'image/jpeg',
          },
          {
            type: 'text',
            text: JSON.stringify({
              meta: result.meta,
              consoleErrors: result.consoleErrors,
            }, null, 2),
          },
        ],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `SVG render error: ${err.message}` }],
        isError: true,
      };
    }
  }
);

// Tool: filmstrip
server.tool(
  'filmstrip',
  'Capture an animation as a multi-frame filmstrip. Takes N screenshots at evenly-spaced intervals and composites them into a single image strip. Perfect for visually verifying CSS animations play correctly — you can see opacity ramps, slide-ins, color transitions frame by frame.',
  {
    code: z.string().describe('HTML or SVG string to render'),
    viewport_width: z.number().optional().default(800).describe('Viewport width in pixels (per frame)'),
    viewport_height: z.number().optional().default(600).describe('Viewport height in pixels (per frame)'),
    quality: z.number().optional().default(85).describe('JPEG quality (1-100)'),
    frames: z.number().optional().default(6).describe('Number of frames to capture'),
    duration: z.number().optional().default(2000).describe('Total animation duration to capture in ms'),
    layout: z.enum(['horizontal', 'vertical', 'grid']).optional().default('horizontal').describe('Layout of the filmstrip'),
    showTimestamps: z.boolean().optional().default(true).describe('Overlay timestamp labels on each frame'),
  },
  async ({ code, viewport_width, viewport_height, quality, frames, duration, layout, showTimestamps }) => {
    try {
      const result = await filmstrip({
        code,
        viewport: { width: viewport_width, height: viewport_height },
        quality,
        frames,
        duration,
        layout,
        showTimestamps,
      });

      return {
        content: [
          {
            type: 'image',
            data: result.buffer.toString('base64'),
            mimeType: 'image/jpeg',
          },
          {
            type: 'text',
            text: JSON.stringify({
              meta: result.meta,
              frameDetails: result.frameDetails,
              consoleErrors: result.consoleErrors,
            }, null, 2),
          },
        ],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Filmstrip error: ${err.message}` }],
        isError: true,
      };
    }
  }
);

// Tool: diff
server.tool(
  'diff',
  'Pixel-diff two HTML/SVG code strings. Renders both, compares pixel-by-pixel, returns difference percentage and changed pixel count.',
  {
    before: z.string().describe('Before HTML/SVG code'),
    after: z.string().describe('After HTML/SVG code'),
    viewport_width: z.number().optional().default(1280).describe('Viewport width'),
    viewport_height: z.number().optional().default(800).describe('Viewport height'),
    animationMode: z.enum(['natural', 'freeze-end', 'instant']).optional().default('natural').describe('Animation capture mode'),
    screenshotDelay: z.number().optional().default(800).describe('Delay in ms before screenshot'),
  },
  async ({ before, after, viewport_width, viewport_height, animationMode, screenshotDelay }) => {
    try {
      const result = await diff({
        before,
        after,
        viewport: { width: viewport_width, height: viewport_height },
        animationMode,
        screenshotDelay,
      });

      return {
        content: [
          {
            type: 'image',
            data: result.diffBuffer.toString('base64'),
            mimeType: 'image/png',
          },
          {
            type: 'text',
            text: JSON.stringify({
              diffPercent: result.diffPercent,
              totalPixels: result.totalPixels,
              changedPixels: result.changedPixels,
              dimensions: { width: result.width, height: result.height },
            }, null, 2),
          },
        ],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Diff error: ${err.message}` }],
        isError: true,
      };
    }
  }
);

// Start MCP server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Server is now running on stdio
}

main().catch((err) => {
  console.error('MCP server error:', err);
  process.exit(1);
});

// Graceful shutdown
process.on('SIGTERM', async () => {
  await closeBrowser();
  process.exit(0);
});
process.on('SIGINT', async () => {
  await closeBrowser();
  process.exit(0);
});
