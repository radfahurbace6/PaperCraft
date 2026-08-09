const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const mammoth = require('mammoth');
const JSZip = require('jszip');

const PORT = 4173;
const MAX_REAL_REQUESTS = 1;
const AI_TIMEOUT_MS = 30000;
const MAX_ZIP_ENTRIES = 400;
const MAX_ZIP_UNCOMPRESSED_BYTES = 40 * 1024 * 1024;
const MAX_PPTX_SLIDES = 100;
const types = { '.css': 'text/css', '.js': 'text/javascript', '.html': 'text/html' };
let requestCount = 0;

function runtimePython() {
  const configured = process.env.PAPERCRAFT_PYTHON || process.env.PYTHON;
  if (configured && fs.existsSync(configured)) return configured;
  const bundled = path.join(process.env.USERPROFILE || '', '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'python', 'python.exe');
  if (fs.existsSync(bundled)) return bundled;
  return configured || 'python';
}

function sectionsFromPayload(payload) {
  return String(payload.outline || '').split(/\r?\n/).filter(Boolean).map((line, index) => {
    const [heading, ...rest] = line.split('：');
    return [heading || `第 ${index + 1} 节`, rest.join('：') || line];
  });
}

function exportDocx(payload) {
  return new Promise((resolve, reject) => {
    const exportsDir = path.join(__dirname, 'exports');
    fs.mkdirSync(exportsDir, { recursive: true });
    const filename = `papercraft-${Date.now()}.docx`;
    const output = path.join(exportsDir, filename);
    const child = spawn(runtimePython(), [path.join(__dirname, 'export_docx.py')]);
    let stderr = '';
    child.stderr.on('data', (data) => { stderr += data; });
    child.on('error', () => reject(new Error('未找到 Python。请安装 Python 3.10+，并执行 python -m pip install -r requirements.txt。')));
    child.on('close', (code) => code === 0 ? resolve({ filename, output }) : reject(new Error(stderr || 'DOCX 导出失败。')));
    child.stdin.end(JSON.stringify({ title: payload.title, sections: sectionsFromPayload(payload), options: payload.options || {}, output }));
  });
}

function exportPptx(payload) {
  return new Promise((resolve, reject) => {
    const exportsDir = path.join(__dirname, 'exports');
    fs.mkdirSync(exportsDir, { recursive: true });
    const filename = `papercraft-${Date.now()}.pptx`;
    const output = path.join(exportsDir, filename);
    const child = spawn(runtimePython(), [path.join(__dirname, 'export_pptx.py')]);
    let stderr = '';
    child.stderr.on('data', (data) => { stderr += data; });
    child.on('error', () => reject(new Error('未找到 Python。请安装 Python 3.10+，并执行 python -m pip install -r requirements.txt。')));
    child.on('close', (code) => code === 0 ? resolve({ filename, output }) : reject(new Error(stderr || 'PPTX 导出失败。请安装 requirements.txt 中的依赖。')));
    child.stdin.end(JSON.stringify({ title: payload.title, sections: sectionsFromPayload(payload), options: payload.options || {}, output }));
  });
}

function sendJson(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

function sendDownload(response, result, contentType) {
  response.writeHead(200, { 'Content-Type': contentType, 'Content-Disposition': `attachment; filename="${result.filename}"` });
  const stream = fs.createReadStream(result.output);
  const cleanup = () => fs.unlink(result.output, () => {});
  stream.on('error', () => { if (!response.headersSent) sendJson(response, 500, { error: '下载文件读取失败。' }); cleanup(); });
  response.on('finish', cleanup);
  response.on('close', cleanup);
  stream.pipe(response);
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    request.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 12000) {
        fail(new Error('请求内容过大，请缩短草稿后重试。'));
        request.destroy();
      }
    });
    request.on('end', () => {
      if (settled) return;
      try { settled = true; resolve(JSON.parse(raw || '{}')); } catch { fail(new Error('请求格式无效。')); }
    });
    request.on('error', fail);
  });
}

