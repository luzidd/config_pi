#!/usr/bin/env python3
"""Check local Markdown links; no network requests or third-party dependencies."""

import argparse
import html
from pathlib import Path
import re
import sys
from urllib.parse import unquote, urlsplit


ROOT = Path(__file__).resolve().parent.parent


def mask_blocks(text):
    """Hide fenced/indented code and comments while preserving line numbers."""
    text = re.sub(r"<!--.*?-->", lambda match: re.sub(r"[^\n]", " ", match[0]), text, flags=re.S)
    lines = []
    fence = None
    for line in text.splitlines(keepends=True):
        marker = re.match(r"^ {0,3}(`{3,}|~{3,})(.*)$", line.rstrip("\n"))
        hidden = fence is not None
        if fence:
            if marker and marker[1][0] == fence[0] and len(marker[1]) >= len(fence) and not marker[2].strip():
                fence = None
        elif marker:
            fence = marker[1]
            hidden = True
        elif line.startswith(("    ", "\t")):
            hidden = True
        lines.append(re.sub(r"[^\n]", " ", line) if hidden else line)
    return "".join(lines)


def mask_inline_code(text):
    return re.sub(r"(`+)(?!`)(.+?)(?<!`)\1(?!`)", lambda match: re.sub(r"[^\n]", " ", match[0]), text, flags=re.S)


def destination(raw):
    raw = raw.strip()
    if raw.startswith("<"):
        end = raw.find(">")
        return raw[1:end] if end >= 0 else None
    depth = 0
    escaped = False
    for index, char in enumerate(raw):
        if escaped:
            escaped = False
            continue
        if char == "\\":
            escaped = True
        elif char == "(":
            depth += 1
        elif char == ")":
            depth -= 1
        elif char.isspace() and depth == 0:
            raw = raw[:index]
            break
    return re.sub(r"\\(.)", r"\1", raw)


def closing(text, start, opening, ending):
    depth = 0
    escaped = False
    for index in range(start, len(text)):
        char = text[index]
        if escaped:
            escaped = False
            continue
        if char == "\\":
            escaped = True
        elif char == opening:
            depth += 1
        elif char == ending:
            depth -= 1
            if depth == 0:
                return index
    return None


def reference_key(label):
    return " ".join(label.split()).casefold()


def links(text):
    """Yield (line, target, undefined reference) for links and images."""
    text = mask_inline_code(mask_blocks(text))
    references = {}
    definition = re.compile(r"^ {0,3}\[([^\]\n]+)\]:[ \t]*(.+)$", re.M)
    for match in definition.finditer(text):
        references.setdefault(reference_key(match[1]), destination(match[2]))
    text = definition.sub(lambda match: " " * len(match[0]), text)
    for index, char in enumerate(text):
        if char != "[" or (index and text[index - 1] == "\\"):
            continue
        end = closing(text, index, "[", "]")
        if end is None:
            continue
        label = text[index + 1:end]
        line = text.count("\n", 0, index) + 1
        following = end + 1
        if following < len(text) and text[following] == "(":
            finish = closing(text, following, "(", ")")
            if finish is not None:
                yield line, destination(text[following + 1:finish]), None
        elif following < len(text) and text[following] == "[":
            finish = closing(text, following, "[", "]")
            if finish is not None:
                key = reference_key(text[following + 1:finish] or label)
                yield line, references.get(key), key if key not in references else None
        elif reference_key(label) in references:
            yield line, references[reference_key(label)], None


def anchors(text):
    text = mask_blocks(text)
    result = set(re.findall(r'<(?:a|h[1-6])\b[^>]*\bid=["\']([^"\']+)["\']', text, re.I))
    counts = {}
    lines = text.splitlines()
    for index, line in enumerate(lines):
        heading = re.match(r"^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$", line)
        title = heading[1] if heading else None
        if title is None and index + 1 < len(lines) and line.strip() and re.fullmatch(r" {0,3}(?:=+|-+)\s*", lines[index + 1]):
            title = line.strip()
        if title is None:
            continue
        title = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", title)
        title = re.sub(r"<[^>]+>", "", title)
        slug = re.sub(r"[^\w\- ]", "", html.unescape(title).lower()).replace(" ", "-")
        candidate = slug
        while candidate in counts:
            counts[slug] = counts.get(slug, 0) + 1
            candidate = f"{slug}-{counts[slug]}"
        counts[candidate] = 0
        result.add(candidate)
    return result


def check(files):
    errors = []
    checked = 0
    anchor_cache = {}
    for source in files:
        try:
            text = source.read_text(encoding="utf-8")
        except (OSError, UnicodeError) as error:
            errors.append(f"{source}: cannot read document: {error}")
            continue
        for line, target, undefined in links(text):
            location = f"{source}:{line}"
            if undefined:
                errors.append(f"{location}: undefined reference [{undefined}]")
                continue
            if target is None:
                continue
            try:
                url = urlsplit(html.unescape(target))
                if url.scheme or url.netloc:
                    continue
                if url.path.startswith("/"):
                    errors.append(f"{location}: root-relative link needs a site root: {target}")
                    continue
                path = source.parent / unquote(url.path) if url.path else source
                checked += 1
                if not path.exists():
                    errors.append(f"{location}: missing target: {target}")
                elif url.fragment and path.suffix.lower() in {".md", ".markdown"}:
                    resolved = path.resolve()
                    if resolved not in anchor_cache:
                        anchor_cache[resolved] = anchors(path.read_text(encoding="utf-8"))
                    if unquote(url.fragment) not in anchor_cache[resolved]:
                        errors.append(f"{location}: missing anchor: {target}")
            except (OSError, UnicodeError, ValueError) as error:
                errors.append(f"{location}: cannot check {target!r}: {error}")
    for error in errors:
        print(error, file=sys.stderr)
    print(f"Checked {checked} local links in {len(files)} documents; {len(errors)} errors.")
    return 1 if errors else 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", nargs="*", type=Path, help="Markdown files (default: repository README.md and docs/*.md)")
    args = parser.parse_args()
    files = args.files or [ROOT / "README.md", *sorted((ROOT / "docs").glob("*.md"))]
    return check(files)


if __name__ == "__main__":
    sys.exit(main())
