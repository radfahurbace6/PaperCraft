import { spawn } from 'node:child_process';
import http from 'node:http';
import JSZip from 'jszip';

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

  const pptxZip = await JSZip.loadAsync(exported.body);
  const notesFiles = Object.keys(pptxZip.files).filter((name) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(name));
  if (!notesFiles.length) throw new Error('PPTX 演讲者备注检查失败。');
  const notesXml = await pptxZip.file(notesFiles[0]).async('string');
  if (!notesXml.includes('PaperCraft 演讲者备注')) throw new Error('PPTX 演讲者备注内容检查失败。');

  const imported = await request('POST', '/api/import?format=pptx', exported.body, { 'Content-Type': 'application/octet-stream', 'Content-Length': exported.body.length, 'X-File-Name': 'smoke.pptx' });
  const parsed = JSON.parse(imported.body.toString('utf8'));
  if (imported.status !== 200 || !parsed.title || !Array.isArray(parsed.sections)) throw new Error('PPTX 导入检查失败。');

  const docxPayload = JSON.stringify({
    title: 'DOCX 冒烟测试',
    outline: '一、问题：验证文档导出\n二、结论：验证配置选项',
    options: { includeReferences: false },
  });
  const docx = await request('POST', '/api/export/docx', docxPayload, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(docxPayload) });
  if (docx.status !== 200 || docx.body.subarray(0, 2).toString() !== 'PK') throw new Error('DOCX 导出检查失败。');
  const docxZip = await JSZip.loadAsync(docx.body);
  const documentXml = await docxZip.file('word/document.xml').async('string');
  if (!documentXml.includes('DOCX 冒烟测试') || documentXml.includes('参考文献')) throw new Error('DOCX 内容或参考文献选项检查失败。');

  const unsafeZip = new JSZip();
  for (let index = 0; index < 401; index += 1) unsafeZip.file(`entries/${index}.txt`, 'x');
  const unsafeBuffer = await unsafeZip.generateAsync({ type: 'nodebuffer' });
  const unsafeImport = await request('POST', '/api/import?format=pptx', unsafeBuffer, { 'Content-Type': 'application/octet-stream', 'Content-Length': unsafeBuffer.length, 'X-File-Name': 'unsafe.pptx' });
  if (unsafeImport.status !== 400 || !unsafeImport.body.toString().includes('压缩包条目不能超过')) throw new Error('PPTX 压缩包条目限制检查失败。');

  const aiPayload = JSON.stringify({ title: '不调用 API', outline: '一、测试：本地检查', output: '论文排版' });
  const aiWithoutKey = await request('POST', '/api/generate', aiPayload, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(aiPayload) });
  if (aiWithoutKey.status !== 503) throw new Error('未配置 API Key 时的保护检查失败。');

  const malformedPath = await request('GET', '/%E0%A4%A');
  if (malformedPath.status !== 400) throw new Error('异常 URL 编码检查失败。');

  const stillAlive = await request('GET', '/');
  if (stillAlive.status !== 200) throw new Error('异常输入后的服务存活检查失败。');

  const staticExport = await request('GET', '/exports/anything.pptx');
  if (staticExport.status !== 403) throw new Error('导出目录访问控制检查失败。');
  console.log(`冒烟测试通过：PPTX ${exported.body.length} bytes、DOCX ${docx.body.length} bytes、导入 ${parsed.sections.length} 个章节。`);
} finally {
  server.kill();
}