function readBinary(request, limit = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        request.destroy();
        reject(new Error('导入文件不能超过 12 MB。'));
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function normalizeText(value) {
  return String(value || '').replace(/\r/g, '').replace(/[\t ]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

function validateZipArchive(zip) {
  const entries = Object.values(zip.files);
  if (entries.length > MAX_ZIP_ENTRIES) throw new Error(`压缩包条目不能超过 ${MAX_ZIP_ENTRIES} 个。`);
  const total = entries.reduce((sum, entry) => {
    const size = Number(entry?._data?.uncompressedSize || 0);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('压缩包包含无效条目。');
    return sum + size;
  }, 0);
  if (total > MAX_ZIP_UNCOMPRESSED_BYTES) throw new Error('压缩包解压后不能超过 40 MB。');
}

function safeHeaderFilename(value, fallback) {
  try { return decodeURIComponent(String(value || fallback)); } catch { return fallback; }
}

function sectionPayload(rawText, fallbackTitle) {
  const lines = normalizeText(rawText).split('\n').map((line) => line.trim()).filter(Boolean);
  const title = (lines.shift() || fallbackTitle || '未命名草稿').replace(/^#+\s*/, '').slice(0, 80);
  const headingPattern = /^(?:第[一二三四五六七八九十百0-9]+[章节部分]|[一二三四五六七八九十]+[、.]|\d+(?:\.\d+)*[、.)]?)/;
  const sections = [];
  let current = null;
  for (const line of lines) {
    if (headingPattern.test(line) || (!current && line.length <= 32)) {
      current = { heading: line.slice(0, 80), text: '' };
      sections.push(current);
    } else if (current) {
      current.text = `${current.text}${current.text ? ' ' : ''}${line}`;
    } else {
      current = { heading: `第 ${sections.length + 1} 节`, text: line };
      sections.push(current);
    }
  }
  const usable = sections.filter((section) => section.heading || section.text).slice(0, 24);
  return {
    title,
    sections: (usable.length ? usable : [{ heading: '正文', text: '未识别到章节，请在编辑区补充内容。' }]).map((section, index) => ({
      heading: section.heading || `第 ${index + 1} 节`,
      text: section.text || '待补充内容。',
    })),
  };
}

async function parseImportedFile(format, buffer, filename) {
  if (format === 'docx') {
    const result = await mammoth.extractRawText({ buffer });
    return sectionPayload(result.value, path.basename(filename || '导入文档.docx', '.docx'));
  }
  if (format === 'pptx') {
    const zip = await JSZip.loadAsync(buffer);
    validateZipArchive(zip);
    const slides = Object.keys(zip.files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
      .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
    if (slides.length > MAX_PPTX_SLIDES) throw new Error(`演示文稿不能超过 ${MAX_PPTX_SLIDES} 页。`);
    const slideTexts = [];
    for (const slideName of slides) {
      const xml = await zip.file(slideName).async('string');
      const parts = [...xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((match) => match[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
      if (parts.length) slideTexts.push(parts.filter((part) => part !== 'PaperCraft' && !/^\d+$/.test(part)));
    }
    const fallbackTitle = path.basename(filename || '导入演示.pptx', '.pptx');
    const title = slideTexts[0]?.[0] || fallbackTitle;
    const sections = slideTexts.slice(1).map((parts, index) => ({
      heading: parts[0] || `第 ${index + 1} 页`,
      text: parts.slice(1).join(' ') || '待补充内容。',
    }));
    return { title, sections: sections.length ? sections : [{ heading: '演示内容', text: slideTexts.flat().join(' ') || '未识别到可编辑文本。' }] };
  }
  throw new Error('暂不支持该文件类型。');
}

function createPrompt({ title, outline, output }) {
  return [
    '你是中文学术写作助理。仅根据下方内容输出简洁、可审查的 Markdown 方案。',
    `任务：为《${title}》生成${output}方案。`,
    '要求：先列出结构校验，再给出不超过 8 条的生成步骤；保留参考文献占位，不虚构文献；不要写完整论文。',
    `已有大纲：${outline}`,
  ].join('\n\n');
}

async function generatePlan(payload) {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) throw new Error('未读取到 DEEPSEEK_API_KEY。请从新的 PowerShell 7 窗口启动服务。');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
  try {
    const response = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: 'deepseek-v4-flash',
        messages: [
          { role: 'system', content: '输出中文 Markdown。不要调用工具，不要输出思考过程。' },
          { role: 'user', content: createPrompt(payload) },
        ],
        max_tokens: 400,
        temperature: 0.3,
        stream: false,
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.error?.message || 'DeepSeek 请求失败。');
    return data?.choices?.[0]?.message?.content || '模型没有返回内容。';
  } catch (error) {
    if (controller.signal.aborted) throw new Error('DeepSeek 请求超过 30 秒，已停止等待。');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  if (request.method === 'POST' && url.pathname === '/api/import') {
    try {
      const format = String(url.searchParams.get('format') || '').toLowerCase();
      if (!['docx', 'pptx'].includes(format)) return sendJson(response, 400, { error: '仅支持 DOCX 或 PPTX 导入。' });
      const filename = safeHeaderFilename(request.headers['x-file-name'], `导入文档.${format}`);
      const parsed = await parseImportedFile(format, await readBinary(request), filename);
      return sendJson(response, 200, parsed);
    } catch (error) {
      return sendJson(response, 400, { error: error.message || '文件解析失败。' });
    }
  }

  if (request.method === 'POST' && request.url === '/api/generate') {
    if (requestCount >= MAX_REAL_REQUESTS) return sendJson(response, 429, { error: '测试模式每次服务启动仅允许 1 次真实请求。' });
    if (!process.env.DEEPSEEK_API_KEY) return sendJson(response, 503, { error: '未读取到 DEEPSEEK_API_KEY。请从新的 PowerShell 7 窗口启动服务。' });
    try {
      const payload = await readBody(request);
      if (!payload.title || !payload.outline || !payload.output) return sendJson(response, 400, { error: '缺少生成所需内容。' });
      requestCount += 1;
      return sendJson(response, 200, { content: await generatePlan(payload), remainingRequests: 0 });
    } catch (error) {
      return sendJson(response, 500, { error: error.message || '生成失败。' });
    }
  }

  if (request.method === 'POST' && request.url === '/api/export/docx') {
    try {
      const result = await exportDocx(await readBody(request));
      sendDownload(response, result, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    } catch (error) { sendJson(response, 500, { error: error.message || 'DOCX 导出失败。' }); }
    return;
  }

  if (request.method === 'POST' && request.url === '/api/export/pptx') {
    try {
      const result = await exportPptx(await readBody(request));
      sendDownload(response, result, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    } catch (error) { sendJson(response, 500, { error: error.message || 'PPTX 导出失败。' }); }
    return;
  }

  if (request.method !== 'GET') return sendJson(response, 405, { error: 'Method not allowed' });
  let pathname;
  try { pathname = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1)); } catch {
    return sendJson(response, 400, { error: '请求路径编码无效。' });
  }
  const file = path.resolve(__dirname, pathname);
  if (pathname === 'exports' || pathname.startsWith('exports/') || (!file.startsWith(`${__dirname}${path.sep}`) && file !== path.join(__dirname, 'index.html'))) {
    response.writeHead(403); response.end('Forbidden'); return;
  }
  fs.readFile(file, (error, data) => {
    if (error) { response.writeHead(404); response.end('Not found'); return; }
    response.writeHead(200, { 'Content-Type': `${types[path.extname(file)] || 'text/plain'}; charset=utf-8` });
    response.end(data);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`PaperCraft running at http://localhost:${PORT}`));
