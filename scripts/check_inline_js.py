#!/usr/bin/env python3
"""Extract and syntax-check executable inline JavaScript from the game page."""
from html.parser import HTMLParser
from pathlib import Path
import subprocess
import tempfile

class Scripts(HTMLParser):
    def __init__(self):
        super().__init__()
        self.current = None
        self.parts = []
        self.items = []
    def handle_starttag(self, tag, attrs):
        if tag.lower() == "script":
            attrs = dict(attrs)
            kind = (attrs.get("type") or "").lower()
            if not kind or kind in ("text/javascript", "application/javascript", "module"):
                self.current = []
            else:
                self.current = None
    def handle_data(self, data):
        if self.current is not None:
            self.current.append(data)
    def handle_endtag(self, tag):
        if tag.lower() == "script" and self.current is not None:
            body = "".join(self.current).strip()
            if body:
                self.items.append(body)
            self.current = None

page = Path("crossborder-v1/index.html")
parser = Scripts()
parser.feed(page.read_text(encoding="utf-8"))
if not parser.items:
    raise SystemExit("No executable inline scripts found")
with tempfile.TemporaryDirectory() as tmp:
    for index, body in enumerate(parser.items, 1):
        target = Path(tmp) / f"inline-{index}.js"
        target.write_text(body, encoding="utf-8")
        result = subprocess.run(["node", "--check", str(target)], text=True, capture_output=True)
        if result.returncode:
            print(f"Inline script {index} failed syntax check:")
            print(result.stderr)
            raise SystemExit(result.returncode)
print(f"Passed: {len(parser.items)} inline JavaScript block(s) parsed successfully.")
