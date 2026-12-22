#!/usr/bin/env python3
"""Validate generated Jekyll HTML and sitemap without contacting external sites."""
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit, unquote
import json
import sys
import xml.etree.ElementTree as ET

root = Path(sys.argv[1] if len(sys.argv) > 1 else "_site").resolve()
host = "enjoysonsa.com"
errors = []

def fail(message):
    errors.append(message)

def local_path(url, base="/"):
    from urllib.parse import urljoin
    p = urlsplit(urljoin("https://" + host + base, url))
    if p.scheme not in ("http", "https") or p.netloc != host:
        return None
    return unquote(p.path)

def file_for(path):
    target = root / path.lstrip("/")
    if target.is_dir() or path.endswith("/"):
        return target / "index.html"
    return target

class Page(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.links, self.images, self.frames, self.canonicals, self.structured = [], [], [], [], []
        self.in_json = False
        self.buffer = ""
        self.feed(html)
    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "a" and "href" in attrs:
            self.links.append(attrs["href"])
        if tag == "img" and "src" in attrs:
            self.images.append(attrs["src"])
        if tag == "iframe" and "src" in attrs:
            self.frames.append(attrs["src"])
        if tag == "link" and attrs.get("rel") == "canonical":
            self.canonicals.append(attrs.get("href"))
        if tag == "script" and attrs.get("type") == "application/ld+json":
            self.in_json = True
            self.buffer = ""
    def handle_data(self, data):
        if self.in_json:
            self.buffer += data
    def handle_endtag(self, tag):
        if tag == "script" and self.in_json:
            self.in_json = False
            try:
                self.structured.append(json.loads(self.buffer))
            except ValueError as exc:
                fail("Invalid JSON-LD: " + str(exc))

sitemap = root / "sitemap.xml"
text = sitemap.read_text(encoding="utf-8")
if "{{" in text or "{%" in text:
    fail("Sitemap contains unrendered Liquid")
ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
urls = [v.text.strip() for v in ET.fromstring(text).findall("sm:url/sm:loc", ns) if v.text]
paths = set()
for url in urls:
    p = urlsplit(url)
    if p.scheme != "https" or p.netloc != host or p.query or p.fragment:
        fail("Invalid sitemap URL: " + url)
        continue
    path = unquote(p.path)
    if path in paths:
        fail("Duplicate sitemap URL: " + url)
    paths.add(path)
    if not file_for(path).is_file():
        fail("Missing sitemap page: " + path)
if "/" not in paths or "/articles/" not in paths:
    fail("Required sitemap entries missing")

article_files = sorted((root / "articles").glob("*/*/*/*/index.html"))
if not article_files:
    fail("No published article pages built")
for file in article_files:
    page_path = "/" + file.relative_to(root).parent.as_posix() + "/"
    html = file.read_text(encoding="utf-8")
    page = Page(html)
    if page_path not in paths:
        fail("Article missing from sitemap: " + page_path)
    if len(page.canonicals) != 1 or local_path(page.canonicals[0]) != page_path:
        fail("Invalid article canonical: " + page_path)
    if not any(isinstance(node, dict) and node.get("@type") == "Article" for node in page.structured):
        fail("Article schema missing: " + page_path)
    for contact in ("tel:01028717188", "https://pf.kakao.com/_IBZAxj/chat"):
        if page.links.count(contact) != 1:
            fail("Expected exactly one consultation link: " + page_path + " " + contact)
    if any(link.startswith("mailto:") for link in page.links):
        fail("Unexpected email link in article: " + page_path)
    youtube_frames = [src for src in page.frames if "youtube-nocookie.com/embed/" in src]
    if len(youtube_frames) != len(set(youtube_frames)):
        fail("Duplicate YouTube video: " + page_path)
    if page_path == "/articles/2026/12/22/commercial-sidewalk-fall-liability/":
        if youtube_frames != ["https://www.youtube-nocookie.com/embed/l68BVLShwJk"]:
            fail("Existing case YouTube embed missing or duplicated: " + repr(youtube_frames))
        if "&lt;iframe" in html or "include article-video.html" in html:
            fail("Video template appeared as escaped code instead of embedded HTML")
        if len(page.images) != 11:
            fail("Existing case must include its 11 approved photos")
    for src in page.images:
        path = local_path(src, page_path)
        if path and not file_for(path).is_file():
            fail("Missing article image: " + src)

for path in ("/", "/articles/"):
    page = Page(file_for(path).read_text(encoding="utf-8"))
    for src in page.links + page.images:
        target_path = local_path(src, path)
        if target_path and (target_path.startswith("/articles/") or target_path.startswith("/assets/") or target_path.endswith(".html")) and not file_for(target_path).is_file():
            fail("Broken internal link or image: " + src + " on " + path)
    if path == "/articles/":
        listed = {local_path(link, path) for link in page.links}
        for file in article_files:
            article_path = "/" + file.relative_to(root).parent.as_posix() + "/"
            if article_path not in listed:
                fail("Article not linked from index: " + article_path)

if errors:
    print("\n".join(errors), file=sys.stderr)
    raise SystemExit(1)
print(f"Validated {len(urls)} sitemap URLs and {len(article_files)} articles, including canonical URLs, structured data, local images and consultation links.")
