# dsh-workspace-clean — DeepSeek Harness 工作区清理体系

**一句话**：智能体结束编码/探索任务后按流程清理工作区垃圾；删除命令必须经用户确认才执行（完全权限除外）。

## 组成

| 组件 | 类型 | 文件 | 作用 |
|---|---|---|---|
| workspace-clean | skill（协议文案） | [`skill/workspace-clean.md`](skill/workspace-clean.md) | 规定清理流程：扫描 → 分类取证 → 展示删除计划 → 弹卡确认 → 只进回收站 |
| delete-gate | plugin（机械闸门） | [`lib/index.js`](lib/index.js) | 智能体执行删除类命令的那一刻，把审批交给 DSH 原生确认卡 |

命名对照：包名 `dsh-workspace-clean`（机器名），展示名「工作区清理」，插件实例 id `delete-gate`。

## 行为

- 智能体执行删除类命令（`pwsh`/`bash`/`sh`/`run_code`）时，`delete-gate` 拦截并请求审批：
  - **完全权限**（danger-full-access）→ 直接放行，不弹卡；
  - 其余模式 → 返回 `{kind:"ask"}`，由运行时按审批策略处理：`ask` = 弹原生审批卡（允许一次 / 拒绝），`never` = 静默拒绝；
  - 弹不了卡的场景（子智能体、无界面）→ 直接放行，由 skill 的「先展示计划再弹卡」流程把关。
- 模式匹配只决定「何时请求审批」，绝不自行放行或拒绝（完全权限除外）；fail closed，沙箱策略读不到时宁可多问一次。
- 25 条正则覆盖 PowerShell/.NET、POSIX/cmd、Node/Python 常见删除写法（`Remove-Item`、`rm`、`del`、`git clean`、`fs.rmSync`、`shutil.rmtree`……），并排除词内误匹配（`NotDeleteFile`、`format`）与非执行类工具。
- **零外部依赖**：不 import 任何 `@deepseek-ai/*` 包，只使用 cordis `ctx` 事件与审批服务。

## 安装（DeepSeek Harness）

### 插件

方式一：GitHub（当前）

1. `git clone https://github.com/chenfongchong7-pixel/dsh-workspace-clean.git`
2. profile 的 `package.json`（如 `.dsh\profiles\desktop\package.json`）：
   ```json
   {
     "dependencies": { "dsh-workspace-clean": "file:../dsh-workspace-clean" },
     "dsh": { "profile": { "bundles": ["dsh-workspace-clean"] } }
   }
   ```
3. 安装依赖并重启 DSH。

方式二：npm（待发布）

```json
{
  "dependencies": { "dsh-workspace-clean": "^0.1.0" },
  "dsh": { "profile": { "bundles": ["dsh-workspace-clean"] } }
}
```

### 技能

复制 `skill/workspace-clean.md` 到 DSH 的 skills 目录（默认 `.dsh\skills\`），无需重启。

## 测试

```powershell
node test/unit.test.mjs         # 27 例：弹卡判定、沙箱策略、直通/拒绝路径
node test/integration.test.mjs  # 13 例：运行时契约（ask→审批卡→allow/deny 映射）
```

## 机制说明

- 拦截点与官方内置插件 `@deepseek-ai/dsh-experimental-auto-review` 的 `tools/pre-execute`（`{prepend:true}`）一致；
- 沙箱策略读取 `session/event` 的 `sandbox/mode` 事件（`data.mode`），实时 map + 会话快照回读双通道，都取不到时 fail closed；
- 删除纪律由 skill 强制：一切删除只进回收站，永久删除仅限用户亲手执行。

## License

[MIT](LICENSE)
