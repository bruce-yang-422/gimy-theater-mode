# ARCHITECTURE.md — gimy-theater-mode

本文件供 AI Agent 與開發者參考，定義本 Chrome/Edge 擴充功能（Manifest V3）的系統架構、目標網頁 DOM 結構、核心模組職責與修改規範。

---

## 1. 專案目標與設計原則

- **核心目標**：為 `https://gimytv.biz/video/*` 播放頁面提供專屬的「劇院模式（網頁內全螢幕）」，整合浮動上下集導覽、控制列自動隱藏與跨集數狀態記憶。
- **技術選型**：純前端（Vanilla JS + CSS）與 **Manifest V3**，無外部框架與建置工具（Zero-build）。
- **設計原則**：
  - 使用 CSS `position: fixed` 鋪滿視窗，避免 Fullscreen API 受到 `iframe` 權限限制。
  - 維持最小權限原則，不讀取、儲存或傳送使用者 Cookie、帳號與隱私資料。
  - 所有樣式與 DOM 修改須保持可逆性，退出劇院模式後完整還原原網頁狀態。

---

## 2. 專案結構

```text
gimy-theater-mode/
├── browser-extension/              # 瀏覽器擴充功能本體
│   ├── src/                        # 唯一的原始碼來源（source of truth）
│   │   ├── manifest.json           # Manifest V3 設定與注入入口
│   │   ├── scripts/
│   │   │   └── content.js          # 頁面偵測、狀態與互動控制
│   │   ├── styles/
│   │   │   └── content.css         # 劇院模式與 HUD 樣式
│   │   └── assets/
│   │       └── icons/              # 擴充功能圖示（16/32/48/128 px）
│   ├── dist/                       # 本機可載入的 unpacked extension（產物）
│   └── release/                    # 對外發佈的壓縮檔（產物）
├── docs/
│   └── ARCHITECTURE.md             # 架構、限制與維護規範
├── scripts/                        # 打包、檢查等專案層級腳本
├── .gitignore
├── LICENSE
└── README.md                       # 安裝、使用與開發方式
```

### 2.1 結構規範

- `browser-extension/src/` 是擴充功能唯一可直接修改的來源；不得直接修改 `dist/` 或 `release/` 內的檔案。
- `dist/` 完整保留 Chrome「載入未封裝項目」需要的結構，檔案由 `src/` 複製或打包產生。
- `release/` 僅存放可發佈的壓縮檔，不放原始碼或開發期間的暫存檔。
- `scripts/` 只放專案維護工具，不放會被擴充功能載入的執行期程式碼。
- 即使目前採用 zero-build，仍維持 `src/` 與產物分離；打包可使用單純複製，不為目錄結構引入不必要的框架。
- 新增背景服務、彈出視窗或設定頁時，分別建立 `scripts/background.js`、`popup/`、`options/`，不要繼續堆入 `content.js`。

### 2.2 `src/manifest.json`

* 定義 `manifest_version: 3`。
* 透過 `content_scripts` 將 `styles/content.css` 與 `scripts/content.js` 注入 `["https://gimytv.biz/video/*"]`。
* 預設不開啟 `all_frames: true`（由外層主網頁直接放大 `iframe` 並透過同網域存取監聽內部事件）。

### 2.3 `src/styles/content.css`

統一使用 `gimy-theater-` 與 `gimy-hud-` 前綴，避免與原網站 Bootstrap 樣式衝突：

* `body.gimy-theater-active`：鎖定背景捲軸（`overflow: hidden !important`）並將背景設為 `#000`。
* `iframe.gimy-theater-target`：以 `position: fixed; inset: 0; width: 100vw; height: 100vh; z-index: 999999;` 將播放器拉滿視窗。
* `#gimy-theater-hud`：右上角浮動控制列容器（`z-index: 1000000`），包含上一集、下一集與劇院模式切換按鈕。
* `#gimy-theater-hud.is-hidden`：滑鼠閒置時套用的淡出隱藏狀態（`opacity: 0; pointer-events: none;`）。
* `.gimy-hud-nav`：上下集按鈕平時隱藏，僅在 `body.gimy-theater-active` 時顯示。

### 2.4 `src/scripts/content.js`

以 IIFE 封裝避免污染全域命名空間，主要模組職責如下：

