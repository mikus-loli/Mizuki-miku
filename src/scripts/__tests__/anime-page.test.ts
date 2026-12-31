import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface AnimeTestWindow extends Window {
	__animeInitFilterButtons?: () => void;
	__animeInitLayout?: () => void;
	__animeSwupHooksBound?: boolean;
	__animeLayoutListenerBound?: boolean;
	__animeFilterObserver?: IntersectionObserver | null;
	animeFilterEventListeners?: [Element, string, EventListener][];
	__animePageSwupRegistered?: boolean;
	__animePageSwupOwner?: NonNullable<Window["swup"]> | null;
	__animePageSwupCleanup?: (() => void) | null;
	__animeLayoutRetryTimer?: ReturnType<typeof setTimeout> | null;
	__animeLayoutFallbackTimer?: ReturnType<typeof setTimeout> | null;
}

interface SwupMockController {
	swup: NonNullable<Window["swup"]>;
	handlers: Record<string, Array<() => void>>;
	onSpy: ReturnType<typeof vi.fn>;
	offSpy: ReturnType<typeof vi.fn>;
	emit: (event: string) => void;
}

function createSwupMock(): SwupMockController {
	const handlers: Record<string, Array<() => void>> = {};
	const onSpy = vi.fn((event: string, handler: () => void) => {
		(handlers[event] ??= []).push(handler);
	});
	const offSpy = vi.fn((event: string, handler: () => void) => {
		const list = handlers[event];
		if (!list) {
			return;
		}
		const idx = list.indexOf(handler);
		if (idx !== -1) {
			list.splice(idx, 1);
		}
	});
	return {
		swup: {
			hooks: {
				on: onSpy,
				off: offSpy,
			},
		},
		handlers,
		onSpy,
		offSpy,
		emit: (event: string) => {
			for (const fn of [...(handlers[event] ?? [])]) {
				fn();
			}
		},
	};
}

interface MockObserverRecord {
	callback: IntersectionObserverCallback;
	observed: Element[];
	disconnected: boolean;
}

function installIntersectionObserverMock(): MockObserverRecord[] {
	const records: MockObserverRecord[] = [];
	class MockIntersectionObserver implements IntersectionObserver {
		readonly root = null;
		readonly rootMargin = "200px";
		readonly thresholds = [0];
		private readonly record: MockObserverRecord;

		constructor(callback: IntersectionObserverCallback) {
			this.record = { callback, observed: [], disconnected: false };
			records.push(this.record);
		}

		observe(target: Element): void {
			this.record.observed.push(target);
		}

		unobserve(): void {}

		disconnect(): void {
			this.record.disconnected = true;
		}

		takeRecords(): IntersectionObserverEntry[] {
			return [];
		}
	}

	vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
	return records;
}

function renderAnimeDom(options: {
	hasRightSidebars?: boolean;
	visibleStatuses?: string[];
	lazyStatuses?: string[];
	emptyState?: boolean;
} = {}): void {
	const {
		hasRightSidebars = true,
		visibleStatuses = ["watching", "completed", "planned"],
		lazyStatuses = [],
		emptyState = false,
	} = options;

	const visibleCards = visibleStatuses
		.map(
			(status, idx) =>
				`<div class="group" data-anime-status="${status}" data-id="v-${idx}">card-${idx}</div>`,
		)
		.join("");

	const lazyCards = lazyStatuses
		.map(
			(status, idx) =>
				`<div class="group" data-anime-status="${status}" data-id="l-${idx}">lazy-${idx}</div>`,
		)
		.join("");

	const listSection = emptyState
		? `<div class="text-center py-12">Empty</div>`
		: `
			<div id="anime-list-container" class="anime-grid-container grid gap-4 opacity-0">
				${visibleCards}
			</div>
			<template id="anime-lazy-store">${lazyCards}</template>
			${lazyStatuses.length > 0 ? `<div id="infinite-scroll-sentinel"></div>` : ""}
		`;

	document.body.innerHTML = `
		<div id="main-grid">
			<div class="right-sidebar-container"></div>
			<main>
				<div class="anime-filter-container">
					<button class="anime-filter-tag anime-active" data-status="all">All</button>
					<button class="anime-filter-tag" data-status="watching">Watching</button>
					<button class="anime-filter-tag" data-status="completed">Completed</button>
				</div>
				<div class="mb-8" data-anime-page data-has-right-sidebars="${hasRightSidebars ? "true" : "false"}">
					${listSection}
				</div>
			</main>
		</div>
	`;
}

