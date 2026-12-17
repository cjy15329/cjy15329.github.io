#!/usr/bin/env python3
"""Server-enforced per-device retention (Edge computer: rolling 2 days)."""
import pathlib
base = pathlib.Path(__file__).parent

def edit(rel, pairs):
    p = base / rel
    text = p.read_text(encoding='utf-8')
    for old, new in pairs:
        n = text.count(old)
        assert n == 1, f"{rel}: expected 1, got {n} for {old[:80]!r}"
        text = text.replace(old, new)
    p.write_text(text, encoding='utf-8')
    print("edited", rel)

edit('server/chatroom/public/panels.js', [
    (
        "</p><label class=\"settingsRow\">本机记录显示<select id=\"retentionDays\">'",
        "</p><label class=\"settingsRow\">本机记录显示<select id=\"retentionDays\" '+(deviceRetention>0?'disabled':'')+'>'",
    ),
    (
        "<p class=\"help\">只影响这台设备：超过天数的记录在本机隐藏不显示，服务器和其他设备照常保留。点消息里的「删除消息」则是从服务器永久删除，所有设备同步消失。</p>",
        "<p class=\"help\">'+(deviceRetention>0?'这台设备由服务器强制只保留最近 '+deviceRetention+' 天记录，下面的本机设置不生效；其他设备不受影响。':'只影响这台设备：超过天数的记录在本机隐藏不显示，服务器和其他设备照常保留。')+'点消息里的「删除消息」则是从服务器永久删除，所有设备同步消失。</p>",
    ),
])

edit('server/chatroom/public/index.html', [
    ('app.js?v=20261211-retention', 'app.js?v=20261211-device'),
    ('panels.js?v=20261211-retention', 'panels.js?v=20261211-device'),
])

edit('web/public/sw.js', [
    ("const roomCacheName = 'workbench-room-v3';", "const roomCacheName = 'workbench-room-v4';"),
])

print("all edits ok")
