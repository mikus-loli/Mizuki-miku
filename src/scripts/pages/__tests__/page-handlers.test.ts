import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MODULES = ["../friends", "../devices", "../filter-tabs"] as const;

async function loadModule<K extends (typeof MODULES)[number]>(path: K) {
	vi.resetModules();
	return import(path);
}

function buildFriendsDom(): void {
	document.body.innerHTML = `
		<input id="friend-search" />
		<div class="filter-container">
			<button class="filter-tag active" data-tag="all">All</button>
			<button class="filter-tag" data-tag="tech">Tech</button>
			<button class="filter-tag" data-tag="life">Life</button>
		</div>
		<div id="friends-grid">
			<div class="friend-card" data-title="alpha" data-desc="alpha desc" data-tags="tech"></div>
			<div class="friend-card" data-title="beta" data-desc="beta desc" data-tags="tech,life"></div>
			<div class="friend-card" data-title="gamma" data-desc="gamma desc" data-tags="life"></div>
		</div>
		<div id="no-results" class="hidden"></div>
		<div id="friends-copy-success-text" style="display:none">Copied</div>
		<button class="copy-link-btn" data-url="https://example.com">copy</button>
	`;
}

function buildDevicesDom(): void {
	const devices = {
		phone: [
			{
				name: "Phone A",
				image: "/a.png",
				specs: "8G",
				description: "desc a",
				link: "https://example.com/a",
			},
		],
		router: [
			{
				name: "Router B",
				image: "/b.png",
				specs: "1G",
				description: "desc b",
				link: "https://example.com/b",
			},
		],
	};
	document.body.innerHTML = `
		<button class="filter-tag active" data-brand="phone">phone</button>
		<button class="filter-tag" data-brand="router">router</button>
		<div id="devices-container"></div>
		<script id="devices-data" type="application/json">${JSON.stringify(devices)}</script>
		<script id="i18n-data" type="application/json">${JSON.stringify({ viewDetails: "View" })}</script>
	`;
}

function buildFilterTabsDom(): void {
	document.body.innerHTML = `
		<div class="card-base">
			<div class="filter-tabs">
				<button class="filter-tabs-item active" data-filter-value="all" data-filter-attr="category">All</button>
				<button class="filter-tabs-item" data-filter-value="web" data-filter-attr="category">Web</button>
				<button class="filter-tabs-item" data-filter-value="mobile" data-filter-attr="category">Mobile</button>
			</div>
			<div class="item" data-category="web">web item</div>
			<div class="item" data-category="mobile">mobile item</div>
			<div class="item" data-category="web,mobile">both item</div>
			<div id="no-results" class="hidden"></div>
		</div>
	`;
}

beforeEach(() => {
	document.body.innerHTML = "";
	document.head.innerHTML = "";
	vi.restoreAllMocks();
});

