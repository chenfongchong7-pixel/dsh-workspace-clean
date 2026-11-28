// delete-gate 集成测试（模拟 dsh-tools 运行时契约 + serviceAsk 结果映射 + 完全权限直通）
// 契约依据（dsh-tools lib/index.js）：
//   pre-execute = waterfall("tools/pre-execute", exec, () => ({kind:"allow"}))
//   结果 {kind:"ask"} → serviceAsk 调 ctx.get("approval").request({agent, toolName, callId?, reason?})
//   映射：allowed-once→allow / rejected→deny / cancelled→deny+approvalCancelled
//        unavailable→deny / 无审批服务→deny / 无 agent→deny
//   sandbox/mode 事件（data.mode）决定完全权限直通（danger-full-access → 插件不 ask）
// 运行：node test\integration.test.mjs
import assert from "node:assert/strict"

const plugin = (await import(new URL("../lib/index.js", import.meta.url))).default

let passed = 0
let failed = 0
const pending = []
function check(name, fn) {
  pending.push((async () => {
    try {
      await fn()
      passed++
      console.log("PASS ", name)
    } catch (err) {
      failed++
      console.log("FAIL ", name, "→", err.message)
    }
  })())
}

// —— 模拟运行时 ——
function makeRuntime() {
  const state = {
    approval: {
      requested: null,
      async request(req) {
        this.requested = req
        return this.outcome ?? "allowed-once"
      },
      outcome: "allowed-once",
    },
  }
  let handler
  let sessionHandler
  const ctx = {
    on(name, fn) {
      if (name === "tools/pre-execute") handler = fn
      else if (name === "session/event") sessionHandler = fn
    },
    get(service) {
      return service === "approval" ? state.approval : undefined
    },
  }
  plugin.apply(ctx)

  async function preExecute(exec) {
    // waterfall 语义：handler 返回的决策；默认允许
    return await handler(exec, async () => ({ kind: "allow" }))
  }

  async function serviceAsk(exec, decision) {
    if (decision.kind !== "ask") return decision
    const agent = exec.agent
    if (agent === void 0) return { kind: "deny", reason: "no agent" }
    const svc = ctx.get("approval")
    if (!svc) return { kind: "deny", reason: "no approval channel" }
    const outcome = await svc.request({
      agent,
      toolName: exec.name,
      reason: decision.reason,
    })
    switch (outcome) {
      case "allowed-once":
        return { kind: "allow" }
      case "rejected":
        return { kind: "deny", reason: `the user rejected tool "${exec.name}"` }
      case "cancelled":
        return { kind: "deny", approvalCancelled: true }
      case "unavailable":
        return { kind: "deny", reason: "no approval channel" }
      default:
        return { kind: "deny", reason: "no approval channel" }
    }
  }

  async function setSandboxMode(mode) {
    const session = { id: "s-mode", snapshotEvents: () => [] }
    await sessionHandler(session, { type: "sandbox/mode", data: { mode } })
    return session
  }

  return { handler, sessionHandler, state, preExecute, serviceAsk, setSandboxMode }
}

const exec = { name: "pwsh", arguments: { command: "Remove-Item x.txt" }, agent: { session: { id: "s0", snapshotEvents: () => [] } } }

// —— 决策 ——
check("1 删除命令 → 决策 kind=ask", async () => {
  const r = makeRuntime()
  const d = await r.preExecute(exec)
  assert.equal(d.kind, "ask")
  assert.ok(d.reason.includes("Remove-Item x.txt"))
})
check("2 非删除命令 → 默认 allow（不请求审批）", async () => {
  const r = makeRuntime()
  const d = await r.preExecute({ ...exec, arguments: { command: "Get-ChildItem" } })
  assert.deepEqual(d, { kind: "allow" })
  assert.equal(r.state.approval.requested, null)
})

// —— v4：完全权限直通 ——
check("3 danger-full-access + 删除 → 直通 allow（无审批请求）", async () => {
  const r = makeRuntime()
  const session = await r.setSandboxMode("danger-full-access")
  const d = await r.preExecute({ ...exec, agent: { session } })
  assert.deepEqual(d, { kind: "allow" })
  assert.equal(r.state.approval.requested, null)
})
check("4 workspace-write + 删除 → ask", async () => {
  const r = makeRuntime()
  const session = await r.setSandboxMode("workspace-write")
  const d = await r.preExecute({ ...exec, agent: { session } })
  assert.equal(d.kind, "ask")
})
check("5 快照回读 danger-full-access → 直通", async () => {
  const r = makeRuntime()
  const session = {
    id: "s-snap",
    snapshotEvents: () => [{ type: "sandbox/mode", data: { mode: "danger-full-access" } }],
  }
  const d = await r.preExecute({ ...exec, agent: { session } })
  assert.deepEqual(d, { kind: "allow" })
})

// —— serviceAsk 映射 ——
check("6 allowed-once → 放行", async () => {
  const r = makeRuntime()
  r.state.approval.outcome = "allowed-once"
  const d = await r.preExecute(exec)
  const f = await r.serviceAsk(exec, d)
  assert.deepEqual(f, { kind: "allow" })
})
check("7 rejected → deny（错误文案）", async () => {
  const r = makeRuntime()
  r.state.approval.outcome = "rejected"
  const d = await r.preExecute(exec)
  const f = await r.serviceAsk(exec, d)
  assert.equal(f.kind, "deny")
  assert.equal(f.reason, 'the user rejected tool "pwsh"')
})
check("8 cancelled → deny + approvalCancelled", async () => {
  const r = makeRuntime()
  r.state.approval.outcome = "cancelled"
  const d = await r.preExecute(exec)
  const f = await r.serviceAsk(exec, d)
  assert.equal(f.kind, "deny")
  assert.equal(f.approvalCancelled, true)
})
check("9 unavailable → deny", async () => {
  const r = makeRuntime()
  r.state.approval.outcome = "unavailable"
  const d = await r.preExecute(exec)
  const f = await r.serviceAsk(exec, d)
  assert.equal(f.kind, "deny")
})
check("10 无审批服务 → deny", async () => {
  const r = makeRuntime()
  r.state.approval = undefined
  const d = await r.preExecute(exec)
  const f = await r.serviceAsk(exec, d)
  assert.equal(f.kind, "deny")
})
check("11 无 agent → deny（runtime 层）", async () => {
  const r = makeRuntime()
  const d = await r.preExecute({ ...exec, agent: void 0 })
  // 插件本身对无 agent 直接放行
  assert.deepEqual(d, { kind: "allow" })
  const d2 = { kind: "ask", reason: "x" }
  const f = await r.serviceAsk({ ...exec, agent: void 0 }, d2)
  assert.equal(f.kind, "deny")
})

// —— 审批请求参数 ——
check("12 approval.request 收到 {agent, toolName, reason}", async () => {
  const r = makeRuntime()
  const d = await r.preExecute(exec)
  await r.serviceAsk(exec, d)
  assert.ok(r.state.approval.requested)
  assert.equal(r.state.approval.requested.agent, exec.agent)
  assert.equal(r.state.approval.requested.toolName, "pwsh")
  assert.equal(r.state.approval.requested.reason, d.reason)
})

// —— 卡片文案 ——
check("13 reason 无按钮语义赘述", async () => {
  const r = makeRuntime()
  const d = await r.preExecute(exec)
  assert.ok(d.reason.includes("智能体请求执行以下删除类命令（工具 pwsh）"))
  assert.ok(!d.reason.includes("仅当你点击"))
})

await Promise.all(pending)

console.log(`\n${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
