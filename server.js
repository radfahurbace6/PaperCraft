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
const types = { '.css': 'text/css', '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json' };
const publicFiles = new Set(['index.html', 'app.js', 'styles.css', 'theme.css', 'exports.css', 'templates.json']);
const templateConfig = JSON.parse(fs.readFileSync(path.join(__dirname, 'templates.json'), 'utf8'));
const templates = new Map(templateConfig.templates.map((template) => [template.id, template]));
let requestCount = 0;
let runtimeApiKey = '';
let runtimeAiConfig = {
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  maxTokens: 400,
};

function activeApiKey() {
  return runtimeApiKey || process.env.DEEPSEEK_API_KEY || '';
}

function maskKey(value) {
  const key = String(value || '');
  if (!key) return '';
  if (key.length < 9) return `${key.slice(0, 2)}***${key.slice(-2)}`;
  return `${key.slice(0, 5)}***${key.slice(-4)}`;
}

function normalizeBaseUrl(value) {
  const url = new URL(String(value || 'https://api.deepseek.com'));
  if (url.protocol !== 'https:') throw new Error('API 地址必须使用 HTTPS。');
  return url.toString().replace(/\/$/, '');
}

function normalizeAiConfig(payload = {}) {
  const maxTokens = Number(payload.maxTokens || 400);
  if (!Number.isInteger(maxTokens) || maxTokens < 100 || maxTokens > 2000) throw new Error('输出长度必须为 100–2000。');
  const model = String(payload.model || 'deepseek-chat').trim();
  if (!/^[a-zA-Z0-9._:-]{2,80}$/.test(model)) throw new Error('模型名称格式无效。');
  return { baseUrl: normalizeBaseUrl(payload.baseUrl), model, maxTokens };
}

function publicSettings() {
  const key = activeApiKey();
  return { configured: Boolean(key), maskedKey: maskKey(key), source: runtimeApiKey ? 'session' : key ? 'environment' : 'none', ...runtimeAiConfig };
}

function friendlyAiError(status, message = '') {
  const text = String(message);
  if (status === 401 || /authentication|api key|unauthorized/i.test(text)) return 'API Key 无效或已撤销，请检查后重试。';
  if (status === 402 || /balance|quota|insufficient/i.test(text)) return 'API 账户余额或额度不足。';
  if (status === 429 || /rate limit/i.test(text)) return '请求过于频繁，请稍后重试。';
  if (status === 404 || /model.*not found/i.test(text)) return '模型或 API 地址不可用，请检查设置。';
  if (status >= 500) return 'AI 服务暂时不可用，请稍后重试。';
  return text || 'AI 请求失败。';
}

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
    child.stdin.end(JSON.stringify({ title: payload.title, sections: sectionsFromPayload(payload), options: normalizeExportOptions(payload.options), output }));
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
    child.stdin.end(JSON.stringify({ title: payload.title, sections: sectionsFromPayload(payload), options: normalizeExportOptions(payload.options), output }));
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

function readBody(request, limit = 64 * 1024) {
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
      if (raw.length > limit) {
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

function decodeMarkupText(value) {
  return normalizeText(String(value || '')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16))));
}

