/*
 * Copyright (c) 2026 Shadi Kabajah. All Rights Reserved.
 * This code is proprietary and confidential. Unauthorized copying,
 * modification, or distribution is strictly prohibited.
 */

// -------------------------
// Project Saturn
// skabajah
// created 2026-02-28
// last update 2026-12-26
// v23
// -------------------------

// --- State ---
let channels = [];
let currentIndex = 0;
let lastIndex = 0;               // for wrap detection
let isMenuVisible = true;
let menuTimer;
let loadingFallbackTimer = null; // 15s safety timer
let isLoading = false;
let hls = null;                  // active Hls instance
let hlsLevelHandler = null;      // tracked LEVEL_SWITCHED handler
let dash = null;                 // active dash.js instance
let audioPlayer = null;          // active radio <audio> element
let resizeRecoveryTimer = null;  // [FIX 5] debounced resize recovery

// --- Elements ---
const app = document.getElementById('app');
const player = document.getElementById('videoPlayer');
const menuBar = document.getElementById('menuBar');
const wrapper = document.getElementById('videoWrapper');

// --- Config ---
const MAX_HEIGHT = 720;
const MIN_HEIGHT = 480;

const M3U_URL = 'https://gist.githubusercontent.com/skabajah/ac96fc383152824c0d1951aab3f4ad0a/raw/saturn.m3u8';

const LOADING_FALLBACK_MS = 15000;

// fixed radio-cover grid dimensions (must match CSS)
const COVER_COLS = 8;
const COVER_ROWS = 5;

// ══════════════════════════════════════════════════════════
// Helpers
// ══════════════════════════════════════════════════════════

