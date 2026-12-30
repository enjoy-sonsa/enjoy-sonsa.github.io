#!/usr/bin/env python3
"""Validate generated Jekyll HTML and sitemap without contacting external sites."""
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit, unquote
import json
import re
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
        self.videos, self.sources = [], []
        self.content_type = ""
        self.feed(html)
    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "body":
            self.content_type = attrs.get("data-content-type", "")
        if tag == "a" and "href" in attrs:
            self.links.append(attrs["href"])
        if tag == "img" and "src" in attrs:
            self.images.append(attrs["src"])
        if tag == "iframe" and "src" in attrs:
            self.frames.append(attrs["src"])
        if tag == "video":
            self.videos.append(attrs)
        if tag == "source" and attrs.get("type") == "video/mp4":
            self.sources.append(attrs.get("src", ""))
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

def check_public_jpeg(file):
    """Reject EXIF/XMP, IPTC, comments and unknown APP metadata in published JPEGs.
    JFIF, ICC and Adobe colour tags may be retained for correct display.
    Check the markers before the first image scan, without altering the evidence.
    """
    data = file.read_bytes()
    if not data.startswith(b"\xff\xd8"):
        fail("Invalid JPEG: " + str(file.relative_to(root)))
        return
    i = 2
    while i + 4 <= len(data) and data[i] == 0xff:
        while i < len(data) and data[i] == 0xff:
            i += 1
        if i >= len(data):
            break
        marker = data[i]
        i += 1
        if marker in (0xda, 0xd9):
            return
        if marker == 0x01 or 0xd0 <= marker <= 0xd7:
            continue
        length = int.from_bytes(data[i:i + 2], "big")
        if length < 2 or i + length > len(data):
            fail("Malformed JPEG marker: " + str(file.relative_to(root)))
            return
        if marker == 0xfe or (0xe0 <= marker <= 0xef and marker not in (0xe0, 0xe2, 0xee)):
            fail("Private or unexpected JPEG metadata (review public copy): " + str(file.relative_to(root)))
            return
        i += length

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
if not {"/", "/articles/", "/notes/"}.issubset(paths):
    fail("Required sitemap entries missing")

article_files = sorted((root / "articles").glob("*/*/*/*/index.html"))
if not article_files:
    fail("No published article pages built")