function docxStructurePayload(html, fallbackTitle) {
  const blocks = [...String(html || '').matchAll(/<(h[1-3]|p)\b[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map((match) => ({ type: match[1].toLowerCase(), text: decodeMarkupText(match[2]) }))
    .filter((block) => block.text);
  const firstHeadingIndex = blocks.findIndex((block) => block.type.startsWith('h'));
  const titleCandidates = blocks.slice(0, firstHeadingIndex < 0 ? 4 : firstHeadingIndex)
    .map((block) => block.text)
    .filter((text) => text.length <= 100 && !/PaperCraft|本地工作台|提交前|学术研究草稿|学位论文|研究报告/.test(text));
  const title = (titleCandidates.sort((a, b) => b.length - a.length)[0] || fallbackTitle || '未命名草稿').slice(0, 80);
  const ignoredHeadings = /^(目录|正文|参考文献|参考资料|参考书目|bibliography|references)$/i;
  const sections = [];
  let current = null;
  let ignoreBody = false;
  for (const block of blocks) {
    if (block.type.startsWith('h')) {
      ignoreBody = ignoredHeadings.test(block.text);
      current = ignoreBody ? null : { heading: block.text.slice(0, 80), text: '' };
      if (current) sections.push(current);
    } else if (current && !ignoreBody) {
      current.text = `${current.text}${current.text ? ' ' : ''}${block.text}`.slice(0, 12000);
    }
  }
  if (!sections.length) return null;
  return { title, sections: sections.slice(0, 24).map((section) => ({ ...section, text: section.text || '待补充内容。' })), importSummary: `识别到 ${sections.length} 个标题层级，已保留为可编辑章节。` };
}

async function parseImportedFile(format, buffer, filename) {
  if (format === 'docx') {
    const fallbackTitle = path.basename(filename || '导入文档.docx', '.docx');
    const htmlResult = await mammoth.convertToHtml({ buffer });
    const structured = docxStructurePayload(htmlResult.value, fallbackTitle);
    if (structured) return structured;
    const rawResult = await mammoth.extractRawText({ buffer });
    return { ...sectionPayload(rawResult.value, fallbackTitle), importSummary: '文档未包含可识别标题样式，已按文本特征拆分章节。' };
  }
  if (format === 'pptx') {
    const zip = await JSZip.loadAsync(buffer);
    validateZipArchive(zip);
    const slides = Object.keys(zip.files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
      .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
    if (slides.length > MAX_PPTX_SLIDES) throw new Error(`演示文稿不能超过 ${MAX_PPTX_SLIDES} 页。`);
    const slideTexts = [];
    const chromeLabels = new Set(['PaperCraft', ...templateConfig.templates.map((template) => template.label)]);
    for (const slideName of slides) {
      const xml = await zip.file(slideName).async('string');
      const parts = [...xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((match) => decodeMarkupText(match[1]));
      if (parts.length) slideTexts.push(parts.filter((part) => !chromeLabels.has(part) && !/^\d+$/.test(part)));
    }
    const fallbackTitle = path.basename(filename || '导入演示.pptx', '.pptx');
    const title = slideTexts[0]?.[0] || fallbackTitle;
    const candidateSlides = slideTexts.slice(1);
    const ignoredSlide = /^(内容结构|参考资料|参考文献|参考书目|图表与证据(?:占位)?|图片素材占位|案例与图片)$/;
    const sections = candidateSlides.filter((parts) => parts[0] && !ignoredSlide.test(parts[0])).map((parts, index) => ({
      heading: parts[0] || `第 ${index + 1} 页`,
      text: parts.slice(1).filter((part) => !/^PaperCraft 演讲者备注/.test(part)).join(' ') || '待补充内容。',
    }));
    return { title, sections: sections.length ? sections : [{ heading: '演示内容', text: slideTexts.flat().join(' ') || '未识别到可编辑文本。' }], importSummary: `扫描 ${slideTexts.length} 页，识别 ${sections.length} 个内容章节，忽略 ${candidateSlides.length - sections.length} 个目录、参考或占位页。` };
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

function normalizeExportOptions(payload = {}) {
  const style = templates.has(payload.style) ? payload.style : 'journal-classic';
  const base = templates.get(style);
  const override = payload.templateOverrides && typeof payload.templateOverrides === 'object' ? payload.templateOverrides : {};
  const fontPattern = /^[\p{L}\p{N} _-]{1,80}$/u;
  const accent = /^[0-9A-F]{6}$/i.test(String(override.accent || '')) ? String(override.accent).toUpperCase() : null;
  const headingFont = fontPattern.test(String(override.headingFont || '')) ? String(override.headingFont) : null;
  const bodyFont = fontPattern.test(String(override.bodyFont || '')) ? String(override.bodyFont) : null;
  const template = {
    ...base,
    docx: { ...base.docx, ...(accent ? { accent } : {}), ...(headingFont ? { headingFont } : {}), ...(bodyFont ? { bodyFont } : {}) },
    pptx: { ...base.pptx, ...(accent ? { accent } : {}), ...(headingFont ? { headingFont } : {}), ...(bodyFont ? { bodyFont } : {}) },
  };
  const references = Array.isArray(payload.references) ? payload.references.slice(0, 100).map((reference) => ({ title: String(reference?.title || '').slice(0, 240), authors: String(reference?.authors || '').slice(0, 160), year: String(reference?.year || '').slice(0, 4), source: String(reference?.source || '').slice(0, 300), kind: ['article', 'book', 'web', 'other'].includes(reference?.kind) ? reference.kind : 'other', verified: Boolean(reference?.verified) })) : [];
  return { ...payload, style, template, layout: ['single', 'double', 'narrative'].includes(payload.layout) ? payload.layout : 'single', citation: ['gbt7714', 'apa7', 'chicago17'].includes(payload.citation) ? payload.citation : 'gbt7714', references };
}

function createSectionPrompt({ title, heading, text, action }) {
  const instructions = {
    expand: '在不添加未经证实事实的前提下扩写本节，保持学术表达并明确需要补证之处。',
    condense: '压缩本节，保留核心论点、方法与限制。',
    polish: '改善本节的中文学术表达、句间衔接与术语一致性，不改变事实含义。',
    review: '只输出本节的结构、逻辑、证据与重复问题清单，不重写正文。',
  };
  if (!instructions[action]) throw new Error('不支持该章节操作。');
  return [`研究题目：《${title}》`, `章节：${heading}`, `任务：${instructions[action]}`, '不得虚构数据、引文或参考文献；输出简洁中文 Markdown。', `现有内容：${text}`].join('\n\n');
}

async function callAi(messages, maxTokens = runtimeAiConfig.maxTokens) {
  const key = activeApiKey();
  if (!key) throw new Error('尚未配置 API Key。请打开设置完成配置。');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
  try {
    const response = await fetch(`${runtimeAiConfig.baseUrl}/chat/completions`, { method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify({ model: runtimeAiConfig.model, messages, max_tokens: maxTokens, temperature: 0.3, stream: false }) });
    const data = await response.json();
    if (!response.ok) throw new Error(friendlyAiError(response.status, data?.error?.message));
    return data?.choices?.[0]?.message?.content || '模型没有返回内容。';
  } catch (error) {
    if (controller.signal.aborted) throw new Error('AI 请求超过 30 秒，已停止等待。');
    throw error;
  } finally { clearTimeout(timeout); }
}

async function generatePlan(payload) {
  return callAi([{ role: 'system', content: '输出中文 Markdown。不要调用工具，不要输出思考过程。' }, { role: 'user', content: createPrompt(payload) }]);
}

http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  if (request.method === 'GET' && url.pathname === '/api/settings') return sendJson(response, 200, publicSettings());

  if (request.method === 'PUT' && url.pathname === '/api/settings') {
    try {
      const payload = await readBody(request);
      const nextConfig = normalizeAiConfig(payload);
      const nextKey = String(payload.apiKey || '').trim();
      if (nextKey && (nextKey.length < 10 || nextKey.length > 300)) return sendJson(response, 400, { error: 'API Key 长度无效。' });
      runtimeAiConfig = nextConfig;
      if (nextKey) runtimeApiKey = nextKey;
      return sendJson(response, 200, publicSettings());
    } catch (error) { return sendJson(response, 400, { error: error.message || '设置保存失败。' }); }
  }

  if (request.method === 'DELETE' && url.pathname === '/api/settings/key') {
    runtimeApiKey = '';
    return sendJson(response, 200, publicSettings());
  }

  if (request.method === 'POST' && url.pathname === '/api/settings/test') {
    const key = activeApiKey();
    if (!key) return sendJson(response, 400, { error: '请先填写并保存 API Key。' });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const check = await fetch(`${runtimeAiConfig.baseUrl}/models`, { signal: controller.signal, headers: { Authorization: `Bearer ${key}` } });
      if (!check.ok) {
        let data = {}; try { data = await check.json(); } catch { /* ignore invalid error payload */ }
        return sendJson(response, check.status, { error: friendlyAiError(check.status, data?.error?.message) });
      }
      return sendJson(response, 200, { ok: true, message: '连接成功，API Key 可用。' });
    } catch (error) {
      return sendJson(response, 502, { error: controller.signal.aborted ? '连接测试超过 10 秒，已停止等待。' : '无法连接 API 服务，请检查网络或接口地址。' });
    } finally { clearTimeout(timeout); }
  }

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
    if (!activeApiKey()) return sendJson(response, 503, { error: '尚未配置 API Key。请打开设置完成配置。' });
    try {
      const payload = await readBody(request);
      if (!payload.title || !payload.outline || !payload.output) return sendJson(response, 400, { error: '缺少生成所需内容。' });
      requestCount += 1;
      return sendJson(response, 200, { content: await generatePlan(payload), remainingRequests: 0 });
    } catch (error) {
      return sendJson(response, 500, { error: error.message || '生成失败。' });
    }
  }

  if (request.method === 'POST' && request.url === '/api/section-action') {
    if (requestCount >= MAX_REAL_REQUESTS) return sendJson(response, 429, { error: '当前服务会话已完成 1 次 AI 请求；重启服务后可再次测试。' });
    if (!activeApiKey()) return sendJson(response, 503, { error: '尚未配置 API Key。请打开设置完成配置。' });
    try {
      const payload = await readBody(request);
      if (!payload.title || !payload.heading || !payload.text || !payload.action) return sendJson(response, 400, { error: '缺少章节操作所需内容。' });
      requestCount += 1;
      const content = await callAi([{ role: 'system', content: '你是谨慎的中文学术写作编辑。不要输出思考过程。' }, { role: 'user', content: createSectionPrompt(payload) }]);
      return sendJson(response, 200, { content, remainingRequests: 0 });
    } catch (error) { return sendJson(response, 500, { error: error.message || '章节处理失败。' }); }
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
  if (!publicFiles.has(pathname) || (!file.startsWith(`${__dirname}${path.sep}`) && file !== path.join(__dirname, 'index.html'))) {
    response.writeHead(403); response.end('Forbidden'); return;
  }
  fs.readFile(file, (error, data) => {
    if (error) { response.writeHead(404); response.end('Not found'); return; }
    response.writeHead(200, { 'Content-Type': `${types[path.extname(file)] || 'text/plain'}; charset=utf-8` });
    response.end(data);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`PaperCraft running at http://localhost:${PORT}`));
