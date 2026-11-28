# V3.2 主持端指令清单（源码核对）

来源：用户提供的 `werewolf_online_v3_2/server.js`。本清单只记录源码中可检索到的 `m.type === '...'` 主持端/玩家端消息名称，不代表这些指令已迁移完成。

## 已核对的消息名称

### 房间与席位
- `create_room`
- `join_room`
- `lock_seat`
- `unlock_seat`
- `kick_player`
- `close_room`

### 身份与规则
- `start_game`
- `set_roles`
- `change_player_role`
- `set_rules`
- `set_auto_vote`

### 投屏控制
- `set_screen_scene`
- `set_screen_message`

### 阶段控制
- `pause_game`
- `resume_game`
- `rewind_phase`
- `next_night_role`
- `advance_phase`
- `resolve_night`
- `resolve_vote`
- `continue_after_hunter`
- `skip_hunter`
- `force_kill`

### 发言与计时
- `start_speech`
- `next_speaker`
- `stop_speech`
- `start_vote_timer`
- `pause_vote_timer`
- `resume_vote_timer`
- `stop_vote_timer`

### 特殊互动
- `wolf_chat`
- `last_words`
- `hunter_pass`
- `hunter_shot`
- `submit_action`

## 迁移注意事项
- 以上只确认消息类型名称存在于 V3.2 源码，具体参数、权限、阶段前置条件仍需逐个读取原始 handler 后迁移。
- `resolve_night`、`resolve_vote` 与 `advance_phase` 不能重复结算或重复推进。
- `set_screen_scene` 是主持人主动操作；投屏端不应自行切换。
- `wolf_chat` 不能进入公开状态或投屏状态。
- `change_player_role`、`force_kill` 等高权限指令必须验证主持人凭证并遵守 V3.2 原有状态限制。
- `last_words`、`hunter_pass`、`hunter_shot` 是玩家侧流程，不应误开放给任意玩家。

## 当前状态
本文件是源码盘点，不是功能完成声明。下一步按每条 handler 抽取参数和校验条件，形成可测试的迁移表，再逐批实现。
