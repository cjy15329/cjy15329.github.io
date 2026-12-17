#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
docker compose version
docker info --format '{{.ServerVersion}}' >/dev/null

project="workbench-smoke-$(date +%s)-$$"
export PUBLISH_ADDRESS=127.0.0.1 PUBLISHED_PORT=0
export ADMIN_USERNAME=compose-smoke ADMIN_PASSWORD="local-smoke-$$-$RANDOM"
export SEED_DEMO=0 COOKIE_SECURE=0 TRUST_PROXY_HOPS=0 NEWS_ENABLED=0
export AGENT_API_BASE= AGENT_API_KEY= AGENT_MODEL= NEWS_SOURCES_PATH= DASHBOARD_SOURCES_PATH=
compose=(docker compose --project-name "$project")
finished=0
cleanup() {
  local status=$?
  if (( finished == 0 )); then "${compose[@]}" logs --tail=100 workbench || true; fi
  "${compose[@]}" down --volumes --remove-orphans || true
  exit "$status"
}
trap cleanup EXIT
"${compose[@]}" build
"${compose[@]}" up -d --wait --wait-timeout 120
"${compose[@]}" exec -T workbench node --input-type=module - <<'NODE'
import assert from 'node:assert/strict';
const origin = 'http://127.0.0.1:3000';
let cookie;
async function request(path, method = 'GET', body, status = 200) {
  const response = await fetch(origin + path, {
    method, headers: { 'Content-Type':'application/json', ...(cookie ? { Cookie:cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(12000),
  });
  assert.equal(response.status, status, method + ' ' + path);
  return response;
}
assert.equal((await (await request('/api/health')).json()).ok,true);
assert.match(await (await request('/')).text(),/个人工作台/);
assert.equal((await (await request('/manifest.webmanifest')).json()).display,'standalone');
const login = await request('/api/auth/login','POST',{
  username:process.env.ADMIN_USERNAME, password:process.env.ADMIN_PASSWORD,
});
cookie = login.headers.get('set-cookie')?.split(';')[0];
assert.ok(cookie);
const created = await (await request('/api/projects','POST',{
  name:'容器冒烟试验', type:'干热工作', samples:[{ model:'示例机型',sn:'CONTAINER-01' }],
},201)).json();
await request('/api/projects/'+created.id+'/start','POST',{});
await request('/api/projects/'+created.id+'/timeline','POST',{type:'inspection',content:'容器环境巡检测试'},201);
const body = Buffer.from(await (await request('/api/projects/'+created.id+'/export/xlsx')).arrayBuffer());
assert.equal(body.subarray(0,2).toString(),'PK');
const backup = Buffer.from(await (await request('/api/settings/backup')).arrayBuffer());
assert.equal(backup.subarray(0,2).toString(),'PK');
assert.match((await (await request('/api/push/key')).json()).publicKey,/^[A-Za-z0-9_-]+$/);
console.log('✓ 容器健康、PWA、登录、试验链路、Excel、备份与 VAPID API');
NODE
finished=1
