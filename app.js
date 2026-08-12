const $ = (selector) => document.querySelector(selector);
const outputCards = document.querySelectorAll('.output-card');
const saveLabel = $('#save-label');
const dialog = $('#plan-dialog');
const settingsDialog = $('#settings-dialog');
const draftsDialog = $('#drafts-dialog');
const referencesDialog = $('#references-dialog');
const templateDialog = $('#template-dialog');
const toast = $('#toast');
const sidebar = $('.sidebar');
const menuButton = $('.menu-button');
const sidebarBackdrop = $('.sidebar-backdrop');
let selectedOutput = '论文排版';
let latestAiPlan = '';
let draggedOutlineItem = null;
let selectedSection = null;
let undoStack = [];
let redoStack = [];
let historyTimer = null;
let activeReferences = [];
const DRAFT_STORAGE_KEY = 'papercraft-draft-v1';
const DRAFT_LIBRARY_KEY = 'papercraft-library-v1';
const ACTIVE_DRAFT_KEY = 'papercraft-active-draft-v1';
const TEMPLATE_OVERRIDES_KEY = 'papercraft-template-overrides-v1';
const LEGACY_STYLE_IDS = { '学术期刊 · 经典（中文）': 'journal-classic', '学位论文 · 规范': 'thesis-standard', '研究报告 · 简洁': 'report-clean' };
const LEGACY_LAYOUT_IDS = { '单栏排版': 'single', '双栏排版': 'double', '演讲叙事': 'narrative' };
const LEGACY_CITATION_IDS = { 'GB/T 7714—2015（顺序编码制）': 'gbt7714', 'APA 第 7 版': 'apa7', Chicago: 'chicago17' };
let activeDraftId = localStorage.getItem(ACTIVE_DRAFT_KEY) || 'default';
let templateCatalog = [];

function setMobileNavigation(open) {
  sidebar.classList.toggle('is-open', open);
  sidebarBackdrop.classList.toggle('is-visible', open);
  menuButton.setAttribute('aria-expanded', String(open));
  menuButton.setAttribute('aria-label', open ? '关闭导航' : '展开导航');
}

menuButton.setAttribute('aria-expanded', 'false');
menuButton.addEventListener('click', () => setMobileNavigation(!sidebar.classList.contains('is-open')));
sidebarBackdrop.addEventListener('click', () => setMobileNavigation(false));
sidebar.querySelectorAll('.nav-item').forEach((item) => item.addEventListener('click', () => setMobileNavigation(false)));
window.addEventListener('resize', () => { if (window.innerWidth > 590) setMobileNavigation(false); });

function loadLibrary() {
  try { return JSON.parse(localStorage.getItem(DRAFT_LIBRARY_KEY) || '{}') || {}; } catch { return {}; }
}

function storeLibrary(library) {
  localStorage.setItem(DRAFT_LIBRARY_KEY, JSON.stringify(library));
}

function loadTemplateOverrides() {
  try { return JSON.parse(localStorage.getItem(TEMPLATE_OVERRIDES_KEY) || '{}') || {}; } catch { return {}; }
}

function currentTemplate() {
  return templateCatalog.find((template) => template.id === $('#style').value) || templateCatalog[0];
}

function templateOverride(templateId = $('#style').value) {
  return loadTemplateOverrides()[templateId] || {};
}

function mergedTemplate(template = currentTemplate()) {
  if (!template) return null;
  const override = templateOverride(template.id);
  return { ...template, docx: { ...template.docx, ...override }, pptx: { ...template.pptx, accent: override.accent || template.pptx.accent, headingFont: override.headingFont || template.pptx.headingFont, bodyFont: override.bodyFont || template.pptx.bodyFont } };
}

async function loadTemplates() {
  try {
    const response = await fetch('/templates.json');
    if (!response.ok) throw new Error('模板配置无法读取。');
    templateCatalog = (await response.json()).templates || [];
  } catch (error) { showToast(error.message, 'error'); }
}

function currentDraftRecord() {
  return { version: 1, savedAt: new Date().toISOString(), ...draftData() };
}

function snapshotEditor() {
  return draftData();
}

function recordHistory() {
  clearTimeout(historyTimer);
  historyTimer = setTimeout(() => {
    const next = JSON.stringify(snapshotEditor());
    if (undoStack.at(-1) !== next) undoStack.push(next);
    if (undoStack.length > 40) undoStack.shift();
    redoStack = [];
    updateHistoryButtons();
  }, 250);
}

function updateHistoryButtons() {
  $('#undo-edit').disabled = undoStack.length < 2;
  $('#redo-edit').disabled = !redoStack.length;
}

function restoreSnapshot(serialized) {
  const draft = JSON.parse(serialized);
  renderImportedDraft(draft, false);
  applyDraftSettings(draft);
  updateStats(); saveDraft();
}

