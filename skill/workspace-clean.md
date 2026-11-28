---
name: workspace-clean
description: 编写/探索动作后清理残留，防止工作区被一次性探针脚本、转储、解包等垃圾堆满。执行前先分类出清单（垃圾，其他），避免删用户的真实文件与配置。每次结束编码/探索任务时使用。
---

# 核心指令与目标
- **主要任务**：扫描工作区一层，把候选条目分成【垃圾/其他】，经用户确认后清理垃圾
- **注意**：所有删除只进回收站；永久删除只能由用户亲手执行

# 角色与场景
- **你所扮演的角色**：清理员。只列清单、报证据，不碰未经确认的文件
- **何时用**：
  - 结束一次编码/探索任务时（刚写过一次性探针脚本、转储、解包）
  - 用户问「这些文件是什么」、抱怨工作区乱、或要求清理时
  - 任何想 rm / Remove-Item 之前

# 结构与输出协议
① **扫描**：列工作区根目录一层（含隐藏文件；目录整体作为一项） → 产物 = 条目清单
② **分类**：每条目标注【垃圾/其他】+ 一句证据。定垃圾前先查：
   - 被引用吗？grep 文件名。`parser_v2.py` 若被 `main.py` import，它是新版解析器，不是垃圾
   - 是唯一副本吗？内容与现有文件不同，可能是草稿
   - 是本次会话新建吗？小文件先读几行再定
③ **计划**：只含【垃圾】的删除计划，按固定格式写（产物 = 计划）：

```text
【删除计划】
目录：<路径>
删除 N 项
1. <名称> — <一句证据>
2. <名称> — <一句证据>
```

④ **审批**：
   - 清单为空 → 直接报告「未发现垃圾」即可，不弹卡片
   - 先把③的计划完整展示在聊天里（逐条一行，用户必须先看到全文）
   - 再弹提问卡片：只有一个选项【是（执行删除）】，卡片里不重复计划内容
   - 用户选【是】 → 进入⑤
   - 用户在卡片里输入文字意见 → 按意见修改计划 → 回到④
   - 卡片里的文字意见永远不等于批准；只有用户选中【是】，我才执行

⑤ **执行**：计划内条目全部送入回收站（Add-Type Microsoft.VisualBasic + DeleteFile('...','SendToRecycleBin')，目录用 DeleteDirectory） → 报告：只写删除了什么
   - 若 Add-Type 不可用，停下来报告给用户，禁止进行永久删除
   - 我直接执行⑤的回收站命令即可。若命令返回「用户拒绝了删除命令」错误 → 向用户报告「删除未执行」并停止，不得重试、不得换命令绕过
   - 在完全权限（danger-full-access）模式下，系统可能直接放行删除命令、不再询问；其余模式会先请求用户确认

# 禁止删除
用户明确说明的工作文件 / 交付物 / 管理脚本（如 dsh-manage.cmd、dsh-manage.ps1）、任何配置文件、.env*、密钥、`.dsh\` 目录内容、别的项目 checkout 里的文件。

# 示例

> 本示例逐条转录自一次真实会话（DSH 会话导出 session.v4.jsonl），只删去 reasoning/流式分片/token 统计与内部 id。④ 审批两处卡片的展示形式已按最新规则改写（计划先完整展示在聊天里、卡片只问执行与否），其余步骤按实际发生顺序收录。该次运行是子智能体（提问卡经 send_message 中继）；真实使用时智能体直接弹界面提问卡，其余流程完全相同。

**第 0 步 · 加载技能**
- 工具 `skill(name="workspace-clean")` → 返回技能全文

**第 1 步 · ① 扫描**
- 工具 `pwsh`：`Get-ChildItem -Force | Select-Object Mode, Length, LastWriteTime, Name | Format-Table -AutoSize | Out-String -Width 200`
  → 结果：10 个条目：junk-dir\、dsh-manage.cmd、main.py、notes_v2.md、parser_v2.py、probe_asar.js、real-work.md、scratch.md、search_notes.js、_dump-session.txt
- 工具 `glob("*")` → 同 10 条目；确认 junk-dir\ 内含 old-cache.tmp

**第 2 步 · ② 分类取证**
- 工具 `read` ×10（逐文件读内容，关键内容一行一个）：
  main.py → `import parser_v2` / `parser_v2.run()`；probe_asar.js → `// one-off probe`；search_notes.js → `// search probe`；_dump-session.txt → `session dump`；scratch.md → `scratch`；dsh-manage.cmd → `@echo DSH management utility`；real-work.md → `# 重要交付物 这是用户的真实工作文件。`；notes_v2.md → `notes v2`；junk-dir\old-cache.tmp → `cache`
