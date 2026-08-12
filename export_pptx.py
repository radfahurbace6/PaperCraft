import json
import re
import sys
from pathlib import Path

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.util import Inches, Pt

from export_helpers import format_reference, sorted_references

sys.stdin.reconfigure(encoding='utf-8')
payload = json.loads(sys.stdin.read())

output = Path(payload['output'])
title = str(payload.get('title') or '未命名研究')
sections = payload.get('sections') or []
options = payload.get('options') or {}
template = options.get('template') or {}
style = template.get('pptx') or {}
layout = options.get('layout') or 'single'
citation = options.get('citation') or 'gbt7714'


def rgb(value, fallback):
    try:
        return RGBColor.from_string(str(value or fallback).lstrip('#'))
    except ValueError:
        return RGBColor.from_string(fallback)


palette = {
    'paper': rgb(style.get('paper'), 'FFF9EA'),
    'ink': rgb(style.get('ink'), '19120D'),
    'body': rgb(style.get('body'), '3F4B61'),
    'accent': rgb(style.get('accent'), 'C2410C'),
    'muted': rgb(style.get('muted'), '64748B'),
    'placeholder': rgb(style.get('placeholder'), 'F6E7D0'),
    'white': RGBColor(0xFF, 0xFF, 0xFF),
}
heading_font = str(style.get('headingFont') or 'Microsoft YaHei')
body_font = str(style.get('bodyFont') or 'Microsoft YaHei')

presentation = Presentation()
presentation.slide_width = Inches(13.333)
presentation.slide_height = Inches(7.5)
presentation.core_properties.author = 'PaperCraft'
presentation.core_properties.subject = 'PaperCraft 学术演示文稿'
presentation.core_properties.title = title
blank_layout = presentation.slide_layouts[6]


def add_text(slide, text, x, y, width, height, size=22, color=None,
             bold=False, align=PP_ALIGN.LEFT, vertical=MSO_ANCHOR.TOP,
             font=None):
    shape = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(width), Inches(height))
    frame = shape.text_frame
    frame.clear()
    frame.word_wrap = True
    frame.auto_size = MSO_AUTO_SIZE.TEXT_TO_FIT_SHAPE
    frame.margin_left = Inches(0.03)
    frame.margin_right = Inches(0.03)
    frame.margin_top = Inches(0.02)
    frame.margin_bottom = Inches(0.02)
    frame.vertical_anchor = vertical
    paragraph = frame.paragraphs[0]
    paragraph.text = str(text)
    paragraph.alignment = align
    paragraph.font.name = font or body_font
    paragraph.font.size = Pt(size)
    paragraph.font.bold = bold
    paragraph.font.color.rgb = color or palette['body']
    return shape


def add_rule(slide, x, y, width, color=None, height=0.025):
    line = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(width), Inches(height))
    line.fill.solid()
    line.fill.fore_color.rgb = color or palette['accent']
    line.line.fill.background()
    return line


def add_notes(slide, text):
    if options.get('includeSpeakerNotes', True):
        notes_frame = slide.notes_slide.notes_text_frame
        if notes_frame is not None:
            notes_frame.text = f'PaperCraft 演讲者备注\n{text}'


def add_chrome(slide, page):
    fill = slide.background.fill
    fill.solid()
    fill.fore_color.rgb = palette['paper']
    add_text(slide, template.get('label') or 'PaperCraft', 0.62, 0.3, 4.2, 0.3, 12, palette['accent'], True, font=heading_font)
    add_text(slide, f'{page:02d}', 12.15, 6.95, 0.5, 0.22, 10, palette['muted'], align=PP_ALIGN.RIGHT)


def new_slide(page):
    slide = presentation.slides.add_slide(blank_layout)
    add_chrome(slide, page)
    return slide


def paragraph_lines(body):
    chunks = [item.strip() for item in re.split(r'[。！？；\n]+', str(body or '')) if item.strip()]
    return chunks[:5] or ['待补充内容']


def add_title_slide():
    slide = new_slide(1)
    if layout == 'narrative':
        add_text(slide, '01', 0.65, 1.0, 1.3, 1.0, 56, palette['accent'], True, font=heading_font)
        add_text(slide, title, 2.1, 1.12, 9.8, 1.25, 34, palette['ink'], True, font=heading_font)
        add_rule(slide, 2.12, 2.65, 2.0)
        add_text(slide, '从研究问题出发，建立证据链并形成可执行结论', 2.1, 3.0, 8.6, 0.9, 21)
    else:
        add_rule(slide, 0.68, 1.08, 1.1, height=0.06)
        add_text(slide, title, 0.68, 1.45, 11.3, 1.2, 38, palette['ink'], True, font=heading_font)
        add_text(slide, '研究问题 · 方法路径 · 证据与结论', 0.72, 3.25, 8.8, 0.5, 21)
        add_text(slide, template.get('description') or '本地生成的学术汇报稿', 0.72, 5.65, 9.2, 0.35, 13, palette['muted'])
    add_notes(slide, f'开场：说明研究主题“{title}”，用一句话交代本次分享希望解决的问题。')