function updateStats() {
  const sections = [...document.querySelectorAll('.outline-item')];
  const characters = sections.reduce((sum, item) => sum + item.querySelector('p').textContent.replace(/\s/g, '').length, 0);
  $('#document-stats').textContent = `${sections.length} 个章节 · ${characters} 字`;
  sections.forEach((item) => { const count = item.querySelector('p').textContent.replace(/\s/g, '').length; const counter = item.querySelector('.section-count'); if (counter) counter.textContent = `${count} 字`; });
}

function showToast(message, tone = 'info') {
  toast.textContent = message;
  toast.dataset.tone = tone;
  toast.classList.add('is-visible');
  clearTimeout(window.toastTimer);
  window.toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 3600);
}

async function jsonRequest(url, options = {}) {
  const response = await fetch(url, options);
  let result = {};
  try { result = await response.json(); } catch { /* preserve friendly fallback below */ }
  if (!response.ok) throw new Error(result.error || '本地服务暂时无法完成请求。');
  return result;
}

async function refreshSettings() {
  try {
    const settings = await jsonRequest('/api/settings');
    $('#api-base-url').value = settings.baseUrl;
    $('#api-model').value = settings.model;
    $('#api-max-tokens').value = settings.maxTokens;
    $('#key-note').textContent = settings.configured ? `已配置：${settings.maskedKey}（${settings.source === 'session' ? '当前会话' : '环境变量'}）` : '尚未配置 API Key';
    $('#api-status').textContent = settings.configured ? `AI：${settings.model} · 已连接配置` : 'AI：未配置，不影响导入和导出';
    $('#api-status').classList.toggle('is-ready', settings.configured);
    return settings;
  } catch (error) {
    $('#api-status').textContent = 'AI：无法读取本地设置';
    showToast(error.message, 'error');
    return null;
  }
}

async function openSettings() {
  $('#api-key').value = '';
  $('#settings-message').textContent = '';
  await refreshSettings();
  settingsDialog.showModal();
}

$('#open-settings').addEventListener('click', openSettings);
$('#open-settings-top').addEventListener('click', openSettings);
$('.settings-close').addEventListener('click', () => settingsDialog.close());
$('#toggle-key').addEventListener('click', () => {
  const input = $('#api-key');
  input.type = input.type === 'password' ? 'text' : 'password';
  $('#toggle-key').textContent = input.type === 'password' ? '显示' : '隐藏';
});

function settingsPayload() {
  return { apiKey: $('#api-key').value.trim(), baseUrl: $('#api-base-url').value.trim(), model: $('#api-model').value.trim(), maxTokens: Number($('#api-max-tokens').value) };
}

