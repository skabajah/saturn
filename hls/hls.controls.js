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
// -------------------------

// --- State ---
let channels = [];
let currentIndex = 0;
let lastIndex = 0;               // for wrap detection
let isMenuVisible = true;
let menuTimer;
let isLoading = false;
let hls = null;                  // active Hls instance
let audioPlayer = null;          // active radio <audio> element

// --- Elements ---
const app = document.getElementById('app');
const player = document.getElementById('videoPlayer');
const menuBar = document.getElementById('menuBar');
const wrapper = document.getElementById('videoWrapper');

// --- Config ---
const MAX_HEIGHT = 720;   // max resolution
const MIN_HEIGHT = 720;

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
  audioPlayer.pause();
  audioPlayer.removeAttribute('src');
  audioPlayer.load();
  audioPlayer.remove();
  audioPlayer = null;
}

function stopRadio() {
  destroyRadioPlayer();
}

// --- Shared radio predicate ---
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

// resolution bounds for multi-variant sources ───
function applyResolutionBounds(myHls, minHeight, maxHeight) {
  const levels = (myHls && myHls.levels) || [];
  if (levels.length <= 1) return;   // nothing to cap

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
  if (!minHeight || minHeight <= 0) return;   // floor disabled
  let floorIndex = -1;
  let floorHeight = Infinity;
  for (let i = 0; i < levels.length; i++) {
    const h = levels[i].height || 0;
    if (h >= minHeight && h < floorHeight) {
      floorHeight = h;
      floorIndex = i;
    }
  }
  if (floorIndex < 0) return;   // no level >= minHeight; can't enforce

  myHls.on(Hls.Events.LEVEL_SWITCHED, (e, data) => {
    if (data.level < floorIndex) {
      myHls.nextLevel = floorIndex;
    }
  });
}
// ──────────────────────────────────────────────────────────

// --- Radio cover (DOM only; styling lives in CSS) ---
function clearRadioCover() {
  const existing = document.getElementById('radioCover');
  if (existing) existing.remove();
}

function applyPosterForChannel(ch) {
  clearRadioCover();

  if (!isRadioChannel(ch)) return;
  const logo = (ch.logo || '').trim();
  if (!logo) return;

  const cover = document.createElement('div');
  cover.id = 'radioCover';
  cover.setAttribute('aria-hidden', 'true');

  // Layer 1: solid black backdrop (hides any video stream behind it)
  const black = document.createElement('div');
  black.className = 'rc-black';

  // Layer 2: tile grid
  const grid = document.createElement('div');
  grid.className = 'rc-grid';

  cover.appendChild(black);
  cover.appendChild(grid);

  // Insert into DOM first so gridTemplateColumns reflects actual rendered columns
  if (menuBar && menuBar.parentNode === app) {
    app.insertBefore(cover, menuBar);
  } else {
    app.appendChild(cover);
  }

  const rect = cover.getBoundingClientRect();
  const trackSizes = getComputedStyle(grid)
    .gridTemplateColumns
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const cols = Math.max(1, trackSizes.length);
  const tileSize = 132; // matches minmax(120px, 1fr) + 12px gap
  const rows = Math.max(1, Math.ceil(rect.height / tileSize));
  const total = cols * rows;

  const frag = document.createDocumentFragment();
  for (let i = 0; i < total; i++) {
    const row = Math.floor(i / cols);
    const col = i % cols;

    const tile = document.createElement('div');
    tile.className = 'rc-tile';

    // Even rows and odd rows alternate so every other row is the opposite
    if ((row + col) % 2 === 0) {
      const img = document.createElement('img');
      img.src = logo;
      img.alt = '';
      tile.appendChild(img);
    }

    frag.appendChild(tile);
  }
  grid.appendChild(frag);

  return cover;
}

// ──────────────────────────────────────────────────────────

// --- Core ---
function clearLast() {
  clearRadioCover();
  stopRadio();

  if (hls) {
    hls.off(Hls.Events.ERROR);
    hls.off(Hls.Events.MANIFEST_PARSED);
    hls.destroy();
    hls = null;
  }

  player.oncanplay = null;
  player.onerror = null;
  player.pause();
  player.removeAttribute('src');
  player.load();

  isLoading = false;
}

function changeChannel(delta) {
  if (!channels.length) return;
  currentIndex = (currentIndex + delta + channels.length) % channels.length;
  playCurrentChannel();
  showMenu();
}

