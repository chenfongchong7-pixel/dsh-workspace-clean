// delete-gate 单元测试（官方 {kind:"ask"} 审批路线 + 完全权限直通）
// 运行：node test\unit.test.mjs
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

assert.equal(plugin.name, "delete-gate")
assert.equal(typeof plugin.apply, "function")
assert.equal(plugin.inject, undefined) // v4：无注入依赖

let preHandler
let sessionHandler
const ctx = {
  on(name, fn, opts) {
    if (name === "tools/pre-execute") {
      preHandler = fn
      assert.equal(opts.prepend, true)
    } else if (name === "session/event") {
      sessionHandler = fn
      assert.equal(opts.global, true)
    } else {
      throw new Error("unexpected event: " + name)
    }
  },
}
plugin.apply(ctx)
assert.ok(preHandler, "pre-execute handler 已注册")
assert.ok(sessionHandler, "session/event handler 已注册")

const next = async () => ({ kind: "allow" })

// 默认会话：无沙箱事件（mode undefined → fail closed → ask）
const plainSession = () => ({ id: "s-plain", snapshotEvents: () => [] })
// 指定快照的会话
const sessionOf = (events) => ({ id: "s-" + Math.random(), snapshotEvents: () => events })

function execOf(name, command, agent = {}) {
  return { name, arguments: { command }, agent }
}
function execCode(name, code, agent = {}) {
  return { name, arguments: { code }, agent }
}
const agentWith = (session) => ({ session })

// —— 命中删除模式 → {kind:"ask"} 且 reason 含命中命令行 ——
check("1 pwsh Remove-Item → ask", async () => {
  const d = await preHandler(execOf("pwsh", "Remove-Item foo.txt -Force", agentWith(plainSession())), next)
  assert.equal(d.kind, "ask")
  assert.ok(d.reason.includes("Remove-Item foo.txt -Force"))
})
check("2 pwsh DeleteFile → ask", async () => {
  const d = await preHandler(execOf("pwsh", "DeleteFile($p,'OnlyErrorDialogs','SendToRecycleBin')", agentWith(plainSession())), next)
  assert.equal(d.kind, "ask")
})
check("3 pwsh DeleteDirectory → ask", async () => {
  const d = await preHandler(execOf("pwsh", "DeleteDirectory($d,'OnlyErrorDialogs','SendToRecycleBin')", agentWith(plainSession())), next)
  assert.equal(d.kind, "ask")
})
check("4 bash rm -rf → ask", async () => {
  const d = await preHandler(execOf("bash", "rm -rf /tmp/x", agentWith(plainSession())), next)
  assert.equal(d.kind, "ask")
})
check("5 bash git clean → ask", async () => {
  const d = await preHandler(execOf("bash", "git clean -fd", agentWith(plainSession())), next)
  assert.equal(d.kind, "ask")
})
check("6 pwsh Clear-RecycleBin → ask", async () => {
  const d = await preHandler(execOf("pwsh", "Clear-RecycleBin -Force", agentWith(plainSession())), next)
  assert.equal(d.kind, "ask")
})
check("7 pwsh [System.IO.File]::Delete → ask", async () => {
  const d = await preHandler(execOf("pwsh", "[System.IO.File]::Delete('x.txt')", agentWith(plainSession())), next)
  assert.equal(d.kind, "ask")
})
check("8 pwsh fs.rmSync → ask", async () => {
  const d = await preHandler(execOf("pwsh", "node -e \"fs.rmSync('x',{force:true})\"", agentWith(plainSession())), next)
  assert.equal(d.kind, "ask")
})
check("9 pwsh SendToRecycleBin → ask", async () => {
  const d = await preHandler(execOf("pwsh", "[FileSystem]::DeleteFile('x','OnlyErrorDialogs','SendToRecycleBin')", agentWith(plainSession())), next)
  assert.equal(d.kind, "ask")
})
check("10 分号行内 Remove-Item → ask", async () => {
  const d = await preHandler(execOf("pwsh", "Set-Location ..; Remove-Item -Recurse tmp", agentWith(plainSession())), next)
  assert.equal(d.kind, "ask")
})
check("11 pwsh DeleteFileA（Win32 API）→ ask", async () => {
  const d = await preHandler(execOf("pwsh", "DeleteFileA('x')", agentWith(plainSession())), next)
  assert.equal(d.kind, "ask")
})
check("12 run_code code: os.remove → ask", async () => {
  const d = await preHandler(execCode("run_code", "import os; os.remove('x')", agentWith(plainSession())), next)
  assert.equal(d.kind, "ask")
})