$('#save-settings').addEventListener('click', async () => {
  const button = $('#save-settings');
  button.disabled = true; button.textContent = '正在保存…';
  try {
    await jsonRequest('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settingsPayload()) });
    $('#api-key').value = '';
    $('#settings-message').textContent = '设置已保存到当前服务会话。';
    await refreshSettings();
    showToast('AI 设置已保存。', 'success');
  } catch (error) { $('#settings-message').textContent = error.message; } finally { button.disabled = false; button.textContent = '保存设置'; }
});

$('#test-api').addEventListener('click', async () => {
  const button = $('#test-api');
  button.disabled = true; button.textContent = '正在测试…';
  try {
    if ($('#api-key').value.trim()) await jsonRequest('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settingsPayload()) });
    const result = await jsonRequest('/api/settings/test', { method: 'POST' });
    $('#api-key').value = '';
    $('#settings-message').textContent = result.message;
    await refreshSettings();
  } catch (error) { $('#settings-message').textContent = error.message; } finally { button.disabled = false; button.textContent = '测试连接'; }
});

$('#clear-api').addEventListener('click', async () => {
  if (!confirm('清除当前服务会话中的 API Key？环境变量中的密钥不会被删除。')) return;
  try { await jsonRequest('/api/settings/key', { method: 'DELETE' }); $('#settings-message').textContent = '当前会话密钥已清除。'; await refreshSettings(); } catch (error) { $('#settings-message').textContent = error.message; }
});

function renderDraftLibrary() {
  const library = loadLibrary();
  if (!Object.keys(library).length) library.default = currentDraftRecord();
  storeLibrary(library);
  const list = $('#draft-list');
  list.replaceChildren();
  Object.entries(library).sort(([, a], [, b]) => String(b.savedAt).localeCompare(String(a.savedAt))).forEach(([id, draft]) => {
    const row = document.createElement('article');
    row.className = `draft-row${id === activeDraftId ? ' is-active' : ''}`;
    const info = document.createElement('button');
    info.type = 'button'; info.className = 'draft-open';
    info.innerHTML = `<strong>${escapeHtml(draft.title || '未命名草稿')}</strong><small>${id === activeDraftId ? '当前草稿 · ' : ''}${draft.sections?.length || 0} 个章节 · ${new Date(draft.savedAt || Date.now()).toLocaleString('zh-CN')}</small>`;
    info.addEventListener('click', () => {
      activeDraftId = id;
      localStorage.setItem(ACTIVE_DRAFT_KEY, id);
      renderImportedDraft(draft, false);
      applyDraftSettings(draft);
      resetHistory();
      draftsDialog.close();
      showToast('已切换草稿。', 'success');
    });
    const actions = document.createElement('div'); actions.className = 'draft-row-actions';
    const rename = document.createElement('button'); rename.type = 'button'; rename.textContent = '重命名';
    rename.addEventListener('click', () => { const name = prompt('新的草稿名称', draft.title || '未命名草稿'); if (!name?.trim()) return; draft.title = name.trim().slice(0, 80); draft.savedAt = new Date().toISOString(); storeLibrary(library); if (id === activeDraftId) $('.doc-heading h1').textContent = draft.title; renderDraftLibrary(); });
    const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = '复制';
    copy.addEventListener('click', () => { const nextId = crypto.randomUUID(); library[nextId] = { ...draft, title: `${draft.title || '未命名草稿'}（副本）`, savedAt: new Date().toISOString(), sections: (draft.sections || []).map((section) => ({ ...section })) }; storeLibrary(library); renderDraftLibrary(); });
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '删除'; remove.className = 'danger-link';
    remove.addEventListener('click', () => { if (id === activeDraftId) return showToast('请先切换到其他草稿，再删除当前草稿。', 'error'); if (!confirm(`删除草稿“${draft.title || '未命名草稿'}”？`)) return; delete library[id]; storeLibrary(library); renderDraftLibrary(); });
    actions.append(rename, copy, remove); row.append(info, actions); list.append(row);
  });
}

$('#open-drafts').addEventListener('click', () => { saveDraft(); renderDraftLibrary(); draftsDialog.showModal(); });
$('.drafts-close').addEventListener('click', () => draftsDialog.close());
$('#new-draft').addEventListener('click', () => {
  saveDraft();
  const id = crypto.randomUUID();
  const library = loadLibrary();
  const draft = { title: '未命名研究', selectedOutput: '论文排版', style: $('#style').options[0].value, layout: $('#layout').options[0].value, citation: $('#citation').options[0].value, exportOptions: [true, false, false, true], sections: [{ heading: '一、研究问题', text: '在这里描述研究问题。' }], savedAt: new Date().toISOString() };
  library[id] = draft; storeLibrary(library); activeDraftId = id; localStorage.setItem(ACTIVE_DRAFT_KEY, id); renderImportedDraft(draft, false); applyDraftSettings(draft); resetHistory(); saveDraft(); draftsDialog.close(); showToast('已创建新草稿。', 'success');
});

function formatReference(reference, index = 0, citation = $('#citation').value) {
  const authors = reference.authors || '作者待补充';
  const title = reference.title || '题名待补充';
  const source = reference.source || '来源待补充';
  const year = reference.year || '年份待补充';
  let formatted;
  if (citation === 'apa7') formatted = `${authors}. (${year}). ${title}. ${source}.`;
  else if (citation === 'chicago17') formatted = `${authors}. ${year}. “${title}.” ${source}.`;
  else formatted = `[${index + 1}] ${authors}. ${title}[${reference.kind === 'book' ? 'M' : reference.kind === 'web' ? 'EB/OL' : 'J'}]. ${source}, ${year}.`;
  return `${formatted}${reference.verified ? '' : ' [待核验]'}`;
}

function sortedReferences() {
  const references = activeReferences.map((reference) => ({ ...reference }));
  if (['apa7', 'chicago17'].includes($('#citation').value)) references.sort((a, b) => `${a.authors || ''}${a.year || ''}`.localeCompare(`${b.authors || ''}${b.year || ''}`, 'zh-CN'));
  return references;
}

function citationMarker(reference, index) {
  if ($('#citation').value === 'apa7') return `(${reference.authors || '作者待补充'}, ${reference.year || '年份待补充'})`;
  if ($('#citation').value === 'chicago17') return `(${reference.authors || '作者待补充'} ${reference.year || '年份待补充'})`;
  return `[${index + 1}]`;
}

function referencesForActiveDraft() {
  return activeReferences;
}

function renderReferences() {
  const references = sortedReferences();
  const list = $('#reference-list'); list.replaceChildren();
  references.forEach((reference, index) => {
    const row = document.createElement('li');
    const text = document.createElement('div'); text.innerHTML = `<strong>${escapeHtml(reference.title)}</strong><span>${escapeHtml(formatReference(reference, index))}</span>`;
    const marker = citationMarker(reference, index);
    const insert = document.createElement('button'); insert.type = 'button'; insert.textContent = '插入引用'; insert.addEventListener('click', () => { const target = selectedSection?.querySelector('p') || document.querySelector('.outline-item p'); target.textContent = `${target.textContent.trim()} ${marker}`; markDirty(); showToast(`已插入引用 ${marker}。`, 'success'); });
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '删除'; remove.className = 'danger-link'; remove.addEventListener('click', () => { if (!confirm(`删除文献“${reference.title}”？`)) return; const sourceIndex = activeReferences.findIndex((item) => item === reference || JSON.stringify(item) === JSON.stringify(reference)); if (sourceIndex >= 0) activeReferences.splice(sourceIndex, 1); renderReferences(); markDirty(); });
    const actions = document.createElement('div'); actions.append(insert, remove); row.append(text, actions); list.append(row);
  });
  if (!references.length) list.innerHTML = '<li class="empty-reference">尚未添加参考文献。</li>';
}

$('#open-references').addEventListener('click', () => { saveDraft(); renderReferences(); referencesDialog.showModal(); });
$('.references-close').addEventListener('click', () => referencesDialog.close());
$('#reference-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const title = $('#reference-title').value.trim(); if (!title) return;
  const year = $('#reference-year').value.trim(); if (year && !/^(?:1[5-9]\d{2}|20\d{2}|2100)$/.test(year)) return showToast('请输入有效的四位年份。', 'error');
  const references = referencesForActiveDraft();
  references.push({ title, authors: $('#reference-authors').value.trim(), year, source: $('#reference-source').value.trim(), kind: $('#reference-kind').value, verified: $('#reference-verified').checked });
  event.target.reset(); renderReferences(); markDirty();
});

function renderTemplatePreview() {
  const template = mergedTemplate();
  if (!template) return;
  $('#template-preview-title').textContent = template.label;
  $('#template-preview-description').textContent = template.description;
  $('#custom-accent').value = `#${template.pptx.accent}`;
  $('#custom-heading-font').value = template.docx.headingFont;
  $('#custom-body-font').value = template.docx.bodyFont;
  const preview = templateDialog.querySelector('.template-preview');
  preview.style.setProperty('--template-accent', `#${template.pptx.accent}`);
  preview.style.setProperty('--template-paper', `#${template.pptx.paper}`);
  preview.style.setProperty('--template-ink', `#${template.pptx.ink}`);
  preview.style.setProperty('--template-heading-font', `'${template.docx.headingFont}'`);
  preview.style.setProperty('--template-body-font', `'${template.docx.bodyFont}'`);
  preview.style.setProperty('--template-line-spacing', template.docx.lineSpacing);
}

$('#preview-template').addEventListener('click', () => { renderTemplatePreview(); templateDialog.showModal(); });
$('.template-close').addEventListener('click', () => templateDialog.close());
$('#style').addEventListener('change', () => { if (templateDialog.open) renderTemplatePreview(); });
$('#template-form').addEventListener('input', () => {
  const preview = templateDialog.querySelector('.template-preview');
  preview.style.setProperty('--template-accent', $('#custom-accent').value);
  preview.style.setProperty('--template-heading-font', `'${$('#custom-heading-font').value || '黑体'}'`);
  preview.style.setProperty('--template-body-font', `'${$('#custom-body-font').value || '宋体'}'`);
});
$('#template-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const fontPattern = /^[\p{L}\p{N} _-]{1,80}$/u;
  const headingFont = $('#custom-heading-font').value.trim();
  const bodyFont = $('#custom-body-font').value.trim();
  if (!fontPattern.test(headingFont) || !fontPattern.test(bodyFont)) return showToast('字体名称只能包含文字、数字、空格、连字符或下划线。', 'error');
  const overrides = loadTemplateOverrides();
  overrides[$('#style').value] = { accent: $('#custom-accent').value.slice(1).toUpperCase(), headingFont, bodyFont };
  localStorage.setItem(TEMPLATE_OVERRIDES_KEY, JSON.stringify(overrides));
  renderTemplatePreview(); markDirty(); showToast('自定义模板已保存在此浏览器。', 'success');
});
$('#reset-template').addEventListener('click', () => {
  const overrides = loadTemplateOverrides(); delete overrides[$('#style').value]; localStorage.setItem(TEMPLATE_OVERRIDES_KEY, JSON.stringify(overrides));
  renderTemplatePreview(); markDirty(); showToast('已恢复模板默认值。', 'success');
});

