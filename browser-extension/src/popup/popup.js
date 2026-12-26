(() => {
  'use strict';

  const SUPPORTED_ORIGIN = 'https://gimytv.biz';
  const SUPPORTED_PATH_PREFIX = '/video/';

  const MSG_GET_STATUS = 'GIMY_THEATER_GET_STATUS';
  const MSG_SET_MODE = 'GIMY_THEATER_SET_MODE';
  const MSG_STATUS_CHANGED = 'GIMY_THEATER_STATUS_CHANGED';
  const PAGE_CONTROL_UNAVAILABLE =
    '播放頁控制尚未回應。若剛重新載入擴充功能，請先重新整理播放頁。';

  const rootEl = document.querySelector('.popup-root');
  const statusTextEl = document.getElementById('status-text');
  const primaryBtnEl = document.getElementById('primary-btn');
  const supportedFooterEl = document.getElementById('supported-footer');

  let activeTabId = null;
  let currentUiState = 'loading';
  let currentActiveMode = false;
  let isToggleInFlight = false;

  function isSupportedPlaybackUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl) {
      return false;
    }
    try {
      const parsed = new URL(rawUrl);
      return (
        parsed.origin === SUPPORTED_ORIGIN &&
        parsed.pathname.startsWith(SUPPORTED_PATH_PREFIX)
      );
    } catch {
      return false;
    }
  }

  function renderState(nextState, options = {}) {
    currentUiState = nextState;
    rootEl.dataset.state = nextState;

    const showSupportedFooter = Boolean(options.showSupportedFooter);
    supportedFooterEl.hidden = !showSupportedFooter;

    switch (nextState) {
      case 'loading':
        statusTextEl.textContent = '正在讀取分頁狀態…';
        primaryBtnEl.hidden = false;
        primaryBtnEl.disabled = true;
        primaryBtnEl.textContent = '正在讀取…';
        break;

      case 'off':
        currentActiveMode = false;
        statusTextEl.textContent = '劇院模式已關閉';
        primaryBtnEl.hidden = false;
        primaryBtnEl.disabled = isToggleInFlight;
        primaryBtnEl.textContent = isToggleInFlight ? '切換中…' : '開啟劇院模式（填滿視窗）';
        break;

      case 'on':
        currentActiveMode = true;
        statusTextEl.textContent = '劇院模式已開啟';
        primaryBtnEl.hidden = false;
        primaryBtnEl.disabled = isToggleInFlight;
        primaryBtnEl.textContent = isToggleInFlight ? '切換中…' : '關閉劇院模式';
        break;

      case 'player-loading':
        currentActiveMode = false;
        statusTextEl.textContent = '正在等待播放器…';
        primaryBtnEl.hidden = false;
        primaryBtnEl.disabled = true;
        primaryBtnEl.textContent = '開啟劇院模式';
        break;

      case 'unsupported':
        currentActiveMode = false;
        statusTextEl.textContent = '請切換到 Gimy 的影片播放頁面';
        primaryBtnEl.hidden = true;
        primaryBtnEl.disabled = true;
        break;

      case 'error':
        statusTextEl.textContent =
          options.message || PAGE_CONTROL_UNAVAILABLE;
        primaryBtnEl.hidden = false;
        primaryBtnEl.disabled = false;
        primaryBtnEl.textContent = '重試';
        break;

      default:
        break;
    }
  }

  function applyContentStatus(status) {
    if (!status || !status.supported) {
      renderState('unsupported', { showSupportedFooter: false });
      return;
    }

    if (status.active) {
      renderState('on', { showSupportedFooter: true });
      return;
    }

    if (status.playerState === 'loading') {
      renderState('player-loading', { showSupportedFooter: true });
      return;
    }

    if (status.playerState === 'unavailable' && !status.canToggle) {
      renderState('error', {
        showSupportedFooter: true,
        message: '尚未偵測到播放器，請重新整理播放頁後再試。'
      });
      return;
    }

    renderState('off', { showSupportedFooter: true });
  }

  async function queryActiveTab() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs && tabs.length > 0 ? tabs[0] : null;
  }

  async function sendTabMessage(tabId, payload) {
    return chrome.tabs.sendMessage(tabId, payload);
  }

  async function refreshStatus() {
    renderState('loading', { showSupportedFooter: false });

    try {
      const tab = await queryActiveTab();
      if (!tab || typeof tab.id !== 'number') {
        activeTabId = null;
        renderState('unsupported', { showSupportedFooter: false });
        return;
      }

      if (!isSupportedPlaybackUrl(tab.url)) {
        activeTabId = null;
        renderState('unsupported', { showSupportedFooter: false });
        return;
      }

      activeTabId = tab.id;
      const response = await sendTabMessage(activeTabId, { type: MSG_GET_STATUS });
      if (!response || !response.ok) {
        renderState('error', {
          showSupportedFooter: false,
          message: PAGE_CONTROL_UNAVAILABLE
        });
        return;
      }

      applyContentStatus(response);
    } catch {
      renderState('error', {
        showSupportedFooter: false,
        message: PAGE_CONTROL_UNAVAILABLE
      });
    }
  }

  async function handlePrimaryButtonClick() {
    if (currentUiState === 'error') {
      await refreshStatus();
      return;
    }

    if (isToggleInFlight || activeTabId === null) {
      return;
    }

    if (currentUiState !== 'on' && currentUiState !== 'off') {
      return;
    }

    const desiredEnabled = !currentActiveMode;
    isToggleInFlight = true;
    primaryBtnEl.disabled = true;
    primaryBtnEl.textContent = desiredEnabled ? '開啟中…' : '關閉中…';

    try {
      const response = await sendTabMessage(activeTabId, {
        type: MSG_SET_MODE,
        enabled: desiredEnabled
      });

      isToggleInFlight = false;

      if (!response || !response.ok) {
        if (response && response.playerState === 'loading') {
          applyContentStatus(response);
          return;
        }
        renderState('error', {
          showSupportedFooter: true,
          message: '切換劇院模式失敗，請重新整理播放頁後再試。'
        });
        return;
      }

      applyContentStatus(response);
    } catch {
      isToggleInFlight = false;
      renderState('error', {
        showSupportedFooter: false,
        message: '切換劇院模式失敗，請重新整理播放頁後再試。'
      });
    }
  }

  function handleRuntimeMessage(message, sender) {
    if (!message || message.type !== MSG_STATUS_CHANGED || !message.status) {
      return;
    }
    if (activeTabId === null || !sender || !sender.tab || sender.tab.id !== activeTabId) {
      return;
    }
    if (isToggleInFlight) {
      return;
    }
    applyContentStatus(message.status);
  }

  primaryBtnEl.addEventListener('click', () => {
    void handlePrimaryButtonClick();
  });

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener(handleRuntimeMessage);
  }

  void refreshStatus();
})();
