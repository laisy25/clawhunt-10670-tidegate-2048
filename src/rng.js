/* TIDEGATE 2048 — deterministic seed helpers.
 * Original code for ClawHunt #10670. MIT licensed (see LICENSE).
 * The same algorithm is reimplemented in the independent Python oracle.
 */
(function (global) {
  'use strict';

  class Mulberry32 {
    constructor(seed) {
      this.state = (Number(seed) >>> 0);
    }

    next() {
      this.state = (this.state + 0x6D2B79F5) >>> 0;
      let t = this.state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
  }

  function fnv1a32(text) {
    let h = 0x811C9DC5;
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }

  function seedFromString(text) {
    return fnv1a32(String(text));
  }

  // Fixed salt/version keeps "daily tide" seeds stable across releases.
  function dailySeed(dateStr) {
    return fnv1a32('TIDEGATE-2048:1:' + String(dateStr));
  }

  // Asia/Shanghai is UTC+8 all year. No DST, so shift into UTC and slice.
  function shanghaiDateString(date) {
    const d = date instanceof Date ? date : new Date(date);
    const shifted = new Date(d.getTime() + 8 * 60 * 60 * 1000);
    return shifted.toISOString().slice(0, 10);
  }

  function parseSeed(input) {
    if (typeof input === 'number' && Number.isFinite(input)) {
      return input >>> 0;
    }
    const s = String(input == null ? '' : input).trim();
    if (/^0x[0-9a-f]+$/i.test(s)) return parseInt(s, 16) >>> 0;
    if (/^\d+$/.test(s)) return parseInt(s, 10) >>> 0;
    return seedFromString(s);
  }

  function hexSeed(seed) {
    return '0x' + (seed >>> 0).toString(16).toUpperCase().padStart(8, '0');
  }

  function randomSeed() {
    const c = global.crypto;
    if (c && typeof c.getRandomValues === 'function') {
      const a = new Uint32Array(1);
      c.getRandomValues(a);
      return a[0] >>> 0;
    }
    return (Date.now() ^ Math.floor(Math.random() * 0x100000000)) >>> 0;
  }

  const api = {
    Mulberry32,
    fnv1a32,
    seedFromString,
    dailySeed,
    shanghaiDateString,
    parseSeed,
    hexSeed,
    randomSeed,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.TidegateRNG = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
