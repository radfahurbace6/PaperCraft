const $ = (selector) => document.querySelector(selector);
const outputCards = document.querySelectorAll('.output-card');
const saveLabel = $('#save-label');
const dialog = $('#plan-dialog');
let selectedOutput = '论文排版';
let latestAiPlan = '';
let draggedOutlineItem = null;
const DRAFT_STORAGE_KEY = 'papercraft-draft-v1';

function markDirty() {
  saveLabel.textContent = '正在保存…';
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
}

document.querySelectorAll('.outline-item').forEach(prepareOutlineItem);

outputCards.forEach((card) => card.addEventListener('click', () => {
  outputCards.forEach((item) => { item.classList.remove('selected'); item.setAttribute('aria-checked', 'false'); });
  card.classList.add('selected');
  card.setAttribute('aria-checked', 'true');
  selectedOutput = card.dataset.output;
}));

document.querySelectorAll('.nav-item[data-view]').forEach((item) => item.addEventListener('click', () => {
  document.querySelectorAll('.nav-item[data-view]').forEach((other) => other.classList.remove('is-active'));
  item.classList.add('is-active');
  $('#view-title').textContent = item.textContent.trim();
}));

function planRows() {
  const title = $('.doc-heading h1').textContent.trim();
  const style = $('#style').value;
  const citation = $('#citation').value;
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
  return value.replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#039;', '"': '&quot;' }[character]));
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

document.querySelectorAll('.close, .close-confirm').forEach((button) => button.addEventListener('click', () => dialog.close()));

function markdown() {
  const title = $('.doc-heading h1').textContent.trim();
  const parts = [...document.querySelectorAll('.outline-item')].map((item) => `## ${item.querySelector('h2').textContent}\n\n${item.querySelector('p').textContent.trim()}`).join('\n\n');
  return `# ${title}\n\n> 由 PaperCraft 本地工作台导出。\n\n${parts}\n\n## 参考文献\n\n[1] 待补充。\n`;
}

function draftData() {
  return {
    title: $('.doc-heading h1').textContent.trim(),
    selectedOutput,
    style: $('#style').value,
    layout: $('#layout').value,
    citation: $('#citation').value,
    exportOptions: [...document.querySelectorAll('.checks input')].map((input) => input.checked),
    sections: [...document.querySelectorAll('.outline-item')].map((item, index) => ({
      heading: item.querySelector('h2').textContent.trim() || `第 ${index + 1} 节`,
      text: item.querySelector('p').textContent.trim() || '待补充内容。',
    })),
  };
}

function saveDraft() {
  try {
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draftData()));
  } catch {
    saveLabel.textContent = '浏览器空间不足，草稿未保存';
  }
}

function restoreDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_STORAGE_KEY) || 'null');
    if (!draft?.title || !Array.isArray(draft.sections)) return;
    renderImportedDraft(draft);
    ['style', 'layout', 'citation'].forEach((field) => { if (draft[field]) $(`#${field}`).value = draft[field]; });
    if (Array.isArray(draft.exportOptions)) document.querySelectorAll('.checks input').forEach((input, index) => { if (typeof draft.exportOptions[index] === 'boolean') input.checked = draft.exportOptions[index]; });
    const output = draft.selectedOutput || '论文排版';
    const card = [...outputCards].find((item) => item.dataset.output === output);
    if (card) card.click();
    saveLabel.textContent = '已恢复本地草稿';
  } catch {
    localStorage.removeItem(DRAFT_STORAGE_KEY);
  }
}

function downloadDraft() {
  const blob = new Blob([latestAiPlan || markdown()], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = 'papercraft-draft.md'; link.click();
  URL.revokeObjectURL(url);
}
$('#download').addEventListener('click', downloadDraft);
$('#export').addEventListener('click', downloadDraft);

function renderImportedDraft(data) {
  $('.doc-heading h1').textContent = data.title || '未命名草稿';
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
  markDirty();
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
  button.disabled = true;
  try {
    const checks = document.querySelectorAll('.checks input');
    const response = await fetch(`/api/export/${format}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, outline, options: { style: $('#style').value, layout: $('#layout').value, citation: $('#citation').value, includeReferences: checks[0]?.checked, includeCharts: checks[1]?.checked, includeImages: checks[2]?.checked, includeSpeakerNotes: checks[3]?.checked } }) });
    if (!response.ok) throw new Error((await response.json()).error || `${format.toUpperCase()} 导出失败。`);
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = `papercraft-${title}.${format}`; link.click(); URL.revokeObjectURL(url);
  } catch (error) { alert(error.message); } finally { button.disabled = false; }
}

$('#export-docx').addEventListener('click', () => exportOffice('docx'));
$('#export-pptx').addEventListener('click', () => exportOffice('pptx'));
$('#export-docx-direct').addEventListener('click', () => exportOffice('docx'));
$('#export-pptx-direct').addEventListener('click', () => exportOffice('pptx'));

restoreDraft();
