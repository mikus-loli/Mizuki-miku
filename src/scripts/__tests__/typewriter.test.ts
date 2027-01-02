/**
 * 打字机动画（TypewriterEffect）生命周期与防重入回归测试：
 * 1) 正常多句轮播时序（打字 → 暂停 → 删除 → 切换下一句）
 * 2) Swup 往返换页（多次触发 astro:after-swap）时，<main> 外的持久节点复用原实例，
 *    不叠加并发定时器、不出现速度异常加快或文本交错
 * 3) 被 Swup 替换移出 DOM 的节点在下次回调时自动销毁，新换入节点正常初始化
 * 4) 重复调用 setupTypewriter() 幂等
 * 5) 单句文本与空文本边界行为
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
	destroyTypewriter,
	getTypewriterInstance,
	initTypewriters,
	resetTypewriterForTests,
	setupTypewriter,
} from "../typewriter";

function createTypewriterSpan(options: {
	text: string | string[];
	speed?: number;
	deleteSpeed?: number;
	pauseTime?: number;
}): HTMLSpanElement {
	const span = document.createElement("span");
	span.className = "typewriter";
	span.dataset.text = Array.isArray(options.text)
		? JSON.stringify(options.text)
		: options.text;
	if (options.speed !== undefined) {
		span.dataset.speed = String(options.speed);
	}
	if (options.deleteSpeed !== undefined) {
		span.dataset.deleteSpeed = String(options.deleteSpeed);
	}
	if (options.pauseTime !== undefined) {
		span.dataset.pauseTime = String(options.pauseTime);
	}
	return span;
}

beforeEach(() => {
	vi.useFakeTimers();
	document.body.innerHTML = "";
});

afterEach(() => {
	resetTypewriterForTests();
	document.body.innerHTML = "";
	vi.useRealTimers();
});

describe("typewriter 生命周期与防重入", () => {
	it("按 speed / pauseTime / deleteSpeed 稳定执行多句打字机动画", () => {
		const el = createTypewriterSpan({
			text: ["AB", "CD"],
			speed: 100,
			deleteSpeed: 50,
			pauseTime: 500,
		});
		document.body.appendChild(el);

		initTypewriters();
		expect(el.textContent).toBe("A");

		vi.advanceTimersByTime(100);
		expect(el.textContent).toBe("AB");

		// 打完 "AB" 后还需再触发一次 tick 进入 pauseTime
		vi.advanceTimersByTime(100);
		expect(el.textContent).toBe("AB");

		// 暂停期间文本保持不变
		vi.advanceTimersByTime(499);
		expect(el.textContent).toBe("AB");

		// 暂停结束开始逐字删除
		vi.advanceTimersByTime(1);
		expect(el.textContent).toBe("A");

		vi.advanceTimersByTime(50);
		expect(el.textContent).toBe("");

		// 删除完毕切到下一句 "CD"
		vi.advanceTimersByTime(50);
		expect(el.textContent).toBe("");
		vi.advanceTimersByTime(100);
		expect(el.textContent).toBe("C");
	});

	it("Swup 多次往返换页（astro:after-swap）不会对同一 DOM 节点叠加并发实例", () => {
		const el = createTypewriterSpan({
			text: ["最喜欢Miku了", "只想安安静静待在你身边"],
			speed: 100,
			deleteSpeed: 50,
			pauseTime: 2000,
		});
		document.body.appendChild(el);

		setupTypewriter();
		const initialInstance = getTypewriterInstance(el);
		expect(initialInstance).toBeDefined();
		expect(el.textContent).toBe("最");

		// 模拟首屏运行 200ms（已打到 "最喜欢"）
		vi.advanceTimersByTime(200);
		expect(el.textContent).toBe("最喜欢");
		expect(vi.getTimerCount()).toBe(1);

		// 模拟：主页 → 文章页（触发第 1 次 astro:after-swap）
		document.dispatchEvent(new Event("astro:after-swap"));
		expect(getTypewriterInstance(el)).toBe(initialInstance);
		expect(vi.getTimerCount()).toBe(1);

		// 模拟在文章页停留 150ms 后返回主页（触发第 2 次 astro:after-swap）
		vi.advanceTimersByTime(150);
		document.dispatchEvent(new Event("astro:after-swap"));
		expect(getTypewriterInstance(el)).toBe(initialInstance);
		expect(vi.getTimerCount()).toBe(1);

		// 再模拟连续往返 3 次
		for (let i = 0; i < 6; i++) {
			document.dispatchEvent(new Event("astro:after-swap"));
		}
		expect(getTypewriterInstance(el)).toBe(initialInstance);
		expect(vi.getTimerCount()).toBe(1);

		// 验证文本严格按 100ms 单实例步进，无加速或跳变
		vi.advanceTimersByTime(50);
		expect(el.textContent).toBe("最喜欢Mi");
		vi.advanceTimersByTime(100);
		expect(el.textContent).toBe("最喜欢Mik");
		vi.advanceTimersByTime(100);
		expect(el.textContent).toBe("最喜欢Miku");
	});

	it("被移出 DOM 的旧节点自动停止定时器，新换入节点正常初始化", () => {
		const main = document.createElement("main");
		const oldEl = createTypewriterSpan({
			text: ["旧内容", "另一句"],
			speed: 100,
			deleteSpeed: 50,
			pauseTime: 500,
		});
		main.appendChild(oldEl);
		document.body.appendChild(main);

		setupTypewriter();
		const oldInstance = getTypewriterInstance(oldEl);
		expect(oldInstance).toBeDefined();
		expect(oldEl.textContent).toBe("旧");

		// 模拟 Swup 替换 <main> 内容：旧节点脱离文档，新节点挂入
		main.removeChild(oldEl);
		const newEl = createTypewriterSpan({
			text: ["新页面", "第二句"],
			speed: 100,
			deleteSpeed: 50,
			pauseTime: 500,
		});
		main.appendChild(newEl);

		document.dispatchEvent(new Event("astro:after-swap"));
		expect(getTypewriterInstance(newEl)).toBeDefined();
		expect(newEl.textContent).toBe("新");

		// 下一次定时器触发时，脱离文档的旧实例自毁，只剩新节点的 1 个定时器
		vi.advanceTimersByTime(100);
		expect(oldInstance?.isDestroyed()).toBe(true);
		expect(getTypewriterInstance(oldEl)).toBeUndefined();
		expect(oldEl.textContent).toBe("旧");
		expect(newEl.textContent).toBe("新页");
		expect(vi.getTimerCount()).toBe(1);
	});

	it("重复调用 setupTypewriter() 幂等，单句文本换页后不会重打", () => {
		const bioEl = createTypewriterSpan({
			text: "你好",
			speed: 80,
		});
		document.body.appendChild(bioEl);

		setupTypewriter();
		setupTypewriter();
		setupTypewriter();

		vi.advanceTimersByTime(200);
		expect(bioEl.textContent).toBe("你好");
		expect(vi.getTimerCount()).toBe(0);

		// 换页后保持已打完的完整文本，不再重启定时器
		document.dispatchEvent(new Event("astro:after-swap"));
		expect(bioEl.textContent).toBe("你好");
		expect(vi.getTimerCount()).toBe(0);
	});

	it("空单句文本填充不间断空格保持高度，destroy 后允许重新初始化", () => {
		const emptyEl = createTypewriterSpan({
			text: "",
			speed: 100,
		});
		document.body.appendChild(emptyEl);

		initTypewriters();
		expect(emptyEl.textContent).toBe("\u00A0");

		const first = getTypewriterInstance(emptyEl);
		expect(first).toBeDefined();

		destroyTypewriter(emptyEl);
		expect(first?.isDestroyed()).toBe(true);
		expect(getTypewriterInstance(emptyEl)).toBeUndefined();

		initTypewriters();
		const second = getTypewriterInstance(emptyEl);
		expect(second).toBeDefined();
		expect(second).not.toBe(first);
	});

	it("生产构建内联模块被 SwupScriptsPlugin 重复重新求值时，跨模块作用域仍保持唯一实例与唯一监听", async () => {
		const el = createTypewriterSpan({
			text: ["最喜欢Miku了", "只想安安静静待在你身边"],
			speed: 100,
			deleteSpeed: 50,
			pauseTime: 2000,
		});
		document.body.appendChild(el);

		const addListenerSpy = vi.spyOn(document, "addEventListener");

		// 第 1 次执行（首屏内联 <script type="module">）
		setupTypewriter();
		const firstInstance = getTypewriterInstance(el);
		expect(firstInstance).toBeDefined();
		expect(vi.getTimerCount()).toBe(1);

		vi.advanceTimersByTime(200);
		expect(el.textContent).toBe("最喜欢");

		// 模拟 SwupScriptsPlugin 在进入文章页、返回主页时 3 次重新执行内联模块（全新模块作用域）
		for (let i = 0; i < 3; i++) {
			vi.resetModules();
			const reloaded = await import("../typewriter");
			reloaded.setupTypewriter();
			document.dispatchEvent(new Event("astro:after-swap"));

			expect(reloaded.getTypewriterInstance(el)).toBe(firstInstance);
			expect(vi.getTimerCount()).toBe(1);
		}

		// astro:after-swap 监听器全局仅注册 1 次
		const afterSwapCalls = addListenerSpy.mock.calls.filter(
			([type]) => type === "astro:after-swap",
		);
		expect(afterSwapCalls).toHaveLength(1);

		// 推进时间仍严格按 100ms 单实例步进，无加速或双句交错
		vi.advanceTimersByTime(100);
		expect(el.textContent).toBe("最喜欢M");
		vi.advanceTimersByTime(100);
		expect(el.textContent).toBe("最喜欢Mi");
	});
});