1. **防重複注入**：檢查 `#gimy-theater-hud` 是否已存在。
2. **動態尋找目標 (`findPlayerTarget`)**：依序查找 `#zanpiancms_player iframe` → `iframe[src*="aliplayer"]` → `#zanpiancms_player`。
3. **建立浮動控制列 (HUD)**：讀取原網頁 `#pre` 與 `#next` 的 `href`，動態建立上一集、下一集與主切換按鈕。若該集無上一集或下一集，則自動隱藏對應按鈕。
4. **狀態切換與跨頁記憶 (`setTheaterMode`)**：
* 使用 `sessionStorage`（key: `gimy-theater-enabled`）記錄劇院模式狀態。
* 換集數或重新載入頁面時，若偵測到狀態為 `'1'`，透過 `MutationObserver` 等待播放器 `iframe` 出現後自動恢復劇院模式（最長等待 8 秒後自動 disconnect 避免記憶體洩漏）。


5. **自動隱藏控制列 (`showHud` / `bindIframeActivity`)**：
* 進入劇院模式後，滑鼠靜止 `2500ms` 自動加上 `.is-hidden` 淡出；滑鼠停留在 HUD 上時不隱藏。
* 監聽外層 `document` 以及同網域播放器 `iframe.contentDocument` 的 `mousemove`、`pointerdown`、`touchstart` 事件；若遇到跨網域線路則以 `try/catch` 優雅略過。


6. **鍵盤快捷鍵 (`handleKeydown`)**：
* `W`：切換劇院模式（排除搭配 `Ctrl` / `Meta` / `Alt`）。
* `Escape`：退出劇院模式。
* 自動忽略焦點位於 `<input>`、`<textarea>` 或中文輸入法組字中（`e.isComposing`）的事件。



---

## 3. 目標網頁結構 (Target DOM Context)

AI Agent 修改程式碼時，應遵循以下已確認的 `gimytv.biz/video/*` 頁面結構：

* **外層播放器容器**：`#zanpiancms_player`
* 由 `/static/js/player.js` 動態載入 `iframe`（例如 `gimytv.biz/static/player/aliplayer.html`）。
* 父層 `.gimy-play-main` 已設為 `position: static`，不會裁切子層 `position: fixed`。


* **內層播放器 (`iframe`)**：
* 主線路與主網頁同網域（`gimytv.biz`），無 CORS 限制；但部分備用線路可能為外部網域，存取 `contentDocument` 時必須包覆 `try/catch`。
* 內部使用阿里雲 Aliplayer（根元素 `#liryCN.prism-player`，控制列 `.prism-controlbar`）。


* **集數導覽元素**：
* 上一集：`#pre` (`<a>` 標籤)
* 下一集：`#next` (`<a>` 標籤)


* **線路切換機制**：
* 網站透過 `changeSid(sid)` 寫入 Cookie 並執行 `window.location.reload()` 重新載入，無需處理 SPA 路由。



---

## 4. 擴充與修改規範 (Guidelines for AI Agent)

When modifying this repository:

1. **CSS 命名與覆蓋**：所有新增的 class / id 必須使用 `gimy-theater-` 或 `gimy-hud-` 前綴；僅在覆蓋原網站樣式時使用 `!important`。
2. **DOM 監聽效能**：避免無上限的 `setInterval` 輪詢；動態等待元素時優先使用 `MutationObserver` 並設定 timeout 與 `disconnect()`。
3. **跨網域安全防護**：任何存取 `iframe.contentDocument` 或 `sessionStorage` 的操作都必須包覆 `try/catch`。
4. **快捷鍵防干擾**：新增快捷鍵時必須保留 `INPUT`、`TEXTAREA` 與 `e.isComposing` 的過濾條件。
5. **非同步與錯誤處理**：播放器尚未載入完成時（`findPlayerTarget()` 回傳 `null`），不可拋出未捕獲的 `TypeError`。

---

## 5. 未來可擴充功能 (Roadmap / Backlog)

* [ ] 新增切換上下集快捷鍵（例如 `[` 上一集、`]` 下一集）。
* [ ] 提供「滑鼠位置控制」選項，讓使用者決定 HUD 要固定在右上角或右下角。
* [ ] （進階）直接將「劇院模式」按鈕整合至同網域 Aliplayer 的 `.prism-controlbar` 中。
* [ ] （進階）支援自動偵測影片播放結束（`ended` 事件）後倒數自動跳轉下一集。