// --- Radio playback ---
async function playRadio(ch, myIndex) {
  isLoading = true;

  let streamUrl = (ch.url || '').trim();

  if (/\.m3u8/i.test(streamUrl)) {
    try {
      const res = await fetch(streamUrl);
      const text = await res.text();
      const first = text
        .split('\n')
        .map(l => l.trim())
        .find(l => l && !l.startsWith('#'));
      if (!first) throw new Error('no URL in playlist');
      streamUrl = first.trim();
    } catch (err) {
      console.error('Radio playlist resolve failed:', err);
      isLoading = false;
      showMenu();
      return;
    }
  }

  if (/\.m3u8/i.test(streamUrl)) {
    playVideo({ ...ch, url: streamUrl }, myIndex);
    return;
  }

  const ap = createRadioPlayer();
  ap.src = streamUrl;

  ap.oncanplay = () => {
    if (currentIndex !== myIndex) return;
    isLoading = false;
    showMenu();
    resetMenuTimer();
  };

  ap.onerror = () => {
    if (currentIndex !== myIndex) return;
    console.error('Radio stream error:', ap.error);
    isLoading = false;
    showMenu();
    destroyRadioPlayer();
  };

  ap.play().catch(() => {
    if (currentIndex !== myIndex) return;
    isLoading = false;
    showMenu();
  });
}

async function resolveRadioUrl(ch) {
  let streamUrl = (ch.url || '').trim();
  if (!/\.m3u8/i.test(streamUrl)) return streamUrl;

  const res = await fetch(streamUrl);
  const text = await res.text();
  const first = text
    .split('\n')
    .map(l => l.trim())
    .find(l => l && !l.startsWith('#'));
  if (!first) throw new Error('no URL in playlist');
  return first.trim();
}

// --- Video playback (hls.js) ---
function playVideo(ch, myIndex) {
  const url = ch.url;

  if (window.Hls && Hls.isSupported()) {
    const myHls = new Hls({ enableWorker: true, lowLatencyMode: true });
    hls = myHls;

    myHls.loadSource(url);
    myHls.attachMedia(player);

    myHls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (hls !== myHls) return;
      applyResolutionBounds(myHls, MIN_HEIGHT, MAX_HEIGHT);
      player.play().catch(() => {});
    });

    myHls.on(Hls.Events.ERROR, (event, data) => {
      if (!data.fatal) return;
      if (hls !== myHls) return;
      console.error("HLS FAILED:", data);
      isLoading = false;
      showMenu();
    });
  } else {
    player.src = url;
    player.play().catch(() => {});
  }

  player.oncanplay = () => {
    if (currentIndex !== myIndex) return;
    isLoading = false;
    showMenu();
    resetMenuTimer();
  };
}

function playCurrentChannel() {
  const ch = channels[currentIndex];
  if (!ch) return;

  localStorage.setItem('saturn_last_channel_index', String(currentIndex));

  clearLast();
  applyPosterForChannel(ch);   // <-- cover still driven by isRadioChannel(ch)
  isLoading = true;

  const myIndex = currentIndex;

  if (isRadioChannel(ch)) {
    // Radio channel: resolve any .m3u8 wrapper, then choose player by result
    resolveRadioUrl(ch)
      .then(streamUrl => {
        if (currentIndex !== myIndex) return;
        if (/\.m3u8/i.test(streamUrl)) {
          playVideo({ ...ch, url: streamUrl }, myIndex);   // HLS in <video>
        } else {
          playAudioStream(streamUrl, myIndex);             // <audio>
        }
      })
      .catch(err => {
        console.error('Radio playlist resolve failed:', err);
        isLoading = false;
        showMenu();
      });
  } else {
    playVideo(ch, myIndex);
  }

  setTimeout(() => {
    if (currentIndex === myIndex && isLoading) {
      isLoading = false;
      showMenu();
    }
  }, 15000);

  highlightChannel();
}


// --- Highlight and scroll ---
function highlightChannel() {
  const items = Array.from(menuBar.querySelectorAll('.channel'));
  items.forEach((el, i) => el.classList.toggle('active', i === currentIndex));

  const active = items[currentIndex];
  if (!active) return;

  // Detect wrap‑around
  const wrapped = (lastIndex === items.length - 1 && currentIndex === 0) ||
                  (lastIndex === 0 && currentIndex === items.length - 1);
  lastIndex = currentIndex;

  if (wrapped) {
    // Temporarily disable smooth scrolling
    const originalBehavior = menuBar.style.scrollBehavior;
    menuBar.style.scrollBehavior = 'auto';

    // Jump instantly to centered position
    const menuBarWidth = menuBar.offsetWidth;
    const activeOffsetLeft = active.offsetLeft;
    const activeWidth = active.offsetWidth;
    let targetScroll = activeOffsetLeft - (menuBarWidth / 2) + (activeWidth / 2);
    targetScroll = Math.max(0, Math.min(targetScroll, menuBar.scrollWidth - menuBarWidth));
    menuBar.scrollLeft = targetScroll;

    // Restore original scroll behavior
    menuBar.style.scrollBehavior = originalBehavior;

    // Pulse animation to indicate loop
    menuBar.classList.add('wrap-pulse');
    setTimeout(() => menuBar.classList.remove('wrap-pulse'), 300);
  } else {
    // Normal smooth scroll
    active.scrollIntoView({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest'
    });
  }
}