afterEach(() => {
	window.__friendsPageLifecycle?.abort();
	window.__devicesPageLifecycle?.abort();
	window.__filterTabsPageLifecycle?.abort();
	delete window.__friendsPageLifecycle;
	delete window.__devicesPageLifecycle;
	delete window.__filterTabsPageLifecycle;
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("friends page", () => {
	it("按标签筛选、按关键字搜索并展示无结果状态", async () => {
		buildFriendsDom();
		const { setupFriendsPage } = await loadModule(MODULES[0]);
		setupFriendsPage();

		const cards = Array.from(
			document.querySelectorAll<HTMLElement>(".friend-card"),
		);
		const tech = document.querySelector<HTMLElement>(
			'.filter-tag[data-tag="tech"]',
		)!;
		tech.click();
		expect(cards.map((c) => c.style.display)).toEqual(["", "", "none"]);
		expect(tech.classList.contains("active")).toBe(true);

		const search = document.getElementById(
			"friend-search",
		) as HTMLInputElement;
		search.value = "beta";
		search.dispatchEvent(new Event("input"));
		expect(cards.map((c) => c.style.display)).toEqual(["none", "", "none"]);

		search.value = "gamma";
		search.dispatchEvent(new Event("input"));
		expect(cards.map((c) => c.style.display)).toEqual([
			"none",
			"none",
			"none",
		]);
		expect(
			document.getElementById("no-results")!.classList.contains("hidden"),
		).toBe(false);
		expect(
			document
				.getElementById("friends-grid")!
				.classList.contains("hidden"),
		).toBe(true);
	});

	it("复制链接成功后写入剪贴板并显示成功文案", async () => {
		vi.useFakeTimers();
		buildFriendsDom();
		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal("navigator", {
			...navigator,
			clipboard: { writeText },
		});
		const { setupFriendsPage } = await loadModule(MODULES[0]);
		setupFriendsPage();

		const btn =
			document.querySelector<HTMLButtonElement>(".copy-link-btn")!;
		const originalHTML = btn.innerHTML;
		btn.click();
		await vi.advanceTimersByTimeAsync(0);
		expect(writeText).toHaveBeenCalledWith("https://example.com");
		expect(btn.innerHTML).toContain("Copied");
		expect(btn.classList.contains("text-green-500")).toBe(true);
		await vi.advanceTimersByTimeAsync(2000);
		expect(btn.innerHTML).toBe(originalHTML);
		expect(btn.classList.contains("text-green-500")).toBe(false);
		vi.useRealTimers();
	});

	it("连续 5 次初始化与换页后点击监听仅触发一次", async () => {
		buildFriendsDom();
		const { setupFriendsPage } = await loadModule(MODULES[0]);
		for (let i = 0; i < 5; i++) {
			setupFriendsPage();
			document.dispatchEvent(new Event("astro:before-swap"));
			document.dispatchEvent(new Event("astro:page-load"));
		}
		for (let i = 0; i < 5; i++) {
			document.dispatchEvent(new Event("astro:page-load"));
		}

		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal("navigator", {
			...navigator,
			clipboard: { writeText },
		});
		const addSpy = vi.spyOn(DOMTokenList.prototype, "add");
		const removeSpy = vi.spyOn(DOMTokenList.prototype, "remove");
		const searchInput = document.getElementById(
			"friend-search",
		) as HTMLInputElement;

		const life = document.querySelector<HTMLElement>(
			'.filter-tag[data-tag="life"]',
		)!;
		life.click();
		expect(removeSpy).toHaveBeenCalledTimes(4);
		expect(addSpy).toHaveBeenCalledTimes(2);

		searchInput.value = "nomatch";
		searchInput.dispatchEvent(new Event("input"));
		expect(removeSpy).toHaveBeenCalledTimes(5);
		expect(addSpy).toHaveBeenCalledTimes(3);

		const copyBtn =
			document.querySelector<HTMLButtonElement>(".copy-link-btn")!;
		copyBtn.click();
		expect(writeText).toHaveBeenCalledTimes(1);
	});

	it("before-swap 离开后取消复制定时器并清空旧监听，重进页面后恢复交互", async () => {
		vi.useFakeTimers();
		buildFriendsDom();
		let resolveCopy!: () => void;
		const writeText = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					resolveCopy = resolve;
				}),
		);
		vi.stubGlobal("navigator", {
			...navigator,
			clipboard: { writeText },
		});

		const { setupFriendsPage } = await loadModule(MODULES[0]);
		setupFriendsPage();

		const oldBtn =
			document.querySelector<HTMLButtonElement>(".copy-link-btn")!;
		const oldBtnHtml = oldBtn.innerHTML;
		oldBtn.click();

		// 复制 Promise 尚未 resolve 时发生换页离开
		document.dispatchEvent(new Event("astro:before-swap"));
		resolveCopy();
		await vi.advanceTimersByTimeAsync(2500);
		expect(oldBtn.innerHTML).toBe(oldBtnHtml);
		expect(oldBtn.classList.contains("text-green-500")).toBe(false);

		// 离开后旧元素上的监听不再响应
		const oldTech = document.querySelector<HTMLElement>(
			'.filter-tag[data-tag="tech"]',
		)!;
		oldTech.click();
		expect(oldTech.classList.contains("active")).toBe(false);

		// 模拟离开到无关页再返回友链页
		document.body.innerHTML = "<main>other page</main>";
		document.dispatchEvent(new Event("astro:page-load"));

		buildFriendsDom();
		document.dispatchEvent(new Event("astro:page-load"));
		const newTech = document.querySelector<HTMLElement>(
			'.filter-tag[data-tag="tech"]',
		)!;
		newTech.click();
		const newCards = Array.from(
			document.querySelectorAll<HTMLElement>(".friend-card"),
		);
		expect(newCards.map((c) => c.style.display)).toEqual([
			"",
			"",
			"none",
		]);
		vi.useRealTimers();
	});
});

