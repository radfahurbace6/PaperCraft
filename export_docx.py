import json
import sys
from pathlib import Path

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

from export_helpers import format_reference, sorted_references

sys.stdin.reconfigure(encoding='utf-8')
payload = json.loads(sys.stdin.read())


def set_east_asia(run, font_name):
    run.font.name = font_name
    run._element.get_or_add_rPr().rFonts.set(qn('w:eastAsia'), font_name)


def set_style_font(style, font_name, size, bold=False):
    style.font.name = font_name
    style._element.get_or_add_rPr().rFonts.set(qn('w:eastAsia'), font_name)
    style.font.size = Pt(size)
    style.font.bold = bold


def add_field(paragraph, instruction, cached_text=None):
    field = OxmlElement('w:fldSimple')
    field.set(qn('w:instr'), instruction)
    if cached_text is not None:
        run = OxmlElement('w:r')
        text = OxmlElement('w:t')
        text.text = str(cached_text)
        run.append(text)
        field.append(run)
    paragraph._p.append(field)


def add_centered(document, text, size, font, bold=False, before=0, after=0, color=None):
    paragraph = document.add_paragraph()
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    paragraph.paragraph_format.space_before = Pt(before)
    paragraph.paragraph_format.space_after = Pt(after)
    run = paragraph.add_run(text)
    set_east_asia(run, font)
    run.font.size = Pt(size)
    run.bold = bold
    if color:
        run.font.color.rgb = RGBColor.from_string(color)
    return paragraph


def set_columns(section, count):
    section_properties = section._sectPr
    columns = section_properties.find(qn('w:cols'))
    if columns is None:
        columns = OxmlElement('w:cols')
        section_properties.append(columns)
    columns.set(qn('w:num'), str(count))
    columns.set(qn('w:space'), '567')


out = Path(payload['output'])
title_text = str(payload.get('title') or '未命名研究')
sections = payload.get('sections') or []
options = payload.get('options') or {}
template = options.get('template') or {}
style = template.get('docx') or {}
body_font = str(style.get('bodyFont') or '宋体')
heading_font = str(style.get('headingFont') or '黑体')
body_size = float(style.get('bodySize') or 11)
line_spacing = float(style.get('lineSpacing') or 1.5)
accent = str(style.get('accent') or 'A94F36')
layout = options.get('layout') or 'single'
citation = options.get('citation') or 'gbt7714'

document = Document()
section = document.sections[0]
section.page_width = Cm(21)
section.page_height = Cm(29.7)
section.top_margin = Cm(float(style.get('marginTop') or 2.54))
section.bottom_margin = Cm(float(style.get('marginBottom') or 2.54))
section.left_margin = Cm(float(style.get('marginLeft') or 2.6))
section.right_margin = Cm(float(style.get('marginRight') or 2.6))
section.header_distance = Cm(1.25)
section.footer_distance = Cm(1.25)

normal = document.styles['Normal']
set_style_font(normal, body_font, body_size)
normal.paragraph_format.line_spacing = line_spacing
normal.paragraph_format.space_after = Pt(6)

heading1 = document.styles['Heading 1']
set_style_font(heading1, heading_font, float(style.get('h1Size') or 16), True)
heading1.font.color.rgb = RGBColor.from_string(accent)
heading1.paragraph_format.space_before = Pt(18)
heading1.paragraph_format.space_after = Pt(10)
heading1.paragraph_format.keep_with_next = True

heading2 = document.styles['Heading 2']
set_style_font(heading2, heading_font, float(style.get('h2Size') or 14), True)
heading2.paragraph_format.space_before = Pt(14)
heading2.paragraph_format.space_after = Pt(8)
heading2.paragraph_format.keep_with_next = True

meta_style = document.styles['PaperCraftMeta'] if 'PaperCraftMeta' in [item.name for item in document.styles] else document.styles.add_style('PaperCraftMeta', WD_STYLE_TYPE.PARAGRAPH)
set_style_font(meta_style, body_font, 9.5)