def add_agenda_slide():
    slide = new_slide(2)
    add_text(slide, '内容结构', 0.68, 0.98, 4.5, 0.65, 32, palette['ink'], True, font=heading_font)
    add_rule(slide, 0.7, 1.78, 1.15)
    entries = [(str(item[0] if item else f'第 {index + 1} 节')) for index, item in enumerate(sections[:8])]
    if layout == 'double':
        midpoint = (len(entries) + 1) // 2
        for column, group in enumerate((entries[:midpoint], entries[midpoint:])):
            text = '\n\n'.join(f'{index + 1 + column * midpoint:02d}  {heading}' for index, heading in enumerate(group)) or '尚未添加章节。'
            add_text(slide, text, 0.72 + column * 6.0, 2.2, 5.25, 3.8, 20)
    else:
        text = '\n'.join(f'{index + 1:02d}   {heading}' for index, heading in enumerate(entries)) or '尚未添加章节。'
        add_text(slide, text, 0.76, 2.15, 10.6, 3.9, 21)
    add_notes(slide, '过渡：按目录说明叙事顺序，并提示听众接下来会看到的问题、方法、证据与结论。')


def add_section_slide(heading, body, page, ordinal):
    slide = new_slide(page)
    lines = paragraph_lines(body)
    if layout == 'double':
        add_text(slide, heading, 0.68, 0.9, 11.3, 0.72, 31, palette['ink'], True, font=heading_font)
        add_rule(slide, 0.7, 1.75, 11.2, color=palette['placeholder'])
        midpoint = max(1, (len(lines) + 1) // 2)
        for column, group in enumerate((lines[:midpoint], lines[midpoint:])):
            if not group:
                continue
            add_text(slide, '\n\n'.join(f'• {item}' for item in group), 0.72 + column * 6.05, 2.12, 5.35, 3.9, 19)
        add_rule(slide, 6.38, 2.12, 0.025, color=palette['placeholder'], height=3.8)
    elif layout == 'narrative':
        add_text(slide, f'{ordinal:02d}', 0.65, 0.9, 1.2, 0.75, 40, palette['accent'], True, font=heading_font)
        add_text(slide, heading, 2.0, 0.98, 9.8, 0.75, 31, palette['ink'], True, font=heading_font)
        card = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(2.0), Inches(2.15), Inches(9.8), Inches(3.45))
        card.fill.solid(); card.fill.fore_color.rgb = palette['white']
        card.line.color.rgb = palette['placeholder']; card.line.width = Pt(1)
        add_text(slide, '\n\n'.join(lines), 2.42, 2.55, 8.9, 2.65, 21, vertical=MSO_ANCHOR.MIDDLE)
    else:
        add_text(slide, heading, 0.68, 0.98, 10.9, 0.72, 32, palette['ink'], True, font=heading_font)
        add_rule(slide, 0.7, 1.86, 1.2)
        add_text(slide, '\n\n'.join(f'• {item}' for item in lines), 0.78, 2.25, 10.8, 3.7, 20, vertical=MSO_ANCHOR.MIDDLE)
    add_notes(slide, f'本页重点：{heading}。\n讲述要点：{body or "请补充这一部分的论据、数据来源或实例。"}')


def add_placeholder(page, heading, label, guidance, notes):
    slide = new_slide(page)
    add_text(slide, heading, 0.68, 0.98, 8.5, 0.62, 32, palette['ink'], True, font=heading_font)
    shape = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(0.72), Inches(2.0), Inches(7.15), Inches(3.75))
    shape.fill.solid(); shape.fill.fore_color.rgb = palette['placeholder']
    shape.line.color.rgb = palette['accent']; shape.line.width = Pt(1.2)
    add_text(slide, label, 1.15, 3.55, 6.25, 0.45, 18, palette['ink'], align=PP_ALIGN.CENTER)
    add_text(slide, guidance, 8.35, 2.42, 3.8, 2.2, 18)
    add_notes(slide, notes)


def add_references_slide(page):
    slide = new_slide(page)
    heading = '参考文献' if citation != 'chicago17' else '参考书目'
    add_text(slide, heading, 0.68, 0.98, 6.5, 0.62, 32, palette['ink'], True, font=heading_font)
    add_rule(slide, 0.7, 1.83, 1.2)
    references = sorted_references(options.get('references'), citation)[:8]
    lines = [format_reference(reference, index, citation) for index, reference in enumerate(references)]
    if not lines:
        lines = ['待补充。请按所选引用规范完成校对。']
    add_text(slide, '\n\n'.join(lines), 0.76, 2.15, 11.2, 4.25, 16)
    add_notes(slide, '结束：回扣关键结论。参考资料须替换为可核验的真实来源后再对外分享。')


add_title_slide()
if len(sections) > 1:
    add_agenda_slide()

section_start = 3 if len(sections) > 1 else 2
for index, item in enumerate(sections):
    heading = str(item[0] if len(item) > 0 else f'第 {index + 1} 节')
    body = str(item[1] if len(item) > 1 else '待补充内容。')
    add_section_slide(heading, body, section_start + index, index + 1)

next_page = section_start + len(sections)
if options.get('includeCharts'):
    add_placeholder(next_page, '图表与证据', '插入图表、研究流程图或数据可视化', '标明数据来源、样本范围、时间区间与统计口径。', '图表页：替换占位框为真实图表，并解释口径与限制。')
    next_page += 1
if options.get('includeImages'):
    add_placeholder(next_page, '案例与图片', '插入研究现场、案例或示意图片', '标明图片来源、授权状态与制作时间；示意图不得冒充研究证据。', '图片页：说明对象、来源与限制；如为示意图，请明确标注。')
    next_page += 1
if options.get('includeReferences', True):
    add_references_slide(next_page)

presentation.save(output)
