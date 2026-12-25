import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { formatPrice } from '../../src/lib/api.js';

test('formatPrice returns exact en-US currency output and caches Intl.NumberFormat per currency', () => {
  const OriginalNumberFormat = Intl.NumberFormat;
  let constructed = 0;

  Intl.NumberFormat = function TrackedNumberFormat(...args) {
    constructed += 1;
    return new OriginalNumberFormat(...args);
  };

  try {
    assert.equal(formatPrice(120), '$120.00');
    assert.equal(formatPrice(120, 'USD'), '$120.00');
    assert.equal(formatPrice(48.5, 'USD'), '$48.50');
    assert.equal(constructed, 1, 'Expected USD formatter to be constructed once');

    assert.equal(formatPrice(120, 'EUR'), '€120.00');
    assert.equal(formatPrice(19.99, 'EUR'), '€19.99');
    assert.equal(constructed, 2, 'Expected EUR formatter to be constructed once');
  } finally {
    Intl.NumberFormat = OriginalNumberFormat;
  }
});

test('64 cached formatPrice calls complete in under 1 ms', () => {
  // Warm cache for USD
  formatPrice(120);

  // Measure median of 5 runs of 64 calls to avoid GC/JIT jitter
  const durations = [];
  for (let run = 0; run < 5; run += 1) {
    const start = performance.now();
    for (let i = 0; i < 64; i += 1) {
      formatPrice(40 + i);
    }
    durations.push(performance.now() - start);
  }
  durations.sort((a, b) => a - b);
  const medianMs = durations[Math.floor(durations.length / 2)];
  assert.ok(medianMs < 1, `Expected 64 formatPrice calls to take < 1 ms, got ${medianMs.toFixed(3)} ms`);
});
