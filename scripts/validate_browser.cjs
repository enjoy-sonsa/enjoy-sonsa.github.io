// Browser smoke checks for the locally built site; never contact external services.
const { chromium } = require("playwright");
const { createServer } = require("node:http");
const { readFile, readdir, stat, mkdir } = require("node:fs/promises");
const { resolve, extname, sep } = require("node:path");
const assert = require("node:assert/strict");

const root = resolve(process.argv[2] || "_site");
const previewDir = process.argv[3] ? resolve(process.argv[3]) : null;
const mime = { ".html":"text/html; charset=utf-8", ".jpg":"image/jpeg", ".png":"image/png", ".webp":"image/webp", ".css":"text/css", ".js":"text/javascript", ".xml":"application/xml", ".mp4":"video/mp4" };
// Independently derive the most recent linked cases from the source front matter.
async function expectedVideoCases() {
  const dir = resolve("_posts");
  const filenames = await readdir(dir);
  const posts = [];
  for (const name of filenames) {
    const parts = /^(\d{4})-(\d{2})-(\d{2})-(.+)\.md$/.exec(name);
    if (!parts) continue;
    const source = await readFile(resolve(dir, name), "utf8");
    const front = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source)?.[1];
    if (!front) continue;
    const field = key => {
      const line = new RegExp("^" + key + ":[ \\t]*(.*?)[ \\t]*$", "m").exec(front)?.[1] || "";
      return line.replace(/^(["'])(.*)\1$/, "$2").trim();
    };
    const date = field("youtube_published_at");
    if (!field("youtube_url") || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (field("published") === "false" || field("content_type") === "information") continue;
    posts.push({
      date, url: "/articles/" + parts[1] + "/" + parts[2] + "/" + parts[3] + "/" + parts[4] + "/",
      amount: field("final_compensation"),
      label: field("final_compensation_label") || "최종 손해배상금"
    });
  }
  return posts.sort((a,b) => b.date.localeCompare(a.date) || a.url.localeCompare(b.url)).slice(0,4);
}
const server = createServer(async (req, res) => {
  try {
    let file = resolve(root, "." + decodeURIComponent(new URL(req.url, "http://localhost").pathname));
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    if ((await stat(file)).isDirectory()) file = resolve(file, "index.html");
    const body = await readFile(file);
    const type = mime[extname(file)] || "application/octet-stream";
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || "");
    if (range && extname(file) === ".mp4") {
      const start = Number(range[1]), end = Math.min(range[2] ? Number(range[2]) : body.length - 1, body.length - 1);
      if (start > end) { res.writeHead(416, {"Content-Range":"bytes */" + body.length}).end(); return; }
      res.writeHead(206, {"Content-Type":type, "Accept-Ranges":"bytes", "Content-Range":`bytes ${start}-${end}/${body.length}`, "Content-Length":end-start+1});
      res.end(body.subarray(start,end+1)); return;
    }
    res.writeHead(200, {"Content-Type":type, "Content-Length":body.length, ...(extname(file)===".mp4" ? {"Accept-Ranges":"bytes"} : {})});
    res.end(body);
  } catch { res.writeHead(404).end("Not found"); }
});
(async () => {
  await new Promise(resolveReady => server.listen(0, "127.0.0.1", resolveReady));
  const origin = "http://127.0.0.1:" + server.address().port;
  let browser;
  try {
    const expectedHomeCases = await expectedVideoCases();
    assert.equal(expectedHomeCases.length, 4, "Four linked cases with verified publication dates are required");
    browser = await chromium.launch({ headless: true });
    for (const width of [390, 768, 1440]) {
      const page = await browser.newPage({ viewport:{ width, height:850 } });
      await page.route("**/*", route => route.request().url().startsWith(origin + "/") ? route.continue() : route.abort());
      const fits = async (label) => {
        const size = await page.evaluate(() => ({scroll:document.documentElement.scrollWidth, viewport:window.innerWidth}));
        assert(size.scroll <= size.viewport + 1, label + " overflows at " + width + "px: " + JSON.stringify(size));
      };
      const verifyCompensation = async (expected) => {
        const amount = page.locator("article .case-compensation");
        assert.equal(await amount.count(), 1, "Final compensation must be highlighted once in the summary");
        const bodyAmount = page.locator("article .case-final-amount");
        assert.equal(await bodyAmount.count(), 1, "Final compensation must be highlighted once in the result paragraph");
        assert.equal((await bodyAmount.innerText()).trim(), expected);
        assert(await bodyAmount.evaluate(el => {
          const style = getComputedStyle(el), parent = getComputedStyle(el.parentElement);
          return style.color === "rgb(185, 28, 28)" && Math.abs(parseFloat(style.fontSize) - parseFloat(parent.fontSize)) < 0.01 && parseInt(style.fontWeight) >= 700;
        }), "Body final compensation highlight missing");
        assert.equal((await amount.innerText()).trim(), expected);
        assert(await amount.evaluate(el => {
          const style = getComputedStyle(el), parent = getComputedStyle(el.parentElement);
          return style.color === "rgb(185, 28, 28)" && Math.abs(parseFloat(style.fontSize) - parseFloat(parent.fontSize)) < 0.01 && parseInt(style.fontWeight) >= 700;
        }), "Final compensation style missing");
      };
      const verifyArticleTypography = async () => {
        const para=page.locator("article.article > p").first();
        assert(await para.evaluate(el=>{
          const s=getComputedStyle(el);
          return s.color==="rgb(16, 16, 16)" && parseFloat(s.fontSize)>=16.5 &&
            parseFloat(s.lineHeight)/parseFloat(s.fontSize)>=1.9 && parseFloat(s.letterSpacing)>=0.25 &&
            parseFloat(s.marginBottom)>=19;
        }), "Article reading typography not applied");
      };
      const verifyPhotoProtection = async (selector) => {
        const img = page.locator(selector).first();
        assert(await img.count(), "No photo for protection test: " + selector);
        assert(await img.evaluate(el => {
          const ctx = new MouseEvent("contextmenu", {bubbles:true,cancelable:true,button:2});
          const drag = new Event("dragstart", {bubbles:true,cancelable:true});
          el.dispatchEvent(ctx);
          el.dispatchEvent(drag);
          const style=getComputedStyle(el);
          return ctx.defaultPrevented && drag.defaultPrevented && !el.draggable && style.userSelect==="none";
        }), "Photo context menu, dragging or text selection not suppressed");
        assert(await page.locator("h1").evaluate(el => {
          const event=new MouseEvent("contextmenu", {bubbles:true,cancelable:true,button:2});
          el.dispatchEvent(event);
          return !event.defaultPrevented && getComputedStyle(el).userSelect!=="none";
        }), "Normal text/context menu must remain usable");
      };
      await page.goto(origin + "/");
      await fits("Homepage");
      await verifyPhotoProtection(".hero-portrait img");
      await verifyPhotoProtection(".case-image img");
      assert.equal((await page.locator(".hero-copy h1 span").innerText()).trim(),"즐기는 손해사정사");
      assert.equal((await page.locator(".hero-copy h1 em").innerText()).trim(),"이동윤");
      assert(await page.locator(".hero-copy h1 em").evaluate(el=>{const s=getComputedStyle(el);return s.color==="rgb(237, 199, 126)"&&parseFloat(s.fontSize)>parseFloat(getComputedStyle(el.parentElement).fontSize);}));
      assert.deepEqual(await page.locator(".about-emphasis").allTextContents(),["20년 이상","보상의 핵심"]);
      for(const el of await page.locator(".about-emphasis").all()) assert.equal(await el.evaluate(n=>getComputedStyle(n).color),"rgb(146, 102, 33)");
      const expectedCredentials = [["1종 손해사정사","제600000306호"],["신체손해사정사","제BD00002452호"],["손해평가사","제15-0180호"],["건축기사","제03201072952F호"]];
      assert.deepEqual(await page.locator(".qualification-list .credential-name").allTextContents(),expectedCredentials.map(x=>x[0]));
      assert.deepEqual(await page.locator(".qualification-list .credential-number").allTextContents(),expectedCredentials.map(x=>"자격번호 "+x[1]));
      const credentialSchema = await page.locator('script[type="application/ld+json"]').first().evaluate(el=>JSON.parse(el.textContent)["@graph"].find(x=>x["@type"]==="Person").hasCredential.map(x=>[x.name,x.identifier]));
      assert.deepEqual(credentialSchema,expectedCredentials,"Visible license details must agree with Person structured data");
      const verifyCredentialGallery = async () => {
        const details=page.locator(".credential-documents");
        assert(!(await details.evaluate(el=>el.open)),"Registration certificates must stay collapsed by default");
        await details.locator("summary").click();
        assert(await details.evaluate(el=>el.open));
        const images=await details.locator(".credential-gallery img").evaluateAll(async imgs=>{
          await Promise.all(imgs.map(async im=>{im.loading="eager";await im.decode();}));
          return imgs.map(im=>{const r=im.getBoundingClientRect();return {width:r.width,height:r.height,x:r.x,right:r.right,naturalWidth:im.naturalWidth,naturalHeight:im.naturalHeight};});
        });
        assert.equal(images.length,2);
        for(const im of images){assert(im.naturalWidth===1200&&im.naturalHeight===1660,"Registration certificate image invalid");assert(im.x>=0&&im.right<=await page.evaluate(()=>innerWidth)+1,"Certificate outside viewport");}
        assert(Math.abs(images[0].width-images[1].width)<=1&&Math.abs(images[0].height-images[1].height)<=1,"Registration certificate size mismatch");
        await fits("Expanded registration certificates");
        await details.locator("summary").click();
      };
      await verifyCredentialGallery();
      assert.equal(await page.locator("#resources").getAttribute("href"),"https://www.youtube.com/@enjoy-sonsa");
      assert.equal(await page.locator("#resources .youtube-icon").count(),1);
      assert(await page.locator("#resources img").evaluate(async im=>{im.loading="eager";await im.decode();return im.naturalWidth>0;}));
      assert(await page.locator("#resources .youtube-icon").evaluate(el=>getComputedStyle(el).backgroundColor==="rgb(255, 0, 51)"));
      assert.deepEqual(await page.locator(".case-highlights a.case-link").evaluateAll(links => links.map(a=>a.getAttribute("href"))), expectedHomeCases.map(p=>p.url), "Homepage must show the four latest linked videos by publication date");
      assert.deepEqual(await page.locator(".case-result strong").allTextContents(),expectedHomeCases.filter(p=>p.amount).map(p=>p.amount));
      assert.deepEqual(await page.locator(".case-result > span").allTextContents(),expectedHomeCases.filter(p=>p.amount).map(p=>p.label));
      assert(await page.locator(".case-result strong").first().evaluate(el=>getComputedStyle(el).color==="rgb(185, 28, 28)"));
      if(width===390){
        await page.setViewportSize({width:320,height:740});
        await fits("Brand homepage at 320px");
        await verifyCredentialGallery();
        await page.setViewportSize({width,height:850});
      }
      assert.equal(await page.locator('main a[href*="blog.naver.com"]').count(),0);
      assert.equal(await page.locator('footer a[href*="blog.naver.com"]').count(),0, "Retired Naver Blog links must not be displayed");
      assert.equal(await page.locator('footer a[href="https://www.youtube.com/@enjoy-sonsa"]').count(),1);
      assert.equal(await page.locator('.expertise-card').count(),4);
      const specialtyPanels = page.locator('.expertise-panel');
      assert.equal(await specialtyPanels.count(),4);
      assert.equal(await page.locator('#expertise .specialty-case-link').count(),0, "Individual case titles belong on guide pages, not on the homepage");
      assert.equal(await specialtyPanels.locator('.specialty-all').count(),4);
      assert.equal(await page.locator('.secondary-case-grid .specialty-all').count(),4);
      const specialtyUrls = await page.locator('#expertise .specialty-all').evaluateAll(links=>links.map(a=>a.href));
      for (const href of specialtyUrls) {
        const url = new URL(href);
        assert.equal(url.pathname,"/articles/", "Homepage specialty link must open the filtered case archive");
        assert(url.searchParams.get("category") || url.searchParams.get("q"));
        assert((await page.request.get(href)).ok(), "Specialty case archive must resolve: "+href);
      }
      assert(await page.locator('.secondary-case-grid a.specialty-all').last().evaluate(a=>{const p=new URL(a.href).searchParams;return p.get("category")==="교통사고" || p.get("q")==="교통사고";}));
      const additional = page.locator("#additional-expertise");
      assert(await additional.isVisible());
      assert(await additional.evaluate(el => parseFloat(getComputedStyle(el).fontSize)>=15 && parseInt(getComputedStyle(el).fontWeight)>=700));
      assert(await additional.locator("span").evaluate(el => {const s=getComputedStyle(el);return parseFloat(s.fontSize)>=16 && parseInt(s.fontWeight)>=700;}), "Additional expertise text must be legible and bold");
      const featuredPath = await page.locator(".featured-case a.case-link").getAttribute("href");
      assert(featuredPath && featuredPath.startsWith("/articles/"), "Latest featured case missing");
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
      assert(await page.locator('.specialty-cases--guide .specialty-case-link').count() >= 1, "Guide must show published representative cases");
      await fits("Specialty guide with representative cases");
      await page.getByRole("link",{name:"관련 보상 사례 보기"}).click();
      await page.waitForURL(url=>url.pathname==="/articles/" && url.searchParams.get("category")==="시설소유관리자배상책임");
      assert.equal(await page.locator("#article-category").inputValue(),"시설소유관리자배상책임");
      await page.goto(origin+"/");
      assert.equal(await page.locator('#contact a[href="https://pf.kakao.com/_IBZAxj/chat"]').count(),1);
      assert.equal(await page.locator('#contact a[href^="mailto:"]').count(),0);
      assert.equal(await page.locator("#contact h2").evaluate(el=>getComputedStyle(el).color),"rgb(255, 255, 255)");
      await page.locator('.site-nav a[href="/notes/"]').click();
      await page.waitForURL(origin+"/notes/");
      await fits("Companion guide archive");
      assert.equal(await page.locator("h1").innerText(),"손해사정 실무 노트");
      assert.equal(await page.locator('.archive-tabs a[aria-current="page"]').getAttribute("href"),"/notes/");
      assert(await page.locator("#article-filters").isVisible());
      assert(await page.locator("#article-category option").evaluateAll(els=>els.some(el=>el.value==="손해액 산정") && els.some(el=>el.value==="판례·분쟁조정")));
      const notePaths = await page.locator(".archive-list article.post h2 a").evaluateAll(links=>links.map(a=>a.getAttribute("href")));
      assert.equal(await page.locator(".archive-list article.post p").count(),notePaths.length,"Guide summaries must remain visible");
      assert.equal(await page.locator(".archive-list article.post img").count(),0,"Guide archive must remain without thumbnails");
      assert(!notePaths.some(path=>expectedHomeCases.some(p=>p.url===path)), "Case studies leaked into the information archive");
      if (!notePaths.length) assert(await page.locator("#no-results").isVisible(), "Empty guide archive must show its genuine empty state");
      if (previewDir && [390,1440].includes(width)) await page.screenshot({path:resolve(previewDir,"notes-"+width+".png"),fullPage:true,animations:"disabled"});
      if (notePaths.length) {
        await page.locator(".archive-list article.post h2 a").first().click();
        await fits("Information article");
        assert.equal(await page.locator("body").getAttribute("data-content-type"),"information");
        assert.equal(await page.locator(".article-nav a").first().getAttribute("href"),"/notes/");
        await page.goto(origin+"/notes/");
      }
      await page.locator('.archive-tabs a[href="/articles/"]').click();
      assert.equal(await page.locator('.archive-tabs a[aria-current="page"]').getAttribute("href"),"/articles/");
      const listedCasePaths = await page.locator(".archive-list article.post h2 a").evaluateAll(links=>links.map(a=>a.getAttribute("href")));
      assert(notePaths.every(path=>!listedCasePaths.includes(path)), "Information posts must not be mixed into the case archive");

      await page.waitForURL(origin + "/articles/");
      await fits("Article index");
      await verifyPhotoProtection(".post-thumbnail");
      assert.equal(await page.locator(".archive-list article.post p").count(),0,"Case archive must show only category, title and thumbnail, without summary paragraphs");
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
      await verifyPhotoProtection("article img");
      await verifyArticleTypography();
      await verifyCompensation("33,390,000원");
      assert.equal(await page.locator("article img").count(),11);
      assert.equal(await page.locator('iframe[src="https://www.youtube-nocookie.com/embed/l68BVLShwJk"]').count(),1);
      assert.equal(await page.locator('iframe[src*="drive.google.com"]').count(),0);
      const cctv = page.locator("video.case-video");
      assert.equal(await cctv.count(),1);
      await cctv.scrollIntoViewIfNeeded();
      const bounds = await cctv.boundingBox();
      assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1, "CCTV outside viewport");
      assert(Math.abs(bounds.width / bounds.height - 16/9) < 0.03, "CCTV ratio is not 16:9");
      assert(await cctv.evaluate(v => v.controls && v.playsInline && getComputedStyle(v).objectFit === "contain"));
      assert.equal(await cctv.locator('source[src="/assets/videos/sidewalk-fall/cctv.mp4"]').count(),1);
      assert.equal(await page.locator('a[href="https://drive.google.com/file/d/1mKEzr3gPZs2TK7CfnN7N_fwIvQ0yOgzK/view"]').count(),1);
      const response = await page.request.get(origin+"/assets/videos/sidewalk-fall/cctv.mp4",{headers:{Range:"bytes=0-1023"}});
      assert.equal(response.status(),206);
      assert.equal((await response.body()).length,1024);
      if (await cctv.evaluate(v => v.canPlayType('video/mp4; codecs="avc1.64001f"') !== "")) {
        await cctv.evaluate(v => { v.muted=true; v.load(); });
        await page.waitForFunction(() => document.querySelector("video.case-video").readyState >= 1);
        assert.deepEqual(await cctv.evaluate(v=>[v.videoWidth,v.videoHeight]),[1280,720]);
        await cctv.evaluate(v=>v.play());
        await page.waitForFunction(()=>document.querySelector("video.case-video").currentTime>0.1);
        await cctv.evaluate(v=>v.pause());
      } else console.log("MP4 codec unavailable in this test browser; range delivery and layout verified.");
      if (width===390) {
        await page.setViewportSize({width:320,height:740});
        const narrow = await cctv.boundingBox();
        assert(narrow && narrow.x>=0 && narrow.x+narrow.width<=321 && Math.abs(narrow.width/narrow.height-16/9)<0.03);
        await page.setViewportSize({width,height:850});
      }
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
      await page.goto(origin + "/articles/");
      await fits("Article index after loading cases");
      const archivePaths = await page.locator(".archive-list article.post h2 a").evaluateAll(links => links.map(a=>a.getAttribute("href")));
      assert(archivePaths.includes(featuredPath), "Featured video-linked case must remain in the full archive");
      assert(expectedHomeCases.every(p=>archivePaths.includes(p.url)), "Homepage cases must remain accessible in the full archive");
      await page.getByRole("searchbox").fill("작업발판");
      const workshopPath = "/articles/2026/12/23/workshop-platform-slip-liability/";
      const workshopLink = page.locator('article.post h2 a[href="/articles/2026/12/23/workshop-platform-slip-liability/"]');
      assert(await workshopLink.isVisible(), "Workshop case missing from filtered archive");
      await workshopLink.click();
      await page.waitForURL(origin + workshopPath);
      await fits("Workshop case detail");
      await verifyPhotoProtection("article img");
      await verifyArticleTypography();
      await verifyCompensation("45,819,000원");
      assert.equal(await page.locator("article img").count(),10);
      assert.equal(await page.locator('iframe[src="https://www.youtube-nocookie.com/embed/03tLuDtq0ps"]').count(),1);
      assert.equal(await page.locator('iframe[src*="drive.google.com"], article a[href*="drive.google.com"]').count(),0);
      assert((await page.locator("article").innerText()).includes("45,819,000원"));
      const dashcam = page.locator("video.case-video");
      assert.equal(await dashcam.count(),1);
      await dashcam.scrollIntoViewIfNeeded();
      const dashcamBox = await dashcam.boundingBox();
      assert(dashcamBox && dashcamBox.x>=0 && dashcamBox.x+dashcamBox.width<=width+1);
      assert(Math.abs(dashcamBox.width/dashcamBox.height-16/9)<0.03, "Workshop dashcam ratio is not 16:9");
      assert(await dashcam.evaluate(v=>v.controls && v.playsInline && getComputedStyle(v).objectFit==="contain"));
      const dashcamPath = "/assets/videos/workshop-platform-slip/dashcam.mp4";
      assert.equal(await dashcam.locator('source[src="'+dashcamPath+'"]').count(),1);
      const dashcamResponse = await page.request.get(origin+dashcamPath,{headers:{Range:"bytes=0-1023"}});
      assert.equal(dashcamResponse.status(),206);
      assert.equal((await dashcamResponse.body()).length,1024);
      if(await dashcam.evaluate(v=>v.canPlayType('video/mp4; codecs="avc1.64001f"')!=="")){
        await dashcam.evaluate(v=>{ v.muted=true;v.load(); });
        await page.waitForFunction(()=>document.querySelector("video.case-video").readyState>=1);
        assert.deepEqual(await dashcam.evaluate(v=>[v.videoWidth,v.videoHeight]),[1280,720]);
        await dashcam.evaluate(v=>v.play());
        await page.waitForFunction(()=>document.querySelector("video.case-video").currentTime>0.1);
        await dashcam.evaluate(v=>v.pause());
      } else console.log("MP4 codec unavailable in this test browser; workshop dashcam range delivery and layout verified.");
      if(width===390){
        await page.setViewportSize({width:320,height:740});
        const narrow = await dashcam.boundingBox();
        assert(narrow && narrow.x>=0 && narrow.x+narrow.width<=321 && Math.abs(narrow.width/narrow.height-16/9)<0.03);
        await page.setViewportSize({width,height:850});
      }
      assert.equal(await page.locator('.contact-cta a[href="tel:01028717188"]').count(),1);
      assert.equal(await page.locator('.contact-cta a[href="https://pf.kakao.com/_IBZAxj/chat"]').count(),1);
      console.log("PASS "+width+"px: workshop case, 10 photos, YouTube, native dashcam, contacts and archive search");

      await page.goto(origin + "/articles/2026/12/23/ski-resort-collision-liability/");
      await fits("Ski resort case detail");
      await verifyPhotoProtection("article img");
      await verifyArticleTypography();
      await verifyCompensation("16,090,000원");
      assert.equal(await page.locator("article img").count(), 7);
      const skiVideo = page.locator("video.case-video");
      assert.equal(await skiVideo.count(),1);
      const skiBox = await skiVideo.boundingBox();
      assert(skiBox && skiBox.x>=0 && skiBox.x+skiBox.width<=width+1 && Math.abs(skiBox.width/skiBox.height - 4/3)<0.03);
      assert.equal(await page.locator('iframe[src="https://www.youtube-nocookie.com/embed/ZnYnjc6y1io"]').count(),1);
      if (width===390) {
        await page.setViewportSize({width:320,height:740});
        await fits("Ski resort case detail at 320px");
        await verifyCompensation("16,090,000원");
        const narrow = await skiVideo.boundingBox();
        assert(narrow && narrow.x>=0 && narrow.x+narrow.width<=321 && Math.abs(narrow.width/narrow.height-4/3)<0.03);
      }
      console.log("PASS "+width+"px: all three final compensation amounts, ski video layout, images and YouTube");
      await page.setViewportSize({width,height:850});
      await page.goto(origin + "/articles/");
      await page.locator("#article-category").selectOption("영업배상책임보험");
      await page.getByRole("searchbox").fill("맨홀");
      const manholePath="/articles/2026/12/23/road-manhole-height-difference/";
      const manholeLink=page.locator('article.post h2 a[href="'+manholePath+'"]');
      assert(await manholeLink.isVisible(),"Manhole case missing from commercial liability archive");
      await manholeLink.click();
      await page.waitForURL(origin+manholePath);
      await fits("Manhole case detail");
      await verifyPhotoProtection("article img");
      await verifyArticleTypography();
      await verifyCompensation("33,961,000원");
      assert.equal(await page.locator("article img").count(),15);
      await page.locator("article img").evaluateAll(async imgs=>{for(const img of imgs){img.loading="eager";await img.decode();if(!img.naturalWidth)throw new Error("Manhole image broken");}});
      assert.equal(await page.locator('iframe[src="https://www.youtube-nocookie.com/embed/Z26XqQepguk"]').count(),1);
      const manholeVideo=page.locator("video.case-video");
      assert.equal(await manholeVideo.count(),1);
      const manholeBox=await manholeVideo.boundingBox();
      assert(manholeBox && manholeBox.x>=0 && manholeBox.x+manholeBox.width<=width+1 && Math.abs(manholeBox.width/manholeBox.height-16/9)<0.03);
      assert(await manholeVideo.evaluate(v=>v.controls && v.playsInline && getComputedStyle(v).objectFit==="contain"));
      const manholeClip="/assets/videos/road-manhole-height-difference/cctv.mp4";
      assert.equal(await manholeVideo.locator('source[src="'+manholeClip+'"]').count(),1);
      const clipResponse=await page.request.get(origin+manholeClip,{headers:{Range:"bytes=0-1023"}});
      assert.equal(clipResponse.status(),206);
      assert.equal((await clipResponse.body()).length,1024);
      if(await manholeVideo.evaluate(v=>v.canPlayType('video/mp4; codecs="avc1.64001f"')!=="")){
        await manholeVideo.evaluate(v=>{v.muted=true;v.load();});
        await page.waitForFunction(()=>document.querySelector("video.case-video").readyState>=1);
        assert.deepEqual(await manholeVideo.evaluate(v=>[v.videoWidth,v.videoHeight]),[1920,1080]);
        await manholeVideo.evaluate(v=>v.play());
        await page.waitForFunction(()=>document.querySelector("video.case-video").currentTime>0.1);
        await manholeVideo.evaluate(v=>v.pause());
      } else console.log("MP4 codec unavailable; manhole clip range delivery and layout verified.");
      if(width===390){
        await page.setViewportSize({width:320,height:740});
        await fits("Manhole case detail at 320px");
        const narrow=await manholeVideo.boundingBox();
        assert(narrow && narrow.x>=0 && narrow.x+narrow.width<=321 && Math.abs(narrow.width/narrow.height-16/9)<0.03);
      }
      assert.equal(await page.locator('.contact-cta a[href="tel:01028717188"]').count(),1);
      assert.equal(await page.locator('.contact-cta a[href="https://pf.kakao.com/_IBZAxj/chat"]').count(),1);
      console.log("PASS "+width+"px: contractor liability archive, 15 photos, final compensation, 16:9 native CCTV, YouTube, consultation links and larger bold expertise text");
      console.log("PASS "+width+"px: homepage/profile, case thumbnails and all four existing case photo protection checks; normal text and navigation remain usable");
      console.log("PASS "+width+"px: brand navy/gold, two gold emphases, qualifications, YouTube art/icon, case card amounts, dark enlarged article typography and paragraph spacing");
      // Three additional reviewed case posts; preserve all older regression checks.
      await page.setViewportSize({width,height:850});
      await page.goto(origin+"/articles/");
      assert(await page.locator(".archive-list article.post").count()>=11,"All eleven reviewed cases must remain available");
      await page.locator("#article-category").selectOption("후유장해");
      assert(await page.locator("article.post:visible").count()>=2);
      await page.locator("#article-category").selectOption("일상생활배상책임");
      assert(await page.locator("article.post:visible").count()>=2);
      const newCases=[
        ["airport-moving-walkway-luggage-fracture","무빙워크","일상생활배상책임","약 34,700,000원",10,"c2BerbyJoRE"],
        ["fall-multiple-fractures-disability","추락","후유장해","92,000,000원",13,"TgEdLpEVHyM"],
        ["highway-collision-tetraplegia-disability","사지마비","후유장해","450,472,146원",11,"zOjf4iwuR2A"],
        ["footbridge-construction-ankle-ligament","육교","영업배상책임보험","23,572,000원",11,"tC6SP3KNJXY","2026/12/25"],
        ["apartment-ice-fall-compression-fracture","빙판","시설소유관리자배상책임","21,400,000원",13,"-AATKWFksFQ","2026/12/25"],
        ["pension-facility-ankle-ligament","펜션","시설소유관리자배상책임","17,100,000원",12,"L4XJnJol26U","2026/12/25"],
        ["futsal-artificial-turf-achilles-rupture","풋살장","영조물배상책임","28,730,000원",9,"get92J6ZxEw","2026/12/25"]
      ];
      for(const [slug,keyword,category,amount,photos,videoId,datePath='2026/12/23'] of newCases) {
        await page.goto(origin+"/articles/");
        await page.locator("#article-category").selectOption(category);
        await page.getByRole("searchbox").fill(keyword);
        const articlePath="/articles/"+datePath+"/"+slug+"/";
        const link=page.locator('article.post h2 a[href="'+articlePath+'"]');
        assert(await link.isVisible(),"Missing new case "+slug);
        await link.click();
        await page.waitForURL(origin+articlePath);
        await fits("New case "+slug);
        await verifyPhotoProtection("article img");
        await verifyArticleTypography();
        await verifyCompensation(amount);
        assert.equal(await page.locator("article img").count(),photos);
        await page.locator("article img").evaluateAll(async imgs=>{for(const img of imgs){img.loading="eager";await img.decode();if(!img.naturalWidth)throw new Error("Broken image");}});
        assert.equal(await page.locator('iframe[src="https://www.youtube-nocookie.com/embed/'+videoId+'"]').count(),1);
        assert.equal(await page.locator('article a[href="https://youtu.be/'+videoId+'"]').count(),1);
        const iframeBox=await page.locator(".video-embed").boundingBox();
        assert(iframeBox && iframeBox.x>=-1 && iframeBox.x+iframeBox.width<=width+1 && Math.abs(iframeBox.width/iframeBox.height-16/9)<0.03);
        assert.equal(await page.locator('.contact-cta a[href="tel:01028717188"]').count(),1);
        assert.equal(await page.locator('.contact-cta a[href="https://pf.kakao.com/_IBZAxj/chat"]').count(),1);
        assert.equal(await page.locator("article video").count(),0);
        if(slug==="airport-moving-walkway-luggage-fracture"){
          assert((await page.locator("article figcaption").first().innerText()).includes("AI 재현 이미지"));
        }
        if(width===390){
          await page.setViewportSize({width:320,height:740});
          await fits("New case 320px "+slug);
          await verifyCompensation(amount);
          const narrow=await page.locator(".video-embed").boundingBox();
          assert(narrow && narrow.x>=-1 && narrow.x+narrow.width<=321 && Math.abs(narrow.width/narrow.height-16/9)<0.03);
          await page.setViewportSize({width,height:850});
        }
        console.log("PASS "+width+"px new case "+slug+": "+photos+" photos, YouTube URL, responsive layout, red amount, search/category, contact and copying deterrent");
      }
      // Online consultation and privacy: do not load the external form during CI.
      await page.goto(origin+"/");
      if (await page.locator('#contact a.contact-online').count()) {
        await page.locator('#contact a.contact-online').click();
        await page.waitForURL(origin+"/consultation.html");
        await fits("Online consultation");
        const online=page.locator('main a[href="https://naver.me/xfbqvGF3"]');
        assert.equal(await online.count(),1);
        assert(await online.isVisible());
        assert(await online.evaluate(el=>el.getBoundingClientRect().height>=44));
        assert.equal(await page.locator('main a[href="tel:01028717188"]').count(),1);
        assert.equal(await page.locator('main a[href="https://pf.kakao.com/_IBZAxj/chat"]').count(),1);
        await page.locator('main a[href="/privacy.html"]').click();
        await page.waitForURL(origin+"/privacy.html");
        await fits("Privacy policy");
        assert((await page.locator("main").innerText()).includes("30일"));
        assert((await page.locator("main").innerText()).includes("개인정보 처리방침"));
        if(width===390){
          await page.setViewportSize({width:320,height:740});
          await fits("Privacy policy 320px");
          await page.goto(origin+"/consultation.html");
          await fits("Online consultation 320px");
          await page.setViewportSize({width,height:850});
        }
        console.log("PASS "+width+"px: consultation and privacy links, touch target and responsive layout");
      }
      await page.close();
    }
    // All compensation case headlines, including newly published ones, must preserve
    // exact source text and keep each monetary expression on a single line.
    const amountPattern = /(?:약 )?(?:\d[\d,]*억 )?\d[\d,]*(?:천)?만 원(?:대)?/;
    const titlePage = await browser.newPage({viewport:{width:390,height:850}});
    await titlePage.route("**/*", route => route.request().url().startsWith(origin + "/") && route.request().resourceType()==="document" ? route.continue() : route.abort());
    let checkedTitles = 0;
    const expectedArchiveCards = [];
    for (const filename of await readdir(resolve("_posts"))) {
      const parts = /^(\d{4})-(\d{2})-(\d{2})-(.+)\.md$/.exec(filename);
      if (!parts) continue;
      const source = await readFile(resolve("_posts",filename),"utf8");
      const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(source)?.[1] || "";
      const title = /^title: "(.*?)"\s*$/m.exec(front)?.[1];
      if (!title || !/^final_compensation:/m.test(front) || /^content_type: ["']?information/m.test(front) || /^published: false/m.test(front)) continue;
      const money = title.match(amountPattern)?.[0];
      if (!money) continue;
      const path = "/articles/"+parts.slice(1).join("/")+"/";
      const description = /^description: "(.*?)"\s*$/m.exec(front)?.[1];
      expectedArchiveCards.push({path,title,description});
      await titlePage.goto(origin+path,{waitUntil:"domcontentloaded"});
      const heading = titlePage.locator(".hero h1");
      assert.equal(await heading.textContent(),title,"Rendered title must preserve the exact source title: "+path);
      const amount = heading.locator(".case-title-amount");
      assert.equal(await amount.textContent(),money,"An entire monetary expression must be wrapped: "+path);
      for (const screenWidth of [320,375,390,414,1440]) {
        await titlePage.setViewportSize({width:screenWidth,height:850});
        const intact = await titlePage.locator(".case-title-amount,.case-compensation,.case-final-amount").evaluateAll(els => els.every(el => {
          const box=el.getBoundingClientRect();
          const parent=el.parentElement.getBoundingClientRect();
          return el.getClientRects().length===1 && box.left>=parent.left-1 && box.right<=parent.right+1 && box.left>=-1 && box.right<=innerWidth+1;
        }));
        assert(intact,"Monetary amount wraps or overflows at "+screenWidth+"px: "+path);
        assert(await heading.evaluate(h=>h.scrollWidth<=h.clientWidth+1),"Headline overflows at "+screenWidth+"px: "+path);
      }
      checkedTitles++;
    }
    assert(checkedTitles>=34,"Expected all existing compensation cases to be covered");
    console.log("PASS "+checkedTitles+" case headlines and monetary amounts at 320/375/390/414/1440px");
    await titlePage.close();
    // Test the case archive separately from the case detail. Inspect each amount's
    // actual text rectangle, not only the page's horizontal scroll width.
    const archiveAmountPattern = /(?:약\s+)?(?:\d[\d,]*억(?:\s*\d[\d,]*(?:천)?만)?|\d[\d,]*(?:천)?만|\d[\d,]*)\s*원(?:대)?/g;
    for (const javaScriptEnabled of [true,false]) {
      const archive = await browser.newPage({viewport:{width:390,height:850},javaScriptEnabled});
      await archive.route("**/*", route => route.request().url().startsWith(origin+"/") && ["document","stylesheet"].includes(route.request().resourceType()) ? route.continue() : route.abort());
      await archive.goto(origin+"/articles/",{waitUntil:"load"});
      const cards = await archive.locator("article.post").evaluateAll(els=>els.map(card=>{
        const link=card.querySelector("h2 a");
        return {
          path:link.getAttribute("href"), title:link.textContent, description:card.dataset.description,
          titleAmounts:Array.from(link.querySelectorAll(".case-title-amount"),el=>el.textContent),
          visibleSummary:card.querySelector("p")!==null,
          thumbnail:!!card.querySelector(".post-thumbnail"), category:!!card.querySelector(".category")
        };
      }));
      assert(cards.length>=34,"All case cards must stay in the archive");
      for (const expected of expectedArchiveCards) {
        const card=cards.find(c=>c.path===expected.path);
        assert(card,"Missing case card: "+expected.path);
        assert.equal(card.title,expected.title,"Archive title text changed: "+expected.path);
        assert.deepEqual(card.titleAmounts,[...card.title.matchAll(archiveAmountPattern)].map(m=>m[0]),"Archive title amount not fully wrapped: "+expected.path);
        assert(!card.visibleSummary,"Case card must not display a summary: "+expected.path);
        assert(card.thumbnail && card.category,"Case card must retain its thumbnail and category: "+expected.path);
        if (expected.description && expected.description.length<=160) assert.equal(card.description,expected.description,"Archive search description text changed: "+expected.path);
      }
      for (const screenWidth of [320,360,375,390,414,430,768,1440]) {
        await archive.setViewportSize({width:screenWidth,height:850});
        const broken = await archive.locator("article.post .case-title-amount").evaluateAll(els=>els.flatMap(el=>{
          const r=document.createRange();r.selectNodeContents(el);
          const rects=r.getClientRects();
          const box=el.getBoundingClientRect(),parent=el.closest("h2,p").getBoundingClientRect();
          return rects.length===1 && box.left>=parent.left-1 && box.right<=parent.right+1 && box.left>=-1 && box.right<=innerWidth+1 ? [] : [el.textContent+" ["+box.left+","+box.right+"] in ["+parent.left+","+parent.right+"]"];
        }));
        assert.deepEqual(broken,[],"Archive currency wraps or overflows at "+screenWidth+"px (JavaScript "+javaScriptEnabled+")");
        assert(await archive.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"Archive page overflows at "+screenWidth+"px");
      }
      if (javaScriptEnabled) {
        await archive.getByRole("searchbox").fill("31,544,000원");
        assert(await archive.locator("article.post:visible h2 a[href*='horse-riding-fall-tibial-fracture']").isVisible(),"Case summary-only search terms must still find the correct case");
        await archive.getByRole("searchbox").fill("");
        assert.equal(await archive.locator("article.post:visible").count(),cards.length);
      }
      console.log("PASS "+cards.length+" compact archive cards at 320/360/375/390/414/430/768/1440px; no summaries, title money intact, guide summaries and search preserved (JavaScript "+javaScriptEnabled+")");
      await archive.close();
    }

  } finally { if (browser) await browser.close(); server.close(); }
})().catch(err => { console.error(err); process.exitCode=1; });

