(() => {
  'use strict';

  const HUD_ID = 'gimy-theater-hud';
  if (document.getElementById(HUD_ID)) {
    return;
  }

  const SESSION_KEY = 'gimy-theater-enabled';
  const isGimyAi = location.hostname === 'gimyai.tw';
  const playerSelector = isGimyAi ? '#player-frame' : '#zanpiancms_player';
  const isGimyTvIo = location.hostname === 'gimytv.io';
  const episodePath = isGimyTvIo ? '/eps/' : isGimyAi ? '/play/' : '/video/';
  const ACTIVE_BODY_CLASS = 'gimy-theater-active';
  const TARGET_CLASS = 'gimy-theater-target';
  const HUD_HIDDEN_CLASS = 'is-hidden';
  const PLAYER_WAIT_TIMEOUT_MS = 8000;

  const MSG_GET_STATUS = 'GIMY_THEATER_GET_STATUS';
  const MSG_SET_MODE = 'GIMY_THEATER_SET_MODE';
  const MSG_FULLSCREEN = 'GIMY_THEATER_FULLSCREEN';
  const MSG_EPISODE = 'GIMY_THEATER_EPISODE';
  const MSG_STATUS_CHANGED = 'GIMY_THEATER_STATUS_CHANGED';

  let isTheaterActive = false;
  let currentTarget = null;
  let hudElement = null;
  let prevLinkEl = null;
  let nextLinkEl = null;
  let toggleBtnEl = null;
  let hideTimerId = null;
  let isHudHovered = false;
  let isHudFocused = false;
  let isWaitingForPlayer = false;
  let playerObserver = null;
  let playerWaitTimerId = null;
  let pendingAutoRestore = false;

  const boundIframeElements = new WeakSet();
  const boundIframeDocuments = new WeakSet();

  function readSessionEnabled() {
    try {
      return window.sessionStorage.getItem(SESSION_KEY) === '1';
    } catch {
      return false;
    }
  }

  function writeSessionEnabled(enabled) {
    try {
      if (enabled) {
        window.sessionStorage.setItem(SESSION_KEY, '1');
      } else {
        window.sessionStorage.removeItem(SESSION_KEY);
      }
    } catch {
      // Ignore storage access errors in restricted contexts.
    }
  }

  function findPlayerIframe() {
    if (isGimyTvIo) return document.querySelector('iframe[name="p-frame"]');
    return (
      document.querySelector(`${playerSelector} iframe`) ||
      document.querySelector('iframe[src*="aliplayer"]')
    );
  }

  function findPlayerTarget() {
    const container = document.querySelector(playerSelector);
    if (hasDirectPlayerContent(container)) return container;
    return findPlayerIframe() || container;
  }

  function hasDirectPlayerContent(container) {
    if (!container) return false;
    return Boolean(
      container.querySelector('iframe, video, .prism-player, object, embed')
    );
  }

  function getPlayerState() {
    const iframe = findPlayerIframe();
    if (iframe) {
      return 'ready';
    }
    const container = document.querySelector(playerSelector);
    if (container && hasDirectPlayerContent(container)) {
      return 'ready';
    }
    if (isWaitingForPlayer) {
      return 'loading';
    }
    if (container) {
      return 'ready';
    }
    return 'unavailable';
  }

  function getStatusSnapshot() {
    const playerState = getPlayerState();
    const playerReady = playerState === 'ready';
    return {
      ok: true,
      supported: true,
      active: isTheaterActive,
      playerReady,
      playerState,
      fullscreen: Boolean(document.fullscreenElement),
      prev: Boolean(resolveEpisodeHref('#pre')),
      next: Boolean(resolveEpisodeHref('#next')),
      network: document.querySelector('.gimy-theater-network')?.textContent || '',
      canToggle: isTheaterActive || playerReady
    };
  }

  function broadcastStatus() {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
      return;
    }
    try {
      const result = chrome.runtime.sendMessage({
        type: MSG_STATUS_CHANGED,
        status: getStatusSnapshot()
      });
      if (result && typeof result.catch === 'function') {
        result.catch(() => {});
      }
    } catch {
      // No active popup listener; ignore safely.
    }
  }

  function resolveEpisodeHref(selector) {
    let siteSelector = selector;
    if (isGimyAi) siteSelector = selector === '#pre' ? 'a.pb-prev' : 'a.pb-next';
    if (isGimyTvIo) {
      siteSelector = selector === '#pre' ? '.player_bottom a.b-r' : '.player_bottom a.b-l:not(.b-r)';
    }
    const anchor = document.querySelector(siteSelector);
    if (!anchor) return null;
    const rawHref = (anchor.getAttribute('href') || '').trim();
    if (!rawHref || rawHref === '#' || /^javascript:/i.test(rawHref)) {
      return null;
    }
    try {
      const parsed = new URL(rawHref, window.location.href);
      if (parsed.origin !== location.origin || !parsed.pathname.startsWith(episodePath)) {
        return null;
      }
      return parsed.href;
    } catch {
      return null;
    }
  }

  function syncEpisodeNav() {
    if (!prevLinkEl || !nextLinkEl) return;

    const prevHref = resolveEpisodeHref('#pre');
    if (prevHref) {
      prevLinkEl.href = prevHref;
      prevLinkEl.hidden = false;
    } else {
      prevLinkEl.removeAttribute('href');
      prevLinkEl.hidden = true;
    }

    const nextHref = resolveEpisodeHref('#next');
    if (nextHref) {
      nextLinkEl.href = nextHref;
      nextLinkEl.hidden = false;
    } else {
      nextLinkEl.removeAttribute('href');
      nextLinkEl.hidden = true;
    }
  }

  function updateHudControls() {
    if (!toggleBtnEl) return;
    const playerState = getPlayerState();
    toggleBtnEl.textContent = isTheaterActive ? '退出劇院' : '劇院模式';
    toggleBtnEl.setAttribute('aria-pressed', String(isTheaterActive));
    toggleBtnEl.title = isTheaterActive
      ? '退出劇院模式（W 或 Esc）'
      : '開啟劇院模式（W）';
    toggleBtnEl.disabled = !isTheaterActive && playerState !== 'ready';
    syncEpisodeNav();
  }

  function clearHudHideTimer() {
    if (hideTimerId !== null) {
      window.clearTimeout(hideTimerId);
      hideTimerId = null;
    }
  }

  function showHud() {
    if (!hudElement) return;
    hudElement.classList.remove(HUD_HIDDEN_CLASS);
  }

  function handleUserActivity() {
    if (!isTheaterActive) return;
    showHud();
  }

  function isEditableElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return true;
    }
    if (el.isContentEditable) {
      return true;
    }
    return false;
  }

  async function toggleFullscreen() {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    if (!isTheaterActive && getPlayerState() !== 'ready') throw new Error('PLAYER_NOT_READY');
    await document.documentElement.requestFullscreen();
    if (!isTheaterActive) setTheaterMode(true);
  }

  function handleKeydown(e) {
    if (!e || e.isComposing || e.keyCode === 229) {
      return;
    }
    const targetDoc = e.target && e.target.ownerDocument ? e.target.ownerDocument : document;
    if (isEditableElement(e.target) || isEditableElement(targetDoc.activeElement)) {
      return;
    }

    if (e.key === 'Escape') {
      if (document.fullscreenElement) return;
      if (isTheaterActive) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setTheaterMode(false);
      }
      return;
    }

    if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.toLowerCase() === 'f') {
      e.preventDefault();
      e.stopImmediatePropagation();
      void toggleFullscreen().catch(() => {
        const button = hudElement?.querySelector('.gimy-hud-fullscreen');
        if (button) button.textContent = '重試全螢幕';
      });
    }

    if (e.key.toLowerCase() === 'w') {
      e.preventDefault();
      e.stopImmediatePropagation();
      setTheaterMode(!isTheaterActive);
    }
  }

  function attachIframeDocumentListeners(iframe) {
    if (!iframe || iframe.tagName !== 'IFRAME') return;
    try {
      const iframeDoc = iframe.contentDocument;
      if (!iframeDoc || boundIframeDocuments.has(iframeDoc)) {
        return;
      }
      iframeDoc.addEventListener('mousemove', handleUserActivity, { passive: true });
      iframeDoc.addEventListener('pointerdown', handleUserActivity, { passive: true });
      iframeDoc.addEventListener('touchstart', handleUserActivity, { passive: true });
      iframeDoc.defaultView?.addEventListener('keydown', handleKeydown, { capture: true });
      boundIframeDocuments.add(iframeDoc);
    } catch {
      // Cross-origin iframe; ignore gracefully.
    }
  }

  function bindIframeActivity(target) {
    if (!target) return;
    const iframe =
      target.tagName === 'IFRAME'
        ? target
        : target.querySelector
          ? target.querySelector('iframe')
          : null;
    if (!iframe) return;

    attachIframeDocumentListeners(iframe);

    if (!boundIframeElements.has(iframe)) {
      boundIframeElements.add(iframe);
      iframe.addEventListener('load', () => {
        attachIframeDocumentListeners(iframe);
        updateHudControls();
        broadcastStatus();
      });
    }
  }

  function clearTargetClasses() {
    if (currentTarget) {
      currentTarget.classList.remove(TARGET_CLASS);
      currentTarget = null;
    }
    const staleTargets = document.querySelectorAll(`.${TARGET_CLASS}`);
    for (const el of staleTargets) {
      el.classList.remove(TARGET_CLASS);
    }
  }

  function applyTheaterTarget(target) {
    if (!target) return false;
    if (currentTarget && currentTarget !== target) {
      currentTarget.classList.remove(TARGET_CLASS);
    }
    currentTarget = target;
    currentTarget.classList.add(TARGET_CLASS);
    bindIframeActivity(currentTarget);
    return true;
  }

  function setTheaterMode(enabled, options = {}) {
    const { persist = true } = options;

    if (enabled) {
      const target = findPlayerTarget();
      if (!target) {
        updateHudControls();
        return {
          ...getStatusSnapshot(),
          ok: false,
          error: 'PLAYER_NOT_READY'
        };
      }

      isTheaterActive = true;
      document.body.classList.add(ACTIVE_BODY_CLASS);
      applyTheaterTarget(target);
      if (persist) {
        writeSessionEnabled(true);
      }
      updateHudControls();
      showHud();
      broadcastStatus();
      return getStatusSnapshot();
    }

    isTheaterActive = false;
    clearHudHideTimer();
    document.body.classList.remove(ACTIVE_BODY_CLASS);
    clearTargetClasses();
    if (hudElement) {
      hudElement.classList.remove(HUD_HIDDEN_CLASS);
    }
    if (persist) {
      writeSessionEnabled(false);
    }
    updateHudControls();
    broadcastStatus();
    return getStatusSnapshot();
  }

  function createHud() {
    const networkStatus = document.createElement('output');
    networkStatus.className = 'gimy-theater-network';
    networkStatus.setAttribute('aria-live', 'off');
    const connection = navigator.connection;
    let probeLabel = 'Gimy 尚未測量';
    let probeInFlight = false;
    const updateNetworkStatus = () => {
      if (!navigator.onLine) {
        networkStatus.textContent = '離線';
        networkStatus.title = '瀏覽器回報目前離線';
        return;
      }

      const metrics = [];
      if (!document.fullscreenElement) {
        metrics.push('已連線');
        if (connection?.downlink > 0) metrics.push(`估計 ${connection.downlink} Mbps`);
      }
      metrics.push(probeLabel);
      networkStatus.textContent = metrics.join(' · ');
      networkStatus.title = '每 5 秒測量 Gimy 播放頁的 HTTP 回應時間。網速為瀏覽器估計值，影片線路與裝置效能另計。';
    };
    const measurePageResponse = async () => {
      if ((!isTheaterActive && !document.fullscreenElement) || document.hidden ||
          !navigator.onLine || probeInFlight) return;
      probeInFlight = true;
      const started = performance.now();
      try {
        const response = await fetch(location.pathname, {
          method: 'HEAD',
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
          signal: AbortSignal.timeout(4000)
        });
        probeLabel = response.ok
          ? `Gimy ${Math.round(performance.now() - started)} ms`
          : `Gimy HTTP ${response.status}`;
      } catch (error) {
        probeLabel = error.name === 'TimeoutError' ? 'Gimy 回應逾時' : 'Gimy 測量失敗';
      } finally {
        probeInFlight = false;
        updateNetworkStatus();
        broadcastStatus();
      }
    };
    for (const event of ['online', 'offline']) {
      window.addEventListener(event, () => {
        updateNetworkStatus();
        broadcastStatus();
      });
    }
    connection?.addEventListener('change', updateNetworkStatus);
    updateNetworkStatus();
    window.setInterval(measurePageResponse, 5000);
    document.body.appendChild(networkStatus);

    const hud = document.createElement('div');
    hud.id = HUD_ID;
    hud.setAttribute('popover', 'manual');
    hud.setAttribute('role', 'toolbar');
    hud.setAttribute('aria-label', 'Gimy 劇院模式工具列');

    const prevLink = document.createElement('a');
    prevLink.className = 'gimy-hud-btn gimy-hud-nav gimy-hud-prev';
    prevLink.textContent = '上一集';
    prevLink.hidden = true;

    const nextLink = document.createElement('a');
    nextLink.className = 'gimy-hud-btn gimy-hud-nav gimy-hud-next';
    nextLink.textContent = '下一集';
    nextLink.hidden = true;

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'gimy-hud-btn gimy-hud-toggle';
    toggleBtn.textContent = '劇院模式';
    toggleBtn.setAttribute('aria-pressed', 'false');
    const toggleTheater = async () => {
      if (isTheaterActive && document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {
          fullscreenBtn.textContent = '按 Esc 離開全螢幕';
          return;
        }
      }
      setTheaterMode(!isTheaterActive);
    };

    const fullscreenBtn = document.createElement('button');
    fullscreenBtn.type = 'button';
    fullscreenBtn.className = 'gimy-hud-btn gimy-hud-fullscreen';
    fullscreenBtn.textContent = '全螢幕';
    const activateFullscreen = async () => {
      try {
        await toggleFullscreen();
      } catch {
        fullscreenBtn.textContent = '重試全螢幕';
      }
    };

    const handleHudInput = (event) => {
      if (!event.composedPath().includes(hud)) return;
      event.stopImmediatePropagation();
      if (event.type !== 'click' && event.type !== 'auxclick') return;
      event.preventDefault();
      if (event.type !== 'click') return;

      const control = event.target.closest?.('.gimy-hud-btn');
      if (!control || control.disabled || control.hidden) return;
      if (control === toggleBtn) void toggleTheater();
      if (control === fullscreenBtn) void activateFullscreen();
      if (control === prevLink || control === nextLink) {
        const href = resolveEpisodeHref(control === prevLink ? '#pre' : '#next');
        if (href) location.assign(href);
      }
    };

    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'auxclick', 'dblclick', 'touchstart', 'touchend']) {
      window.addEventListener(type, handleHudInput, { capture: true });
    }
    document.addEventListener('fullscreenchange', () => {
      const fullscreen = Boolean(document.fullscreenElement);
      hud.classList.toggle('gimy-hud-compact', fullscreen);
      fullscreenBtn.textContent = fullscreen ? '退出全螢幕' : '全螢幕';
      for (const [link, label, symbol] of [[prevLink, '上一集', '‹'], [nextLink, '下一集', '›']]) {
        link.textContent = fullscreen ? symbol : label;
        link.setAttribute('aria-label', label);
        link.title = label;
      }
      if (fullscreen) {
        hud.prepend(networkStatus);
      } else {
        document.body.appendChild(networkStatus);
      }
      if (hud.matches(':popover-open')) hud.hidePopover();
      hud.showPopover();
      updateNetworkStatus();
      broadcastStatus();
      void measurePageResponse();
    });

    hud.addEventListener('mouseenter', () => {
      isHudHovered = true;
      clearHudHideTimer();
      hud.classList.remove(HUD_HIDDEN_CLASS);
    });


    hud.addEventListener('focusin', () => {
      isHudFocused = true;
      clearHudHideTimer();
      hud.classList.remove(HUD_HIDDEN_CLASS);
    });


    hud.append(prevLink, nextLink, fullscreenBtn, toggleBtn);
    document.body.appendChild(hud);
    hud.showPopover();

    hudElement = hud;
    prevLinkEl = prevLink;
    nextLinkEl = nextLink;
    toggleBtnEl = toggleBtn;

    updateHudControls();
  }

  function stopPlayerWait() {
    isWaitingForPlayer = false;
    if (playerObserver) {
      playerObserver.disconnect();
      playerObserver = null;
    }
    if (playerWaitTimerId !== null) {
      window.clearTimeout(playerWaitTimerId);
      playerWaitTimerId = null;
    }
  }

  function handlePlayerDetected() {
    const iframe = findPlayerIframe();
    if (iframe) {
      stopPlayerWait();
      bindIframeActivity(iframe);
      if (isTheaterActive) {
        applyTheaterTarget(findPlayerTarget());
      } else if (pendingAutoRestore) {
        pendingAutoRestore = false;
        setTheaterMode(true, { persist: true });
        return;
      }
      updateHudControls();
      broadcastStatus();
      return;
    }

    const container = document.querySelector(playerSelector);
    if (container && hasDirectPlayerContent(container)) {
      stopPlayerWait();
      if (pendingAutoRestore) {
        pendingAutoRestore = false;
        setTheaterMode(true, { persist: true });
        return;
      }
      updateHudControls();
      broadcastStatus();
    }
  }

  function startPlayerWait() {
    const iframe = findPlayerIframe();
    if (iframe) {
      bindIframeActivity(iframe);
      if (pendingAutoRestore) {
        pendingAutoRestore = false;
        setTheaterMode(true, { persist: true });
      } else {
        updateHudControls();
        broadcastStatus();
      }
      return;
    }

    isWaitingForPlayer = true;
    updateHudControls();

    const observeRoot = document.body || document.documentElement;
    if (observeRoot && typeof MutationObserver !== 'undefined') {
      playerObserver = new MutationObserver(() => {
        syncEpisodeNav();
        handlePlayerDetected();
      });
      playerObserver.observe(observeRoot, {
        childList: true,
        subtree: true
      });
    }

    playerWaitTimerId = window.setTimeout(() => {
      stopPlayerWait();
      const fallbackTarget = findPlayerTarget();
      if (pendingAutoRestore && fallbackTarget) {
        pendingAutoRestore = false;
        setTheaterMode(true, { persist: true });
        return;
      }
      pendingAutoRestore = false;
      updateHudControls();
      broadcastStatus();
    }, PLAYER_WAIT_TIMEOUT_MS);
  }

  // --- Messaging & Initialization ---

  function handleRuntimeMessage(message, _sender, sendResponse) {
    if (!message || typeof message.type !== 'string') {
      return false;
    }

    if (message.type === MSG_GET_STATUS) {
      sendResponse(getStatusSnapshot());
      return false;
    }

    if (message.type === MSG_SET_MODE) {
      const desired =
        typeof message.enabled === 'boolean' ? message.enabled : !isTheaterActive;
      sendResponse(setTheaterMode(desired));
      return false;
    }

    if (message.type === MSG_FULLSCREEN) {
      toggleFullscreen().then(
        () => sendResponse(getStatusSnapshot()),
        () => sendResponse({ ok: false })
      );
      return true;
    }

    if (message.type === MSG_EPISODE) {
      const selector = { prev: '#pre', next: '#next' }[message.direction];
      const href = typeof selector === 'string' ? resolveEpisodeHref(selector) : null;
      sendResponse({ ok: Boolean(href) });
      if (href) location.assign(href);
    }

    return false;
  }

  function init() {
    if (!document.body) {
      return;
    }

    createHud();

    document.addEventListener('mousemove', handleUserActivity, { passive: true });
    document.addEventListener('pointerdown', handleUserActivity, { passive: true });
    document.addEventListener('touchstart', handleUserActivity, { passive: true });
    window.addEventListener('keydown', handleKeydown, { capture: true });

    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener(handleRuntimeMessage);
    }

    pendingAutoRestore = readSessionEnabled();
    startPlayerWait();
  }

  init();
})();
