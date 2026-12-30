import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface ThemeOptimizerApi {
	init: () => void;
	destroy: () => void;
	forceApplyThemeTransitionStyles: () => void;
	hideCodeBlocksDuringTransition: boolean;
}

async function loadOptimizer(): Promise<ThemeOptimizerApi> {
	vi.resetModules();
	await import("../theme-optimizer");
	return window.themeOptimizer as unknown as ThemeOptimizerApi;
}

async function flushMicrotasks(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
	document.documentElement.className = "";
	document.head.innerHTML = "";
	document.body.innerHTML = "";
	vi.stubGlobal(
		"requestAnimationFrame",
		(callback: FrameRequestCallback): number => {
			callback(0);
			return 0;
		},
	);
});

afterEach(() => {
	(
		window.themeOptimizer as unknown as ThemeOptimizerApi | undefined
	)?.destroy();
	delete window.themeOptimizer;
	delete window.swup;
	vi.clearAllTimers();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("ThemeOptimizer hide-during-transition", () => {
	it("根据 #config-carrier 为代码块添加 hide-during-transition", async () => {
		document.body.innerHTML = `
			<div id="config-carrier" data-hide-code-blocks-during-transition="true"></div>
			<div class="expressive-code" id="block-a"></div>
			<div class="expressive-code" id="block-b"></div>
		`;

		const optimizer = await loadOptimizer();

		expect(optimizer.hideCodeBlocksDuringTransition).toBe(true);
		expect(
			document
				.getElementById("block-a")!
				.classList.contains("hide-during-transition"),
		).toBe(true);
		expect(
			document
				.getElementById("block-b")!
				.classList.contains("hide-during-transition"),
		).toBe(true);
	});

	it("配置为 false 时移除已有的 hide-during-transition", async () => {
		document.body.innerHTML = `
			<div id="config-carrier" data-hide-code-blocks-during-transition="false"></div>
			<div class="expressive-code hide-during-transition" id="block-a"></div>
		`;

		const optimizer = await loadOptimizer();

		expect(optimizer.hideCodeBlocksDuringTransition).toBe(false);
		expect(
			document
				.getElementById("block-a")!
				.classList.contains("hide-during-transition"),
		).toBe(false);
	});

	it("重新 init 时会按最新配置同步类", async () => {
		document.body.innerHTML = `
			<div id="config-carrier" data-hide-code-blocks-during-transition="true"></div>
			<div class="expressive-code" id="block-a"></div>
		`;

		const optimizer = await loadOptimizer();
		const block = document.getElementById("block-a")!;
		expect(block.classList.contains("hide-during-transition")).toBe(true);

		document.getElementById("config-carrier")!.dataset
			.hideCodeBlocksDuringTransition = "false";
		optimizer.init();

		expect(optimizer.hideCodeBlocksDuringTransition).toBe(false);
		expect(block.classList.contains("hide-during-transition")).toBe(false);
	});
});

describe("ThemeOptimizer 重型元素优化与资源清理", () => {
	it("主题切换时启用优化，结束后恢复临时样式", async () => {
		document.body.innerHTML = `<div class="post-card"></div>`;

		await loadOptimizer();

		document.documentElement.classList.add("is-theme-transitioning");
		await flushMicrotasks();
		expect(document.getElementById("theme-optimizer-temp")).not.toBeNull();
		expect(
			(document.querySelector(".post-card") as HTMLElement).style.contain,
		).toBe("layout style");

		document.documentElement.classList.remove("is-theme-transitioning");
		await flushMicrotasks();
		expect(document.getElementById("theme-optimizer-temp")).toBeNull();
		expect(
			(document.querySelector(".post-card") as HTMLElement).style.contain,
		).toBe("");
	});

	it("destroy() 断开 class observer 并清理临时样式", async () => {
		document.body.innerHTML = `<div class="post-card"></div>`;

		const optimizer = await loadOptimizer();

		document.documentElement.classList.add("is-theme-transitioning");
		await flushMicrotasks();
		expect(document.getElementById("theme-optimizer-temp")).not.toBeNull();

		optimizer.destroy();
		expect(document.getElementById("theme-optimizer-temp")).toBeNull();

		// destroy 后再变更 class 不应触发优化
		document.documentElement.classList.remove("is-theme-transitioning");
		await flushMicrotasks();
		document.documentElement.classList.add("is-theme-transitioning");
		await flushMicrotasks();
		expect(document.getElementById("theme-optimizer-temp")).toBeNull();
	});

	it("use-view-transition 模式下跳过重型元素临时样式注入", async () => {
		document.body.innerHTML = `<div class="post-card"></div>`;

		await loadOptimizer();

		document.documentElement.classList.add(
			"is-theme-transitioning",
			"use-view-transition",
		);
		await flushMicrotasks();
		expect(document.getElementById("theme-optimizer-temp")).toBeNull();
		expect(
			(document.querySelector(".post-card") as HTMLElement).style.contain,
		).toBe("");
	});

	it("初始化派发 themeOptimizerReady，Swup 钩子仅注册一次且 destroy 清理所有定时器", async () => {
		vi.useFakeTimers();

		const handlers: Record<string, Array<() => void>> = {};
		window.swup = {
			hooks: {
				on: (event: string, handler: () => void) => {
					(handlers[event] ??= []).push(handler);
				},
				off: vi.fn(),
			},
		};

		const readySpy = vi.fn();
		document.addEventListener("themeOptimizerReady", readySpy);

		try {
			const optimizer = await loadOptimizer();
			expect(readySpy).toHaveBeenCalledTimes(1);
			expect(handlers["page:view"]?.length).toBe(1);
			expect(handlers["content:replace"]?.length).toBe(1);

			// 重复调用 init() 不应重复注册 Swup 钩子
			optimizer.init();
			expect(handlers["page:view"]?.length).toBe(1);
			expect(handlers["content:replace"]?.length).toBe(1);

			// content:replace 触发后 50ms 应为新代码块补上 hide-during-transition
			document.body.innerHTML = `<div class="expressive-code" id="swup-block"></div>`;
			handlers["content:replace"]![0]();
			vi.advanceTimersByTime(50);
			expect(
				document
					.getElementById("swup-block")!
					.classList.contains("hide-during-transition"),
			).toBe(true);

			// page:view 触发后未到期即 destroy()，延迟回调应被取消
			document.body.innerHTML = `<div class="expressive-code" id="after-destroy"></div>`;
			handlers["page:view"]![0]();
			optimizer.destroy();
			expect(vi.getTimerCount()).toBe(0);

			vi.advanceTimersByTime(200);
			expect(
				document
					.getElementById("after-destroy")!
					.classList.contains("hide-during-transition"),
			).toBe(false);
		} finally {
			document.removeEventListener("themeOptimizerReady", readySpy);
		}
	});

	it("Swup 未就绪时启动轮询，destroy() 清理轮询与超时定时器", async () => {
		vi.useFakeTimers();
		delete window.swup;

		const optimizer = await loadOptimizer();
		expect(vi.getTimerCount()).toBeGreaterThan(0);

		optimizer.destroy();
		expect(vi.getTimerCount()).toBe(0);
	});
});