function markDirty() {
  saveLabel.textContent = '正在保存…';
  updateStats(); recordHistory();
  clearTimeout(window.saveTimer);
  window.saveTimer = setTimeout(() => {
    saveDraft();
    saveLabel.textContent = '草稿已保存在此浏览器';
  }, 550);
}

document.querySelectorAll('[contenteditable="true"], select, input').forEach((el) => {
  el.addEventListener('input', markDirty);
  el.addEventListener('change', markDirty);
});

document.querySelectorAll('.outline-item h2').forEach((heading) => {
  heading.contentEditable = 'true';
  heading.spellcheck = false;
  heading.addEventListener('input', markDirty);
});

function prepareOutlineItem(item) {
  item.draggable = true;
  item.addEventListener('dragstart', (event) => {
    draggedOutlineItem = item;
    item.classList.add('is-dragging');
    event.dataTransfer.effectAllowed = 'move';
  });
  item.addEventListener('dragend', () => {
    item.classList.remove('is-dragging');
    draggedOutlineItem = null;
  });
  item.addEventListener('dragover', (event) => {
    event.preventDefault();
    if (!draggedOutlineItem || draggedOutlineItem === item) return;
    const bounds = item.getBoundingClientRect();
    item.parentElement.insertBefore(draggedOutlineItem, event.clientY < bounds.top + bounds.height / 2 ? item : item.nextSibling);
  });
  item.addEventListener('drop', (event) => {
    event.preventDefault();
    markDirty();
  });
  item.addEventListener('click', () => {
    document.querySelectorAll('.outline-item').forEach((section) => section.classList.remove('is-selected'));
    item.classList.add('is-selected'); selectedSection = item;
  });
  let tools = item.querySelector('.section-tools');
  if (!tools) {
    tools = document.createElement('div'); tools.className = 'section-tools';
    const count = document.createElement('span'); count.className = 'section-count';
    const collapse = document.createElement('button'); collapse.type = 'button'; collapse.textContent = '折叠';
    collapse.addEventListener('click', (event) => { event.stopPropagation(); item.classList.toggle('is-collapsed'); collapse.textContent = item.classList.contains('is-collapsed') ? '展开' : '折叠'; });
    const ai = document.createElement('button'); ai.type = 'button'; ai.textContent = 'AI 编辑';
    ai.addEventListener('click', (event) => { event.stopPropagation(); openSectionAi(item); });
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '删除'; remove.className = 'danger-link';
    remove.addEventListener('click', (event) => { event.stopPropagation(); if (document.querySelectorAll('.outline-item').length <= 1) return showToast('至少保留一个章节。', 'error'); if (!confirm(`删除章节“${item.querySelector('h2').textContent.trim()}”？`)) return; item.remove(); selectedSection = null; markDirty(); });
    tools.append(count, collapse, ai, remove); item.querySelector('div').append(tools);
  }
  updateStats();
}

