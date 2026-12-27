<!-- markdownlint-disable MD033 MD041 -->
<h1 align="center">Gimy 劇院模式</h1>

<p align="center">
  <img src="browser-extension/src/assets/icons/icon-128.png" alt="Gimy 劇院模式 Logo" width="128" height="128">
</p>

<p align="center">讓 GimyTV 播放器鋪滿整個瀏覽器視窗的 Chrome / Edge 擴充功能</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.1.1-FF4545" alt="版本 0.1.1">
  <img src="https://img.shields.io/badge/Manifest-V3-4285F4" alt="Manifest V3">
  <img src="https://img.shields.io/badge/Chrome%20%7C%20Edge-extension-2A0A10" alt="支援 Chrome 與 Edge">
  <img src="https://img.shields.io/badge/JavaScript-Vanilla-F7DF1E" alt="Vanilla JavaScript">
</p>

<p align="center">
  <img src="docs/assets/banner.svg" alt="讓播放器鋪滿整個瀏覽器視窗。W 切換劇院模式，F 切換全螢幕，Esc 退出。">
</p>
<!-- markdownlint-enable MD033 MD041 -->

Gimy 劇院模式會在支援的播放頁右上角加上常駐工具列，可切換劇院模式或全螢幕、切換集數，並查看連線狀態與頁面回應時間。換集時會保留劇院模式。

本專案以原生 JavaScript 與 CSS 撰寫，不依賴任何框架或 npm 套件。

## 功能

- **劇院模式**：以 CSS 將播放器放大到整個視窗，退出後還原原本的頁面版面。
- **換集導覽**：劇院模式中可直接切換上一集、下一集；沒有上一集或下一集時，對應按鈕會自動隱藏。
- **跨集記憶**：在同一個分頁換集或重新載入時，自動恢復劇院模式。
- **全螢幕**：從工具列進入瀏覽器全螢幕，換集與退出按鈕仍可使用。
- **連線狀態**：劇院模式或全螢幕期間，顯示是否連線、瀏覽器估計網速，以及 Gimy 播放頁的回應時間。
- **彈出視窗**：點選擴充功能圖示，即可切換劇院模式、全螢幕、上一集或下一集，也可查看連線狀態。

## 支援的播放頁

- `https://gimytv.biz/video/*`
- `https://gimyai.tw/play/*`
- `https://gimytv.io/eps/*`

## 安裝

