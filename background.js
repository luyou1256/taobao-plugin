// 淘宝小工具 · 后台脚本
// 只做一件事：替页面脚本跨域取文件（图片、视频），转成 base64 回传。
// 不使用 eval、不远程加载代码、不读写 Cookie。

const MAX_BASE64_BYTES = 256 * 1024 * 1024; // 单个文件上限 256MB

async function fetchBase64(url) {
  // 先不带 Cookie 取；失败（403/401/网络错误/空文件）再带 Cookie 重试一次
  const attempts = [
    { credentials: 'omit', cache: 'force-cache' },
    { credentials: 'include', cache: 'no-store' }
  ];
  let lastErr = null;
  for (const opt of attempts) {
    try {
      const resp = await fetch(url, opt);
      if (!resp.ok) { lastErr = new Error('HTTP ' + resp.status); continue; }
      const buf = await resp.arrayBuffer();
      if (!buf || buf.byteLength === 0) { lastErr = new Error('拿到的是空文件'); continue; }
      if (buf.byteLength > MAX_BASE64_BYTES) throw new Error('文件超过 256MB，没法塞进压缩包');
      const bytes = new Uint8Array(buf);
      let bin = '';
      const CHUNK = 0x8000;
      for (let i = 0; i < bytes.length; i += CHUNK) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
      }
      const b64 = btoa(bin);
      const mime = (resp.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim();
      return 'data:' + mime + ';base64,' + b64;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('下载失败');
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object' || msg.type !== 'fetchBase64') return;
  if (sender.id !== chrome.runtime.id) return;
  fetchBase64(msg.url)
    .then((dataUrl) => sendResponse({ ok: true, dataUrl }))
    .catch((err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) }));
  return true;
});