function resetAnimeWindowState(): void {
	const win = window as AnimeTestWindow;
	win.__animePageSwupCleanup?.();
	win.__animeFilterObserver?.disconnect();
	if (win.__animeLayoutRetryTimer) {
		clearTimeout(win.__animeLayoutRetryTimer);
	}
	if (win.__animeLayoutFallbackTimer) {
		clearTimeout(win.__animeLayoutFallbackTimer);
	}
	const prevListeners = win.animeFilterEventListeners ?? [];
	prevListeners.forEach(([el, type, handler]) => {
		el.removeEventListener(type, handler);
	});
	delete win.__animeInitFilterButtons;
	delete win.__animeInitLayout;
	delete win.__animeSwupHooksBound;
	delete win.__animeFilterObserver;
	delete win.animeFilterEventListeners;
	delete win.__animePageSwupRegistered;
	delete win.__animePageSwupOwner;
	delete win.__animePageSwupCleanup;
	delete win.__animeLayoutRetryTimer;
	delete win.__animeLayoutFallbackTimer;
	delete window.swup;
}

let animeModule: typeof import("../anime-page");

beforeEach(async () => {
	vi.useFakeTimers();
	document.head.innerHTML = "";
	document.body.innerHTML = "";
	localStorage.clear();
	vi.stubGlobal(
		"requestAnimationFrame",
		(callback: FrameRequestCallback): number => {
			callback(0);
			return 0;
		},
	);
	resetAnimeWindowState();
	if (!animeModule) {
		animeModule = await import("../anime-page");
	}
});

