#!/usr/bin/env python3
"""Switch weather provider to Open-Meteo (itboy mirror data went stale)."""
import pathlib, json
base = pathlib.Path(__file__).parent

p = base / 'server/dashboard.js'
raw = p.read_bytes().decode('utf-8')
crlf = '\r\n' in raw
text = raw.replace('\r\n', '\n')

pairs = [
    (
        "export function dashboardReadings({ db, sourcesPath, readPublicFeed }) {",
        """// Open-Meteo（2026-12-11 换源：中国天气网 itboy 镜像数据卡住数小时，温度停在中午）。
const WMO_TYPES = {0:'晴',1:'晴间多云',2:'多云',3:'阴',45:'雾',48:'雾凇',51:'毛毛雨',53:'毛毛雨',55:'毛毛雨',56:'冻雨',57:'冻雨',61:'小雨',63:'中雨',65:'大雨',66:'冻雨',67:'冻雨',71:'小雪',73:'中雪',75:'大雪',77:'雪粒',80:'阵雨',81:'阵雨',82:'暴雨',85:'阵雪',86:'阵雪',95:'雷阵雨',96:'雷阵雨伴冰雹',99:'雷阵雨伴冰雹'};
function openMeteoReading(content, source) {
  const cur = content?.current, daily = content?.daily;
  const value = Number(cur?.temperature_2m);
  if (!Number.isFinite(value) || value < -35 || value > 45) throw httpError(502, '读数数据无效');
  const r1 = n => Math.round(n * 10) / 10;
  const lows = daily?.temperature_2m_min || [], highs = daily?.temperature_2m_max || [];
  const codes = daily?.weather_code || [], times = daily?.time || [];
  let detail = WMO_TYPES[cur.weather_code] || '多云';
  if (Number.isFinite(lows[0]) && Number.isFinite(highs[0])) detail += ` ${r1(lows[0])}~${r1(highs[0])}℃`;
  if (Number.isFinite(cur.relative_humidity_2m)) detail += ` · 湿度${Math.round(cur.relative_humidity_2m)}%`;
  const weeks = ['星期日','星期一','星期二','星期三','星期四','星期五','星期六'];
  const forecast = times.slice(0, 7).map((t, i) => {
    const d = new Date(t + 'T12:00:00+08:00');
    return {
      date: `${d.getDate()}日`, week: weeks[d.getDay()],
      type: WMO_TYPES[codes[i]] || '多云',
      low: Number.isFinite(lows[i]) ? r1(lows[i]) : null,
      high: Number.isFinite(highs[i]) ? r1(highs[i]) : null,
    };
  });
  return {
    value: r1(value), detail: detail.slice(0, 60), forecast,
    unit: '°C', detailUnit: '',
    source: String(source.source || 'Open-Meteo').slice(0, 60),
    label: String(source.label || '').slice(0, 30),
    updatedAt: Date.now(),
  };
}

export function dashboardReadings({ db, sourcesPath, readPublicFeed }) {""",
    ),
    (
        "      if (source.provider !== 'itboy' && typeof source.fields?.value !== 'string') return;",
        "      if (source.provider !== 'itboy' && source.provider !== 'openmeteo' && typeof source.fields?.value !== 'string') return;",
    ),
    (
        """      if (source.provider === 'itboy') {
        write.run('reading:' + type, JSON.stringify(itboyReading(content, source)));
        return;
      }""",
        """      if (source.provider === 'itboy') {
        write.run('reading:' + type, JSON.stringify(itboyReading(content, source)));
        return;
      }
      if (source.provider === 'openmeteo') {
        write.run('reading:' + type, JSON.stringify(openMeteoReading(content, source)));
        return;
      }""",
    ),
]
for old, new in pairs:
    n = text.count(old)
    assert n == 1, f"expected 1, got {n} for {old[:70]!r}"
    text = text.replace(old, new)
if crlf:
    text = text.replace('\n', '\r\n')
p.write_bytes(text.encode('utf-8'))
print('edited server/dashboard.js (crlf=%s)' % crlf)

cfg = {
    "weather": {
        "label": "无锡 · 滨湖区", "provider": "openmeteo", "source": "Open-Meteo", "unit": "°C",
        "url": "https://api.open-meteo.com/v1/forecast?latitude=31.55&longitude=120.27&current=temperature_2m,relative_humidity_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=Asia%2FShanghai&forecast_days=7",
    },
    "weather2": {
        "label": "上饶 · 广信区", "provider": "openmeteo", "source": "Open-Meteo", "unit": "°C",
        "url": "https://api.open-meteo.com/v1/forecast?latitude=28.45&longitude=117.94&current=temperature_2m,relative_humidity_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=Asia%2FShanghai&forecast_days=7",
    },
}
(base / 'config/dashboard-sources.json').write_text(json.dumps(cfg, ensure_ascii=False), encoding='utf-8')
print('wrote config/dashboard-sources.json')
