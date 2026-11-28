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
