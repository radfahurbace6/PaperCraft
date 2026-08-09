import json
import sys
from pathlib import Path

from docx import Document
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt

sys.stdin.reconfigure(encoding='utf-8')
payload = json.loads(sys.stdin.read())


def set_east_asia(run, font_name):
    run.font.name = font_name
    run._element.rPr.rFonts.set(qn('w:eastAsia'), font_name)


def set_style_font(style, font_name, size, bold=False):
    style.font.name = font_name
    style._element.rPr.rFonts.set(qn('w:eastAsia'), font_name)
    style.font.size = Pt(size)
    style.font.bold = bold


def add_field(paragraph, instruction):
    field = OxmlElement('w:fldSimple')
    field.set(qn('w:instr'), instruction)
    paragraph._p.append(field)


def add_centered(document, text, size, font='黑体', bold=False, before=0, after=0):
    paragraph = document.add_paragraph()
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    paragraph.paragraph_format.space_before = Pt(before)
    paragraph.paragraph_format.space_after = Pt(after)
    run = paragraph.add_run(text)
    set_east_asia(run, font)
    run.font.size = Pt(size)
    run.bold = bold
    return paragraph


out = Path(payload['output'])
title_text = str(payload.get('title') or '未命名研究')
sections = payload.get('sections') or []
options = payload.get('options') or {}

document = Document()
section = document.sections[0]
section.page_width = Cm(21)
section.page_height = Cm(29.7)
section.top_margin = Cm(2.54)
section.bottom_margin = Cm(2.54)
section.left_margin = Cm(3.0)
section.right_margin = Cm(3.0)
section.header_distance = Cm(1.25)
section.footer_distance = Cm(1.25)

normal = document.styles['Normal']
set_style_font(normal, '宋体', 12)
normal.paragraph_format.line_spacing = 1.5
normal.paragraph_format.space_after = Pt(6)

heading1 = document.styles['Heading 1']
set_style_font(heading1, '黑体', 16, True)
heading1.paragraph_format.space_before = Pt(18)
heading1.paragraph_format.space_after = Pt(10)
heading1.paragraph_format.keep_with_next = True

heading2 = document.styles['Heading 2']
set_style_font(heading2, '黑体', 14, True)
heading2.paragraph_format.space_before = Pt(14)
heading2.paragraph_format.space_after = Pt(8)
heading2.paragraph_format.keep_with_next = True

if 'PaperCraftMeta' not in [style.name for style in document.styles]:
    meta_style = document.styles.add_style('PaperCraftMeta', WD_STYLE_TYPE.PARAGRAPH)
else:
    meta_style = document.styles['PaperCraftMeta']
set_style_font(meta_style, '宋体', 10.5)
meta_style.font.color.rgb = None

header = section.header.paragraphs[0]
header.alignment = WD_ALIGN_PARAGRAPH.CENTER
header_run = header.add_run('PaperCraft · 中文学术草稿')
set_east_asia(header_run, '宋体')
header_run.font.size = Pt(9)

footer = section.footer.paragraphs[0]
footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
footer_run = footer.add_run('第 ')
set_east_asia(footer_run, '宋体')
footer_run.font.size = Pt(9)
add_field(footer, 'PAGE')
footer_run = footer.add_run(' 页')
set_east_asia(footer_run, '宋体')
footer_run.font.size = Pt(9)

# 封面
add_centered(document, '学术研究草稿', 18, before=70, after=22)
add_centered(document, title_text, 26, bold=True, after=28)
add_centered(document, '由 PaperCraft 本地工作台生成', 12, font='宋体', after=7)
add_centered(document, '请在提交前完成事实、引文与学校格式复核', 10.5, font='宋体')
document.add_page_break()

# 摘要与目录占位：不调用模型、不虚构内容。
document.add_paragraph('摘要', style='Heading 1')
abstract_text = sections[0][1] if sections and len(sections[0]) > 1 else '请依据研究目的、方法、主要发现与结论补充摘要。'
document.add_paragraph(str(abstract_text))
keywords = document.add_paragraph()
keyword_label = keywords.add_run('关键词：')
set_east_asia(keyword_label, '黑体')
keyword_label.bold = True
keyword_value = keywords.add_run('待补充；待补充；待补充')
set_east_asia(keyword_value, '宋体')

document.add_paragraph('目录', style='Heading 1')
toc_note = document.add_paragraph('打开 Word 或 LibreOffice 后，可更新目录字段；当前草稿保留章节结构。', style='PaperCraftMeta')
add_field(toc_note, 'TOC \\o "1-3" \\h \\z \\u')

document.add_paragraph('正文', style='Heading 1')
for index, item in enumerate(sections):
    heading, text = item if len(item) >= 2 else (f'第 {index + 1} 节', str(item))
    document.add_paragraph(str(heading), style='Heading 1')
    paragraph = document.add_paragraph(str(text) or '待补充内容。')
    paragraph.paragraph_format.first_line_indent = Cm(0.74)
    paragraph.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY

if options.get('includeReferences', True):
    document.add_paragraph('参考文献', style='Heading 1')
    reference_note = document.add_paragraph()
    run = reference_note.add_run('[1] 待补充。请按所选引用规范完成校对。')
    set_east_asia(run, '宋体')
    reference_note.paragraph_format.left_indent = Cm(0.74)
    reference_note.paragraph_format.first_line_indent = Cm(-0.74)

meta = document.add_paragraph(style='PaperCraftMeta')
meta.add_run(f"导出规范：{options.get('style', '中文学术草稿')}；引用格式：{options.get('citation', 'GB/T 7714—2015')}。")

document.save(out)