public_case_paths, public_note_paths = set(), set()
for file in article_files:
    page_path = "/" + file.relative_to(root).parent.as_posix() + "/"
    html = file.read_text(encoding="utf-8")
    page = Page(html)
    if page.content_type == "information":
        public_note_paths.add(page_path)
        parent_path = "/notes/"
    elif page.content_type == "case":
        public_case_paths.add(page_path)
        parent_path = "/articles/"
    else:
        fail("Missing article content type: " + page_path)
        parent_path = "/articles/"
    if parent_path not in page.links:
        fail("Missing link back to correct archive: " + page_path)
    breadcrumb = next((node for node in page.structured if isinstance(node, dict) and node.get("@type") == "BreadcrumbList"), {})
    crumbs = breadcrumb.get("itemListElement", [])
    if len(crumbs) < 2 or local_path(crumbs[1].get("item", "")) != parent_path:
        fail("Incorrect content archive breadcrumb: " + page_path)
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
        if len(page.videos) != 1 or not all(k in page.videos[0] for k in ("controls", "playsinline")):
            fail("Existing case requires a single inline CCTV player")
        if page.sources != ["/assets/videos/sidewalk-fall/cctv.mp4"]:
            fail("Approved CCTV web video source missing or duplicated")
        if "https://drive.google.com/file/d/1mKEzr3gPZs2TK7CfnN7N_fwIvQ0yOgzK/view" not in page.links:
            fail("Original CCTV fallback link missing")
        if any("drive.google.com" in src for src in page.frames):
            fail("CCTV should not use the third-party iframe")
    if page_path == "/articles/2026/12/23/workshop-platform-slip-liability/":
        if youtube_frames != ["https://www.youtube-nocookie.com/embed/03tLuDtq0ps"]:
            fail("Workshop case YouTube embed missing or duplicated")
        if "&lt;iframe" in html or "include article-video.html" in html:
            fail("Workshop video template was not rendered")
        expected_photos = {f"/assets/images/workshop-platform-slip/photo-{i:02d}.jpg" for i in range(1, 11)}
        if len(page.images) != 10 or set(page.images) != expected_photos:
            fail("Workshop case must include its 10 approved photos")
        if len(page.videos) != 1 or not all(k in page.videos[0] for k in ("controls", "playsinline")):
            fail("Workshop case requires a single inline dashcam player")
        if page.sources != ["/assets/videos/workshop-platform-slip/dashcam.mp4"]:
            fail("Approved workshop dashcam source missing or duplicated")
        if any("drive.google.com" in src for src in page.frames + page.links):
            fail("Workshop case must not expose the private Drive original")
        if "45,819,000" not in html:
            fail("Workshop case settlement amount missing")
    expected_compensation = {
        "/articles/2026/12/22/commercial-sidewalk-fall-liability/": "33,390,000원",
        "/articles/2026/12/23/workshop-platform-slip-liability/": "45,819,000원",
        "/articles/2026/12/23/ski-resort-collision-liability/": "16,090,000원",
    }.get(page_path)
    if expected_compensation:
        expected_markup = '<strong class="case-compensation">' + expected_compensation + '</strong>'
        if html.count(expected_markup) != 1 or html.count('class="case-compensation"') != 1:
            fail("Final compensation missing, incorrect or duplicated: " + page_path)
    if 'class="case-summary-table"' in html:
        summary_amounts = re.findall(r'<strong class="case-compensation">([^<]+)</strong>', html)
        body_amounts = re.findall(r'<strong class="case-final-amount">([^<]+)</strong>', html)
        if len(summary_amounts) != 1 or len(body_amounts) != 1 or summary_amounts != body_amounts:
            fail("Final compensation summary and body must each have the same highlighted amount: " + page_path)
    if "include article-compensation.html" in html:
        fail("Final compensation template was not rendered: " + page_path)
    for src in page.sources:
        path = local_path(src, page_path)
        if not path or not file_for(path).is_file():
            fail("Missing published video: " + src)
    for src in page.images:
        path = local_path(src, page_path)
        if path and not file_for(path).is_file():
            fail("Missing article image: " + src)
        elif path and Path(path).suffix.lower() in (".jpg", ".jpeg"):
            check_public_jpeg(file_for(path))

for path in ("/", "/articles/", "/notes/"):
    page = Page(file_for(path).read_text(encoding="utf-8"))
    for src in page.links + page.images:
        target_path = local_path(src, path)
        if target_path and (target_path.startswith("/articles/") or target_path.startswith("/notes/") or target_path.startswith("/assets/") or target_path.endswith(".html")) and not file_for(target_path).is_file():
            fail("Broken internal link or image: " + src + " on " + path)
    if path in ("/articles/", "/notes/"):
        listed = {local_path(link, path) for link in page.links}
        expected = public_note_paths if path == "/notes/" else public_case_paths
        if listed & (public_case_paths | public_note_paths) != expected:
            fail("Archive does not link exactly its own published posts: " + path)
        if not {"/articles/", "/notes/"}.issubset(listed):
            fail("Missing archive navigation: " + path)
    elif "/notes/" not in page.links:
        fail("Homepage lacks a link to the guide archive")

# Discoverability regression checks for public pages and AI/search crawler guides.
from urllib.robotparser import RobotFileParser
import re

robots = (root / "robots.txt").read_text(encoding="utf-8")
rp = RobotFileParser()
rp.parse(robots.splitlines())
if "https://enjoysonsa.com/sitemap.xml" not in (rp.site_maps() or []):
    fail("robots.txt does not advertise the sitemap")
for agent in ("OAI-SearchBot", "ChatGPT-User", "Googlebot", "Bingbot", "Yeti", "Daum", "PerplexityBot", "Perplexity-User", "Claude-SearchBot", "Claude-User"):
    for url in urls + ["https://enjoysonsa.com/llms.txt"]:
        if not rp.can_fetch(agent, url):
            fail("Public URL blocked for " + agent + ": " + url)

