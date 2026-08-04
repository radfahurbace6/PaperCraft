import pptxgen from 'pptxgenjs';

const input = JSON.parse(await new Response(process.stdin).text());
const pptx = new pptxgen();
pptx.layout = 'LAYOUT_WIDE';
pptx.author = 'PaperCraft';
pptx.subject = 'PaperCraft 学术演示文稿';
pptx.company = 'PaperCraft';
pptx.lang = 'zh-CN';
pptx.theme = {
  headFontFace: 'Microsoft YaHei',
  bodyFontFace: 'Microsoft YaHei',
  lang: 'zh-CN',
};

const palette = { paper: 'FFF9EA', ink: '19120D', body: '3F4B61', accent: 'C2410C', page: '64748B' };
const sections = Array.isArray(input.sections) ? input.sections : [];
const options = input.options || {};

function addChrome(slide, page) {
  slide.background = { color: palette.paper };
  slide.addText('PaperCraft', { x: 0.62, y: 0.35, w: 2.3, h: 0.28, fontFace: 'Aptos Display', fontSize: 14, bold: true, color: palette.accent, margin: 0 });
  slide.addText(String(page), { x: 12.15, y: 7.0, w: 0.3, h: 0.2, fontSize: 10, color: palette.page, align: 'right', margin: 0 });
}

function addNotes(slide, notes) {
  if (options.includeSpeakerNotes !== false) slide.addNotes(`PaperCraft 演讲者备注\n${notes}`);
}

function addTitleSlide() {
  const slide = pptx.addSlide();
  addChrome(slide, 1);
  slide.addText(input.title || '未命名研究', { x: 0.62, y: 1.15, w: 10.8, h: 0.85, fontSize: 37, bold: true, color: palette.ink, margin: 0, fit: 'shrink' });
  slide.addText('研究问题、结构与下一步行动', { x: 0.7, y: 3.0, w: 8.8, h: 0.4, fontSize: 22, color: palette.body, margin: 0 });
  addNotes(slide, `开场：说明研究主题“${input.title || '未命名研究'}”，用一句话交代本次分享希望解决的问题。`);
}

function addAgendaSlide() {
  const slide = pptx.addSlide();
  addChrome(slide, 2);
  slide.addText('内容结构', { x: 0.62, y: 1.15, w: 4.5, h: 0.55, fontSize: 34, bold: true, color: palette.ink, margin: 0 });
  const entries = sections.map(([heading], index) => `${String(index + 1).padStart(2, '0')}   ${heading}`).join('\n');
  slide.addText(entries || '尚未添加章节。', { x: 0.72, y: 2.2, w: 9.8, h: 3.9, fontSize: 22, breakLine: false, color: palette.body, margin: 0.04, breakLine: false, fit: 'shrink', paraSpaceAfterPt: 14 });
  addNotes(slide, '过渡：按目录说明叙事顺序，并提示听众接下来会看到的问题、方法、证据与结论。');
}

function addSectionSlide(heading, body, page) {
  const slide = pptx.addSlide();
  addChrome(slide, page);
  slide.addText(heading, { x: 0.62, y: 1.15, w: 10.8, h: 0.7, fontSize: 34, bold: true, color: palette.ink, margin: 0, fit: 'shrink' });
  slide.addText(body || '待补充内容。', { x: 0.7, y: 3.0, w: 10.8, h: 2.2, fontSize: 22, color: palette.body, margin: 0.04, valign: 'mid', fit: 'shrink' });
  addNotes(slide, `本页重点：${heading}。\n讲述要点：${body || '请补充这一部分的论据、数据来源或实例。'}`);
}

function addFigurePlaceholder(page) {
  const slide = pptx.addSlide();
  addChrome(slide, page);
  slide.addText('图表与证据占位', { x: 0.62, y: 1.15, w: 8.5, h: 0.55, fontSize: 34, bold: true, color: palette.ink, margin: 0 });
  slide.addShape(pptx.ShapeType.rect, { x: 0.72, y: 2.1, w: 6.8, h: 3.6, fill: { color: 'F6E7D0' }, line: { color: 'C2410C', width: 1.2, dash: 'dash' } });
  slide.addText('在此插入图表、研究流程图或数据可视化', { x: 1.25, y: 3.55, w: 5.7, h: 0.3, fontSize: 18, color: palette.body, align: 'center', margin: 0 });
  slide.addText('建议：使用可验证的数据来源，并在备注中说明图表口径。', { x: 8.25, y: 2.45, w: 3.6, h: 1.6, fontSize: 19, color: palette.body, breakLine: false, margin: 0.03, fit: 'shrink' });
  addNotes(slide, '图表页：请替换占位框为真实图表，并说明数据来源、样本范围、时间区间与统计口径。');
}

function addImagePlaceholder(page) {
  const slide = pptx.addSlide();
  addChrome(slide, page);
  slide.addText('图片素材占位', { x: 0.62, y: 1.15, w: 8.5, h: 0.55, fontSize: 34, bold: true, color: palette.ink, margin: 0 });
  slide.addShape(pptx.ShapeType.rect, { x: 0.72, y: 2.05, w: 6.8, h: 3.7, fill: { color: 'F6E7D0' }, line: { color: 'C2410C', width: 1.2, dash: 'dash' } });
  slide.addText('在此插入研究现场、案例或示意图片', { x: 1.15, y: 3.58, w: 5.95, h: 0.3, fontSize: 18, color: palette.body, align: 'center', margin: 0 });
  slide.addText('请标明图片来源、授权状态与拍摄/制作时间；不要把示意图当作研究证据。', { x: 8.25, y: 2.45, w: 3.6, h: 1.9, fontSize: 19, color: palette.body, margin: 0.03, fit: 'shrink' });
  addNotes(slide, '图片页：图片应服务于本页论点。说明它展示的对象、来源与限制；如为示意图，请明确标注。');
}

function addReferencesSlide(page) {
  const slide = pptx.addSlide();
  addChrome(slide, page);
  slide.addText('参考资料', { x: 0.62, y: 1.15, w: 6.5, h: 0.55, fontSize: 34, bold: true, color: palette.ink, margin: 0 });
  slide.addText(`请按 ${options.citation || '所选引用规范'} 补充可核验来源。\n\n[1] 待补充。\n[2] 待补充。`, { x: 0.72, y: 2.25, w: 9.8, h: 2.5, fontSize: 21, color: palette.body, breakLine: false, margin: 0.03, fit: 'shrink' });
  addNotes(slide, '结束：回扣关键结论。参考资料须替换为可核验的真实来源后再对外分享。');
}

addTitleSlide();
if (sections.length > 1) addAgendaSlide();
const sectionStart = sections.length > 1 ? 3 : 2;
sections.forEach(([heading, body], index) => addSectionSlide(heading, body, sectionStart + index));
let nextPage = sectionStart + sections.length;
if (options.includeCharts) addFigurePlaceholder(nextPage++);
if (options.includeImages) addImagePlaceholder(nextPage++);
if (options.includeReferences !== false) addReferencesSlide(nextPage);
await pptx.writeFile({ fileName: input.output });