// Helper to show menu if hidden, returns true if it was already visible
function ensureMenuVisible() {
  if (!isMenuVisible) {
    showMenu();
    return false;
  }
  return true;
}

// --- Keyboard / Remote ---
document.addEventListener('keydown', e => {
  const handled = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', ' ', 'Escape', 'Backspace', 'f', 'F', 'F5', 'PageUp', 'PageDown'];
  if (handled.includes(e.key)) e.preventDefault();

  switch (e.key) {
    case 'ArrowLeft':
    case 'PageUp':          // clicker "previous"
      if (!ensureMenuVisible()) break;
      changeChannel(-1);
      break;

    case 'ArrowRight':
    case 'PageDown':        // clicker "next"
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
    case 'F5':
      if (document.documentElement.requestFullscreen) toggleFullscreen();
      break;
  }
});

// --- Click on channel ---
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

// --- Touch swipe ---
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
    if (dx > 50) changeChannel(-1);        // right swipe = previous
    else if (dx < -50) changeChannel(1);   // left swipe = next
  }
}, { passive: true });

// --- M3U loading with basic error handling ---
async function loadM3U() {
  try {
    const res = await fetch('https://gist.githubusercontent.com/skabajah/ac96fc383152824c0d1951aab3f4ad0a/raw/saturn.m3u8');
    const text = await res.text();
    const lines = text.split('\n');

    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith('#EXTINF')) continue;

      const logo  = lines[i].match(/tvg-logo="([^"]+)"/)?.[1] || '';
      const group = lines[i].match(/group-title="([^"]+)"/)?.[1] || '';
      const name  = lines[i].split(',')[1]?.trim() || 'Unknown';
      const url   = lines[i + 1]?.trim();

      if (url?.startsWith('http')) {
        channels.push({ name, logo, group, url });
      }
    }
  } catch (err) {
    console.error('Failed to load M3U:', err);
  }
  
  const saved = Number(localStorage.getItem('saturn_last_channel_index'));
  if (Number.isInteger(saved) && saved >= 0 && saved < channels.length) {
    currentIndex = saved;
    lastIndex = saved;
  }

  buildMenuBar();
  highlightChannel();
  playCurrentChannel();
  showMenu();
}

// --- Menu builder (GROUP BOXES) ---
function buildMenuBar() {
  menuBar.innerHTML = '';

  const groups = new Map();
  channels.forEach((ch, idx) => {
    const g = (ch.group || 'Other').trim() || 'Other';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push({ ch, idx });
  });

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

      if (ch.logo) {
        div.style.setProperty('--logo', `url(${ch.logo})`);
      }
      
      const match = ch.name.match(/^(\d+)\)\s*(.*)/);
      const num = match ? match[1] : '';
      const label = match ? match[2] : ch.name;

      div.innerHTML = `
        <div class="num">${num}</div>
        <div class="frame" style="--logo: url('${ch.logo}')">
          <img src="${ch.logo}" alt="">
        </div>
        <div class="name">${label}</div>
      `;

      div.onclick = () => {
        currentIndex = idx;
        playCurrentChannel();
      };

      row.appendChild(div);
    });

    box.appendChild(title);
    box.appendChild(row);
    menuBar.appendChild(box);
  }
}

// --- Fullscreen toggle ---
function toggleFullscreen() {
  if (!document.fullscreenElement) {
    app.requestFullscreen?.();
  } else {
    document.exitFullscreen?.();
  }
}

document.addEventListener('fullscreenchange', () => {
  document.body.style.cursor = document.fullscreenElement ? 'none' : 'default';
});

// --- Cleanup on page unload ---
window.addEventListener('beforeunload', () => {
  if (hls) hls.destroy();
  player.pause();
  player.currentTime = 0;
  destroyRadioPlayer();
});

// --- Init ---
loadM3U();