function isM3U8(url) {
  return /\.m3u8(\?|#|$)/i.test(url || '');
}

function isMPD(url) {
  return /\.mpd(\?|#|$)/i.test(url || '');
}

// classify a masked worker URL into hls | dash | radio
// extension first (upstream truth), then the worker path segment.
function classifyMasked(url) {
  const u = String(url || '');
  if (/\.mpd(\?|#|$)/i.test(u)) return 'dash';
  if (/\.m3u8(\?|#|$)/i.test(u)) return 'hls';
  if (/\/dash\//i.test(u))  return 'dash';
  if (/\/hls\//i.test(u))   return 'hls';
  if (/\/radio\//i.test(u)) return 'radio';
  return null;
}

function safeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    return new URL(s, location.href).href;
  } catch {
    return '';
  }
}

function logoForRender(raw) {
  const normalised = safeUrl(raw);
  if (normalised) return normalised;
  return String(raw || '').trim();
}

// --- Radio player lifecycle ---
function createRadioPlayer() {
  if (audioPlayer) return audioPlayer;
  audioPlayer = document.createElement('audio');
  audioPlayer.preload = 'none';
  audioPlayer.style.display = 'none';
  document.body.appendChild(audioPlayer);
  return audioPlayer;
}

function destroyRadioPlayer() {
  if (!audioPlayer) return;
  audioPlayer.oncanplay = null;
  audioPlayer.onerror = null;
  audioPlayer.onplay = null;
  audioPlayer.onpause = null;
  try {
    audioPlayer.pause();
    audioPlayer.removeAttribute('src');
    audioPlayer.load();
    audioPlayer.remove();
  } catch { /* no-op */ }
  audioPlayer = null;
}

function stopRadio() {
  destroyRadioPlayer();
}

// --- Menu show/hide + timeout ---
function showMenu() {
  isMenuVisible = true;
  menuBar.classList.remove('hidden');
  resetMenuTimer();
}

function hideMenu() {
  if (isLoading) return;
  isMenuVisible = false;
  menuBar.classList.add('hidden');
  clearTimeout(menuTimer);
}

function resetMenuTimer() {
  clearTimeout(menuTimer);
  menuTimer = setTimeout(() => hideMenu(), 3500);
}

// --- Loading state helpers ---
function beginLoading() {
  isLoading = true;
  clearTimeout(loadingFallbackTimer);
}

function endLoading() {
  isLoading = false;
  clearTimeout(loadingFallbackTimer);
  loadingFallbackTimer = null;
}

function armLoadingFallback(myIndex) {
  clearTimeout(loadingFallbackTimer);
  loadingFallbackTimer = setTimeout(() => {
    if (currentIndex === myIndex && isLoading) {
      endLoading();
      showMenu();
    }
  }, LOADING_FALLBACK_MS);
}

// ══════════════════════════════════════════════════════════
// Resolution bounds for multi-variant HLS
// ══════════════════════════════════════════════════════════
function applyResolutionBounds(myHls, minHeight, maxHeight) {
  const levels = (myHls && myHls.levels) || [];
  if (levels.length <= 1) return;

  let capIndex = -1;
  let capHeight = 0;
  for (let i = 0; i < levels.length; i++) {
    const h = levels[i].height || 0;
    if (h <= maxHeight && h > capHeight) {
      capHeight = h;
      capIndex = i;
    }
  }
  if (capIndex >= 0) myHls.autoLevelCapping = capIndex;

  if (!minHeight || minHeight <= 0) return;
  let floorIndex = -1;
  let floorHeight = Infinity;
  for (let i = 0; i < levels.length; i++) {
    const h = levels[i].height || 0;
    if (h >= minHeight && h < floorHeight) {
      floorHeight = h;
      floorIndex = i;
    }
  }
  if (floorIndex < 0) return;

  if (hlsLevelHandler) {
    myHls.off(Hls.Events.LEVEL_SWITCHED, hlsLevelHandler);
    hlsLevelHandler = null;
  }
  hlsLevelHandler = (e, data) => {
    // [FIX 2] guard against re-issuing the same switch every LEVEL_SWITCHED
    if (data.level < floorIndex && myHls.nextLevel !== floorIndex) {
      myHls.nextLevel = floorIndex;
    }
  };
  myHls.on(Hls.Events.LEVEL_SWITCHED, hlsLevelHandler);
}

// ══════════════════════════════════════════════════════════
// Radio cover (DOM only; styling lives in CSS)
// fixed 8x5 synchronous build — no layout reads, no rAF
// ══════════════════════════════════════════════════════════
function clearRadioCover() {
  const existing = document.getElementById('radioCover');
  if (existing) existing.remove();
}

function applyPosterForChannel(ch) {
  clearRadioCover();
  if (!ch.isRadio) return;
  const logo = logoForRender(ch.logo);
  if (!logo) return;

  const cover = document.createElement('div');
  cover.id = 'radioCover';
  cover.setAttribute('aria-hidden', 'true');

  const black = document.createElement('div');
  black.className = 'rc-black';

  const grid = document.createElement('div');
  grid.className = 'rc-grid';

  cover.appendChild(black);
  cover.appendChild(grid);

  if (menuBar && menuBar.parentNode === app) {
    app.insertBefore(cover, menuBar);
  } else {
    app.appendChild(cover);
  }

  // 8x5 = 40 tiles, built synchronously
  const frag = document.createDocumentFragment();
  for (let i = 0; i < COVER_COLS * COVER_ROWS; i++) {
    const row = Math.floor(i / COVER_COLS);
    const col = i % COVER_COLS;

    const tile = document.createElement('div');
    tile.className = 'rc-tile';

    if ((row + col) % 2 === 0) {
      const img = document.createElement('img');
      img.src = logo;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      tile.appendChild(img);
    }
    frag.appendChild(tile);
  }
  grid.appendChild(frag);

  return cover;
}

// ══════════════════════════════════════════════════════════
// [FIX 6] Heavy-source notice (1080p+ single-variant, e.g. cbc)
// Bare <div id="heavyNotice"> — styling is left to CSS.
// ══════════════════════════════════════════════════════════
function buildHeavyNotice() {
  const el = document.createElement('div');
  el.id = 'heavyNotice';
  // el.textContent = 'Slow source — may take longer to start';
  el.innerHTML = 'Slow source — may take longer to start<br>مصدر بطيء — قد يستغرق وقتاً أطول للبدء';
  return el;
}

function showHeavyNotice() {
  if (document.getElementById('heavyNotice')) return;
  const host = (typeof wrapper !== 'undefined' && wrapper) || app || document.body;
  host.appendChild(buildHeavyNotice());
}

function clearHeavyNotice() {
  const existing = document.getElementById('heavyNotice');
  if (existing) existing.remove();
}

// ══════════════════════════════════════════════════════════
// Core teardown / channel change
// ══════════════════════════════════════════════════════════
// [FIX 3] single named canplay handler, add/removeEventListener instead of
// overwriting player.oncanplay across playHls/playDash/clearLast.
function onPlayerCanPlay() {
  const myIndex = currentPlayIndex;
  if (myIndex == null || currentIndex !== myIndex) return;
  // [FIX 4] explicit clear (endLoading already does this, belt-and-braces)
  clearTimeout(loadingFallbackTimer);
  loadingFallbackTimer = null;
  // [FIX 6] hide heavy notice once playback starts
  clearHeavyNotice();
  endLoading();
  showMenu();
  resetMenuTimer();
}

let currentPlayIndex = null; // [FIX 3] index for the active canplay handler

function clearLast() {
  clearRadioCover();
  // [FIX 6] destroy heavy notice on every channel move
  clearHeavyNotice();
  stopRadio();
  endLoading();

  if (hls) {
    try {
      hls.off(Hls.Events.ERROR);
      hls.off(Hls.Events.MANIFEST_PARSED);
      if (hlsLevelHandler) {
        hls.off(Hls.Events.LEVEL_SWITCHED, hlsLevelHandler);
        hlsLevelHandler = null;
      }
      hls.destroy();
    } catch { /* no-op */ }
    hls = null;
  }

  if (dash) {
    try { dash.reset(); } catch { /* no-op */ }
    dash = null;
  }

  // [FIX 3] remove listener instead of nulling oncanplay
  player.removeEventListener('canplay', onPlayerCanPlay);
  player.onerror = null;
  currentPlayIndex = null;

  try {
    player.pause();
    player.removeAttribute('src');
    player.load();
  } catch { /* no-op */ }
}

function changeChannel(delta) {
  if (!channels.length) return;
  currentIndex = (currentIndex + delta + channels.length) % channels.length;
  playCurrentChannel();
  showMenu();
}

// ══════════════════════════════════════════════════════════
// Radio stream resolution — ONLY for extensionless radio URLs
// headers-only sniff with AbortController (never reads audio body)
// ══════════════════════════════════════════════════════════
async function resolveRadioUrl(ch) {
  const streamUrl = (ch.url || '').trim();
  if (!streamUrl) throw new Error('empty url');

  const controller = new AbortController();
  let res;
  try {
    res = await fetch(streamUrl, {
      method: 'GET',
      cache: 'no-cache',
      signal: controller.signal
    });
  } catch (err) {
    controller.abort();
    throw err;
  }

  const ct = (res.headers.get('content-type') || '').toLowerCase();

  if (ct.includes('mpegurl') || ct.includes('vnd.apple') || ct.includes('m3u8')) {
    try {
      const text = await res.text();
      const first = text.split(/\r?\n/).map(l => l.trim()).find(l => l && !l.startsWith('#'));
      if (first) {
        const resolved = new URL(first, streamUrl).href;
        return { url: resolved, isHls: true };
      }
      return { url: streamUrl, isHls: true };
    } catch {
      return { url: streamUrl, isHls: true };
    }
  }

  try { controller.abort(); } catch { /* no-op */ }
  return { url: streamUrl, isHls: false };
}

// ══════════════════════════════════════════════════════════
// Audio playback (plain radio streams)
// ══════════════════════════════════════════════════════════
function playAudioStream(streamUrl, myIndex) {
  const ap = createRadioPlayer();
  ap.src = streamUrl;

  ap.oncanplay = () => {
    if (currentIndex !== myIndex) return;
    endLoading();
    showMenu();
    resetMenuTimer();
  };

  ap.onerror = () => {
    if (currentIndex !== myIndex) return;
    console.error('Radio stream error:', {
      url: ap.currentSrc || ap.src,
      code: ap.error?.code,
      message: ap.error?.message
    });
    endLoading();
    showMenu();
    destroyRadioPlayer();
  };

  ap.play().catch((err) => {
    if (currentIndex !== myIndex) return;
    console.warn('Radio play() rejected:', err);
    endLoading();
    showMenu();
  });
}

// ══════════════════════════════════════════════════════════
// Video playback — HLS (hls.js)
// ══════════════════════════════════════════════════════════
function playHls(ch, myIndex) {
  const url = ch.url;
  if (!url) {
    endLoading();
    showMenu();
    return;
  }

  currentPlayIndex = myIndex;               // [FIX 3]
  player.addEventListener('canplay', onPlayerCanPlay); // [FIX 3]

  if (window.Hls && Hls.isSupported()) {
    const myHls = new Hls({ enableWorker: true, lowLatencyMode: true });
    hls = myHls;

    myHls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (hls !== myHls || currentIndex !== myIndex) return;

      // [FIX 6] detect heavy source — flag only, no cap, no stream change
      const heights = (myHls.levels || []).map(l => l.height || 0);
      const maxHeight = Math.max(0, ...heights);
      ch.isHeavy = !ch.isRadio && maxHeight >= 1080;
      if (ch.isHeavy) showHeavyNotice();

      // audio-only HLS (radio) has no video levels to cap
      if (!ch.isRadio) applyResolutionBounds(myHls, MIN_HEIGHT, MAX_HEIGHT);
      player.play().catch(() => {});
    });

    myHls.on(Hls.Events.ERROR, (event, data) => {
      if (!data.fatal) return;
      if (hls !== myHls || currentIndex !== myIndex) return;
      console.error('HLS FAILED:', data);
      endLoading();
      showMenu();
    });

    myHls.loadSource(url);
    myHls.attachMedia(player);
  } else {
    player.src = url;
    player.play().catch(() => {
      if (currentIndex !== myIndex) return;
      endLoading();
      showMenu();
    });
  }
}

// ══════════════════════════════════════════════════════════
// Video playback — DASH (dash.js)
// ══════════════════════════════════════════════════════════
function playDash(ch, myIndex) {
  const url = ch.url;
  if (!url) {
    endLoading();
    showMenu();
    return;
  }

  currentPlayIndex = myIndex;               // [FIX 3]
  player.addEventListener('canplay', onPlayerCanPlay); // [FIX 3]

  if (window.dashjs) {
    const myDash = dashjs.MediaPlayer().create();
    dash = myDash;

    myDash.on('error', (e) => {
      if (dash !== myDash || currentIndex !== myIndex) return;
      if (e?.error?.fatal) {
        console.error('DASH FAILED:', e);
        endLoading();
        showMenu();
      }
    });

    myDash.initialize(player, url, true);
  } else {
    player.src = url;
    player.play().catch(() => {
      if (currentIndex !== myIndex) return;
      endLoading();
      showMenu();
    });
  }
}

// ══════════════════════════════════════════════════════════
// Main dispatch
// v21: start the stream first, defer cover + highlight to the next frame
// ══════════════════════════════════════════════════════════
function playCurrentChannel() {
  const ch = channels[currentIndex];
  if (!ch) return;

  try {
    localStorage.setItem('saturn_last_channel_index', String(currentIndex));
  } catch { /* storage may be disabled */ }

  // 1. Video critical path — synchronous, first
  clearLast();
  beginLoading();

  const myIndex = currentIndex;
  armLoadingFallback(myIndex);

  if (ch.route === 'dash') {
    playDash(ch, myIndex);
  } else if (ch.route === 'hls') {
    playHls(ch, myIndex);
  } else if (ch.route === 'radio') {
    playAudioStream(ch.url, myIndex);
  } else if (ch.needsResolve) {
    resolveRadioUrl(ch)
      .then(({ url, isHls }) => {
        if (currentIndex !== myIndex) return;
        if (isHls) playHls({ ...ch, url }, myIndex);
        else playAudioStream(url, myIndex);
      })
      .catch(err => {
        if (currentIndex !== myIndex) return;
        console.error('Radio resolve failed:', err);
        playAudioStream(ch.url, myIndex);
      });
  } else {
    playAudioStream(ch.url, myIndex);
  }

  // 2. Menu/cover graphics — deferred one frame (single rAF, no doubling)
  //    Guarded so rapid zaps don't build stale UI.
  requestAnimationFrame(() => {
    if (currentIndex !== myIndex) return;
    applyPosterForChannel(ch);
    highlightChannel();
  });
}

// ══════════════════════════════════════════════════════════
// [FIX 5] Resize recovery — conservative (A)
// Debounced; only nudges hls.js to recover media if the element
// is stalled/paused. Never calls playCurrentChannel().
// ══════════════════════════════════════════════════════════
window.addEventListener('resize', () => {
  clearTimeout(resizeRecoveryTimer);
  resizeRecoveryTimer = setTimeout(() => {
    if (!hls) return;
    if (player.readyState < 2 || player.paused) {
      try { hls.recoverMediaError(); } catch { /* no-op */ }
    }
  }, 300);
});

// ══════════════════════════════════════════════════════════
// Highlight & scroll
// v21: instant scroll (no smooth animation queue) + batched wrap reads
// ══════════════════════════════════════════════════════════
function highlightChannel() {
  const items = Array.from(menuBar.querySelectorAll('.channel'));
  items.forEach((el, i) => el.classList.toggle('active', i === currentIndex));

  const active = items[currentIndex];
  if (!active) return;

  const wrapped =
    (lastIndex === items.length - 1 && currentIndex === 0) ||
    (lastIndex === 0 && currentIndex === items.length - 1);
  lastIndex = currentIndex;

  if (wrapped) {
    // Batched layout reads BEFORE any style write (one reflow, not three)
    const menuBarWidth = menuBar.offsetWidth;
    const activeOffsetLeft = active.offsetLeft;
    const activeWidth = active.offsetWidth;
    const maxScroll = menuBar.scrollWidth - menuBarWidth;

    const originalBehavior = menuBar.style.scrollBehavior;
    menuBar.style.scrollBehavior = 'auto';

    let targetScroll = activeOffsetLeft - (menuBarWidth / 2) + (activeWidth / 2);
    targetScroll = Math.max(0, Math.min(targetScroll, maxScroll));
    menuBar.scrollLeft = targetScroll;

    menuBar.style.scrollBehavior = originalBehavior;

    menuBar.classList.add('wrap-pulse');
    setTimeout(() => menuBar.classList.remove('wrap-pulse'), 300);
  } else {
    // v21: instant scroll — no smooth animation to queue or lag behind
    active.scrollIntoView({
      behavior: 'auto',
      inline: 'center',
      block: 'nearest'
    });
  }
}

function ensureMenuVisible() {
  if (!isMenuVisible) {
    showMenu();
    return false;
  }
  return true;
}

// ══════════════════════════════════════════════════════════
// Keyboard / Remote
// ══════════════════════════════════════════════════════════
document.addEventListener('keydown', e => {
  const handled = [
    'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
    'Enter', ' ', 'Escape', 'Backspace',
    'f', 'F', 'PageUp', 'PageDown'
  ];
  if (handled.includes(e.key)) e.preventDefault();

  switch (e.key) {
    case 'ArrowLeft':
    case 'PageUp':
      if (!ensureMenuVisible()) break;
      changeChannel(-1);
      break;

    case 'ArrowRight':
    case 'PageDown':
      if (!ensureMenuVisible()) break;
      changeChannel(1);
      break;

    case 'ArrowUp':
      toggleFullscreen();
      break;

    case 'ArrowDown':
      isMenuVisible ? hideMenu() : showMenu();
      break;

    case 'Enter':
    case ' ':
      if (!ensureMenuVisible()) break;
      playCurrentChannel();
      break;

    case 'Escape':
    case 'Backspace':
      hideMenu();
      break;

    case 'f':
    case 'F':
      if (document.documentElement.requestFullscreen) toggleFullscreen();
      break;
  }
});

// ══════════════════════════════════════════════════════════
// Click / Touch
// ══════════════════════════════════════════════════════════
document.addEventListener('click', e => {
  showMenu();
  const chEl = e.target.closest('.channel');
  if (!chEl) return;

  const items = Array.from(menuBar.querySelectorAll('.channel'));
  const idx = items.indexOf(chEl);
  if (idx >= 0) {
    currentIndex = idx;
    playCurrentChannel();
  }
});

let startX = 0, startY = 0;

document.addEventListener('touchstart', e => {
  startX = e.touches[0].clientX;
  startY = e.touches[0].clientY;
}, { passive: true });

document.addEventListener('touchend', e => {
  showMenu();
  const dx = e.changedTouches[0].clientX - startX;
  const dy = e.changedTouches[0].clientY - startY;

  if (Math.abs(dx) > Math.abs(dy)) {
    if (dx > 50) changeChannel(-1);
    else if (dx < -50) changeChannel(1);
  }
}, { passive: true });

// ══════════════════════════════════════════════════════════
// M3U loading
// precompute isRadio / hasHlsExt / hasDashExt / needsResolve / route
// from masked worker URLs (/hls/, /dash/, /radio/)
// ══════════════════════════════════════════════════════════
async function loadM3U() {
  channels = [];

  try {
    const res = await fetch(M3U_URL, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const lines = text.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.startsWith('#EXTINF')) continue;

      const logo = line.match(/tvg-logo="([^"]*)"/)?.[1] || '';
      const group = line.match(/group-title="([^"]*)"/)?.[1] || '';
      const name = line.split(',').slice(1).join(',').trim() || 'Unknown';
      const url = (lines[i + 1] || '').trim();

      if (/^https?:\/\//i.test(url)) {
        const m = name.match(/^\s*(\d+)\s*[\)\-\.:]?\s*/);
        const n = m ? parseInt(m[1], 10) : NaN;
        const isRadio = Number.isFinite(n) && n >= 80 && n <= 89;

        const kind = classifyMasked(url);          // 'hls' | 'dash' | 'radio' | null
        const hasHlsExt  = kind === 'hls';
        const hasDashExt = kind === 'dash';
        const needsResolve = isRadio && !kind;
        const route = kind || (isRadio ? 'radio' : 'hls');

        channels.push({
          name, logo, group, url,
          isRadio, hasHlsExt, hasDashExt, needsResolve, route
        });
        i++; // skip URL line
      }
    }
  } catch (err) {
    console.error('Failed to load M3U:', err);
  }

  const saved = Number(localStorage.getItem('saturn_last_channel_index'));
  if (Number.isInteger(saved) && saved >= 0 && saved < channels.length) {
    currentIndex = saved;
    lastIndex = saved;
  } else {
    currentIndex = 0;
    lastIndex = 0;
  }

  buildMenuBar();
  highlightChannel();
  playCurrentChannel();
  showMenu();
}

// ══════════════════════════════════════════════════════════
// Menu builder (group boxes) — no innerHTML injection of user data
// ══════════════════════════════════════════════════════════
function buildMenuBar() {
  menuBar.innerHTML = '';

  const groups = new Map();
  channels.forEach((ch, idx) => {
    const g = (ch.group || 'Other').trim() || 'Other';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push({ ch, idx });
  });

  const frag = document.createDocumentFragment();

  for (const [groupName, list] of groups.entries()) {
    const box = document.createElement('div');
    box.className = 'group-box';

    const title = document.createElement('div');
    title.className = 'group-title';
    title.textContent = groupName;

    const row = document.createElement('div');
    row.className = 'group-row';

    list.forEach(({ ch, idx }) => {
      const div = document.createElement('div');
      div.className = 'channel';

      const match = (ch.name || '').match(/^(\d+)\)\s*(.*)/);
      const num = match ? match[1] : '';
      const label = match ? match[2] : (ch.name || '');

      const logo = logoForRender(ch.logo);
      if (logo) {
        div.style.setProperty('--logo', `url('${logo}')`);
      }

      const numEl = document.createElement('div');
      numEl.className = 'num';
      numEl.textContent = num;

      const frameEl = document.createElement('div');
      frameEl.className = 'frame';
      if (logo) {
        const img = document.createElement('img');
        img.src = logo;
        img.alt = '';
        img.decoding = 'async';
        frameEl.appendChild(img);
      }

      const nameEl = document.createElement('div');
      nameEl.className = 'name';
      nameEl.textContent = label;

      div.appendChild(numEl);
      div.appendChild(frameEl);
      div.appendChild(nameEl);

      div.addEventListener('click', () => {
        currentIndex = idx;
        playCurrentChannel();
      });

      row.appendChild(div);
    });

    box.appendChild(title);
    box.appendChild(row);
    frag.appendChild(box);
  }

  menuBar.appendChild(frag);
}

// ══════════════════════════════════════════════════════════
// Fullscreen
// ══════════════════════════════════════════════════════════
function toggleFullscreen() {
  if (!document.fullscreenElement) {
    app.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
}

document.addEventListener('fullscreenchange', () => {
  document.body.style.cursor = document.fullscreenElement ? 'none' : 'default';
});

// ══════════════════════════════════════════════════════════
// Cleanup
// ══════════════════════════════════════════════════════════
window.addEventListener('beforeunload', () => {
  clearTimeout(menuTimer);
  clearTimeout(loadingFallbackTimer);
  clearTimeout(resizeRecoveryTimer);       // [FIX 5]
  if (hls) hls.destroy();
  if (dash) { try { dash.reset(); } catch { /* no-op */ } }
  try {
    player.pause();
    player.currentTime = 0;
  } catch { /* no-op */ }
  destroyRadioPlayer();
});

// --- Init ---
loadM3U();