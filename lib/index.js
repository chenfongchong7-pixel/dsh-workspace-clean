// delete-gate — 删除闸门插件
// 归类：工作区清理 领域插件，独立成包，不依赖任何其他插件与 skill。
// 作用：智能体执行删除类命令前，按当前文件沙箱策略决定是否请求用户审批：
//   - 文件策略为 danger-full-access（完全权限）→ 直接放行，不弹卡；
//   - 其他策略（workspace-write / read-only / 未知）→ 返回 {kind:"ask"}，由运行时
//     （dsh-tools serviceAsk）调用审批服务弹出 DSH 原生审批卡（允许一次 / 拒绝）：
//       allowed-once → 放行；rejected / cancelled / unavailable / 无审批服务 → deny。
//     审批策略 ask = 弹卡；never = 静默拒绝（不弹卡）。
// 沙箱策略读取：会话事件 sandbox/mode（data.mode）。插件用 global 监听实时维护每个会话
// 的最新值，并从会话快照 snapshotEvents() 回读历史；两者都取不到时按非完全权限处理
// （fail closed，宁可多问一次）。
// 模式匹配只决定「何时请求审批」，本插件绝不自行放行或拒绝（完全权限除外）。
// 接入点与官方内置插件 @deepseek-ai/dsh-experimental-auto-review 的 tools/pre-execute
// 拦截监听一致。本插件不 import 任何 @deepseek-ai/* 包，只依赖 cordis ctx 事件。

const DELETE_PATTERNS = [
  // PowerShell / .NET 显式删除
  /Remove-Item(?![A-Za-z-])/i,
  /(?<![A-Za-z])RemoveDirectory/,
  /(?<![A-Za-z])DeleteFile/,
  /(?<![A-Za-z])DeleteDirectory/,
  /(?<![A-Za-z])MoveToRecycleBin/,
  /(?<![A-Za-z])SendToRecycleBin/,
  /(?<![A-Za-z])MoveFileToRecycleBin/,
  /::Delete(?![a-zA-Z])/,
  /Clear-RecycleBin/i,
  // git 永久删除
  /git\s+clean\b/i,
  // POSIX / cmd
  /(?<![a-z0-9_])rm(?![a-z0-9_])/i,
  /(?<![a-z0-9_])rmdir(?![a-z0-9_])/i,
  /(?<![a-z0-9_])del(?![a-z0-9_])/i,
  /(?<![a-z0-9_])rd(?![a-z0-9_])/i,
  /(?<![a-z0-9_])erase(?![a-z0-9_])/i,
  // Node / Python / Rust（防 run_code 类工具绕行）
  /\brmdirSync?\b/i,
  /\brmSync\b/i,
  /\bunlinkSync?\b/i,
  /\brmtree\b/i,
  /\bremove_(file|dir|dir_all)\b/i,
  /\bos\.remove\b/i,
  /\bos\.unlink\b/i,
  /\bfs\.rm\b/i,
  /\bfs\.rmSync\b/i,
  /\bfs\.unlink\b/i,
]

const GATED_TOOLS = new Set(["pwsh", "bash", "sh", "run_code"])
const FULL_ACCESS_MODE = "danger-full-access"

function commandText(exec) {
  const args = exec.arguments
  if (args && typeof args.command === "string") return args.command
  if (args && typeof args.code === "string") return args.code
  return ""
}

function findDeleteLines(exec) {
  if (!GATED_TOOLS.has(exec.name)) return []
  const text = commandText(exec)
  if (!text) return []
  const matched = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (DELETE_PATTERNS.some((pattern) => pattern.test(line))) {
      matched.push(line.length > 160 ? line.slice(0, 159) + "…" : line)
    }
  }
  return matched
}

function buildReason(exec, matched) {
  const shown = matched.slice(0, 8)
  const lines = shown.map((line) => `• ${line}`).join("\n")
  const tail = matched.length > shown.length
    ? `\n…（还有 ${matched.length - shown.length} 处删除类命令）`
    : ""
  return `智能体请求执行以下删除类命令（工具 ${exec.name}）：\n${lines}${tail}`
}

// 取会话当前文件沙箱策略：优先实时维护的 map，其次会话快照回读；取不到返回 undefined。
function sandboxMode(session, modes) {
  if (session && modes.has(session.id)) return modes.get(session.id)
  if (session && typeof session.snapshotEvents === "function") {
    const events = session.snapshotEvents()
    for (let i = events.length - 1; i >= 0; i--) {
      const event = events[i]
      if (event.type === "sandbox/mode" && event.data && event.data.mode) return event.data.mode
    }
  }
  return void 0
}

function apply(ctx) {
  // 实时跟踪每个会话的最新沙箱策略（global：跨会话生效）
  const modes = new Map()
  ctx.on("session/event", (session, event) => {
    if (event.type === "sandbox/mode" && event.data && event.data.mode) {
      modes.set(session.id, event.data.mode)
    }
  }, { global: true })

  ctx.on(
    "tools/pre-execute",
    async (exec, next) => {
      // 非智能体发起的调用（无 agent 引用）不请求审批
      if (exec.agent === void 0) return next()
      const matched = findDeleteLines(exec)
      if (matched.length === 0) return next()
      // 完全权限：智能体可直接删除，无需询问
      if (sandboxMode(exec.agent.session, modes) === FULL_ACCESS_MODE) return next()
      return { kind: "ask", reason: buildReason(exec, matched) }
    },
    { prepend: true },
  )
}

export default { name: "delete-gate", apply }