afterEach(() => {
	resetAnimeWindowState();
	vi.clearAllTimers();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("anime-page 布局初始化与无动态 style 注入", () => {
	it("根据 localStorage 初始化 grid 布局、隐藏右侧边栏、移除 opacity-0 且不向 head 注入 style", () => {
		localStorage.setItem("postListLayout", "grid");
		renderAnimeDom({ hasRightSidebars: true });

		const ok = animeModule.initAnimeLayout();

		expect(ok).toBe(true);
		const container = document.getElementById("anime-list-container")!;
		const rightSidebar = document.querySelector<HTMLElement>(
			".right-sidebar-container",
		)!;
		const mainGrid = document.getElementById("main-grid")!;

		expect(container.dataset.currentLayout).toBe("grid");
		expect(container.classList.contains("anime-grid-mode")).toBe(true);
		expect(container.classList.contains("anime-list-mode")).toBe(false);
		expect(container.classList.contains("opacity-0")).toBe(false);
		expect(
			container.classList.contains("anime-layout-no-transition"),
		).toBe(false);
		expect(rightSidebar.classList.contains("hidden-in-grid-mode")).toBe(
			true,
		);
		expect(mainGrid.getAttribute("data-layout-mode")).toBe("grid");
		// 布局统一由 CSS 接管，不再写入内联 grid 样式
		expect(mainGrid.style.gridTemplateColumns).toBe("");
		expect(mainGrid.classList.contains("two-column-layout")).toBe(false);
		expect(document.head.querySelectorAll("style").length).toBe(0);
	});

	it("data-has-right-sidebars='false' 时 grid 模式不操作右侧边栏", () => {
		renderAnimeDom({ hasRightSidebars: false });

		animeModule.updateAnimeListLayout("grid", false);

		const rightSidebar = document.querySelector<HTMLElement>(
			".right-sidebar-container",
		)!;
		expect(rightSidebar.style.display).toBe("");
		expect(rightSidebar.classList.contains("hidden-in-grid-mode")).toBe(
			false,
		);
	});

	it("layoutChange 事件仅绑定一次且在非 anime 页面安全无副作用", () => {
		const addSpy = vi.spyOn(window, "addEventListener");
		// 模块导入时已绑定一次，重复调用 initAnimePage 不应再绑
		animeModule.initAnimePage();
		animeModule.initAnimePage();
		const layoutChangeCalls = addSpy.mock.calls.filter(
			([type]) => type === "layoutChange",
		);
		expect(layoutChangeCalls.length).toBe(0);
		addSpy.mockRestore();

		// 切到非 anime 页面（无 #anime-list-container）
		document.body.innerHTML = `
			<div id="main-grid">
				<div class="right-sidebar-container"></div>
				<main><p>Home Page</p></main>
			</div>
		`;
		expect(() => {
			window.dispatchEvent(
				new CustomEvent("layoutChange", { detail: { layout: "grid" } }),
			);
		}).not.toThrow();

		const rightSidebar = document.querySelector<HTMLElement>(
			".right-sidebar-container",
		)!;
		const mainGrid = document.getElementById("main-grid")!;
		expect(rightSidebar.style.display).toBe("");
		expect(mainGrid.classList.contains("two-column-layout")).toBe(false);
	});
});

describe("anime-page 筛选交互与懒加载", () => {
	it("点击状态标签时加载全部懒加载卡片并按状态正确显隐", () => {
		installIntersectionObserverMock();
		renderAnimeDom({
			visibleStatuses: ["watching", "completed"],
			lazyStatuses: ["watching", "planned"],
		});

		animeModule.initFilterButtons();

		const watchingBtn = document.querySelector<HTMLButtonElement>(
			'.anime-filter-tag[data-status="watching"]',
		)!;
		const sentinel = document.getElementById("infinite-scroll-sentinel")!;
		const lazyStore = document.getElementById(
			"anime-lazy-store",
		) as HTMLTemplateElement;
		const container = document.getElementById("anime-list-container")!;

		watchingBtn.click();

		// 全部懒加载卡片应立刻并入主列表，sentinel 隐藏
		expect(lazyStore.content.children.length).toBe(0);
		expect(container.querySelectorAll("[data-anime-status]").length).toBe(
			4,
		);
		expect(sentinel.style.display).toBe("none");
		expect(watchingBtn.classList.contains("anime-active")).toBe(true);

		// 有 itemsToHide 时先加 anime-fade-out，200ms 后隐藏非匹配项
		vi.advanceTimersByTime(200);

		const cards = Array.from(
			container.querySelectorAll<HTMLElement>("[data-anime-status]"),
		);
		const visibleCards = cards.filter(
			(el) => !el.classList.contains("anime-hidden"),
		);
		const hiddenCards = cards.filter((el) =>
			el.classList.contains("anime-hidden"),
		);
		expect(visibleCards.length).toBe(2);
		expect(
			visibleCards.every(
				(el) => el.getAttribute("data-anime-status") === "watching",
			),
		).toBe(true);
		expect(hiddenCards.length).toBe(2);
	});

	it("IntersectionObserver 分批加载 24 条并在加载完成后断开观察", () => {
		const observers = installIntersectionObserverMock();
		const lazyStatuses = Array.from({ length: 30 }, () => "watching");
		renderAnimeDom({
			visibleStatuses: ["completed"],
			lazyStatuses,
		});

		animeModule.initFilterButtons();
		expect(observers.length).toBe(1);

		const container = document.getElementById("anime-list-container")!;
		const sentinel = document.getElementById("infinite-scroll-sentinel")!;
		const obs = observers[0];

		// 第一批加载 24 条
		obs.callback(
			[{ isIntersecting: true } as IntersectionObserverEntry],
			{} as IntersectionObserver,
		);
		expect(container.querySelectorAll("[data-anime-status]").length).toBe(
			25,
		);
		expect(obs.disconnected).toBe(false);

		// 第二批加载剩余 6 条并断开 observer、隐藏 sentinel
		obs.callback(
			[{ isIntersecting: true } as IntersectionObserverEntry],
			{} as IntersectionObserver,
		);
		expect(container.querySelectorAll("[data-anime-status]").length).toBe(
			31,
		);
		expect(sentinel.style.display).toBe("none");
		expect(obs.disconnected).toBe(true);
	});

	it("空状态页（无 #anime-list-container）点击筛选按钮不抛出异常", () => {
		renderAnimeDom({ emptyState: true });
		animeModule.initFilterButtons();

		const watchingBtn = document.querySelector<HTMLButtonElement>(
			'.anime-filter-tag[data-status="watching"]',
		)!;
		expect(() => watchingBtn.click()).not.toThrow();
	});
});

describe("anime-page 跨 Swup 换页幂等性与监听器清理", () => {
	it("从 /anime/ 切到其他页再切回 /anime/，hooks 与筛选监听不叠加且旧 observer 被断开", () => {
		const observers = installIntersectionObserverMock();
		const swupMock = createSwupMock();
		window.swup = swupMock.swup;

		renderAnimeDom({
			visibleStatuses: ["watching", "completed"],
			lazyStatuses: ["watching"],
		});
		animeModule.initAnimePage();
		// 重复调用 initAnimePage 应保持 Swup hooks 幂等（各 1 个）
		animeModule.initAnimePage();

		expect(swupMock.handlers["content:replace"]?.length).toBe(1);
		expect(swupMock.handlers["page:view"]?.length).toBe(1);
		const firstObserver = observers[observers.length - 1];

		// 1. 切到非 anime 页面（无 data-anime-page 与 #anime-list-container）
		document.body.innerHTML = `<main><div id="other-page">Other</div></main>`;
		expect(() => {
			swupMock.emit("content:replace");
			swupMock.emit("page:view");
			vi.advanceTimersByTime(300);
		}).not.toThrow();

		// 2. 切回 /anime/（替换新 DOM）
		localStorage.setItem("postListLayout", "grid");
		renderAnimeDom({
			hasRightSidebars: true,
			visibleStatuses: ["watching", "completed"],
			lazyStatuses: ["planned"],
		});

		swupMock.emit("content:replace");
		swupMock.emit("page:view");
		vi.advanceTimersByTime(200);

		// 旧 observer 已被断开，当前仅有最新 observer 处于活跃状态
		expect(firstObserver.disconnected).toBe(true);
		const activeObservers = observers.filter((o) => !o.disconnected);
		expect(activeObservers.length).toBe(1);

		// 布局已恢复为 grid 且可见
		const container = document.getElementById("anime-list-container")!;
		expect(container.classList.contains("anime-grid-mode")).toBe(true);
		expect(container.classList.contains("opacity-0")).toBe(false);

		// 筛选按钮只记录了当前页的 3 个监听（没有历史残留叠加）
		const win = window as AnimeTestWindow;
		expect(win.animeFilterEventListeners?.length).toBe(3);

		// 点击筛选按钮应正常工作
		const completedBtn = document.querySelector<HTMLButtonElement>(
			'.anime-filter-tag[data-status="completed"]',
		)!;
		completedBtn.click();
		vi.advanceTimersByTime(200);
		const visibleAfterFilter = Array.from(
			container.querySelectorAll<HTMLElement>("[data-anime-status]"),
		).filter((el) => !el.classList.contains("anime-hidden"));
		expect(visibleAfterFilter.length).toBe(1);
		expect(visibleAfterFilter[0].getAttribute("data-anime-status")).toBe(
			"completed",
		);
	});

	it("window.swup 实例替换后重新 initAnimePage 会先解绑旧实例 hooks 再绑定新实例", () => {
		const swupA = createSwupMock();
		window.swup = swupA.swup;
		renderAnimeDom();
		animeModule.initAnimePage();

		expect(swupA.handlers["content:replace"]?.length).toBe(1);
		expect(swupA.handlers["page:view"]?.length).toBe(1);

		const swupB = createSwupMock();
		window.swup = swupB.swup;
		animeModule.initAnimePage();

		expect(swupA.offSpy).toHaveBeenCalledTimes(2);
		expect(swupA.handlers["content:replace"]?.length).toBe(0);
		expect(swupA.handlers["page:view"]?.length).toBe(0);
		expect(swupB.handlers["content:replace"]?.length).toBe(1);
		expect(swupB.handlers["page:view"]?.length).toBe(1);
	});
});