document.querySelectorAll('.outline-item').forEach(prepareOutlineItem);

$('#add-section').addEventListener('click', () => {
  const sections = draftData().sections;
  sections.push({ heading: `第 ${sections.length + 1} 节`, text: '待补充内容。' });
  renderImportedDraft({ ...draftData(), sections }); markDirty();
  document.querySelector('.outline-item:last-child h2').focus();
});

$('#undo-edit').addEventListener('click', () => {
  if (undoStack.length < 2) return;
  redoStack.push(undoStack.pop()); restoreSnapshot(undoStack.at(-1)); updateHistoryButtons();
});

$('#redo-edit').addEventListener('click', () => {
  const next = redoStack.pop(); if (!next) return; undoStack.push(next); restoreSnapshot(next); updateHistoryButtons();
});

function openSectionAi(item) {
  selectedSection = item;
  const heading = item.querySelector('h2').textContent.trim();
  $('#plan-title').textContent = `AI 编辑 · ${heading}`;
  $('#plan-content').innerHTML = `<p class="ai-budget-note">每次操作最多输出 ${escapeHtml($('#api-max-tokens').value || '400')} tokens；当前服务会话最多执行 1 次真实 AI 请求。</p><div class="section-ai-actions"><button data-action="expand">扩写</button><button data-action="condense">压缩</button><button data-action="polish">学术润色</button><button data-action="review">逻辑审查</button></div><div id="section-ai-result"></div>`;
  $('#plan-content').querySelectorAll('[data-action]').forEach((button) => button.addEventListener('click', () => runSectionAi(button.dataset.action, button)));
  dialog.showModal();
}