describe("devices page", () => {
	it("切换分类时重建对应品牌卡片并高亮标签", async () => {
		buildDevicesDom();
		const { setupDevicesPage } = await loadModule(MODULES[1]);
		setupDevicesPage();

		const router = document.querySelector<HTMLButtonElement>(
			'[data-brand="router"]',
		)!;
		router.click();
		const container = document.getElementById("devices-container")!;
		expect(container.textContent).toContain("Router B");
		expect(container.textContent).toContain("View");
		expect(router.classList.contains("active")).toBe(true);
		expect(
			document
				.querySelector('[data-brand="phone"]')!
				.classList.contains("active"),
		).toBe(false);
	});

	it("多次重初始化后切换分类仅重建一次", async () => {
		buildDevicesDom();
		const { setupDevicesPage } = await loadModule(MODULES[1]);
		setupDevicesPage();
		const container = document.getElementById("devices-container")!;
		let rebuildCount = 0;
		const originalSet = Object.getOwnPropertyDescriptor(
			Element.prototype,
			"innerHTML",
		)!.set!;
		Object.defineProperty(container, "innerHTML", {
			set(value: string) {
				rebuildCount++;
				originalSet.call(container, value);
			},
		});

		for (let i = 0; i < 5; i++) {
			setupDevicesPage();
		}
		document
			.querySelector<HTMLButtonElement>('[data-brand="router"]')!
			.click();
		expect(rebuildCount).toBe(1);
	});

	it("设备字段 HTML 转义防 XSS，非法 JSON 不崩溃，before-swap 清理且重进恢复", async () => {
		const malicious = {
			xss: [
				{
					name: '<img src=x onerror="alert(1)">',
					image: '"/x.png" onerror="x"',
					specs: "<b>8G</b>",
					description: "<script>alert(1)</script>",
					link: 'https://example.com/?a=1&b="2"',
				},
			],
		};
		document.body.innerHTML = `
			<button class="filter-tag active" data-brand="xss">xss</button>
			<div id="devices-container"></div>
			<script id="devices-data" type="application/json">${JSON.stringify(malicious).replace(/</g, "\\u003c")}</script>
			<script id="i18n-data" type="application/json">{invalid-json</script>
		`;
		const { setupDevicesPage } = await loadModule(MODULES[1]);
		setupDevicesPage();

		const tab = document.querySelector<HTMLButtonElement>(
			'[data-brand="xss"]',
		)!;
		tab.click();
		const container = document.getElementById("devices-container")!;
		expect(container.querySelector("script")).toBeNull();
		expect(container.querySelector("b")).toBeNull();
		expect(container.querySelector("h3")?.textContent).toBe(
			'<img src=x onerror="alert(1)">',
		);

		// before-swap 清理后不再响应
		document.dispatchEvent(new Event("astro:before-swap"));
		container.innerHTML = "";
		tab.click();
		expect(container.innerHTML).toBe("");

		// 切回设备页恢复交互
		buildDevicesDom();
		document.dispatchEvent(new Event("astro:page-load"));
		document
			.querySelector<HTMLButtonElement>('[data-brand="router"]')!
			.click();
		expect(
			document.getElementById("devices-container")!.textContent,
		).toContain("Router B");
	});
});