guide = (root / "llms.txt").read_text(encoding="utf-8")
if "{{" in guide or "{%" in guide or guide.startswith("---"):
    fail("llms.txt contains unrendered template syntax")
guide_links = re.findall(r"\]\((https://enjoysonsa\.com/[^\s)]*)\)", guide)
guide_paths = {local_path(link) for link in guide_links}
for link in guide_links:
    if not file_for(local_path(link)).is_file():
        fail("Broken llms.txt reference: " + link)
public_article_paths = {"/" + file.relative_to(root).parent.as_posix() + "/" for file in article_files}
# Verify the public RSS feed used by search engines and feed readers.
from email.utils import parsedate_to_datetime

rss_file = root / "rss.xml"
if not rss_file.is_file():
    fail("RSS feed missing")
else:
    if rss_file.stat().st_size > 10 * 1024 * 1024:
        fail("RSS feed exceeds 10 MB")
    rss_text = rss_file.read_text(encoding="utf-8")
    try:
        rss = ET.fromstring(rss_text)
        channel = rss.find("channel")
        if rss.tag != "rss" or rss.get("version") != "2.0" or channel is None:
            fail("Invalid RSS 2.0 channel")
        else:
            if channel.findtext("link") != "https://enjoysonsa.com/" or not channel.findtext("title"):
                fail("Incorrect RSS channel metadata")
            entries = channel.findall("item")
            if len(entries) != min(20, len(public_article_paths)):
                fail("RSS must include up to 20 recent published articles")
            seen, dates = set(), []
            for item in entries:
                link = item.findtext("link", "")
                path = urlsplit(link).path
                if link != "https://enjoysonsa.com" + path or path not in public_article_paths:
                    fail("Non-canonical or unpublished RSS article: " + link)
                if link in seen or item.findtext("guid") != link:
                    fail("Duplicate or mismatched RSS article GUID: " + link)
                seen.add(link)
                if not item.findtext("title", "").strip():
                    fail("RSS article title missing: " + link)
                try:
                    dates.append(parsedate_to_datetime(item.findtext("pubDate", "")))
                except (ValueError, TypeError):
                    fail("Invalid RSS publication date: " + link)
                body = item.findtext("description", "")
                if not body.strip() or not re.search(r"<(?:p|h[1-6]|div|ul|ol)\b", body):
                    fail("Rendered RSS article body missing: " + link)
                if "{%" in body or "{{" in body:
                    fail("Unrendered article content in RSS: " + link)
                if re.search(r'(?:href|src|poster)="/(?:assets|articles)/', body):
                    fail("Relative article or asset URL in RSS: " + link)
                if path in public_article_paths:
                    # The feed must include a substantial rendered article body, not only a teaser.
                    html = file_for(path).read_text(encoding="utf-8")
                    article_match = re.search(r'<article class="article">\s*(.*?)\s*</article>', html, re.S)
                    if article_match:
                        article_body = article_match.group(1)
                        body_normalized = re.sub(r'\s+', ' ', body).strip()
                        rebuilt_article = re.sub(r'\s+', ' ', article_body).strip()
                        rebuilt_article = re.sub(r'(href|src|poster)="/', r'\1="https://enjoysonsa.com/', rebuilt_article)
                        if len(body_normalized) < min(500, len(rebuilt_article)) or body_normalized[:160] != rebuilt_article[:160]:
                            fail("RSS body differs from published article: " + link)
            if dates != sorted(dates, reverse=True):
                fail("RSS entries are not ordered by publication date")
            if len(public_article_paths) <= 20 and {urlsplit(v).path for v in seen} != public_article_paths:
                fail("RSS does not include all published articles")
    except ET.ParseError as exc:
        fail("Invalid RSS XML: " + str(exc))
    if not rp.can_fetch("Yeti", "https://enjoysonsa.com/rss.xml"):
        fail("RSS feed blocked for Naver crawler")

for path in {"/", "/liability-insurance.html", "/facility-liability.html", "/public-facility-liability.html", "/workers-compensation-liability.html", "/articles/", "/notes/", "/sitemap.xml"}:
    if path not in guide_paths:
        fail("Main route missing from llms.txt: " + path)
if len(guide_paths & public_article_paths) != min(30, len(public_article_paths)):
    fail("llms.txt must include the latest public articles (up to 30)")
