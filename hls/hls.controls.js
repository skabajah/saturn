/*
 * Copyright (c) 2026 Shadi Kabajah. All Rights Reserved.
 * This code is proprietary and confidential. Unauthorized copying,
 * modification, or distribution is strictly prohibited.
 */

// -------------------------
// Project Saturn
// skabajah
// created 2026-02-28
// last update 2026-12-13
// v18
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
let audioPlayer = null;          // active radio <audio> element

// --- Elements ---
const app = document.getElementById('app');
const player = document.getElementById('videoPlayer');
const menuBar = document.getElementById('menuBar');
const wrapper = document.getElementById('videoWrapper');

// --- Config ---
const MAX_HEIGHT = 720;
const MIN_HEIGHT = 720;
const M3U_URL = 'https://gist.githubusercontent.com/skabajah/ac96fc383152824c0d1951aab3f4ad0a/raw/saturn.m3u8';
const LOADING_FALLBACK_MS = 15000;

// ══════════════════════════════════════════════════════════
// Helpers
// ══════════════════════════════════════════════════════════

function isM3U8(url) {
  return /\.m3u8(\?|#|$)/i.test(url || '');
}

function isPlaylistFile(url) {
  return /\.m3u8?(\?|#|$)/i.test(url || '');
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

// v18: keep a renderable logo even when safeUrl() can't normalise it.
// We never interpolate this into an HTML string, so the raw value is safe
// as an img.src / CSS custom-property value.
function logoForRender(raw) {
  const normalised = safeUrl(raw);
  if (normalised) return normalised;
  const fallback = String(raw || '').trim();
  return fallback;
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

// --- Shared radio predicate (80–89 by leading number) ---
function isRadioChannel(ch) {
  const m = (ch.name || '').match(/^\s*(\d+)\s*[\)\-\.:]?\s*/);
  const n = m ? parseInt(m[1], 10) : NaN;
  return Number.isFinite(n) && n >= 80 && n <= 89;
}

// --- Menu show/hide + timeout ---
function showMenu() {
  isMenuVisible = true;
  menuBar.classList.remove('hidden');
  resetMenuTimer();
}

function hideMenu() {
  if (isLoading) return;          // prevent hiding while loading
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

  // Ceiling: highest level with height <= maxHeight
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

  // Floor: lowest level with height >= minHeight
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

  // Remove previous listener to avoid double-binding on re-entry
  if (hlsLevelHandler) {
    myHls.off(Hls.Events.LEVEL_SWITCHED, hlsLevelHandler);
    hlsLevelHandler = null;
  }
  hlsLevelHandler = (e, data) => {
    if (data.level < floorIndex) {
      myHls.nextLevel = floorIndex;
    }
  };
  myHls.on(Hls.Events.LEVEL_SWITCHED, hlsLevelHandler);
}

// ══════════════════════════════════════════════════════════
// Radio cover (DOM only; styling lives in CSS)
// ══════════════════════════════════════════════════════════
function clearRadioCover() {
  const existing = document.getElementById('radioCover');
  if (existing) existing.remove();
}

function applyPosterForChannel(ch) {
  clearRadioCover();
  if (!isRadioChannel(ch)) return;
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

  // Defer tile build until after layout so column count is accurate.
  requestAnimationFrame(() => {
    if (!document.body.contains(cover)) return;

    const rect = cover.getBoundingClientRect();
    if (rect.height <= 0) return;

    const trackSizes = getComputedStyle(grid)
      .gridTemplateColumns
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    const cols = Math.max(1, trackSizes.length);
    const tileSize = 132; // matches CSS minmax(120px, 1fr) + 12px gap
    const rows = Math.max(1, Math.ceil(rect.height / tileSize));
    const total = cols * rows;

    const frag = document.createDocumentFragment();
    for (let i = 0; i < total; i++) {
      const row = Math.floor(i / cols);
      const col = i % cols;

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
  });

  return cover;
}

// ══════════════════════════════════════════════════════════
// Core teardown / channel change
// ══════════════════════════════════════════════════════════
function clearLast() {
  clearRadioCover();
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

  player.oncanplay = null;
  player.onerror = null;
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
// Radio stream resolution — SNIFF CONTENT, not extension
// Returns { url, isHls }
// ══════════════════════════════════════════════════════════
async function resolveRadioUrl(ch) {
  let streamUrl = (ch.url || '').trim();
  if (!streamUrl) throw new Error('empty url');

  // Path 1: explicit playlist file → fetch and parse it.
  if (isPlaylistFile(streamUrl)) {
    const res = await fetch(streamUrl, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`playlist HTTP ${res.status}`);
    const text = await res.text();

    const first = text
      .split(/\r?\n/)
      .map(l => l.trim())
      .find(l => l && !l.startsWith('#'));

    if (!first) throw new Error('no URL in playlist');

    const resolved = new URL(first, streamUrl).href;
    const isHls =
      /#EXTM3U/i.test(text) ||
      /#EXT-X-/i.test(text) ||
      isM3U8(resolved);

    return { url: resolved, isHls };
  }

  // Path 2: extensionless / unknown → probe headers + (maybe) body.
  try {
    const res = await fetch(streamUrl, { method: 'GET', cache: 'no-cache' });

    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('mpegurl') || ct.includes('vnd.apple') || ct.includes('m3u8')) {
      const text = await res.text();
      return { url: streamUrl, isHls: /#EXTM3U/i.test(text) || /#EXT-X-/i.test(text) };
    }

    return { url: streamUrl, isHls: false };
  } catch {
    return { url: streamUrl, isHls: false };
  }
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
// Video playback (hls.js)
// ══════════════════════════════════════════════════════════
function playVideo(ch, myIndex) {
  const url = ch.url;
  if (!url) {
    endLoading();
    showMenu();
    return;
  }

  if (window.Hls && Hls.isSupported()) {
    const myHls = new Hls({ enableWorker: true, lowLatencyMode: true });
    hls = myHls;

    myHls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (hls !== myHls || currentIndex !== myIndex) return;
      applyResolutionBounds(myHls, MIN_HEIGHT, MAX_HEIGHT);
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

  player.oncanplay = () => {
    if (currentIndex !== myIndex) return;
    endLoading();
    showMenu();
    resetMenuTimer();
  };
}

// ══════════════════════════════════════════════════════════
// Main dispatch
// ══════════════════════════════════════════════════════════
function playCurrentChannel() {
  const ch = channels[currentIndex];
  if (!ch) return;

  try {
    localStorage.setItem('saturn_last_channel_index', String(currentIndex));
  } catch { /* storage may be disabled */ }

  clearLast();
  applyPosterForChannel(ch);   // cover applied for ALL 80s channels
  beginLoading();

  const myIndex = currentIndex;
  armLoadingFallback(myIndex);

  if (isRadioChannel(ch)) {
    resolveRadioUrl(ch)
      .then(({ url, isHls }) => {
        if (currentIndex !== myIndex) return;
        if (isHls) {
          playVideo({ ...ch, url }, myIndex);
        } else {
          playAudioStream(url, myIndex);
        }
      })
      .catch(err => {
        if (currentIndex !== myIndex) return;
        console.error('Radio playlist resolve failed:', err);
        endLoading();
        showMenu();
      });
  } else {
    playVideo(ch, myIndex);
  }

  highlightChannel();
}

// ══════════════════════════════════════════════════════════
// Highlight & scroll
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
    const originalBehavior = menuBar.style.scrollBehavior;
    menuBar.style.scrollBehavior = 'auto';

    const menuBarWidth = menuBar.offsetWidth;
    const activeOffsetLeft = active.offsetLeft;
    const activeWidth = active.offsetWidth;
    let targetScroll = activeOffsetLeft - (menuBarWidth / 2) + (activeWidth / 2);
    targetScroll = Math.max(0, Math.min(targetScroll, menuBar.scrollWidth - menuBarWidth));
    menuBar.scrollLeft = targetScroll;

    menuBar.style.scrollBehavior = originalBehavior;

    menuBar.classList.add('wrap-pulse');
    setTimeout(() => menuBar.classList.remove('wrap-pulse'), 300);
  } else {
    active.scrollIntoView({
      behavior: 'smooth',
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
        channels.push({ name, logo, group, url });
        i++; // skip the URL line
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
// v18: --logo is set on the .channel element (not .frame) so the
// CSS rule `.channel.active::before { background-image: var(--logo) }`
// resolves and the spinning blurred halo returns.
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

      // v18: resolve the logo once, and set --logo on the .channel element
      // so .channel.active::before picks it up (spinning halo).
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
  if (hls) hls.destroy();
  try {
    player.pause();
    player.currentTime = 0;
  } catch { /* no-op */ }
  destroyRadioPlayer();
});

// --- Init ---
loadM3U();