describe("filter tabs", () => {
	it("切换标签过滤卡片并显示空结果提示", async () => {
		buildFilterTabsDom();
		const { setupFilterTabs } = await loadModule(MODULES[2]);
		setupFilterTabs();

		const items = Array.from(
			document.querySelectorAll<HTMLElement>(".item"),
		);
		const mobile = document.querySelector<HTMLElement>(
			'.filter-tabs-item[data-filter-value="mobile"]',
		)!;
		mobile.click();
		expect(items.map((i) => i.classList.contains("filtered-out"))).toEqual([
			true,
			false,
			false,
		]);
		expect(
			document.getElementById("no-results")!.classList.contains("hidden"),
		).toBe(true);
		expect(mobile.classList.contains("active")).toBe(true);

		const all = document.querySelector<HTMLElement>(
			'.filter-tabs-item[data-filter-value="all"]',
		)!;
		all.click();
		expect(items.every((i) => !i.classList.contains("filtered-out"))).toBe(
			true,
		);
	});

	it("筛选结果为空时展示 #no-results，且跨页共用支持 tags/category/type 不同属性", async () => {
		// 1. albums / diary 风格：data-tags
		document.body.innerHTML = `
			<div class="card-base">
				<div class="filter-tabs">
					<button class="filter-tabs-item active" data-filter-value="all" data-filter-attr="tags">All</button>
					<button class="filter-tabs-item" data-filter-value="travel" data-filter-attr="tags">Travel</button>
					<button class="filter-tabs-item" data-filter-value="empty-tag" data-filter-attr="tags">Empty</button>
				</div>
				<a class="album-card" data-tags="travel,food">album1</a>
				<div id="no-results" class="hidden"></div>
			</div>
		`;
		const { setupFilterTabs } = await loadModule(MODULES[2]);
		setupFilterTabs();

		document
			.querySelector<HTMLElement>(
				'.filter-tabs-item[data-filter-value="empty-tag"]',
			)!
			.click();
		expect(
			document
				.querySelector(".album-card")!
				.classList.contains("filtered-out"),
		).toBe(true);
		expect(
			document.getElementById("no-results")!.classList.contains("hidden"),
		).toBe(false);

		// 2. 换页到 timeline 风格：data-type
		document.dispatchEvent(new Event("astro:before-swap"));
		document.body.innerHTML = `
			<div class="card-base">
				<div class="filter-tabs">
					<button class="filter-tabs-item active" data-filter-value="all" data-filter-attr="type">All</button>
					<button class="filter-tabs-item" data-filter-value="work" data-filter-attr="type">Work</button>
				</div>
				<div class="timeline-entry" data-type="education">edu</div>
				<div class="timeline-entry" data-type="work">job</div>
				<div id="no-results" class="hidden"></div>
			</div>
		`;
		document.dispatchEvent(new Event("astro:page-load"));

		document
			.querySelector<HTMLElement>(
				'.filter-tabs-item[data-filter-value="work"]',
			)!
			.click();
		const entries = Array.from(
			document.querySelectorAll<HTMLElement>(".timeline-entry"),
		);
		expect(entries.map((e) => e.classList.contains("filtered-out"))).toEqual(
			[true, false],
		);
		expect(
			document.getElementById("no-results")!.classList.contains("hidden"),
		).toBe(true);

		// 3. 换页到 projects / skills 风格：data-category
		document.dispatchEvent(new Event("astro:before-swap"));
		buildFilterTabsDom();
		document.dispatchEvent(new Event("astro:page-load"));
		document
			.querySelector<HTMLElement>(
				'.filter-tabs-item[data-filter-value="web"]',
			)!
			.click();
		const items = Array.from(
			document.querySelectorAll<HTMLElement>(".item"),
		);
		expect(items.map((i) => i.classList.contains("filtered-out"))).toEqual([
			false,
			true,
			false,
		]);
	});

	it("重复初始化不叠加监听，before-swap 清理后不再响应", async () => {
		buildFilterTabsDom();
		const { setupFilterTabs } = await loadModule(MODULES[2]);
		for (let i = 0; i < 5; i++) {
			setupFilterTabs();
			document.dispatchEvent(new Event("astro:page-load"));
		}

		const button = document.querySelector<HTMLElement>(
			'.filter-tabs-item[data-filter-value="web"]',
		)!;
		const noResults = document.getElementById("no-results")!;
		const toggleSpy = vi.spyOn(noResults.classList, "toggle");

		const items = Array.from(
			document.querySelectorAll<HTMLElement>(".item"),
		);
		button.click();
		expect(items.map((i) => i.classList.contains("filtered-out"))).toEqual([
			false,
			true,
			false,
		]);
		expect(toggleSpy).toHaveBeenCalledTimes(1);

		// before-swap 后旧监听全部清理：手动改动 DOM 状态再点击不应被恢复
		document.dispatchEvent(new Event("astro:before-swap"));
		for (const item of items) {
			item.classList.remove("filtered-out");
		}
		button.click();
		expect(items.every((i) => !i.classList.contains("filtered-out"))).toBe(
			true,
		);
	});
});