1. 下載並解壓縮 [v0.1.1 ZIP](https://github.com/bruce-yang-422/gimy-theater-mode/releases/download/v0.1.1/gimy-theater-mode-v0.1.1.zip)。
2. 開啟 `chrome://extensions/` 或 `edge://extensions/`，啟用**開發人員模式**。
3. 點選**載入未封裝項目**，選擇解壓縮後包含 `manifest.json` 的資料夾。
4. 開啟或重新整理支援的播放頁，右上角會出現「劇院模式」按鈕。

### 從原始碼建置

```bash
git clone https://github.com/bruce-yang-422/gimy-theater-mode.git
cd gimy-theater-mode
node scripts/build.mjs
```

建置後，選擇 `browser-extension/dist` 作為未封裝項目的載入資料夾。

## 使用方式

可透過頁面右上角的工具列、擴充功能圖示的彈出視窗，或下列快捷鍵操作：

| 按鍵 | 功能 |
| --- | --- |
| `W` | 開啟或關閉劇院模式 |
| `F` | 進入或退出全螢幕 |
| `Esc` | 退出劇院模式；若正在全螢幕，會先離開全螢幕 |

`W` 和 `F` 只在播放頁接收到未搭配修飾鍵的按鍵時觸發，輸入框和輸入法組字期間會略過。

### 疑難排解

- **快捷鍵沒有反應**：部分線路的播放器來自其他網域，焦點在播放器內時，擴充功能收不到按鍵。請改用右上角的按鈕。
- **彈出視窗顯示「播放頁控制尚未回應」**：重新載入擴充功能後，已開啟的播放頁也要重新整理。
- **尚未偵測到播放器**：重新整理播放頁後再試一次。

## 運作原理

擴充功能會在播放頁注入 content script，負責尋找播放器、建立工具列並管理劇院模式。模式狀態存放在該分頁的 `sessionStorage`。

```mermaid
flowchart TD
    A[開啟或重新載入播放頁] --> B[建立工具列並讀取上次狀態]
    B --> C{找到播放器？}
    C -- 尚未 --> D[監聽頁面變化，最多等待 8 秒]
    D --> C
    C -- 找到 --> E{上次已開啟劇院模式？}
    E -- 是 --> F[劇院模式]
    E -- 否 --> G[一般模式]
    G -- "W／工具列／彈出視窗" --> F
    F -- "W／Esc／工具列／彈出視窗" --> G
    F -- 換集 --> A
```

彈出視窗透過擴充功能訊息與播放頁同步：

```mermaid
sequenceDiagram
    actor U as 使用者
    participant P as 彈出視窗
    participant C as content script
    U->>P: 點選擴充功能圖示
    P->>C: 查詢狀態
    C-->>P: 回傳劇院模式與播放器狀態
    U->>P: 按下開啟或關閉
    P->>C: 要求切換
    C->>C: 套用樣式並儲存狀態
    C-->>P: 回傳切換結果
```

### 權限與隱私

- 擴充功能使用 `activeTab` 權限，content script 只注入上述三種播放頁。
- 只在 `sessionStorage` 儲存劇院模式是否開啟，不讀取 Cookie 或帳號資料。
- 劇院模式或全螢幕期間，每 5 秒會對目前的播放頁送出一次不帶 Cookie 的 `HEAD` 請求，用來測量回應時間。分頁在背景或離線時會暫停。

## 開發

請只修改 `browser-extension/src/`。`dist/` 與 `release/` 都由腳本產生。

| 指令 | 用途 |
| --- | --- |
| `node scripts/build.mjs` | 清空 `dist/`，再從 `src/` 重新複製 |
| `node scripts/check.mjs` | 檢查 manifest、圖示、JavaScript 語法、CSS 命名，以及 `dist/` 是否與 `src/` 同步 |
| `node scripts/generate-icons.mjs` | 從 `logo.svg` 產生 16、32、48、128 px 圖示 |
| `node scripts/pack.mjs` | 重新建置，並將 ZIP 輸出至 `browser-extension/release/` |

修改後先建置再檢查，接著在擴充功能管理頁按下**重新載入**，並重新整理播放頁：

```bash
node scripts/build.mjs
node scripts/check.mjs
```

產生圖示時，需安裝 `rsvg-convert`、Inkscape、ImageMagick、Chrome 或 Edge 其中一種。

### 專案結構

```text
gimy-theater-mode/
├── browser-extension/
│   ├── src/                    # 擴充功能原始碼
│   │   ├── manifest.json       # Manifest V3 設定
│   │   ├── scripts/content.js  # 播放器偵測、工具列與狀態管理
│   │   ├── styles/content.css  # 劇院模式與工具列樣式
│   │   ├── popup/              # 擴充功能彈出視窗
│   │   └── assets/icons/       # Logo 與各尺寸圖示
│   ├── dist/                   # 建置產物，供本機載入
│   └── release/                # ZIP 發佈檔
├── docs/assets/                # README 橫幅與 ICO 圖示
├── scripts/                    # 建置、檢查、圖示與打包腳本
└── README.md
```

## 協助與貢獻

問題回報與功能建議請到 [GitHub Issues](https://github.com/bruce-yang-422/gimy-theater-mode/issues)。提交修改前，請確認 `node scripts/check.mjs` 通過。

本專案由 [bruce-yang-422](https://github.com/bruce-yang-422) 維護。

## 授權

本專案採用 [MIT License](LICENSE)。Copyright © 2026 Bruce Yang.
