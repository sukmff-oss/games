# OnLine 多人連線 RPG 伺服器

前端（`../online-mmo.html`）與本伺服器使用同一套協議：

```
POST /actions   {action, args, actionCallId}   ->   {data: ...}
```

* `getLobby` / `joinRoom` / `leaveRoom` — 大廳與房間
* `sync` — 每秒同步位置與血量，回傳房間最新狀態（多人同步核心）
* `attack` / `attackBoss` / `beginCast` / `castHeal` / `petAttack` / `pickupDrop` — 戰鬥
* `sendChat` / `inviteParty` / `acceptParty` / … — 社交
* 養成類：`enhance` / `upgradeRune` / `awakenSkill` / `claimQuest` / `claimJobAdvance` / `toggleMount` / 買道具 …

## 帳號與存檔

帳號 id = 前端的 `clientKey`（存在 `localStorage["qmu-client-key"]`，UUID）。
伺服器把每個帳號的角色資料寫成 `data/<clientKey>.json`，所以：

* 退出遊戲再進入 → 等級、金幣、道具、寵物、任務進度全部保留
* 換裝置 → 用遊戲右上角 ⚙️ 的「角色碼」匯出／匯入即可登入同一角色

## 部署（Render）

1. Render 後台 → **New** → **Blueprint**
2. 連接 GitHub → 選 `sukmff-oss/games` 這個 repo
3. Render 會自動讀到 `render.yaml` → 按 **Apply**
4. 完成後拿到網址（例：`https://onlineserver-xxx.onrender.com`）
5. 回到遊戲 → 右上角 **⚙️** → 貼上網址 → **儲存並重新載入**
   （網址也可以直接用 `https://sukmff-oss.github.io/games/online-mmo.html?server=https://onlineserver-xxx.onrender.com`）

> 免費方案閒置時會休眠，首次進入可能需要等約 30 秒喚醒。
> 角色資料存於 Render Persistent Disk，不會因重新部署而遺失。

## 本機開發

```bash
cd onlineserver
npm install
PORT=3000 node server.js
# 檢查
curl http://127.0.0.1:3000/health
```
