import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TOCManager } from "../tocManager";

function createHeading(
	tag: string,
	id: string,
	text: string,
): HTMLElement {
	const heading = document.createElement(tag);
	heading.id = id;
	heading.textContent = text;
	return heading;
}

function setupContent(headings: HTMLElement[]): HTMLElement {
	const content = document.createElement("div");
	content.className = "custom-md";
	headings.forEach((heading) => content.appendChild(heading));
	document.body.appendChild(content);
	return content;
}

function createTOCContainer(): HTMLElement {
	const tocContent = document.createElement("div");
	tocContent.className = "toc-content";
	document.body.appendChild(tocContent);
	return tocContent;
}

beforeEach(() => {
	document.body.innerHTML = "";
});

afterEach(() => {
	document.body.innerHTML = "";
});

describe("TOCManager.generateTOCHTML", () => {
	it("渲染多级标题并保持 badge、level 与指示器结构", () => {
		setupContent([
			createHeading("h2", "intro", "简介"),
			createHeading("h3", "install", "安装"),
			createHeading("h4", "detail", "细节"),
			createHeading("h2", "usage", "用法"),
		]);
		const tocContent = createTOCContainer();
		const manager = new TOCManager({ contentElement: tocContent, maxLevel: 3 });

		manager.updateTOCContent();

		const items = Array.from(tocContent.querySelectorAll("a.toc-item"));
		expect(items).toHaveLength(4);

		const levels = items.map((item) =>
			Array.from(item.classList).find((c) => c.startsWith("toc-level-")),
		);
		expect(levels).toEqual([
			"toc-level-0",
			"toc-level-1",
			"toc-level-2",
			"toc-level-0",
		]);

		expect(
			items.map((item) => item.getAttribute("data-heading-id")),
		).toEqual(["intro", "install", "detail", "usage"]);
		expect(items.map((item) => item.getAttribute("href"))).toEqual([
			"#intro",
			"#install",
			"#detail",
			"#usage",
		]);
		expect(
			Array.from(tocContent.querySelectorAll(".toc-label")).map((el) =>
				el.textContent?.trim(),
			),
		).toEqual(["简介", "安装", "细节", "用法"]);

		const badges = tocContent.querySelectorAll(".toc-badge");
		expect(badges).toHaveLength(4);
		expect(badges[0].classList.contains("toc-badge-index")).toBe(true);
		expect(badges[0].textContent?.trim()).toBe("1");
		expect(badges[1].querySelector(".toc-badge-dot")).not.toBeNull();
		expect(badges[1].querySelector(".toc-badge-dot-sm")).toBeNull();
		expect(badges[2].querySelector(".toc-badge-dot-sm")).not.toBeNull();
		expect(badges[3].classList.contains("toc-badge-index")).toBe(true);
		expect(badges[3].textContent?.trim()).toBe("2");

		const labels = tocContent.querySelectorAll(".toc-label");
		expect(labels[0].classList.contains("toc-label-primary")).toBe(true);
		expect(labels[1].classList.contains("toc-label-primary")).toBe(true);
		expect(labels[2].classList.contains("toc-label-secondary")).toBe(true);

		const indicator = tocContent.querySelector("[data-card-toc-indicator]");
		expect(indicator).not.toBeNull();
		expect(indicator?.classList.contains("toc-active-indicator")).toBe(true);
		expect(indicator?.getAttribute("style")).toContain("opacity: 0");
	});

	it("保留含尖括号与引号的标题文本，不创建子元素标签", () => {
		const generics = "Array<string> & Record<string, number>";
		const htmlLike = "<div>用法</div>";
		const quotes = `it's <b>bold</b> & "quoted"`;

		setupContent([
			createHeading("h2", "generics", generics),
			createHeading("h2", "html-like", htmlLike),
			createHeading("h2", "quotes", quotes),
		]);
		const tocContent = createTOCContainer();
		const manager = new TOCManager({ contentElement: tocContent });

		manager.updateTOCContent();

		const items = Array.from(
			tocContent.querySelectorAll("a.toc-item"),
		) as HTMLAnchorElement[];
		expect(items).toHaveLength(3);

		const expected = [generics, htmlLike, quotes];
		const ids = ["generics", "html-like", "quotes"];
		items.forEach((item, index) => {
			const label = item.querySelector(".toc-label");
			expect(label).not.toBeNull();
			expect(label?.textContent).toBe(expected[index]);
			expect(label?.children.length).toBe(0);
			expect(item.getAttribute("title")).toBe(expected[index]);
			expect(item.getAttribute("aria-label")).toBe(expected[index]);
			expect(item.getAttribute("data-heading-id")).toBe(ids[index]);
			expect(item.getAttribute("href")).toBe(`#${ids[index]}`);
		});

		expect(tocContent.querySelector("div div div")).toBeNull();
		expect(tocContent.querySelector("b")).toBeNull();
	});

	it("恶意标题文本不会注入 HTML 元素", () => {
		const maliciousText = `<img src=x onerror=alert(1)>`;
		setupContent([createHeading("h2", "safe-id", maliciousText)]);
		const tocContent = createTOCContainer();
		const manager = new TOCManager({ contentElement: tocContent });

		const html = manager.generateTOCHTML();
		expect(html).not.toContain("<img");

		manager.updateTOCContent();

		expect(tocContent.querySelector("img")).toBeNull();
		expect(tocContent.querySelector("script")).toBeNull();
		const item = tocContent.querySelector("a.toc-item");
		expect(item).not.toBeNull();
		const label = item?.querySelector(".toc-label");
		expect(label?.textContent).toBe(maliciousText);
		expect(label?.children.length).toBe(0);
		expect(item?.getAttribute("title")).toBe(maliciousText);
		expect(item?.getAttribute("aria-label")).toBe(maliciousText);
	});

	it("恶意 heading.id 不会破坏属性边界或注入脚本", () => {
		const scriptId = `"><script>alert(1)</script>`;
		const attrBreakId = `x" onmouseover="alert(1)`;
		const maliciousText = `<svg onload=alert(1)>x</svg>`;

		setupContent([
			createHeading("h2", scriptId, "script id"),
			createHeading("h2", attrBreakId, maliciousText),
		]);
		const tocContent = createTOCContainer();
		const manager = new TOCManager({ contentElement: tocContent });

		const html = manager.generateTOCHTML();
		expect(html).not.toContain("<script");
		expect(html).not.toContain("<svg");
		expect(html).not.toContain(`onmouseover="alert(1)`);

		manager.updateTOCContent();

		expect(tocContent.querySelector("script")).toBeNull();
		expect(tocContent.querySelector("svg")).toBeNull();

		const items = Array.from(
			tocContent.querySelectorAll("a.toc-item"),
		) as HTMLAnchorElement[];
		expect(items).toHaveLength(2);

		expect(items[0].getAttribute("data-heading-id")).toBe(scriptId);
		expect(items[0].getAttribute("href")).toBe(`#${scriptId}`);

		expect(items[1].getAttribute("data-heading-id")).toBe(attrBreakId);
		expect(items[1].getAttribute("href")).toBe(`#${attrBreakId}`);
		expect(items[1].hasAttribute("onmouseover")).toBe(false);
		expect(items[1].querySelector(".toc-label")?.textContent).toBe(
			maliciousText,
		);
		expect(items[1].getAttribute("title")).toBe(maliciousText);
	});

	it("不对已含 HTML 实体字面量的文本产生双重转义或误解码", () => {
		const entityLiteral = "A &amp; B &lt;T&gt; &quot;q&quot; &#39;s&#39;";
		const entityId = "id-&amp;-'single'-\"double\"-<tag>";

		setupContent([createHeading("h2", entityId, entityLiteral)]);
		const tocContent = createTOCContainer();
		const manager = new TOCManager({ contentElement: tocContent });

		const html = manager.generateTOCHTML();
		expect(html).toContain("&amp;amp;");
		expect(html).toContain("&#39;single&#39;");
		expect(html).toContain("&quot;double&quot;");
		expect(html).toContain("&lt;tag&gt;");

		manager.updateTOCContent();

		const item = tocContent.querySelector("a.toc-item") as HTMLAnchorElement;
		expect(item).not.toBeNull();
		expect(item.querySelector(".toc-label")?.textContent).toBe(entityLiteral);
		expect(item.getAttribute("title")).toBe(entityLiteral);
		expect(item.getAttribute("aria-label")).toBe(entityLiteral);
		expect(item.getAttribute("data-heading-id")).toBe(entityId);
		expect(item.getAttribute("href")).toBe(`#${entityId}`);
	});

	it("单引号、SVG onerror 载荷及空标题回退到恶意 id/data-subtitles 均安全转义", () => {
		const svgPayload = `<svg><image href="x" onerror="alert(1)"></image></svg>`;
		const singleQuoteId = `a' onclick='alert(1)`;

		const fallbackIdHeading = createHeading("h2", svgPayload, "");
		const fallbackSubtitleHeading = createHeading("h2", singleQuoteId, "");
		fallbackSubtitleHeading.setAttribute(
			"data-subtitles",
			JSON.stringify([svgPayload]),
		);

		setupContent([fallbackIdHeading, fallbackSubtitleHeading]);
		const tocContent = createTOCContainer();
		const manager = new TOCManager({ contentElement: tocContent });

		const html = manager.generateTOCHTML();
		expect(html).not.toContain("<svg");
		expect(html).not.toContain("<image");

		manager.updateTOCContent();

		expect(tocContent.querySelector("svg")).toBeNull();
		expect(tocContent.querySelector("image")).toBeNull();

		const items = Array.from(
			tocContent.querySelectorAll("a.toc-item"),
		) as HTMLAnchorElement[];
		expect(items).toHaveLength(2);

		expect(items[0].getAttribute("data-heading-id")).toBe(svgPayload);
		expect(items[0].querySelector(".toc-label")?.textContent).toBe(svgPayload);
		expect(items[0].getAttribute("title")).toBe(svgPayload);

		expect(items[1].getAttribute("data-heading-id")).toBe(singleQuoteId);
		expect(items[1].hasAttribute("onclick")).toBe(false);
		expect(items[1].querySelector(".toc-label")?.textContent).toBe(svgPayload);
		expect(items[1].getAttribute("aria-label")).toBe(svgPayload);
	});

	it("特殊字符 heading.id 的点击跳转与活动状态高亮正常工作", () => {
		const specialId = `sec-"a"&'b'<c>`;
		const heading = createHeading("h2", specialId, "特殊 ID 章节");
		vi.spyOn(heading, "getBoundingClientRect").mockReturnValue({
			top: 240,
			bottom: 280,
			left: 0,
			right: 100,
			width: 100,
			height: 40,
			x: 0,
			y: 240,
			toJSON: () => ({}),
		} as DOMRect);

		setupContent([heading]);
		const tocContent = createTOCContainer();
		const manager = new TOCManager({
			contentElement: tocContent,
			scrollOffset: 80,
		});

		const scrollToSpy = vi
			.spyOn(window, "scrollTo")
			.mockImplementation(() => {});

		manager.updateTOCContent();
		manager.bindClickEvents();
		manager.updateActiveState();

		const item = tocContent.querySelector("a.toc-item") as HTMLAnchorElement;
		expect(item).not.toBeNull();
		expect(item.dataset.headingId).toBe(specialId);
		expect(item.classList.contains("visible")).toBe(true);

		item.click();
		expect(scrollToSpy).toHaveBeenCalledTimes(1);
		expect(scrollToSpy).toHaveBeenCalledWith({
			top: 160,
			behavior: "smooth",
		});

		scrollToSpy.mockRestore();
	});
});