if any(path and path.startswith("/admin") for path in guide_paths | paths):
    fail("Administration pages must not appear in discovery lists")

class SearchMetadata(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.meta = {}
        self.title = ""
        self.read_title = False
        self.feed(html)
    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "meta" and "name" in attrs:
            self.meta[attrs["name"].lower()] = attrs.get("content", "")
        if tag == "title":
            self.read_title = True
    def handle_data(self, data):
        if self.read_title:
            self.title += data
    def handle_endtag(self, tag):
        if tag == "title":
            self.read_title = False

person_id = "https://enjoysonsa.com/#person"
for path in paths:
    html = file_for(path).read_text(encoding="utf-8")
    metadata = SearchMetadata(html)
    page = Page(html)
    if not metadata.title.strip() or not metadata.meta.get("description", "").strip():
        fail("Missing title or description: " + path)
    if any("noindex" in metadata.meta.get(agent, "").lower() for agent in ("robots", "googlebot", "bingbot", "oai-searchbot")):
        fail("Noindex on public page: " + path)
    if page.canonicals != ["https://enjoysonsa.com" + path]:
        fail("Incorrect canonical for public page: " + path)
    if not page.structured:
        fail("Missing structured data: " + path)
    if path not in ("/", "/articles/", "/notes/", "/privacy.html", "/consultation.html"):
        article = next((node for node in page.structured if isinstance(node, dict) and node.get("@type") == "Article"), {})
        author = article.get("author", {})
        if author.get("@id") != person_id or author.get("name") != "이동윤":
            fail("Author entity mismatch: " + path)
        if path in public_article_paths and not any(node.get("@type") == "BreadcrumbList" for node in page.structured if isinstance(node, dict)):
            fail("Missing case breadcrumb data: " + path)

if "/consultation.html" in paths:
    consultation = Page(file_for("/consultation.html").read_text(encoding="utf-8"))
    for link in ("https://naver.me/xfbqvGF3", "tel:01028717188", "https://pf.kakao.com/_IBZAxj/chat", "/privacy.html"):
        if link not in consultation.links:
            fail("Missing consultation page link: " + link)
    if "/privacy.html" not in paths:
        fail("Privacy policy missing from sitemap")
    for path in ["/", "/liability-insurance.html", "/facility-liability.html", "/public-facility-liability.html", "/workers-compensation-liability.html"] + sorted(public_article_paths):
        page = Page(file_for(path).read_text(encoding="utf-8"))
        if "/consultation.html" not in page.links or "/privacy.html" not in page.links:
            fail("Missing consultation or privacy link on " + path)

home = Page(file_for("/").read_text(encoding="utf-8"))
home_graph = [node for schema in home.structured if isinstance(schema, dict) for node in schema.get("@graph", [])]
if not any(node.get("@type") == "Person" and node.get("@id") == person_id for node in home_graph):
    fail("Homepage author entity missing")
for path, expected in (("/articles/", public_case_paths), ("/notes/", public_note_paths)):
    collection = next((node for node in Page(file_for(path).read_text(encoding="utf-8")).structured if isinstance(node, dict) and node.get("@type") == "CollectionPage"), {})
    item_list = collection.get("mainEntity", {})
    items = item_list.get("itemListElement", [])
    if collection.get("url") != "https://enjoysonsa.com" + path or item_list.get("numberOfItems") != len(expected) or {local_path(item.get("url", "")) for item in items} != expected:
        fail("Structured archive does not match its published posts: " + path)
if public_case_paths | public_note_paths != public_article_paths or public_case_paths & public_note_paths:
    fail("Public case and information article classification mismatch")
admin = root / "admin" / "index.html"
if admin.exists() and "noindex" not in SearchMetadata(admin.read_text(encoding="utf-8")).meta.get("robots", "").lower():
    fail("Administration page must remain noindex")

if errors:
    print("\n".join(errors), file=sys.stderr)
    raise SystemExit(1)
print(f"Validated {len(urls)} sitemap URLs and {len(article_files)} articles, including canonical URLs, structured data, local images, consultation links, search crawler access, author identity, RSS and llms.txt.")
