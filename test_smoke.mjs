import { spawn } from 'node:child_process';
import fs from 'node:fs';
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
  const html = fs.readFileSync('index.html', 'utf8');
  const appSource = fs.readFileSync('app.js', 'utf8');
  const referencedIds = [...appSource.matchAll(/\$\('#([A-Za-z][\w-]*)'\)/g)].map((match) => match[1]);
  const dynamicIds = new Set([...appSource.matchAll(/id=["']([A-Za-z][\w-]*)["']/g)].map((match) => match[1]));
  const missingIds = [...new Set(referencedIds)].filter((id) => !dynamicIds.has(id) && !new RegExp(`id=["']${id}["']`).test(html));
  if (missingIds.length) throw new Error(`界面绑定缺少元素：${missingIds.join(', ')}`);
  const templatesResponse = await request('GET', '/templates.json');
  const templateList = JSON.parse(templatesResponse.body.toString('utf8')).templates;
  if (templatesResponse.status !== 200 || templateList.length !== 3) throw new Error('模板目录读取检查失败。');
  const settingsBefore = await request('GET', '/api/settings');
  const publicSettings = JSON.parse(settingsBefore.body.toString('utf8'));
  if (settingsBefore.status !== 200 || publicSettings.configured || 'apiKey' in publicSettings) throw new Error('API 设置读取或密钥保护检查失败。');

  const invalidSettingsPayload = JSON.stringify({ apiKey: 'short', baseUrl: 'http://api.example.com', model: 'deepseek-chat', maxTokens: 400 });
  const invalidSettings = await request('PUT', '/api/settings', invalidSettingsPayload, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(invalidSettingsPayload) });
  if (invalidSettings.status !== 400) throw new Error('API 设置校验检查失败。');

  const validSettingsPayload = JSON.stringify({ apiKey: 'sk-test-only-not-real', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', maxTokens: 450 });
  const validSettings = await request('PUT', '/api/settings', validSettingsPayload, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(validSettingsPayload) });
  const savedSettings = JSON.parse(validSettings.body.toString('utf8'));
  if (validSettings.status !== 200 || !savedSettings.configured || savedSettings.maskedKey.includes('test-only') || 'apiKey' in savedSettings) throw new Error('API Key 掩码或保存检查失败。');
  const clearedSettings = await request('DELETE', '/api/settings/key');
  if (clearedSettings.status !== 200 || JSON.parse(clearedSettings.body.toString('utf8')).configured) throw new Error('API Key 清除检查失败。');

  const payload = JSON.stringify({
    title: '冒烟测试',
    outline: '一、问题：验证导出\n二、结论：验证导入',
    options: {
      style: 'thesis-standard',
      layout: 'double',
      citation: 'apa7',
      includeCharts: true,
      includeImages: true,
      includeReferences: true,
      includeSpeakerNotes: true,
      references: [{ title: '可核验测试文献', authors: '测试作者', year: '2026', source: 'PaperCraft 测试集', kind: 'article', verified: true }],
    },
  });
  const exported = await request('POST', '/api/export/pptx', payload, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) });
  if (exported.status !== 200 || exported.body.subarray(0, 2).toString() !== 'PK') throw new Error(`PPTX 导出检查失败：HTTP ${exported.status} ${exported.body.toString('utf8').slice(0, 5000)}`);

  const pptxZip = await JSZip.loadAsync(exported.body);
  const notesFiles = Object.keys(pptxZip.files).filter((name) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(name));
  if (!notesFiles.length) throw new Error('PPTX 演讲者备注检查失败。');
  const notesXml = await pptxZip.file(notesFiles[0]).async('string');
  if (!notesXml.includes('PaperCraft 演讲者备注')) throw new Error('PPTX 演讲者备注内容检查失败。');
  const slideXml = (await Promise.all(Object.keys(pptxZip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).map((name) => pptxZip.file(name).async('string')))).join('\n');
  if (!slideXml.includes('可核验测试文献')) throw new Error('PPTX 参考文献导出检查失败。');
  if (!slideXml.includes('9A3412') && !slideXml.includes('9a3412')) throw new Error('PPTX 模板强调色检查失败。');
  if (!slideXml.includes('测试作者. (2026).')) throw new Error('PPTX APA 引用格式检查失败。');

  const imported = await request('POST', '/api/import?format=pptx', exported.body, { 'Content-Type': 'application/octet-stream', 'Content-Length': exported.body.length, 'X-File-Name': 'smoke.pptx' });
  const parsed = JSON.parse(imported.body.toString('utf8'));
  if (imported.status !== 200 || parsed.title !== '冒烟测试' || !Array.isArray(parsed.sections) || !parsed.importSummary) throw new Error(`PPTX 导入检查失败：${imported.body.toString('utf8').slice(0, 500)}`);

  const docxPayload = JSON.stringify({
    title: 'DOCX 冒烟测试',
    outline: '一、问题：验证文档导出\n二、结论：验证配置选项',
    options: { style: 'report-clean', layout: 'double', citation: 'chicago17', includeReferences: true, references: [{ title: '乙文献', authors: '赵作者', year: '2025', source: '乙来源', kind: 'book', verified: true }, { title: '甲文献', authors: '安作者', year: '2024', source: '甲来源', kind: 'article', verified: true }] },
  });
  const docx = await request('POST', '/api/export/docx', docxPayload, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(docxPayload) });
  if (docx.status !== 200 || docx.body.subarray(0, 2).toString() !== 'PK') throw new Error('DOCX 导出检查失败。');
  const docxZip = await JSZip.loadAsync(docx.body);
  const documentXml = await docxZip.file('word/document.xml').async('string');
  if (!documentXml.includes('DOCX 冒烟测试') || !documentXml.includes('安作者. 2024. “甲文献.” 甲来源.') || documentXml.indexOf('安作者') > documentXml.indexOf('赵作者')) throw new Error('DOCX Chicago 引用格式或排序检查失败。');
  if (!documentXml.includes('w:num="2"')) throw new Error('DOCX 双栏版式检查失败。');
  const stylesXml = await docxZip.file('word/styles.xml').async('string');
  if (!stylesXml.includes('等线') || !stylesXml.includes('微软雅黑')) throw new Error('DOCX 模板字体检查失败。');

  const importedDocx = await request('POST', '/api/import?format=docx', docx.body, { 'Content-Type': 'application/octet-stream', 'Content-Length': docx.body.length, 'X-File-Name': 'smoke.docx' });
  const parsedDocx = JSON.parse(importedDocx.body.toString('utf8'));
  if (importedDocx.status !== 200 || parsedDocx.title !== 'DOCX 冒烟测试' || parsedDocx.sections.length < 2 || !parsedDocx.importSummary) throw new Error(`DOCX 结构化导入检查失败：${importedDocx.body.toString('utf8').slice(0, 500)}`);

  const narrativePayload = JSON.stringify({ title: '叙事模板测试', outline: '一、起点：提出研究问题。\n二、证据：展示调查结果。', options: { style: 'journal-classic', layout: 'narrative', citation: 'gbt7714', templateOverrides: { accent: '1F6F5F', headingFont: '黑体', bodyFont: '宋体' }, includeReferences: true, includeSpeakerNotes: true, references: [{ title: '顺序编码测试', authors: '测试作者', year: '2026', source: '测试来源', kind: 'web', verified: true }] } });
  const narrative = await request('POST', '/api/export/pptx', narrativePayload, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(narrativePayload) });
  if (narrative.status !== 200 || narrative.body.subarray(0, 2).toString() !== 'PK') throw new Error('PPTX 演讲叙事模板导出失败。');
  const narrativeZip = await JSZip.loadAsync(narrative.body);
  const narrativeXml = (await Promise.all(Object.keys(narrativeZip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).map((name) => narrativeZip.file(name).async('string')))).join('\n');
  if (!narrativeXml.includes('1F6F5F') && !narrativeXml.includes('1f6f5f')) throw new Error('PPTX 自定义模板强调色检查失败。');
  if (!narrativeXml.includes('叙事节点') && !narrativeXml.includes('从研究问题出发')) throw new Error('PPTX 演讲叙事布局检查失败。');
  if (!narrativeXml.includes('[1] 测试作者. 顺序编码测试[EB/OL].')) throw new Error('PPTX GB/T 7714 引用格式检查失败。');

  const unsafeZip = new JSZip();
  for (let index = 0; index < 401; index += 1) unsafeZip.file(`entries/${index}.txt`, 'x');
  const unsafeBuffer = await unsafeZip.generateAsync({ type: 'nodebuffer' });
  const unsafeImport = await request('POST', '/api/import?format=pptx', unsafeBuffer, { 'Content-Type': 'application/octet-stream', 'Content-Length': unsafeBuffer.length, 'X-File-Name': 'unsafe.pptx' });
  if (unsafeImport.status !== 400 || !unsafeImport.body.toString().includes('压缩包条目不能超过')) throw new Error('PPTX 压缩包条目限制检查失败。');

  const aiPayload = JSON.stringify({ title: '不调用 API', outline: '一、测试：本地检查', output: '论文排版' });
  const aiWithoutKey = await request('POST', '/api/generate', aiPayload, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(aiPayload) });
  if (aiWithoutKey.status !== 503 || !aiWithoutKey.body.toString().includes('打开设置')) throw new Error('未配置 API Key 时的保护检查失败。');
  const sectionPayload = JSON.stringify({ title: '不调用 API', heading: '一、测试', text: '仅验证保护逻辑。', action: 'polish' });
  const sectionWithoutKey = await request('POST', '/api/section-action', sectionPayload, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(sectionPayload) });
  if (sectionWithoutKey.status !== 503 || !sectionWithoutKey.body.toString().includes('打开设置')) throw new Error('章节 AI 操作的无密钥保护检查失败。');

  const malformedPath = await request('GET', '/%E0%A4%A');
  if (malformedPath.status !== 400) throw new Error('异常 URL 编码检查失败。');

  const stillAlive = await request('GET', '/');
  if (stillAlive.status !== 200) throw new Error('异常输入后的服务存活检查失败。');

  const staticExport = await request('GET', '/exports/anything.pptx');
  if (staticExport.status !== 403) throw new Error('导出目录访问控制检查失败。');
  const gitConfig = await request('GET', '/.git/config');
  if (gitConfig.status !== 403 || gitConfig.body.toString('utf8').includes('[remote')) throw new Error('Git 元数据访问控制检查失败。');
  const serverSource = await request('GET', '/server.js');
  if (serverSource.status !== 403 || serverSource.body.toString('utf8').includes('runtimeApiKey')) throw new Error('服务端源码访问控制检查失败。');
  console.log(`冒烟测试通过：PPTX ${exported.body.length} bytes、DOCX ${docx.body.length} bytes、导入 ${parsed.sections.length} 个章节。`);
} finally {
  server.kill();
}
