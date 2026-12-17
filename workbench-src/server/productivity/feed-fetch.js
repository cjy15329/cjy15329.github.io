import { lookup } from 'node:dns/promises';
import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { gunzipSync } from 'node:zlib';

const privateIpv4 = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) privateIpv4.addSubnet(address, bits);
const publicIpv6 = new BlockList();
publicIpv6.addSubnet('2000::', 3, 'ipv6');
const reservedIpv6 = new BlockList();
for (const [address, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16]]) {
  reservedIpv6.addSubnet(address, bits, 'ipv6');
}

function publiclyRoutable(address) {
  if (isIP(address) === 4) return !privateIpv4.check(address);
  return isIP(address) === 6 && publicIpv6.check(address, 'ipv6') && !reservedIpv6.check(address, 'ipv6');
}

export function webUrl(value, base) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) return null;
  try {
    const url = new URL(value, base);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function validPublicFeedUrl(value) {
  const normalized = webUrl(value);
  if (!normalized) return false;
  const { hostname, port } = new URL(normalized);
  const host = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  return (!port || port === '80' || port === '443') && (isIP(host)
    ? publiclyRoutable(host) : host.includes('.') && !/\.(localhost|local|internal|home|lan)$/i.test(host));
}

function decode(bytes, contentType = '') {
  const declared = contentType.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1]
    ?? bytes.toString('latin1', 0, 160).match(/encoding\s*=\s*["']([\w-]+)/i)?.[1];
  const charset = declared?.toLowerCase();
  const encoding = /^(gbk|gb2312|gb18030)$/.test(charset) ? 'gb18030' : charset;
  try { return new TextDecoder(encoding).decode(bytes); }
  catch { return bytes.toString('utf8'); }
}

export async function readPublicFeed(urlValue, {
  accept = 'application/json', maxBytes = 2 * 1024 * 1024, timeoutMs = 12_000,
} = {}) {
  if (!validPublicFeedUrl(urlValue)) throw new Error('请输入公开 HTTP(S) 接口地址');
  const url = new URL(urlValue);
  const signal = AbortSignal.timeout(timeoutMs);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const family = isIP(host);
  let abortLookup;
  let addresses;
  try {
    addresses = family ? [{ address: host, family }] : await Promise.race([
      lookup(host, { all: true }),
      new Promise((_, reject) => {
        abortLookup = () => reject(new Error('资讯源解析超时'));
        signal.addEventListener('abort', abortLookup, { once: true });
      }),
    ]);
  } finally {
    if (abortLookup) signal.removeEventListener('abort', abortLookup);
  }
  if (!addresses.length || addresses.some(({ address }) => !publiclyRoutable(address))) {
    throw new Error('资讯源只能访问公网地址');
  }

  // 固定已经检查的 DNS 结果，阻止重定向和解析变化改变请求目的地。
  return new Promise((resolve, reject) => {
    const selected = addresses.find(address => address.family === 4) ?? addresses[0];
    const request = (url.protocol === 'https:' ? https : http)(url, {
      signal,
      agent: false,
      lookup: (_hostname, options, callback) => {
        if (options.all) callback(null, [selected]);
        else callback(null, selected.address, selected.family);
      },
      headers: { Accept: accept, 'Accept-Encoding': 'gzip', 'User-Agent': 'PersonalWorkbench/2.0' },
    }, response => {
      if (response.statusCode < 200 || response.statusCode >= 300) {
        reject(new Error(`资讯源返回 HTTP ${response.statusCode}，请确认填写最终地址`));
        response.destroy();
        return;
      }
      let size = 0;
      const chunks = [];
      response.on('data', chunk => {
        size += chunk.length;
        if (size > maxBytes) {
          reject(new Error('资讯源响应超过大小上限'));
          response.destroy();
        } else chunks.push(chunk);
      });
      response.on('end', () => {
        try {
          let bytes = Buffer.concat(chunks);
          if (/gzip/i.test(response.headers['content-encoding'] ?? '')) bytes = gunzipSync(bytes);
          resolve(decode(bytes, response.headers['content-type']));
        } catch (error) { reject(error); }
      });
      response.on('error', reject);
    });
    request.on('error', reject);
    request.end();
  });
}