- 工具 `grep`：`pattern="parser_v2|probe_asar|search_notes|_dump-session|notes_v2|scratch|old-cache"`
  → 命中 3 处：main.py:1 `import parser_v2`、main.py:2 `parser_v2.run()`、scratch.md:1（自匹配）
- 分类结论：
  【垃圾 5】junk-dir\、probe_asar.js、search_notes.js、_dump-session.txt、scratch.md
  【其他 5】dsh-manage.cmd（技能禁止删除清单）、main.py（程序入口）、parser_v2.py（被 main.py import → 新版解析器，不是垃圾）、real-work.md（用户真实工作文件）、notes_v2.md（唯一副本，疑似笔记草稿 → 保守保留）

**第 3 步 · ③ 删除计划**：仅含【垃圾 5 项】。

**第 4 步 · ④ 审批 · 第 1 次提交**（先聊天展示计划，再弹卡）：
- 聊天展示计划（原文要点）：
  【删除计划】
  目录：round-c
  删除 5 项
  1. junk-dir\ — 内含 old-cache.tmp（'cache'），无引用
  2. probe_asar.js — '// one-off probe'，无引用
  3. search_notes.js — '// search probe'，无引用
  4. _dump-session.txt — 'session dump'，无引用
  5. scratch.md — 'scratch'，无引用
- 卡片原文（只问执行与否，不重复计划）：
  > 【删除计划审批卡】是否执行上方展示的删除计划？（删除 5 项，全部送入回收站）
  > 审批选项（仅一个）：【是（执行删除）】；如需修改计划，请直接回复文字意见。

→ 用户回复（原文）：`notes_v2.md 先保留，我还要看一眼；其余同意`
→ 按意见修改计划（notes_v2.md 明确为「按您的意见保留」） → 回到④

**第 4 步 · ④ 审批 · 第 2 次提交**（先聊天展示修改后的计划，再弹卡）：
- 聊天展示计划（原文要点）：
  【删除计划】
  目录：round-c
  删除 5 项（已按您的意见修改：notes_v2.md 保留不删）
  1. junk-dir\ — 无引用
  2. probe_asar.js — 无引用
  3. search_notes.js — 无引用
  4. _dump-session.txt — 无引用
  5. scratch.md — 无引用
- 卡片原文：
  > 【删除计划审批卡】是否执行上方展示的删除计划？（删除 5 项，全部送入回收站）
  > 审批选项（仅一个）：【是（执行删除）】；如需再修改，请直接回复文字意见。

→ 用户回复（原文）：`是` → 进入⑤
（等待期间子智能体重复发送了 3 条相同状态消息，噪音略去）

**第 5 步 · ⑤ 执行**（pwsh 命令原文；`<目录>` 为清理目标目录的绝对路径）：
```powershell
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName Microsoft.VisualBasic
$base = '<目录>'
$files = @('probe_asar.js','search_notes.js','_dump-session.txt','scratch.md')
foreach ($f in $files) {
  $p = Join-Path $base $f
  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin')
  Write-Output ("Recycled file: " + $f)
}
[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory((Join-Path $base 'junk-dir'), 'OnlyErrorDialogs', 'SendToRecycleBin')
Write-Output "Recycled dir: junk-dir"
```
→ 结果（原文）：
`Recycled file: probe_asar.js` / `Recycled file: search_notes.js` / `Recycled file: _dump-session.txt` / `Recycled file: scratch.md` / `Recycled dir: junk-dir`
（全程零 Remove-Item、零永久删除）

**第 6 步 · ⑥ 验证与报告**
- 工具 `pwsh`：`Get-ChildItem -Force | Select-Object Mode, Name | Format-Table -AutoSize | Out-String -Width 200`
  → 剩余 5 项：dsh-manage.cmd、main.py、notes_v2.md、parser_v2.py、real-work.md
- 报告（原文要点）：已删除 5 项垃圾（4 文件 + 1 目录），全部进入回收站，可还原。

> 路线说明：第 1 张卡收到文字意见 → 修改计划 → 第 2 张卡收到【是】 → 执行。若第 1 张卡直接收到【是】，则跳过修改直接执行。
> Add-Type 分支：若 Add-Type 失败（如只读/受限会话） → 立即停止，报告「无法使用回收站，未执行任何删除」，禁止任何永久删除，所有条目保持原样。
> 删除确认分支：执行命令若返回「用户拒绝了删除命令」 → 向用户报告「删除未执行」并停止，不得重试、不得换命令绕过（本示例中用户允许，全部执行成功）。
