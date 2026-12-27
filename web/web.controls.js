/*
 * Copyright (c) 2026 Shadi Kabajah. All Rights Reserved.
 * This code is proprietary and confidential. Unauthorized copying, 
 * modification, or distribution is strictly prohibited.
 */

 // -------------------------
// Project Saturn
// skabajah
// 2026-02-28
// light
// -------------------------
// import('./tape-cover.js'); 
import('https://skabajah.github.io/saturn/hls/tape-cover.js');
// --- State ---
let channels = [];
let currentIndex = 0;
let lastIndex = 0;               // for wrap detection
let isMenuVisible = true;
let menuTimer;
let isLoading = false;
let hls = null;                  // populated only in the HLS.js build

// --- Elements ---
const player = document.getElementById('videoPlayer');
const menuBar = document.getElementById('menuBar');
const notice = document.getElementById('notice');

const isFireTV = /AFT|Silk/i.test(navigator.userAgent);
if (isFireTV && notice) {
  notice.style.display = 'none';
}

// --- Capability detection (evaluated once at load) ---
// true  → hls.min.js was loaded and the browser supports MSE (Electron/Chromium)
// false → native playback (Safari, or any web build without hls.min.js)
const USE_HLS_JS = typeof window.Hls !== 'undefined' && window.Hls.isSupported();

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

// --- Core ---
function changeChannel(delta) {
  if (!channels.length) return;
  currentIndex = (currentIndex + delta + channels.length) % channels.length;
  playCurrentChannel();
  showMenu();
}

function playCurrentChannel() {
  const ch = channels[currentIndex];
  if (!ch) return;

  // Persist last channel (guarded for iOS Private Browsing)
  try { localStorage.setItem('saturn_last_channel_index', String(currentIndex)); } catch {}

  isLoading = true;

  // Tear down any previous HLS instance so audio/video doesn't overlap
  if (hls) {
    hls.destroy();
    hls = null;
  }

  if (USE_HLS_JS) {
    // --- HLS.js path (Electron / Chromium) ---
    hls = new Hls({
      enableWorker: true,
      lowLatencyMode: true
    });

    hls.loadSource(ch.url);
    hls.attachMedia(player);

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      player.play().catch(() => {});
    });

    hls.on(Hls.Events.ERROR, (event, data) => {
      if (data.fatal) {
        console.error('HLS FAILED:', data);
        isLoading = false;
        showMenu();
        resetMenuTimer();
      }
    });
  } else {
    // --- Native path (Safari, or web build without hls.min.js) ---
    player.src = ch.url;
    player.play().catch(() => {});
    player.onerror = () => {
      isLoading = false;
      showMenu();
      resetMenuTimer();
    };
  }

  // Applies to both paths: media is ready to play
  player.oncanplay = () => {
    isLoading = false;
    showMenu();
    resetMenuTimer();
  };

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
      // showMenu();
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

// --- M3U loading ---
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

  // Restore last channel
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
  const app = document.getElementById('app');
  if (!document.fullscreenElement) {
    app.requestFullscreen?.();
  } else {
    document.exitFullscreen?.();
  }
}

// --- Cleanup on page unload ---
window.addEventListener('beforeunload', () => {
  if (hls) hls.destroy();
  player.pause();
  player.currentTime = 0;
});

// --- Demo notice (safe if #notice is absent, as in the Electron build) ---
document.querySelector('#notice .notice-right')?.addEventListener('click', () => {
  if (notice) notice.style.visibility = 'hidden';
});

// --- Init ---
loadM3U();