async function runSectionAi(action, button) {
  if (!selectedSection) return;
  const originalLabel = button.textContent;
  $('#plan-content').querySelectorAll('button').forEach((item) => { item.disabled = true; });
  button.textContent = '正在处理…';
  try {
    const result = await jsonRequest('/api/section-action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: $('.doc-heading h1').textContent.trim(), heading: selectedSection.querySelector('h2').textContent.trim(), text: selectedSection.querySelector('p').textContent.trim(), action }) });
    const applyButton = action === 'review' ? '' : '<button class="primary-button apply-ai-result" type="button">替换当前章节内容</button>';
    $('#section-ai-result').innerHTML = `<div class="ai-result">${renderMarkdown(result.content)}</div>${applyButton}`;
    $('#section-ai-result .apply-ai-result')?.addEventListener('click', () => { selectedSection.querySelector('p').textContent = result.content.replace(/^#+\s+/gm, '').trim(); markDirty(); dialog.close(); showToast('章节内容已更新，可使用撤销恢复。', 'success'); });
  } catch (error) { $('#section-ai-result').innerHTML = `<p class="settings-message">${escapeHtml(error.message)}</p>`; }
  finally {
    $('#plan-content').querySelectorAll('.section-ai-actions button').forEach((item) => { item.disabled = false; });
    button.textContent = originalLabel;
  }
}

function setSelectedOutput(output, dirty = false) {
  const selected = [...outputCards].find((item) => item.dataset.output === output) || outputCards[0];
  outputCards.forEach((item) => { item.classList.remove('selected'); item.setAttribute('aria-checked', 'false'); });
  selected.classList.add('selected');
  selected.setAttribute('aria-checked', 'true');
  selectedOutput = selected.dataset.output;
  if (dirty) markDirty();
}

outputCards.forEach((card) => card.addEventListener('click', () => setSelectedOutput(card.dataset.output, true)));

document.querySelectorAll('.nav-item[data-view]').forEach((item) => item.addEventListener('click', () => {
  document.querySelectorAll('.nav-item[data-view]').forEach((other) => other.classList.remove('is-active'));
  item.classList.add('is-active');
  $('#view-title').textContent = item.textContent.trim();
}));

function planRows() {
  const title = $('.doc-heading h1').textContent.trim();
  const style = $('#style').selectedOptions[0].textContent;
  const citation = $('#citation').selectedOptions[0].textContent;
  const sections = [...document.querySelectorAll('.outline-item h2')].map((h) => h.textContent).join('、');
  return [
    ['输入范围', `“${title}” · ${document.querySelectorAll('.outline-item').length} 个章节`],
    ['结构校验', `检查标题层级、章节完整性与引用占位；保留已有文献而不删除重排。`],
    ['输出规范', selectedOutput === '论文排版' ? `${style}；${citation}` : '12–14 页演示结构：问题、证据、方法、发现与建议。'],
    ['将要生成', selectedOutput === '论文排版' ? '规范 Markdown 文稿、参考文献占位、版式检查清单。' : '可编辑 PPT 大纲、逐页讲述要点和视觉建议。'],
    ['章节覆盖', sections],
  ];
}

$('#generate').addEventListener('click', async () => {
  const generate = $('#generate');
  const title = $('.doc-heading h1').textContent.trim();
  const outline = [...document.querySelectorAll('.outline-item')]
    .map((item) => `${item.querySelector('h2').textContent}：${item.querySelector('p').textContent.trim()}`)
    .join('\n');
  generate.disabled = true;
  generate.textContent = '正在生成方案…';
  try {
    const response = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, outline, output: selectedOutput }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '生成失败。');
    latestAiPlan = result.content;
    $('#plan-title').textContent = `${selectedOutput} · AI 可审查方案`;
    $('#plan-content').innerHTML = `<div class="ai-result">${renderMarkdown(result.content)}</div>`;
    dialog.showModal();
  } catch (error) {
    $('#plan-title').textContent = '暂时无法生成';
    $('#plan-content').innerHTML = `<div class="plan-row"><strong>提示</strong><span>${escapeHtml(error.message)}</span></div>`;
    dialog.showModal();
  } finally {
    generate.disabled = false;
    generate.textContent = '生成可审查方案';
  }
});

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#039;', '"': '&quot;' }[character]));
}

function renderMarkdown(value) {
  let listOpen = false;
  const parts = String(value).split(/\r?\n/).map((line) => {
    const text = escapeHtml(line).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    if (/^#{1,3}\s+/.test(text)) {
      if (listOpen) { listOpen = false; return `</ul><h3>${text.replace(/^#{1,3}\s+/, '')}</h3>`; }
      return `<h3>${text.replace(/^#{1,3}\s+/, '')}</h3>`;
    }
    if (/^[-*]\s+/.test(text)) {
      const item = `<li>${text.replace(/^[-*]\s+/, '')}</li>`;
      if (!listOpen) { listOpen = true; return `<ul>${item}`; }
      return item;
    }
    if (!text) {
      if (listOpen) { listOpen = false; return '</ul>'; }
      return '';
    }
    if (listOpen) { listOpen = false; return `</ul><p>${text}</p>`; }
    return `<p>${text}</p>`;
  });
  if (listOpen) parts.push('</ul>');
  return parts.join('');
}

dialog.querySelectorAll('.close, .close-confirm').forEach((button) => button.addEventListener('click', () => dialog.close()));

function markdown() {
  const title = $('.doc-heading h1').textContent.trim();
  const parts = [...document.querySelectorAll('.outline-item')].map((item) => `## ${item.querySelector('h2').textContent}\n\n${item.querySelector('p').textContent.trim()}`).join('\n\n');
  const references = sortedReferences().map((reference, index) => formatReference(reference, index)).join('\n');
  return `# ${title}\n\n> 由 PaperCraft 本地工作台导出。\n\n${parts}\n\n## 参考文献\n\n${references || '[1] 待补充。'}\n`;
}

function draftData() {
  return {
    title: $('.doc-heading h1').textContent.trim(),
    selectedOutput,
    style: $('#style').value,
    layout: $('#layout').value,
    citation: $('#citation').value,
    exportOptions: [...document.querySelectorAll('.checks input')].map((input) => input.checked),
    references: activeReferences.map((reference) => ({ ...reference })),
    sections: [...document.querySelectorAll('.outline-item')].map((item, index) => ({
      heading: item.querySelector('h2').textContent.trim() || `第 ${index + 1} 节`,
      text: item.querySelector('p').textContent.trim() || '待补充内容。',
    })),
  };
}

function applyDraftSettings(draft) {
  const values = { style: LEGACY_STYLE_IDS[draft.style] || draft.style, layout: LEGACY_LAYOUT_IDS[draft.layout] || draft.layout, citation: LEGACY_CITATION_IDS[draft.citation] || draft.citation };
  ['style', 'layout', 'citation'].forEach((field) => { if (values[field] && [...$(`#${field}`).options].some((option) => option.value === values[field])) $(`#${field}`).value = values[field]; });
  if (Array.isArray(draft.exportOptions)) document.querySelectorAll('.checks input').forEach((input, index) => { if (typeof draft.exportOptions[index] === 'boolean') input.checked = draft.exportOptions[index]; });
  setSelectedOutput(draft.selectedOutput || '论文排版');
}

function resetHistory() {
  clearTimeout(historyTimer);
  undoStack = [JSON.stringify(snapshotEditor())];
  redoStack = [];
  updateHistoryButtons();
}

function saveDraft() {
  try {
    const record = currentDraftRecord();
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(record));
    const library = loadLibrary(); library[activeDraftId] = record; storeLibrary(library);
  } catch {
    saveLabel.textContent = '浏览器空间不足，草稿未保存';
  }
}

