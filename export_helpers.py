def sorted_references(references, citation):
    items = [dict(item) for item in (references or []) if isinstance(item, dict)][:100]
    if citation in ('apa7', 'chicago17'):
        items.sort(key=lambda item: (str(item.get('authors') or '').casefold(), str(item.get('year') or ''), str(item.get('title') or '').casefold()))
    return items


def format_reference(reference, index, citation):
    authors = str(reference.get('authors') or '作者待补充').strip()
    title = str(reference.get('title') or '题名待补充').strip()
    source = str(reference.get('source') or '来源待补充').strip()
    year = str(reference.get('year') or '年份待补充').strip()
    if citation == 'apa7':
        text = f'{authors}. ({year}). {title}. {source}.'
    elif citation == 'chicago17':
        text = f'{authors}. {year}. “{title}.” {source}.'
    else:
        kind = {'book': 'M', 'web': 'EB/OL', 'article': 'J'}.get(reference.get('kind'), 'Z')
        text = f'[{index + 1}] {authors}. {title}[{kind}]. {source}, {year}.'
    if not reference.get('verified'):
        text += ' [待核验]'
    return text
