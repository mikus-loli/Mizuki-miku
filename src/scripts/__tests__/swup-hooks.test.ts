import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ANIMATION_CONFIG } from "../core/swup-config";
import { SwupHooksManager } from "../core/swup-hooks";

type HookHandler = (...args: unknown[]) => void;

let hookHandlers: Record<string, HookHandler[]>;
let manager: SwupHooksManager | null = null;

function fire(event: string, payload?: unknown): void {
	for (const handler of hookHandlers[event] ?? []) {
		handler(payload);
	}
}

function mockSwup(): NonNullable<Window["swup"]> {
	return {
		hooks: {
			on: (event: string, handler: HookHandler) => {
				(hookHandlers[event] ??= []).push(handler);
			},
			off: vi.fn(),
		},
	};
}

function mountDom(): void {
	document.body.innerHTML = `
		<div id="banner-wrapper" class="mobile-hide-banner"></div>
		<div class="absolute w-full z-30"></div>
		<div id="page-height-extend" class="hidden"></div>
		<div id="toc-wrapper" class="toc-not-ready"></div>
		<table-of-contents></table-of-contents>
	`;
	document.body.classList.add("enable-banner");
}

beforeEach(() => {
	vi.useFakeTimers();
	hookHandlers = {};
	mountDom();
	window.swup = mockSwup();
	window.mobileTOCInit = vi.fn();
	manager = new SwupHooksManager(true, {});
	manager.registerHooks();
});

afterEach(() => {
	manager?.destroy();
	manager = null;
	delete window.swup;
	delete window.mobileTOCInit;
	document.body.className = "";
	document.body.innerHTML = "";
	vi.clearAllTimers();
	vi.useRealTimers();
});

describe("SwupHooksManager 过渡定时器集中管理", () => {
	it("连续 visit:start 时取消上一次未到期的移动端 Banner 定时器", () => {
		const bannerWrapper = document.getElementById("banner-wrapper")!;
		const mainContent = document.querySelector(
			".absolute.w-full.z-30",
		)!;

		// 第一次导航到非首页：立即隐藏 banner，并安排延迟隐藏主内容
		fire("visit:start", { to: { url: "/posts/foo/" } });
		expect(bannerWrapper.classList.contains("mobile-hide-banner")).toBe(
			true,
		);

		// 50ms 后开始第二次导航（回首页），旧的延迟回调应被取消
		vi.advanceTimersByTime(50);
		fire("visit:start", { to: { url: "/" } });

		// 原定于首次 visit:start 后 80ms 触发的旧回调不得生效
		vi.advanceTimersByTime(30);
		expect(
			mainContent.classList.contains("mobile-main-no-banner"),
		).toBe(false);

		// 新导航的 Banner 恢复回调先于主内容恢复生效
		vi.advanceTimersByTime(50);
		expect(bannerWrapper.classList.contains("mobile-hide-banner")).toBe(
			false,
		);

		// 新导航主内容恢复后仍保持可见
		vi.advanceTimersByTime(40);
		expect(
			mainContent.classList.contains("mobile-main-no-banner"),
		).toBe(false);
	});

	it("新的 visit:start 会取消上一次 visit:end 未到期的 TOC 恢复定时器", () => {
		const toc = document.getElementById("toc-wrapper")!;

		fire("visit:end", { to: { url: "/a/" } });
		vi.advanceTimersByTime(50);

		// 新导航开始：清理旧定时器并隐藏 TOC
		fire("visit:start", { to: { url: "/b/" } });
		expect(toc.classList.contains("toc-not-ready")).toBe(true);

		// 若旧 visit:end 的定时器未被取消，此处会把 toc-not-ready 移除
		vi.advanceTimersByTime(ANIMATION_CONFIG.heightExtendDelay);
		expect(toc.classList.contains("toc-not-ready")).toBe(true);
	});

	it("content:replace 的延迟 TOC 初始化会被新的 visit:start 取消", () => {
		const tocElement = document.querySelector(
			"table-of-contents",
		) as HTMLElement & { init?: () => void };
		const desktopInit = vi.fn();
		tocElement.init = desktopInit;

		fire("content:replace");
		vi.advanceTimersByTime(ANIMATION_CONFIG.tocReadyDelay - 10);

		fire("visit:start", { to: { url: "/b/" } });
		vi.advanceTimersByTime(ANIMATION_CONFIG.tocReadyDelay + 10);

		expect(desktopInit).not.toHaveBeenCalled();
		expect(window.mobileTOCInit).not.toHaveBeenCalled();
	});

	it("page:view 的评论初始化事件会被新的 visit:start 取消", () => {
		const container = document.createElement("div");
		container.id = "giscus-container";
		document.body.appendChild(container);

		const onPageLoaded = vi.fn();
		document.addEventListener("mizuki:page:loaded", onPageLoaded);

		try {
			fire("page:view");
			vi.advanceTimersByTime(ANIMATION_CONFIG.commentInitDelay - 20);

			// 在评论事件触发前发起新导航，应取消旧页的 mizuki:page:loaded
			fire("visit:start", { to: { url: "/posts/next/" } });
			vi.advanceTimersByTime(ANIMATION_CONFIG.commentInitDelay + 50);

			expect(onPageLoaded).not.toHaveBeenCalled();
		} finally {
			document.removeEventListener("mizuki:page:loaded", onPageLoaded);
		}
	});

	it("定时器正常到期后会从 pendingTimers 移除，避免 Set 泄漏", () => {
		const internal = manager as unknown as {
			pendingTimers: Set<ReturnType<typeof setTimeout>>;
		};

		fire("visit:start", { to: { url: "/" } });
		fire("content:replace");
		fire("page:view");
		fire("visit:end", { to: { url: "/" } });
		expect(internal.pendingTimers.size).toBeGreaterThan(0);

		vi.advanceTimersByTime(ANIMATION_CONFIG.commentInitDelay + 100);
		expect(internal.pendingTimers.size).toBe(0);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("destroy() 取消所有待执行的过渡定时器，后续推进时间不再触发回调", () => {
		const internal = manager as unknown as {
			pendingTimers: Set<ReturnType<typeof setTimeout>>;
		};
		const toc = document.getElementById("toc-wrapper")!;
		const tocElement = document.querySelector(
			"table-of-contents",
		) as HTMLElement & { init?: () => void };
		const desktopInit = vi.fn();
		tocElement.init = desktopInit;

		fire("visit:start", { to: { url: "/posts/a/" } });
		fire("content:replace");
		fire("visit:end", { to: { url: "/posts/a/" } });
		expect(toc.classList.contains("toc-not-ready")).toBe(true);
		expect(internal.pendingTimers.size).toBeGreaterThan(0);

		manager!.destroy();
		expect(internal.pendingTimers.size).toBe(0);
		expect(vi.getTimerCount()).toBe(0);

		vi.advanceTimersByTime(ANIMATION_CONFIG.commentInitDelay + 100);
		expect(toc.classList.contains("toc-not-ready")).toBe(true);
		expect(desktopInit).not.toHaveBeenCalled();
		expect(window.mobileTOCInit).not.toHaveBeenCalled();
	});
});