function restoreDraft() {
  try {
    const libraryDraft = loadLibrary()[activeDraftId];
    const draft = libraryDraft || JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY) || 'null');
    if (!draft?.title || !Array.isArray(draft.sections)) return;
    renderImportedDraft(draft, false);
    applyDraftSettings(draft);
    saveLabel.textContent = '已恢复本地草稿';
  } catch {
    localStorage.removeItem(DRAFT_STORAGE_KEY);
  }
}

function downloadDraft() {
  const blob = new Blob([latestAiPlan || markdown()], { type: 'text/markdown;charset=utf-8' });
  downloadBlob(blob, `${safeFilename($('.doc-heading h1').textContent)}-草稿.md`);
}
$('#download').addEventListener('click', downloadDraft);
$('#export').addEventListener('click', downloadDraft);

function safeFilename(value, fallback = 'papercraft') {
  const cleaned = String(value || '').replace(/[<>:"/\\|?*\x00-\x1F]/g, '-').replace(/[. ]+$/g, '').trim().slice(0, 80);
  return cleaned || fallback;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$('#backup-draft').addEventListener('click', () => {
  const backup = { format: 'papercraft-draft', version: 1, exportedAt: new Date().toISOString(), draft: draftData() };
  downloadBlob(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json;charset=utf-8' }), `${safeFilename(backup.draft.title)}-草稿备份.json`);
  showToast('草稿备份已下载。', 'success');
});

$('#draft-file').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('草稿备份不能超过 2 MB。');
    const backup = JSON.parse(await file.text());
    if (backup?.format !== 'papercraft-draft' || backup?.version !== 1 || !backup?.draft?.title || !Array.isArray(backup?.draft?.sections)) throw new Error('这不是有效的 PaperCraft 草稿备份。');
    renderImportedDraft(backup.draft, false);
    applyDraftSettings(backup.draft);
    resetHistory();
    saveDraft();
    showToast('草稿备份已恢复。', 'success');
  } catch (error) { showToast(error.message, 'error'); } finally { event.target.value = ''; }
});

$('#clear-draft').addEventListener('click', () => {
  if (!confirm('删除当前浏览器中保存的 PaperCraft 草稿？此操作无法撤销。')) return;
  localStorage.removeItem(DRAFT_STORAGE_KEY);
  const library = loadLibrary(); delete library[activeDraftId]; storeLibrary(library);
  showToast('浏览器中的草稿已删除；当前页面内容会保留到刷新前。', 'success');
  saveLabel.textContent = '本地草稿已清除';
});

function renderImportedDraft(data, dirty = true) {
  $('.doc-heading h1').textContent = data.title || '未命名草稿';
  activeReferences = Array.isArray(data.references) ? data.references.map((reference) => ({ ...reference })) : [];
  selectedSection = null;
  const outline = $('#outline');
  outline.replaceChildren();
  (data.sections || []).forEach((section, index) => {
    const row = document.createElement('section');
    row.className = 'outline-item';
    const drag = document.createElement('button');
    drag.className = 'drag';
    drag.type = 'button';
    drag.setAttribute('aria-label', '移动章节');
    drag.textContent = '⠿';
    const content = document.createElement('div');
    const heading = document.createElement('h2');
    heading.contentEditable = 'true';
    heading.spellcheck = false;
    heading.textContent = section.heading || `第 ${index + 1} 节`;
    const paragraph = document.createElement('p');
    paragraph.contentEditable = 'true';
    paragraph.spellcheck = false;
    paragraph.textContent = section.text || '待补充内容。';
    heading.addEventListener('input', markDirty);
    paragraph.addEventListener('input', markDirty);
    content.append(heading, paragraph);
    row.append(drag, content);
    prepareOutlineItem(row);
    outline.append(row);
  });
  updateStats();
  if (dirty) markDirty();
}

function parsePlainText(source, fallbackTitle) {
  const lines = source.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const titleLine = lines.find((line) => line.startsWith('# '));
  const title = titleLine ? titleLine.slice(2) : fallbackTitle.replace(/\.(md|txt)$/i, '');
  const body = lines.filter((line) => !line.startsWith('#'));
  return { title, sections: body.slice(0, 24).map((text, index) => ({ heading: `第 ${index + 1} 节`, text })) };
}

$('#source-file').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  const button = document.querySelector('.file-import');
  const extension = file.name.split('.').pop().toLowerCase();
  button.classList.add('is-loading');
  try {
    if (['md', 'txt'].includes(extension)) {
      renderImportedDraft(parsePlainText(await file.text(), file.name));
    } else if (['docx', 'pptx'].includes(extension)) {
      const response = await fetch(`/api/import?format=${extension}`, { method: 'POST', headers: { 'X-File-Name': encodeURIComponent(file.name) }, body: file });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '文件解析失败。');
      renderImportedDraft(result);
      showToast(result.importSummary || `已导入 ${result.sections?.length || 0} 个章节。`, 'success');
    } else {
      throw new Error('请选择 Markdown、TXT、DOCX 或 PPTX 文件。');
    }
  } catch (error) {
    alert(error.message);
  } finally {
    button.classList.remove('is-loading');
    event.target.value = '';
  }
});

