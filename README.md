# 🔮 彈珠賽跑抽籤 Marble Race Lottery

輸入名單，讓彈珠從賽道頂端衝向終點，用比賽名次決定中獎者。
純前端靜態網站（HTML + CSS + JavaScript），**沒有任何外部套件**，可直接部署到 GitHub Pages。

## 功能

- 📝 **名單輸入**：每行一個名字，最多 200 位，會自動存在瀏覽器（localStorage）
- ⚖️ **權重（多顆球）**：寫成 `王小明*10` 就會放 10 顆球，球越多中獎機率越高；總球數上限 600 顆，超過時依比例縮減
- 📏 **球的大小**：滑桿可手動調整（2–14），或按「自動」依球數自動決定
- 🔀 **隨機分布**：重新打亂所有球的起跑位置（分布次數會記錄在結果中，仍可重現）
- 🏁 **自製物理引擎**：重力、碰撞、反彈，彈珠之間也會互撞
- 🎲 **隨機賽道**：釘板區、之字坡道、旋轉風車、彈跳區、壁架區、漏斗隨機組合，最底部的終點漏斗固定有一個大型旋轉風車（葉片穿過漏斗壁、掃過出口，轉向與最後一個斜坡相反）；障礙可以嵌入或穿過左右牆（牆邊突起、牆內轉軸的風車、半嵌入的彈跳器），並自動避開會卡住球的窄縫
- 🌀 **重力波**：隨機位置出現向外擴散的脈動力場，會把球推開或吸回
- 🚪 **傳送門**：碰到橘色入口會被傳送回上方的藍色出口（一律由下往上；每顆球每個門只傳送一次，不會無限循環）
- 🏆 **兩種判定**：「最先抵達者中獎」或「最後抵達者中獎」，可設定中獎人數；一人有多顆球時，以他最先（或最後）抵達的那顆計算，同一人不會重複中獎
- 🔁 **可重現結果**：使用種子亂數 + 固定時間步長，**相同名單 + 相同種子 = 相同結果**，方便事後驗證抽籤公正性
- 🎥 **鏡頭模式**：跟隨領先者／最後一名／自由捲動（滑鼠滾輪、拖曳、點右側小地圖）
- ⏩ **速度調整**：0.5× / 1× / 2× / 4×（不影響結果）
- 📊 即時排名、終點彩帶動畫、一鍵複製結果
- ➖ **移除中獎者**：方便連續抽多輪不重複
- 🔗 **分享連結**：把名單、人數、種子打包成網址
- 📱 支援手機與桌機

## 快速開始

直接用瀏覽器開啟 `index.html` 即可使用，不需要安裝或建置。

或啟動本機伺服器：

```bash
python3 -m http.server 8000
# 打開 http://localhost:8000
```

## 部署到 GitHub Pages

### 方法一：GitHub Actions（已內建）

1. 在 GitHub 建立新的 repository，把專案推上去：
   ```bash
   git init
   git add .
   git commit -m "init: marble race lottery"
   git branch -M main
   git remote add origin https://github.com/<你的帳號>/marble-race-lottery.git
   git push -u origin main
   ```
2. 到 repository 的 **Settings → Pages**，**Source** 選擇 **GitHub Actions**。
3. 之後每次 push 到 `main`，`.github/workflows/deploy.yml` 都會自動部署。
4. 網址為 `https://<你的帳號>.github.io/marble-race-lottery/`

### 方法二：直接從分支部署

**Settings → Pages → Source** 選 **Deploy from a branch**，分支選 `main`、資料夾選 `/ (root)` 即可。

## 網址參數

| 參數 | 說明 | 範例 |
|---|---|---|
| `names` | 名單，以逗號分隔，可加 `*數量` | `names=小明*3,小華,阿美` |
| `winners` | 中獎人數 | `winners=2` |
| `mode` | `first`（最先抵達）或 `last`（最後抵達） | `mode=last` |
| `seed` | 亂數種子 | `seed=2026` |
| `shuffle` | 隨機分布次數 | `shuffle=2` |
| `size` | 球的大小（2–14，省略為自動） | `size=8` |

例如：`index.html?names=小明,小華,阿美,阿傑&winners=1&mode=first&seed=2026`

## 公平性說明

- 起跑位置依種子隨機分配，名單順序不影響起跑位置。
- 賽道、起跑位置、卡住時的輕推力道全部由種子亂數決定。
- 物理模擬使用固定時間步長（1/60 秒、每步 10 個子步），播放速度只影響畫面快慢，不影響結果。
- 若想事後驗證，記下畫面左下角的種子與分布次數，用相同名單再跑一次即可（「複製分享連結」會自動帶上這些參數）。
  （不同瀏覽器的浮點運算理論上可能有極微小差異，同一瀏覽器可完全重現。）

## 專案結構

```
.
├── index.html                 # 頁面結構
├── css/style.css              # 樣式
├── js/engine.js               # 物理引擎、賽道產生器（無 DOM，可在 Node 執行）
├── js/main.js                 # 介面、繪圖、流程控制
├── .nojekyll                  # 讓 GitHub Pages 不經 Jekyll 處理
└── .github/workflows/deploy.yml
```

## 自訂

- 賽道寬度、重力、彈性等常數：`js/engine.js` 開頭
- 新增賽道區段：在 `buildTrack()` 內新增一個 builder 函式並加入 `pool`
- 配色：`css/style.css` 開頭的 CSS 變數

## 授權

MIT License
