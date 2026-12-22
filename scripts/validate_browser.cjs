// Browser smoke checks for the locally built site; never contact external services.
const { chromium } = require("playwright");
const { createServer } = require("node:http");
const { readFile, stat, mkdir } = require("node:fs/promises");
const { resolve, extname, sep } = require("node:path");
const assert = require("node:assert/strict");

const root = resolve(process.argv[2] || "_site");
const previewDir = process.argv[3] ? resolve(process.argv[3]) : null;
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
      assert.equal(await page.locator('main a[href*="blog.naver.com"]').count(),0);
      assert.equal(await page.locator('footer a[href="https://blog.naver.com/enjoy-sonsa"]').count(),1);
      assert.equal(await page.locator('.expertise-card').count(),4);
      assert(await page.locator('.case-highlight a[href="/articles/2026/12/22/commercial-sidewalk-fall-liability/"]').isVisible());
      assert(await page.locator(".hero-portrait img").evaluate(img=>img.complete && img.naturalWidth>0));
      const featureImage = await page.locator(".featured-case .case-image").boundingBox();
      const featureCopy = await page.locator(".featured-case .case-copy").boundingBox();
      assert(featureImage && featureCopy);
      if (width>760) assert(featureImage.x + featureImage.width <= featureCopy.x + 1, "Featured case image overlaps title");
      else assert(featureImage.y + featureImage.height <= featureCopy.y + 1, "Featured case image overlaps title on mobile");
      const mobileContact = page.locator(".mobile-contact");
      assert.equal(await mobileContact.isVisible(),width<=760);
      if (width<=760) assert.equal(await mobileContact.locator("a").count(),2);
      if (previewDir && [390,1440].includes(width)) {
        await mkdir(previewDir,{recursive:true});
        await page.locator('.case-image img').first().scrollIntoViewIfNeeded();
        await page.locator('.case-image img').first().evaluate(img => img.decode());
        await page.evaluate(()=>window.scrollTo({top:0,behavior:"instant"}));
        await page.screenshot({path:resolve(previewDir,"homepage-"+width+".png"),fullPage:true,animations:"disabled",style:".mobile-contact{visibility:hidden!important}"});
        await page.screenshot({path:resolve(previewDir,"first-screen-"+width+".png"),animations:"disabled"});
      }
      // Guide pages link to the internal case index with preselected categories.
      await page.locator('.expertise-card[href="/facility-liability.html"]').click();
      await page.waitForURL(origin+"/facility-liability.html");
      assert.equal(await page.locator('a[href*="blog.naver.com"]').count(),0);
      await page.getByRole("link",{name:"관련 보상 사례 보기"}).click();
      await page.waitForURL(url=>url.pathname==="/articles/" && url.searchParams.get("category")==="시설소유관리자배상책임");
      assert.equal(await page.locator("#article-category").inputValue(),"시설소유관리자배상책임");
      await page.goto(origin+"/");
      assert.equal(await page.locator('#contact a[href="https://pf.kakao.com/_IBZAxj/chat"]').count(),1);
      assert.equal(await page.locator('#contact a[href^="mailto:"]').count(),0);
      assert.equal(await page.locator("#contact h2").evaluate(el=>getComputedStyle(el).color),"rgb(255, 255, 255)");
      await page.getByRole("link",{name:"전체 보상 사례 보기"}).click();
      await page.waitForURL(origin + "/articles/");
      await fits("Article index");
      const input = page.getByRole("searchbox");
      if (previewDir && [390,1440].includes(width)) {
        await page.screenshot({path:resolve(previewDir,"cases-"+width+".png"),fullPage:true,animations:"disabled"});
      }
      await input.fill("보행로");
      assert(await page.locator("article.post:visible").count() >= 1);
      assert(await page.locator('article.post h2 a[href="/articles/2026/12/22/commercial-sidewalk-fall-liability/"]').isVisible());
      await input.fill("검색결과없음테스트");
      assert.equal(await page.locator("article.post:visible").count(),0);
      assert(await page.locator("#no-results").isVisible());
      await page.getByRole("button",{name:"전체 사례 보기"}).click();
      assert(await page.locator("article.post:visible").count() >= 1);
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
      console.log("PASS " + width + "px: redesigned homepage, internal guide links, searchable archive, article, images, video embeds, contact buttons; no horizontal overflow");
      await page.close();
    }
  } finally { if (browser) await browser.close(); server.close(); }
})().catch(err => { console.error(err); process.exitCode=1; });
