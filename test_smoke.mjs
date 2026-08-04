import { spawn } from 'node:child_process';
import http from 'node:http';

const port = 4173;
const server = spawn(process.execPath, ['server.js'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, DEEPSEEK_API_KEY: '' },
});

function request(method, pathname, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: pathname, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks), headers: res.headers }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function waitUntilReady() {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      const result = await request('GET', '/');
      if (result.status === 200) return;
    } catch { /* server still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('本地服务未在 5 秒内启动。');
}

try {
  await waitUntilReady();
  const payload = JSON.stringify({
    title: '冒烟测试',
    outline: '一、问题：验证导出\n二、结论：验证导入',
    options: { includeCharts: true, includeImages: true, includeReferences: true, includeSpeakerNotes: true },
  });
  const exported = await request('POST', '/api/export/pptx', payload, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) });
  if (exported.status !== 200 || exported.body.subarray(0, 2).toString() !== 'PK') throw new Error('PPTX 导出检查失败。');

  const imported = await request('POST', '/api/import?format=pptx', exported.body, { 'Content-Type': 'application/octet-stream', 'Content-Length': exported.body.length, 'X-File-Name': 'smoke.pptx' });
  const parsed = JSON.parse(imported.body.toString('utf8'));
  if (imported.status !== 200 || !parsed.title || !Array.isArray(parsed.sections)) throw new Error('PPTX 导入检查失败。');

  const staticExport = await request('GET', '/exports/anything.pptx');
  if (staticExport.status !== 403) throw new Error('导出目录访问控制检查失败。');
  console.log(`冒烟测试通过：导出 ${exported.body.length} bytes，导入 ${parsed.sections.length} 个章节。`);
} finally {
  server.kill();
}
