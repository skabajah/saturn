// menu.js
(function () {
  if (window.__menuLoaded) return;
  window.__menuLoaded = true;

  // reads from controls globals: menuBar, channels, currentIndex, lastIndex,
  // isMenuVisible, isLoading
  // calls: playCurrentChannel, logoForRender, showMenu, hideMenu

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

  window.showMenu = showMenu;
  window.hideMenu = hideMenu;
  window.resetMenuTimer = resetMenuTimer;
  window.buildMenuBar = buildMenuBar;
  window.highlightChannel = highlightChannel;
  window.ensureMenuVisible = ensureMenuVisible;
})();