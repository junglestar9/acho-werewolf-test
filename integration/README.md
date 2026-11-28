# Acho 狼人杀 Realtime Bridge · Stage 1

此目录是独立接入层，不覆盖原版 V3.2，也不修改 Acho 其他游戏。

## 文件
- `acho-werewolf-realtime-bridge.js`: 浏览器端 Supabase Realtime 订阅适配器。

## 使用前提
- 页面已加载 Supabase JS v2 UMD，使 `window.supabase.createClient` 可用。
- 通过安全方式取得房间码和对应客户端凭证。
- 主持端需取得后端返回的 `hostTopic`；投屏端使用主持端本地传入的 `screenTopic`；玩家端使用玩家 token 派生私有 topic。
- 只把 screenTopic 传给投屏窗口，不把 hostToken/playerToken 传给投屏窗口。

## 初始化示例
```js
const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
const bridge = new AchoWerewolfRealtimeBridge({
  supabase,
  roomCode: "123456",
  mode: "player", // host | player | screen
  playerToken: playerToken,
  apiKey: SUPABASE_PUBLISHABLE_KEY,
  onStatus: (status, error) => console.log(status, error || ""),
  onEvent: event => renderAllowedEvent(event),
  onResync: snapshot => renderSnapshot(snapshot)
});
await bridge.connect();
```

## 当前边界
- 本模块只订阅事件和在重新订阅时重新读取状态，不执行游戏动作。
- 游戏动作仍通过各自 Edge Function 的 POST 接口提交。
- 投屏端状态接口必须带 screenTopic；不得把玩家/主持凭证写入投屏 URL、DOM 或日志。
- 本阶段没有宣称完成三端联机验收。需要在连接真实游戏 UI 后分别验证主持端、玩家端、投屏端的事件范围及断线恢复。


## 三端接入测试台

打开 `integration/demo.html`（需通过 GitHub Pages/本地静态 HTTP 服务访问，不建议直接 file:// 打开）：
- 点击创建测试房间，主持端读取 host state 并订阅 host topic。
- 点击“打开独立投屏窗口”，主持窗口通过同源 postMessage 把 screenTopic 传给弹出窗口；凭证不写入 URL。
- 玩家端输入房间码和名称，调用 join_room，再读取自己的 player state 并订阅玩家私有 topic。

本测试台目前只验证房间创建/加入、三端状态读取及 Realtime 订阅接线。它没有开始游戏、分配身份或提交夜间/投票动作，也不代表完整对局验收。屏幕投屏只展示公开快照，不显示玩家身份。


## 安全边界说明

当前数据库触发器使用 `realtime.send(..., false)`，因此 Realtime topic 是公开订阅模式；安全性依赖随机高熵 topic 作为 bearer capability，而不是 Supabase Auth/RLS 的 private-channel 授权。hostTopic、screenTopic 和玩家派生 topic 都必须视为秘密凭证，不得写入公开 URL、分析日志或第三方页面。screenTopic 只通过同源 postMessage 交给独立投屏窗口。正式上线前仍需评估是否迁移到 private channel + Realtime Authorization，且必须先为当前无 Supabase Auth 的访客身份设计安全授权，不能简单打开 private=true。