// —— 不应请求审批 → 走 next() ——
check("13 非删除命令 → 放行", async () => {
  const d = await preHandler(execOf("pwsh", "Get-ChildItem -Force", agentWith(plainSession())), next)
  assert.deepEqual(d, { kind: "allow" })
})
check("14 Remove-ItemProperty → 放行", async () => {
  const d = await preHandler(execOf("pwsh", "Remove-ItemProperty -Path HKCU:\\x -Name y", agentWith(plainSession())), next)
  assert.deepEqual(d, { kind: "allow" })
})
check("15 NotDeleteFile → 放行", async () => {
  const d = await preHandler(execOf("pwsh", "NotDeleteFile('x')", agentWith(plainSession())), next)
  assert.deepEqual(d, { kind: "allow" })
})
check("16 format → 放行", async () => {
  const d = await preHandler(execOf("pwsh", "format C:", agentWith(plainSession())), next)
  assert.deepEqual(d, { kind: "allow" })
})
check("17 非执行类工具 → 放行", async () => {
  const d = await preHandler({ name: "read", arguments: { command: "rm -rf /" }, agent: agentWith(plainSession()) }, next)
  assert.deepEqual(d, { kind: "allow" })
})
check("18 agent 缺失 → 放行", async () => {
  const d = await preHandler({ name: "pwsh", arguments: { command: "Remove-Item x" } }, next)
  assert.deepEqual(d, { kind: "allow" })
})

// —— reason 文本 ——
check("19 reason 含引导语且不含按钮语义", async () => {
  const d = await preHandler(execOf("pwsh", "Remove-Item x", agentWith(plainSession())), next)
  assert.ok(d.reason.includes("智能体请求执行以下删除类命令（工具 pwsh）"))
  assert.ok(!d.reason.includes("允许一次"))
  assert.ok(!d.reason.includes("拒绝"))
})
check("20 超 8 行截断 + 尾部计数", async () => {
  const lines = Array.from({ length: 12 }, (_, i) => `Remove-Item f${i}.txt`).join("\n")
  const d = await preHandler(execOf("pwsh", lines, agentWith(plainSession())), next)
  assert.ok(d.reason.includes("还有 4 处删除类命令"))
  assert.equal((d.reason.match(/•/g) || []).length, 8)
})

// —— 沙箱策略 ——
check("21 live map: danger-full-access + 删除 → 直通", async () => {
  const session = { id: "s-full", snapshotEvents: () => [] }
  await sessionHandler(session, { type: "sandbox/mode", data: { mode: "danger-full-access" } })
  const d = await preHandler(execOf("pwsh", "Remove-Item x", agentWith(session)), next)
  assert.deepEqual(d, { kind: "allow" })
})
check("22 live map: workspace-write + 删除 → ask", async () => {
  const session = { id: "s-ww", snapshotEvents: () => [] }
  await sessionHandler(session, { type: "sandbox/mode", data: { mode: "workspace-write" } })
  const d = await preHandler(execOf("pwsh", "Remove-Item x", agentWith(session)), next)
  assert.equal(d.kind, "ask")
})
check("23 live map: read-only + 删除 → ask", async () => {
  const session = { id: "s-ro", snapshotEvents: () => [] }
  await sessionHandler(session, { type: "sandbox/mode", data: { mode: "read-only" } })
  const d = await preHandler(execOf("pwsh", "Remove-Item x", agentWith(session)), next)
  assert.equal(d.kind, "ask")
})
check("24 快照回读: danger-full-access → 直通", async () => {
  const session = sessionOf([
    { type: "sandbox/mode", data: { mode: "workspace-write" } },
    { type: "sandbox/mode", data: { mode: "danger-full-access" } },
  ])
  const d = await preHandler(execOf("pwsh", "Remove-Item x", agentWith(session)), next)
  assert.deepEqual(d, { kind: "allow" })
})
check("25 live map 优先于快照（快照 full，live workspace-write → ask）", async () => {
  const session = sessionOf([{ type: "sandbox/mode", data: { mode: "danger-full-access" } }])
  await sessionHandler(session, { type: "sandbox/mode", data: { mode: "workspace-write" } })
  const d = await preHandler(execOf("pwsh", "Remove-Item x", agentWith(session)), next)
  assert.equal(d.kind, "ask")
})
check("26 会话无快照方法且无 live 记录 → fail closed ask", async () => {
  const d = await preHandler(execOf("pwsh", "Remove-Item x", agentWith({ id: "s-bare" })), next)
  assert.equal(d.kind, "ask")
})
check("27 完全权限 + 非删除命令 → 放行", async () => {
  const session = { id: "s-full2", snapshotEvents: () => [] }
  await sessionHandler(session, { type: "sandbox/mode", data: { mode: "danger-full-access" } })
  const d = await preHandler(execOf("pwsh", "Get-ChildItem", agentWith(session)), next)
  assert.deepEqual(d, { kind: "allow" })
})

await Promise.all(pending)

console.log(`\n${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
