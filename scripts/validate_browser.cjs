// Browser smoke checks for the locally built site; never contact external services.
const { chromium } = require("playwright");
const { createServer } = require("node:http");
const { readFile, stat } = require("node:fs/promises");
const { resolve, extname, sep } = require("node:path");
const assert = require("node:assert/strict");

const root = resolve(process.argv[2] || "_site");
const mime = { ".html":"text/html; charset=utf-8", ".jpg":"image/jpeg", ".png":"image/png", ".webp":"image/webp", ".css":"text/css", ".js":"text/javascript", ".xml":"application/xml" };
const server = createServer(async (req, res) => {
  try {
    let file = resolve(root, "." + decodeURIComponent(new URL(req.url, "http://localhost").pathname));
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    if ((await stat(file)).isDirectory()) file = resolve(file, "index.html");
    res.writeHead(200, {"Content-Type":mime[extname(file)] || "application/octet-stream"});
    res.end(await readFile(file));
  } catch { res.writeHead(404).end("Not found"); }
});
(async () => {
  await new Promise(resolveReady => server.listen(0, "127.0.0.1", resolveReady));
  const origin = "http://127.0.0.1:" + server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    for (const width of [390, 768, 1440]) {
      const page = await browser.newPage({ viewport:{ width, height:850 } });
      await page.route("**/*", route => route.request().url().startsWith(origin + "/") ? route.continue() : route.abort());
      const fits = async (label) => {
        const size = await page.evaluate(() => ({scroll:document.documentElement.scrollWidth, viewport:window.innerWidth}));
        assert(size.scroll <= size.viewport + 1, label + " overflows at " + width + "px: " + JSON.stringify(size));
      };
      await page.goto(origin + "/");
      await fits("Homepage");
      assert.equal(await page.locator('#contact a[href="https://pf.kakao.com/_IBZAxj/chat"]').count(),1);
      assert.equal(await page.locator('#contact a[href^="mailto:"]').count(),0);
      assert.equal(await page.locator("#contact h2").evaluate(el=>getComputedStyle(el).color),"rgb(255, 255, 255)");
      await page.getByRole("link",{name:"홈페이지 보상 사례 전체 보기"}).click();
      await page.waitForURL(origin + "/articles/");
      await fits("Article index");
      const input = page.getByRole("searchbox");
      await input.fill("보행로");
      assert(await page.locator("article.post:visible").count() >= 1);
      assert(await page.locator('article.post h2 a[href="/articles/2026/12/22/commercial-sidewalk-fall-liability/"]').isVisible());
      await input.fill("검색결과없음테스트");
      assert.equal(await page.locator("article.post:visible").count(),0);
      assert(await page.locator("#no-results").isVisible());
      await input.fill("");
      await page.locator("#article-category").selectOption("시설소유관리자배상책임");
      assert(await page.locator("article.post:visible").count() >= 1);
      await page.locator('article.post h2 a[href="/articles/2026/12/22/commercial-sidewalk-fall-liability/"]').click();
      await page.waitForURL(origin + "/articles/2026/12/22/commercial-sidewalk-fall-liability/");
      await fits("Case detail");
      assert.equal(await page.locator("article img").count(),11);
      assert.equal(await page.locator('iframe[src="https://www.youtube-nocookie.com/embed/l68BVLShwJk"]').count(),1);
      assert.equal(await page.locator('iframe[src*="drive.google.com"]').count(),1);
      const gallery = page.locator(".case-gallery").first();
      const columns = await gallery.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length);
      assert.equal(columns, width <= 640 ? 1 : 2);
      const phone = page.locator('.contact-cta a[href="tel:01028717188"]');
      const kakao = page.locator('.contact-cta a[href="https://pf.kakao.com/_IBZAxj/chat"]');
      assert.equal(await phone.count(),1); assert.equal(await kakao.count(),1);
      for (const item of [phone,kakao]) {
        const bounds = await item.boundingBox();
        assert(bounds && bounds.height >= 44 && bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
      }
      console.log("PASS " + width + "px: homepage, filters, article, images, video embeds, contact buttons; no horizontal overflow");
      await page.close();
    }
  } finally { if (browser) await browser.close(); server.close(); }
})().catch(err => { console.error(err); process.exitCode=1; });
