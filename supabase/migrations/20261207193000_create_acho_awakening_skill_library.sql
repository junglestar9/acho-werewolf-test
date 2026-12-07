create table if not exists public.acho_awakening_skills (
  id uuid primary key default gen_random_uuid(),
  skill_code text not null unique check (skill_code ~ '^AW-[0-9]{3}$'),
  name text not null check (char_length(name) between 1 and 80),
  description text not null default '',
  image_url text,
  rules_json jsonb not null default '{}'::jsonb check (jsonb_typeof(rules_json) = 'object'),
  enabled boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.acho_awakening_skills enable row level security;
revoke all on public.acho_awakening_skills from anon, authenticated;
grant all on public.acho_awakening_skills to service_role;
insert into public.acho_awakening_skills (skill_code,name,description,rules_json,enabled,sort_order)
values
('AW-001','万镜','每局可启用一次，复制一名其他玩家的原职业技能；指定狼人或平民时复制失效但消耗机会。指定女巫时可偷取解药或毒药其中一种。','{"activation":"本局开始前60秒内启用并指定一名其他玩家；每局一次；不能指定自己。","copy":"只复制目标原职业技能，不复制觉醒技能或觉醒附加能力；保留自己的原职业技能；按目标职业原本行动阶段执行。","invalidTargets":"指定狼人或平民时复制失效，但仍消耗本局机会，不能重选。","usage":"复制成功的技能只能使用一次；使用后保留技能栏并标记已使用。","seer":"复制预言家时获得一次额外查验机会，只查验一名玩家。","witch":"指定女巫时选择偷取解药或毒药之一；女巫失去对应药剂并收到明确提示；万镜使用者知道偷取种类；偷来的药剂只能在第一夜使用一次，第一夜行动阶段决定是否使用及具体目标，错过即失效。","privacy":"被复制者不知道技能被复制；其他玩家不收到复制或结果提示。"}'::jsonb, true, 1),
('AW-002','寻香魅影','启用后持续至本局结束，并按持有者原职业触发对应效果。','{"activation":"本局开始前60秒内启用；每局一次；启用后持续至本局结束。","wolf":"失效，但仍消耗启用机会。","villager":"失效，但仍消耗启用机会。","seer":"每晚同时选择两名玩家查验；主持端分别显示两人的查验结果。","witch":"失去原有解药和毒药，获得余香；余香只能对自己使用；死亡后的第四个回合开始时由系统直接执行复活；若整局没有死亡，余香在本局结束时失效。","hunter":"保留原有被动技能；每晚可选择是否主动狙击一名存活玩家；发动后猎人自己牺牲；即使目标受保护未死亡，猎人仍牺牲；双方同时结算死亡；可以选择已被守护的玩家；按正常死亡流程结算。","privacy":"仅持有者和主持人知道寻香魅影已启用，其他玩家不知道。"}'::jsonb, true, 2),
('AW-003','斩击','每局可启用一次；主持人可预先勾选一张效果卡供其分裂，玩家是否启用由玩家独立决定。','{"activation":"本局开始前60秒内由玩家决定是否启用；每局一次。","hostSelection":"主持人可提前勾选一张可分裂效果卡，不论玩家是否启用；主持人未勾选时，玩家仍可启用但不产生分裂；主持人已勾选而玩家未启用时不分裂。","split":"每局最多分裂一张卡；原卡保留原名，第二张命名为“原名称（转瞬）”；主动使用默认使用原卡；两张卡独立触发且不共用触发次数。","limits":"每名玩家每局最多使用两张效果卡，主动使用和被动触发均计数；原卡和转瞬卡分别计数；达到两张后其余卡不能主动使用或被动触发。","expiry":"未使用的转瞬卡在本局结束时消失，不带入下一局。","privacy":"玩家启用后收到原卡和转瞬卡提示；主持人可查看分裂记录；其他玩家不收到提示。","failedUse":"发动时没有获得效果卡，仍消耗本局唯一发动机会，不保留到之后。","distribution":"主持人可分配多张效果卡，数量不限；效果卡在游戏开始前发放，游戏开始后不再发放。"}'::jsonb, true, 3),
('AW-004','守护','本局开始前选择一名其他玩家作为固定守护对象；守护对象即将死亡时触发一次，由主持人裁定成功或失败。','{"activation":"本局开始前60秒内启用并选择一名其他玩家；不能选择自己；守护对象整局固定，不可更换。","trigger":"守护对象即将死亡时触发被动；是否成功由主持人决定；触发一次后立即失效。","success":"守护成功时，被守护对象免于这一次死亡，守护失效。","failure":"守护失败时，被守护对象照常死亡，守护玩家替代其死亡，守护失效。","expiry":"本局结束仍未触发则失效。","privacy":"主持人知道守护者、对象和完整结算；守护者知道对象、状态及成功/失败；其他玩家只知道本次成功或失败，不知道守护者及对象。"}'::jsonb, true, 4),
('AW-005','沉默','本局开始前决定是否启用；启用后随机沉默一名其他存活玩家，持续整个本局。','{"assignment":"必须由主持人分配给玩家。","activation":"本局开始前第一夜开始前的60秒操作阶段决定是否启用；每局一次。","target":"启用后系统随机选择一名其他存活玩家；排除持有者本人和已死亡玩家；可以选择已被其他机制指定为目标的玩家。","duration":"待确认：沉默持续时间尚未确定，暂不执行持续时间限制。","effect":"被选中玩家不能使用神职技能，但仍可使用效果卡和其他觉醒技能。","privacy":"被沉默玩家知道自己被沉默但不知道发动者；发动者知道目标；主持人知道发动者、目标和状态；其他玩家不知道相关信息。"}'::jsonb, true, 5),
('AW-006','烈焰重生','被动技能，每局一次；持有者首次被淘汰时由主持人确认后免除本次淘汰。','{"activation":"本局开始前60秒内决定是否启用；每局一次；被动技能。","trigger":"被淘汰时自动触发，可抵挡狼人袭击、投票出局、效果卡及其他技能造成的淘汰。","adjudication":"主持端弹窗，由主持人确认触发结果；确认后直接免除本次淘汰，不进入死亡状态，不执行死亡结算；原淘汰行动判定无效，不转移目标。","limit":"每局只免除第一次淘汰；触发后失效；第二次及之后淘汰正常结算。","preserve":"保留原职业技能及身上所有效果卡。","record":"主持端记录触发玩家、原因、触发回合/阶段、主持人确认结果及已使用状态。","privacy":"主持人知道完整记录；玩家端不显示提示，触发者本人也不收到提示，其他玩家不知道有人触发。","expiry":"本局未触发则本局结束时失效。"}'::jsonb, true, 6)
on conflict (skill_code) do update set
 name=excluded.name,
 description=excluded.description,
 rules_json=excluded.rules_json,
 enabled=true,
 sort_order=excluded.sort_order,
 updated_at=now();
