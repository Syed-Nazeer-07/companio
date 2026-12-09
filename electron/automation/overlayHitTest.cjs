'use strict';

/**
 * Pure DIP interactive-rect sanitization and mouse passthrough hit-testing
 * helpers shared by Electron main process and unit tests.
 */

function sanitizeInteractiveRects(rawRects, maxRects = 24) {
  if (!Array.isArray(rawRects)) return [];
  const cap = Number.isInteger(maxRects) && maxRects > 0 ? maxRects : 24;
  const cleaned = [];
  for (const rect of rawRects) {
    if (cleaned.length >= cap) break;
    if (
      !rect ||
      typeof rect !== 'object' ||
      !Number.isFinite(rect.x) ||
      !Number.isFinite(rect.y) ||
      !Number.isFinite(rect.width) ||
      !Number.isFinite(rect.height) ||
      rect.width <= 0 ||
      rect.height <= 0
    ) {
      continue;
    }
    cleaned.push({
      x: Math.floor(rect.x),
      y: Math.floor(rect.y),
      width: Math.ceil(rect.width),
      height: Math.ceil(rect.height)
    });
  }
  return cleaned;
}

function isPointInsideInteractiveRects(cursor, bounds, rects) {
  if (
    !cursor ||
    !bounds ||
    !Number.isFinite(cursor.x) ||
    !Number.isFinite(cursor.y) ||
    !Number.isFinite(bounds.x) ||
    !Number.isFinite(bounds.y) ||
    !Array.isArray(rects) ||
    rects.length === 0
  ) {
    return false;
  }

  const localX = cursor.x - bounds.x;
  const localY = cursor.y - bounds.y;
  for (const rect of rects) {
    if (
      !rect ||
      !Number.isFinite(rect.x) ||
      !Number.isFinite(rect.y) ||
      !Number.isFinite(rect.width) ||
      !Number.isFinite(rect.height) ||
      rect.width <= 0 ||
      rect.height <= 0
    ) {
      continue;
    }
    if (
      localX >= rect.x &&
      localX <= rect.x + rect.width &&
      localY >= rect.y &&
      localY <= rect.y + rect.height
    ) {
      return true;
    }
  }
  return false;
}

function shouldIgnoreOverlayMouse({ cursor, bounds, rects, dragging = false }) {
  if (dragging === true) return false;
  return !isPointInsideInteractiveRects(cursor, bounds, rects);
}

/**
 * Adaptive hit-testing cadence: keep 24ms responsiveness when dragging or when
 * the pointer approaches the overlay window, and back off to 120ms when far away.
 */
function computeOverlayPollDelayMs({
  cursor,
  bounds,
  dragging = false,
  activeHover = false,
  minMs = 24,
  idleMs = 120,
  proximityPx = 120
} = {}) {
  if (dragging === true || activeHover === true) return minMs;
  if (
    !cursor ||
    !bounds ||
    !Number.isFinite(cursor.x) ||
    !Number.isFinite(cursor.y) ||
    !Number.isFinite(bounds.x) ||
    !Number.isFinite(bounds.y) ||
    !Number.isFinite(bounds.width) ||
    !Number.isFinite(bounds.height)
  ) {
    return idleMs;
  }

  const nearX = cursor.x >= bounds.x - proximityPx && cursor.x <= bounds.x + bounds.width + proximityPx;
  const nearY = cursor.y >= bounds.y - proximityPx && cursor.y <= bounds.y + bounds.height + proximityPx;
  return nearX && nearY ? minMs : idleMs;
}

module.exports = {
  sanitizeInteractiveRects,
  isPointInsideInteractiveRects,
  shouldIgnoreOverlayMouse,
  computeOverlayPollDelayMs
};