header = section.header.paragraphs[0]
header.alignment = WD_ALIGN_PARAGRAPH.CENTER
header_run = header.add_run(f"PaperCraft · {template.get('label') or '学术草稿'}")
set_east_asia(header_run, body_font)
header_run.font.size = Pt(9)

footer = section.footer.paragraphs[0]
footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
for text in ('第 ',):
    run = footer.add_run(text); set_east_asia(run, body_font); run.font.size = Pt(9)
add_field(footer, 'PAGE', '1')
run = footer.add_run(' 页'); set_east_asia(run, body_font); run.font.size = Pt(9)

add_centered(document, template.get('label') or '学术研究草稿', 16, heading_font, before=62, after=20, color=accent)
add_centered(document, title_text, 26, heading_font, True, after=28)
add_centered(document, '由 PaperCraft 本地工作台生成', 12, body_font, after=7)
add_centered(document, '请在提交前完成事实、引文与学校格式复核', 10.5, body_font)
document.add_page_break()

document.add_paragraph('摘要', style='Heading 1')
abstract_text = sections[0][1] if sections and len(sections[0]) > 1 else '请依据研究目的、方法、主要发现与结论补充摘要。'
abstract = document.add_paragraph(str(abstract_text))
abstract.paragraph_format.first_line_indent = None
keywords = document.add_paragraph()
keyword_label = keywords.add_run('关键词：'); set_east_asia(keyword_label, heading_font); keyword_label.bold = True
keyword_value = keywords.add_run('待补充；待补充；待补充'); set_east_asia(keyword_value, body_font)

document.add_paragraph('目录', style='Heading 1')
toc_note = document.add_paragraph('打开 Word 或 LibreOffice 后更新目录字段。', style='PaperCraftMeta')
add_field(toc_note, 'TOC \\o "1-3" \\h \\z \\u')

document.add_paragraph('正文', style='Heading 1')
if layout == 'double':
    body_section = document.add_section(WD_SECTION.CONTINUOUS)
    set_columns(body_section, 2)

for index, item in enumerate(sections):
    heading, text = item if len(item) >= 2 else (f'第 {index + 1} 节', str(item))
    if layout == 'narrative':
        marker = document.add_paragraph(style='PaperCraftMeta')
        marker.alignment = WD_ALIGN_PARAGRAPH.CENTER
        marker_run = marker.add_run(f'叙事节点 {index + 1:02d}')
        set_east_asia(marker_run, heading_font)
        marker_run.font.color.rgb = RGBColor.from_string(accent)
        marker_run.bold = True
        if index:
            marker.paragraph_format.page_break_before = True
    document.add_paragraph(str(heading), style='Heading 1')
    paragraph = document.add_paragraph(str(text) or '待补充内容。')
    paragraph.paragraph_format.first_line_indent = Cm(0.74 if citation != 'apa7' else 1.27)
    paragraph.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    if citation == 'apa7':
        paragraph.paragraph_format.line_spacing = 2.0

if layout == 'double':
    reference_section = document.add_section(WD_SECTION.CONTINUOUS)
    set_columns(reference_section, 1)

if options.get('includeReferences', True):
    document.add_paragraph('参考文献', style='Heading 1')
    references = sorted_references(options.get('references'), citation)
    lines = [format_reference(reference, index, citation) for index, reference in enumerate(references)] or ['[1] 待补充。请按所选引用规范完成校对。']
    for line in lines:
        reference_note = document.add_paragraph()
        run = reference_note.add_run(line); set_east_asia(run, body_font)
        reference_note.paragraph_format.left_indent = Cm(0.74)
        reference_note.paragraph_format.first_line_indent = Cm(-0.74)
        if citation == 'apa7':
            reference_note.paragraph_format.line_spacing = 2.0

meta = document.add_paragraph(style='PaperCraftMeta')
meta.add_run(f"导出模板：{template.get('label') or options.get('style')}；版式：{layout}；引用格式：{citation}。")

settings = document.settings.element
update_fields = OxmlElement('w:updateFields')
update_fields.set(qn('w:val'), 'true')
compat = settings.find(qn('w:compat'))
if compat is not None:
    settings.insert(settings.index(compat), update_fields)
else:
    settings.append(update_fields)
document.save(out)