async function exportOffice(format) {
  const title = $('.doc-heading h1').textContent.trim();
  const outline = [...document.querySelectorAll('.outline-item')]
    .map((item) => `${item.querySelector('h2').textContent}：${item.querySelector('p').textContent.trim()}`)
    .join('\n');
  const button = format === 'docx' ? $('#export-docx') : $('#export-pptx');
  const matchingButtons = [...document.querySelectorAll(format === 'docx' ? '#export-docx, #export-docx-direct' : '#export-pptx, #export-pptx-direct')];
  const defaultLabels = matchingButtons.map((item) => item.textContent);
  button.disabled = true;
  matchingButtons.forEach((item) => { item.disabled = true; item.textContent = `正在导出 ${format.toUpperCase()}…`; });
  try {
    const checks = document.querySelectorAll('.checks input');
    const response = await fetch(`/api/export/${format}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, outline, options: { style: $('#style').value, layout: $('#layout').value, citation: $('#citation').value, templateOverrides: templateOverride(), includeReferences: checks[0]?.checked, includeCharts: checks[1]?.checked, includeImages: checks[2]?.checked, includeSpeakerNotes: checks[3]?.checked, references: activeReferences } }) });
    if (!response.ok) throw new Error((await response.json()).error || `${format.toUpperCase()} 导出失败。`);
    const blob = await response.blob();
    downloadBlob(blob, `papercraft-${safeFilename(title)}.${format}`);
    showToast(`${format.toUpperCase()} 已导出（${Math.max(1, Math.round(blob.size / 1024))} KB）。`, 'success');
  } catch (error) { showToast(error.message, 'error'); } finally { matchingButtons.forEach((item, index) => { item.disabled = false; item.textContent = defaultLabels[index]; }); }
}

$('#export-docx').addEventListener('click', () => exportOffice('docx'));
$('#export-pptx').addEventListener('click', () => exportOffice('pptx'));
$('#export-docx-direct').addEventListener('click', () => exportOffice('docx'));
$('#export-pptx-direct').addEventListener('click', () => exportOffice('pptx'));

async function initialize() {
  await loadTemplates();
  restoreDraft();
  resetHistory();
  refreshSettings();
}

initialize();
