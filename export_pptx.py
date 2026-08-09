import json
import sys
from pathlib import Path

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.util import Inches, Pt

sys.stdin.reconfigure(encoding='utf-8')
payload = json.loads(sys.stdin.read())

output = Path(payload['output'])
title = str(payload.get('title') or '未命名研究')
sections = payload.get('sections') or []
options = payload.get('options') or {}

presentation = Presentation()
presentation.slide_width = Inches(13.333)
presentation.slide_height = Inches(7.5)
presentation.core_properties.author = 'PaperCraft'
presentation.core_properties.subject = 'PaperCraft 学术演示文稿'
presentation.core_properties.title = title

blank_layout = presentation.slide_layouts[6]
palette = {
    'paper': RGBColor(0xFF, 0xF9, 0xEA),
    'ink': RGBColor(0x19, 0x12, 0x0D),
    'body': RGBColor(0x3F, 0x4B, 0x61),
    'accent': RGBColor(0xC2, 0x41, 0x0C),
    'page': RGBColor(0x64, 0x74, 0x8B),
    'placeholder': RGBColor(0xF6, 0xE7, 0xD0),
}


def add_text(slide, text, x, y, width, height, size=22, color=None,
             bold=False, align=PP_ALIGN.LEFT, vertical=MSO_ANCHOR.TOP):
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
    paragraph.font.name = 'Microsoft YaHei'
    paragraph.font.size = Pt(size)
    paragraph.font.bold = bold
    paragraph.font.color.rgb = color or palette['body']
    return shape


def add_notes(slide, text):
    if options.get('includeSpeakerNotes', True):
        notes_frame = slide.notes_slide.notes_text_frame
        if notes_frame is not None:
            notes_frame.text = f'PaperCraft 演讲者备注\n{text}'


def add_chrome(slide, page):
    fill = slide.background.fill
    fill.solid()
    fill.fore_color.rgb = palette['paper']
    add_text(slide, 'PaperCraft', 0.62, 0.35, 2.3, 0.28, 14, palette['accent'], True)
    add_text(slide, str(page), 12.15, 7.0, 0.3, 0.2, 10, palette['page'], align=PP_ALIGN.RIGHT)


def new_slide(page):
    slide = presentation.slides.add_slide(blank_layout)
    add_chrome(slide, page)
    return slide


def add_title_slide():
    slide = new_slide(1)
    add_text(slide, title, 0.62, 1.15, 10.8, 0.85, 37, palette['ink'], True)
    add_text(slide, '研究问题、结构与下一步行动', 0.7, 3.0, 8.8, 0.4, 22)
    add_notes(slide, f'开场：说明研究主题“{title}”，用一句话交代本次分享希望解决的问题。')


def add_agenda_slide():
    slide = new_slide(2)
    add_text(slide, '内容结构', 0.62, 1.15, 4.5, 0.55, 34, palette['ink'], True)
    entries = '\n'.join(f'{index + 1:02d}   {item[0]}' for index, item in enumerate(sections))
    add_text(slide, entries or '尚未添加章节。', 0.72, 2.2, 9.8, 3.9, 22)
    add_notes(slide, '过渡：按目录说明叙事顺序，并提示听众接下来会看到的问题、方法、证据与结论。')


def add_section_slide(heading, body, page):
    slide = new_slide(page)
    add_text(slide, heading, 0.62, 1.15, 10.8, 0.7, 34, palette['ink'], True)
    add_text(slide, body or '待补充内容。', 0.7, 3.0, 10.8, 2.2, 22, vertical=MSO_ANCHOR.MIDDLE)
    add_notes(slide, f'本页重点：{heading}。\n讲述要点：{body or "请补充这一部分的论据、数据来源或实例。"}')


def add_placeholder(page, heading, label, guidance, notes):
    slide = new_slide(page)
    add_text(slide, heading, 0.62, 1.15, 8.5, 0.55, 34, palette['ink'], True)
    shape = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(0.72), Inches(2.1), Inches(6.8), Inches(3.6))
    shape.fill.solid()
    shape.fill.fore_color.rgb = palette['placeholder']
    shape.line.color.rgb = palette['accent']
    shape.line.width = Pt(1.2)
    add_text(slide, label, 1.15, 3.55, 5.95, 0.35, 18, align=PP_ALIGN.CENTER)
    add_text(slide, guidance, 8.25, 2.45, 3.6, 1.9, 19)
    add_notes(slide, notes)


def add_references_slide(page):
    slide = new_slide(page)
    add_text(slide, '参考资料', 0.62, 1.15, 6.5, 0.55, 34, palette['ink'], True)
    citation = options.get('citation') or '所选引用规范'
    add_text(slide, f'请按 {citation} 补充可核验来源。\n\n[1] 待补充。\n[2] 待补充。', 0.72, 2.25, 9.8, 2.5, 21)
    add_notes(slide, '结束：回扣关键结论。参考资料须替换为可核验的真实来源后再对外分享。')


add_title_slide()
if len(sections) > 1:
    add_agenda_slide()

section_start = 3 if len(sections) > 1 else 2
for index, item in enumerate(sections):
    heading = str(item[0] if len(item) > 0 else f'第 {index + 1} 节')
    body = str(item[1] if len(item) > 1 else '待补充内容。')
    add_section_slide(heading, body, section_start + index)

next_page = section_start + len(sections)
if options.get('includeCharts'):
    add_placeholder(
        next_page,
        '图表与证据占位',
        '在此插入图表、研究流程图或数据可视化',
        '建议：使用可验证的数据来源，并在备注中说明图表口径。',
        '图表页：请替换占位框为真实图表，并说明数据来源、样本范围、时间区间与统计口径。',
    )
    next_page += 1
if options.get('includeImages'):
    add_placeholder(
        next_page,
        '图片素材占位',
        '在此插入研究现场、案例或示意图片',
        '请标明图片来源、授权状态与拍摄/制作时间；不要把示意图当作研究证据。',
        '图片页：图片应服务于本页论点。说明它展示的对象、来源与限制；如为示意图，请明确标注。',
    )
    next_page += 1
if options.get('includeReferences', True):
    add_references_slide(next_page)

presentation.save(output)
