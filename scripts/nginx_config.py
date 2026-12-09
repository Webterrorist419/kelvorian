"""Сохранение сокетов своего виртуального хоста при обновлении шаблона."""
from dataclasses import dataclass


class NginxConfigError(ValueError):
    pass


@dataclass
class Token:
    value: str
    start: int
    end: int
    symbol: bool = False


@dataclass
class Directive:
    words: list
    start: int
    end: int
    children: list | None = None


def _tokens(text):
    offset = 0
    while offset < len(text):
        if text[offset].isspace():
            offset += 1
            continue
        if text[offset] == '#':
            end = text.find('\n', offset)
            offset = len(text) if end < 0 else end + 1
            continue
        start = offset
        if text[offset] in '{};':
            offset += 1
            yield Token(text[start:offset], start, offset, True)
            continue
        value, quote = '', None
        while offset < len(text):
            char = text[offset]
            if char == '\\':
                if offset + 1 >= len(text):
                    raise NginxConfigError('Незавершённое экранирование в конфигурации Nginx.')
                value += text[offset + 1]
                offset += 2
                continue
            if quote:
                if char == quote:
                    quote = None
                else:
                    value += char
                offset += 1
            elif char in '\"\'':
                quote = char
                offset += 1
            elif text.startswith('${', offset):
                end = text.find('}', offset + 2)
                if end < 0:
                    raise NginxConfigError('Незавершённая переменная Nginx.')
                value += text[offset:end + 1]
                offset = end + 1
            elif char.isspace() or char in '{};#':
                break
            else:
                value += char
                offset += 1
        if quote:
            raise NginxConfigError('Незакрытые кавычки в конфигурации Nginx.')
        yield Token(value, start, offset)


def _parse(text):
    tokens = iter(_tokens(text))

    def block(nested=False):
        directives, words = [], []
        for token in tokens:
            if token.symbol and token.value in (';', '{'):
                if not words:
                    raise NginxConfigError('Не удалось разобрать конфигурацию Nginx.')
                children = None
                end = token.end
                if token.value == '{':
                    children, end = block(True)
                directives.append(Directive([word.value for word in words], words[0].start, end, children))
                words = []
            elif token.symbol and token.value == '}':
                if words or not nested:
                    raise NginxConfigError('Некорректные скобки в конфигурации Nginx.')
                return directives, token.end
            else:
                words.append(token)
        if nested or words:
            raise NginxConfigError('Незавершённая конфигурация Nginx.')
        return directives, len(text)

    return block()[0]


def _line_span(text, directive):
    start, end = directive.start, directive.end
    line = text.rfind('\n', 0, start) + 1
    if not text[line:start].strip():
        start = line
    line_end = text.find('\n', end)
    if line_end < 0:
        line_end = len(text)
    tail = text[end:line_end].lstrip()
    if not tail or tail.startswith('#'):
        end = min(len(text), line_end + 1)
    return start, end


def _servers(text):
    result = {}
    for server in _parse(text):
        if server.words != ['server'] or server.children is None:
            continue
        listens = [d for d in server.children if d.words[0] == 'listen' and d.children is None]
        if not listens:
            raise NginxConfigError('В блоке server нет явных listen. Обновление остановлено; конфигурация сохранена.')
        legacy_tls = any(d.words == ['ssl', 'on'] for d in server.children)
        groups = {}
        for directive in listens:
            tls = bool(set(directive.words[2:]) & {'ssl', 'quic'}) or legacy_tls
            # Без флага ssl один сертификат не превращает HTTP-сокет в HTTPS.
            role = 'https' if tls else 'http'
            groups.setdefault(role, []).append(directive)
        for role, directives in groups.items():
            if role in result:
                raise NginxConfigError('Несколько блоков server одного протокола: не удалось однозначно сохранить listen. Конфигурация не изменена.')
            result[role] = (server, directives)
    if not result:
        raise NginxConfigError('В конфигурации Kelvorian не найдены блоки server. Обновление остановлено.')
    return result


def preserve_listens(template, existing):
    """Обновить содержимое server, не добавляя и не меняя существующие listen.

    Разбираются только прямые директивы server: комментарии, строки и вложенные
    location не могут выдать себя за listen. Неоднозначный файл не изменяется.
    """
    old, new = _servers(existing), _servers(template)
    if 'https' not in old:
        raise NginxConfigError('Не найден HTTPS-блок с listen ssl. Обновление остановлено; проверьте конфигурацию Kelvorian.')
    edits = []
    for role, (server, directives) in new.items():
        if role not in old:
            start, end = _line_span(template, server)
            edits.append((start, end, ''))
            continue
        raw = []
        for directive in old[role][1]:
            start, end = _line_span(existing, directive)
            value = existing[start:end]
            raw.append(value if value.endswith('\n') else value + '\n')
        for index, directive in enumerate(directives):
            start, end = _line_span(template, directive)
            edits.append((start, end, ''.join(raw) if index == 0 else ''))
    for start, end, value in sorted(edits, reverse=True):
        template = template[:start] + value + template[end:]
    return template
