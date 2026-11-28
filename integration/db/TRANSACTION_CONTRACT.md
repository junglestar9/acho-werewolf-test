# 原子保存契约

现有 `ww_commit_room_state` 只更新 `ww_rooms` 快照，不会同步更新 `ww_players.role / is_alive / private_state`。分开请求写入会产生主持端阶段已更新、玩家身份却仍是旧数据的中间状态。

`ww_commit_game_state` 草案在同一个 PostgreSQL 事务中：
1. 更新本房间每位玩家的角色、存活状态和私有状态。
2. 更新房间的 engine/public/host snapshots、status 和 phase。
3. 使用 expected version 乐观锁，防止旧状态覆盖新状态。
4. 玩家快照不完整、玩家 ID 不匹配或版本冲突时整笔回滚。

## 安全边界
- 仅 service_role 可调用，浏览器不得直接调用。
- Edge Function 必须先验证 host/player token。
- 不把 engine_state 或完整玩家数组发送给投屏端。
- 投屏端只接收 public_state 白名单。
- 玩家端只接收自己的角色和 private_state。
- host_state 只返回给已验证的主持端。

## 未完成
此为迁移草案，尚未应用到 Supabase，也未部署游戏动作 Edge Function。应用前需审查表结构、触发器及 V3.2 动作流程，并在专用测试房间验证并发冲突与事务回滚。
