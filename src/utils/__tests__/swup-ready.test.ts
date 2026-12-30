import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { onSwupReady } from "../swup-ready";

type SwupMock = NonNullable<Window["swup"]>;

function createSwup(): SwupMock {
	return {
		hooks: {
			on: vi.fn(),
			off: vi.fn(),
		},
	};
}

beforeEach(() => {
	vi.useFakeTimers();
	delete window.swup;
});

afterEach(() => {
	vi.unstubAllGlobals();
	delete window.swup;
	vi.clearAllTimers();
	vi.useRealTimers();
});

describe("onSwupReady", () => {
	it("Swup 已就绪时同步执行回调且不注册任何定时器", () => {
		const swup = createSwup();
		window.swup = swup;
		const callback = vi.fn();

		const cancel = onSwupReady(callback);

		expect(callback).toHaveBeenCalledTimes(1);
		expect(callback).toHaveBeenCalledWith(swup);
		expect(vi.getTimerCount()).toBe(0);
		expect(() => cancel()).not.toThrow();
	});

	it("Swup 延迟就绪时轮询命中并自动停止定时器", () => {
		const callback = vi.fn();

		onSwupReady(callback, { intervalMs: 100, timeoutMs: 1000 });

		expect(callback).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(2);

		vi.advanceTimersByTime(99);
		expect(callback).not.toHaveBeenCalled();

		const swup = createSwup();
		window.swup = swup;
		vi.advanceTimersByTime(1);

		expect(callback).toHaveBeenCalledTimes(1);
		expect(callback).toHaveBeenCalledWith(swup);
		expect(vi.getTimerCount()).toBe(0);

		// 命中后继续推进时间不应重复触发
		vi.advanceTimersByTime(5000);
		expect(callback).toHaveBeenCalledTimes(1);
	});

	it("超时后放弃等待并清理全部定时器", () => {
		const callback = vi.fn();

		onSwupReady(callback, { intervalMs: 50, timeoutMs: 500 });

		vi.advanceTimersByTime(499);
		expect(callback).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(2);

		vi.advanceTimersByTime(1);
		expect(vi.getTimerCount()).toBe(0);

		// 超时后 Swup 才就绪，回调也不应再触发
		window.swup = createSwup();
		vi.advanceTimersByTime(5000);
		expect(callback).not.toHaveBeenCalled();
	});

	it("命中前调用 cancel() 立即停表且回调不再触发", () => {
		const callback = vi.fn();

		const cancel = onSwupReady(callback, {
			intervalMs: 100,
			timeoutMs: 2000,
		});

		expect(vi.getTimerCount()).toBe(2);
		cancel();

		expect(vi.getTimerCount()).toBe(0);

		window.swup = createSwup();
		vi.advanceTimersByTime(5000);
		expect(callback).not.toHaveBeenCalled();
	});

	it("使用默认的 intervalMs=50 与 timeoutMs=2000", () => {
		const callback = vi.fn();
		const swup = createSwup();

		onSwupReady(callback);
		vi.advanceTimersByTime(49);
		expect(callback).not.toHaveBeenCalled();

		window.swup = swup;
		vi.advanceTimersByTime(1);
		expect(callback).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("默认 2000ms 超时后停止轮询", () => {
		const callback = vi.fn();

		onSwupReady(callback);

		vi.advanceTimersByTime(1999);
		expect(vi.getTimerCount()).toBe(2);
		vi.advanceTimersByTime(1);
		expect(vi.getTimerCount()).toBe(0);
		expect(callback).not.toHaveBeenCalled();
	});

	it("SSR 环境（window 未定义）安全返回空操作清理函数", () => {
		vi.stubGlobal("window", undefined);
		const callback = vi.fn();

		const cancel = onSwupReady(callback);

		expect(cancel).toBeTypeOf("function");
		expect(() => cancel()).not.toThrow();
		expect(vi.getTimerCount()).toBe(0);

		vi.advanceTimersByTime(5000);
		expect(callback).not.toHaveBeenCalled();
	});

	it("window.swup 存在但 hooks 尚未就绪时继续轮询直到 hooks 可用", () => {
		const callback = vi.fn();
		window.swup = {} as unknown as SwupMock;

		onSwupReady(callback, { intervalMs: 50, timeoutMs: 500 });

		expect(callback).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(2);

		vi.advanceTimersByTime(100);
		expect(callback).not.toHaveBeenCalled();

		const readySwup = createSwup();
		window.swup = readySwup;
		vi.advanceTimersByTime(50);

		expect(callback).toHaveBeenCalledTimes(1);
		expect(callback).toHaveBeenCalledWith(readySwup);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("回调抛错前已清理定时器，不会继续轮询或重复触发", () => {
		const callback = vi.fn(() => {
			throw new Error("boom");
		});

		onSwupReady(callback, { intervalMs: 50, timeoutMs: 500 });
		window.swup = createSwup();

		expect(() => vi.advanceTimersByTime(50)).toThrow("boom");
		expect(vi.getTimerCount()).toBe(0);

		vi.advanceTimersByTime(500);
		expect(callback).toHaveBeenCalledTimes(1);
	});
});
