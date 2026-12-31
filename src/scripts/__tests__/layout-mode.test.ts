import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
	applyPostListLayout,
	bindLayoutModeSync,
	clearLayoutModeSync,
	getDefaultLayoutMode,
	getLayoutMode,
	getStoredLayoutMode,
	LAYOUT_CHANGE_EVENT,
	POST_LIST_LAYOUT_STORAGE_KEY,
	setLayoutMode,
} from "../layout-mode";

type HookHandler = (...args: unknown[]) => void;

interface SwupMockController {
	swup: NonNullable<Window["swup"]>;
	handlers: Record<string, HookHandler[]>;
	onSpy: ReturnType<typeof vi.fn>;
	offSpy: ReturnType<typeof vi.fn>;
	emit: (event: string) => void;
}

function createSwupMock(): SwupMockController {
	const handlers: Record<string, HookHandler[]> = {};
	const onSpy = vi.fn((event: string, handler: HookHandler) => {
		(handlers[event] ??= []).push(handler);
	});
	const offSpy = vi.fn((event: string, handler: HookHandler) => {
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

function mountLayoutDom(): void {
	document.body.innerHTML = `
		<div id="main-grid" data-layout-mode="list">
			<div class="right-sidebar-container"></div>
			<div id="post-list-container" class="list-mode"></div>
		</div>
	`;
}

beforeEach(() => {
	vi.clearAllTimers();
	vi.useFakeTimers();
	localStorage.clear();
	sessionStorage.clear();
	document.body.className = "";
	document.body.innerHTML = "";
	clearLayoutModeSync();
	delete window.swup;
});

afterEach(() => {
	clearLayoutModeSync();
	delete window.swup;
	localStorage.clear();
	sessionStorage.clear();
	vi.clearAllTimers();
	vi.useRealTimers();
});

describe("layout-mode 读写与默认值", () => {
	it("未存储时回退到显式默认值或配置默认值", () => {
		expect(getDefaultLayoutMode()).toBe("list");
		expect(getStoredLayoutMode()).toBeNull();
		expect(getLayoutMode()).toBe("list");
		expect(getLayoutMode("grid")).toBe("grid");
		expect(getLayoutMode("invalid")).toBe("list");
	});

	it("优先读取 localStorage，其次兼容旧 sessionStorage", () => {
		localStorage.setItem(POST_LIST_LAYOUT_STORAGE_KEY, "grid");
		expect(getLayoutMode()).toBe("grid");

		localStorage.removeItem(POST_LIST_LAYOUT_STORAGE_KEY);
		sessionStorage.setItem(POST_LIST_LAYOUT_STORAGE_KEY, "grid");
		expect(getLayoutMode()).toBe("grid");

		sessionStorage.setItem(POST_LIST_LAYOUT_STORAGE_KEY, "bogus");
		expect(getLayoutMode("grid")).toBe("grid");
	});

	it("setLayoutMode 同时写入两种存储、应用 DOM 并派发 layoutChange", () => {
		mountLayoutDom();
		const listener = vi.fn();
		window.addEventListener(LAYOUT_CHANGE_EVENT, listener);

		const result = setLayoutMode("grid");

		expect(result).toBe("grid");
		expect(localStorage.getItem(POST_LIST_LAYOUT_STORAGE_KEY)).toBe("grid");
		expect(sessionStorage.getItem(POST_LIST_LAYOUT_STORAGE_KEY)).toBe(
			"grid",
		);
		expect(
			document.getElementById("main-grid")?.dataset.layoutMode,
		).toBe("grid");
		const sidebar = document.querySelector(".right-sidebar-container")!;
		expect(sidebar.classList.contains("hidden-in-grid-mode")).toBe(true);
		const list = document.getElementById("post-list-container")!;
		expect(list.classList.contains("grid-mode")).toBe(true);
		expect(list.classList.contains("list-mode")).toBe(false);
		expect(list.classList.contains("grid")).toBe(true);
		expect(list.classList.contains("lg:grid-cols-2")).toBe(true);
		expect(list.classList.contains("flex")).toBe(false);
		expect(listener).toHaveBeenCalledTimes(1);

		setLayoutMode("list");
		expect(sidebar.classList.contains("hidden-in-grid-mode")).toBe(false);
		expect(list.classList.contains("list-mode")).toBe(true);
		expect(list.classList.contains("grid-mode")).toBe(false);
		expect(list.classList.contains("flex")).toBe(true);
		expect(list.classList.contains("flex-col")).toBe(true);
		expect(list.classList.contains("grid")).toBe(false);

		window.removeEventListener(LAYOUT_CHANGE_EVENT, listener);
	});

	it("applyPostListLayout 可按选项跳过部分节点且不写内联 grid 样式", () => {
		mountLayoutDom();
		const sidebar = document.querySelector(
			".right-sidebar-container",
		) as HTMLElement;
		const mainGrid = document.getElementById("main-grid") as HTMLElement;

		applyPostListLayout("grid", { updateSidebar: false });
		expect(mainGrid.getAttribute("data-layout-mode")).toBe("grid");
		expect(sidebar.classList.contains("hidden-in-grid-mode")).toBe(false);
		expect(mainGrid.style.gridTemplateColumns).toBe("");

		applyPostListLayout("list", { updatePostList: false });
		expect(mainGrid.getAttribute("data-layout-mode")).toBe("list");
		// 未更新 post-list-container，保留旧的 grid-mode
		expect(
			document
				.getElementById("post-list-container")
				?.classList.contains("grid-mode"),
		).toBe(true);
	});

	it("setLayoutMode 可选关闭 DOM 应用与事件通知", () => {
		mountLayoutDom();
		const listener = vi.fn();
		window.addEventListener(LAYOUT_CHANGE_EVENT, listener);

		setLayoutMode("grid", { notify: false, apply: false });

		expect(localStorage.getItem(POST_LIST_LAYOUT_STORAGE_KEY)).toBe("grid");
		expect(
			document.getElementById("main-grid")?.dataset.layoutMode,
		).toBe("list");
		expect(listener).not.toHaveBeenCalled();
		window.removeEventListener(LAYOUT_CHANGE_EVENT, listener);
	});
});

describe("layout-mode Swup/page-load 幂等绑定", () => {
	it("重复调用 bindLayoutModeSync 不叠加监听器，cleanup 完整清理", () => {
		mountLayoutDom();
		const swup = createSwupMock();
		window.swup = swup.swup;
		const addWindowSpy = vi.spyOn(window, "addEventListener");
		const addDocSpy = vi.spyOn(document, "addEventListener");

		const cleanupA = bindLayoutModeSync({ defaultMode: "grid" });
		const cleanupB = bindLayoutModeSync({ defaultMode: "grid" });
		const cleanupC = bindLayoutModeSync();

		expect(cleanupB).toBe(cleanupA);
		expect(cleanupC).toBe(cleanupA);

		const layoutChangeAdds = addWindowSpy.mock.calls.filter(
			([type]) => type === LAYOUT_CHANGE_EVENT,
		);
		const pageLoadAdds = addDocSpy.mock.calls.filter(
			([type]) => type === "astro:page-load",
		);
		expect(layoutChangeAdds).toHaveLength(1);
		expect(pageLoadAdds).toHaveLength(1);

		expect(swup.handlers["content:replace"]).toHaveLength(1);
		expect(swup.handlers["page:view"]).toHaveLength(1);

		// 默认值 grid 在无存储时生效
		expect(
			document.getElementById("main-grid")?.dataset.layoutMode,
		).toBe("grid");

		cleanupA();
		expect(swup.handlers["content:replace"]).toHaveLength(0);
		expect(swup.handlers["page:view"]).toHaveLength(0);

		addWindowSpy.mockRestore();
		addDocSpy.mockRestore();
	});

	it("Swup 换页、page-load、storage 与 layoutChange 都会重新应用布局", () => {
		mountLayoutDom();
		const swup = createSwupMock();
		window.swup = swup.swup;

		bindLayoutModeSync();
		const mainGrid = document.getElementById("main-grid")!;
		const list = document.getElementById("post-list-container")!;

		// layoutChange 事件
		window.dispatchEvent(
			new CustomEvent(LAYOUT_CHANGE_EVENT, {
				detail: { layout: "grid" },
			}),
		);
		expect(mainGrid.getAttribute("data-layout-mode")).toBe("grid");
		expect(list.classList.contains("grid-mode")).toBe(true);

		// storage 跨标签页同步
		localStorage.setItem(POST_LIST_LAYOUT_STORAGE_KEY, "list");
		window.dispatchEvent(
			new StorageEvent("storage", {
				key: POST_LIST_LAYOUT_STORAGE_KEY,
				newValue: "list",
			}),
		);
		expect(mainGrid.getAttribute("data-layout-mode")).toBe("list");

		// Swup content:replace / page:view
		localStorage.setItem(POST_LIST_LAYOUT_STORAGE_KEY, "grid");
		swup.emit("content:replace");
		expect(mainGrid.getAttribute("data-layout-mode")).toBe("grid");
		localStorage.setItem(POST_LIST_LAYOUT_STORAGE_KEY, "list");
		swup.emit("page:view");
		expect(mainGrid.getAttribute("data-layout-mode")).toBe("list");

		// astro:page-load
		localStorage.setItem(POST_LIST_LAYOUT_STORAGE_KEY, "grid");
		document.dispatchEvent(new Event("astro:page-load"));
		expect(mainGrid.getAttribute("data-layout-mode")).toBe("grid");
	});

	it("Swup 延迟就绪时通过 onSwupReady 只注册一次钩子", () => {
		mountLayoutDom();

		bindLayoutModeSync({ swupIntervalMs: 50, swupTimeoutMs: 2000 });
		bindLayoutModeSync({ swupIntervalMs: 50, swupTimeoutMs: 2000 });

		// 只有一次 onSwupReady 的轮询与超时定时器
		expect(vi.getTimerCount()).toBe(2);

		const swup = createSwupMock();
		window.swup = swup.swup;
		vi.advanceTimersByTime(50);

		expect(swup.handlers["content:replace"]).toHaveLength(1);
		expect(swup.handlers["page:view"]).toHaveLength(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("window.swup 实例替换后重新绑定会解绑旧实例再绑定新实例", () => {
		mountLayoutDom();
		const swupA = createSwupMock();
		window.swup = swupA.swup;
		bindLayoutModeSync();

		expect(swupA.handlers["content:replace"]).toHaveLength(1);
		expect(swupA.handlers["page:view"]).toHaveLength(1);

		const swupB = createSwupMock();
		window.swup = swupB.swup;
		bindLayoutModeSync();

		expect(swupA.handlers["content:replace"]).toHaveLength(0);
		expect(swupA.handlers["page:view"]).toHaveLength(0);
		expect(swupB.handlers["content:replace"]).toHaveLength(1);
		expect(swupB.handlers["page:view"]).toHaveLength(1);
	});

	it("cleanup 后 layoutChange 不再应用布局且可重新绑定", () => {
		mountLayoutDom();
		const cleanup = bindLayoutModeSync();
		cleanup();

		window.dispatchEvent(
			new CustomEvent(LAYOUT_CHANGE_EVENT, {
				detail: { layout: "grid" },
			}),
		);
		expect(
			document.getElementById("main-grid")?.dataset.layoutMode,
		).toBe("list");

		const cleanupAgain = bindLayoutModeSync();
		expect(cleanupAgain).not.toBe(cleanup);
		cleanupAgain();
	});

	it("连续触发 10 次 Swup content:replace 与 astro:page-load 后监听不叠加且状态一致", () => {
		mountLayoutDom();
		const swup = createSwupMock();
		window.swup = swup.swup;
		const addWindowSpy = vi.spyOn(window, "addEventListener");
		const addDocSpy = vi.spyOn(document, "addEventListener");

		bindLayoutModeSync();

		const mainGrid = document.getElementById("main-grid")!;
		for (let i = 0; i < 10; i++) {
			const mode = i % 2 === 0 ? "grid" : "list";
			localStorage.setItem(POST_LIST_LAYOUT_STORAGE_KEY, mode);
			swup.emit("content:replace");
			expect(mainGrid.getAttribute("data-layout-mode")).toBe(mode);
			document.dispatchEvent(new Event("astro:page-load"));
			expect(mainGrid.getAttribute("data-layout-mode")).toBe(mode);
		}

		expect(swup.handlers["content:replace"]).toHaveLength(1);
		expect(swup.handlers["page:view"]).toHaveLength(1);
		expect(
			addWindowSpy.mock.calls.filter(
				([type]) => type === LAYOUT_CHANGE_EVENT,
			),
		).toHaveLength(1);
		expect(
			addDocSpy.mock.calls.filter(([type]) => type === "astro:page-load"),
		).toHaveLength(1);

		addWindowSpy.mockRestore();
		addDocSpy.mockRestore();
	});

	it("localStorage/sessionStorage 抛出 SecurityError 时读写容错不崩溃", () => {
		mountLayoutDom();
		const securityError = new DOMException(
			"Storage access denied",
			"SecurityError",
		);
		const getSpy = vi
			.spyOn(Storage.prototype, "getItem")
			.mockImplementation(() => {
				throw securityError;
			});
		const setSpy = vi
			.spyOn(Storage.prototype, "setItem")
			.mockImplementation(() => {
				throw securityError;
			});

		expect(getStoredLayoutMode()).toBeNull();
		expect(getLayoutMode()).toBe(getDefaultLayoutMode());
		expect(() => setLayoutMode("grid")).not.toThrow();
		expect(
			document.getElementById("main-grid")?.getAttribute("data-layout-mode"),
		).toBe("grid");

		getSpy.mockRestore();
		setSpy.mockRestore();
	});
});
