import { gzipSync } from "node:zlib";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
	createMoc3GzipMiddleware,
	loadCubism2Runtime,
	loadCubism4Runtime,
	loadScript,
	PIO_STORAGE_KEY,
	readPioMinimized,
	registerMoc3GzipMiddleware,
	scheduleLive2DLoad,
	writePioMinimized,
} from "../live2d-loader";
import type { Live2DLoaderContext, Live2DLoaderLike } from "../types";

function flushAsync(): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, 0);
	});
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.useRealTimers();
	document.head.innerHTML = "";
});

describe("loadScript", () => {
	beforeEach(() => {
		document.head.innerHTML = "";
	});

	it("并发请求共享同一个 Promise 且只插入一个 script 标签", async () => {
		const first = loadScript("/test/a.js", "test-dedupe");
		const second = loadScript("/test/a.js", "test-dedupe");

		expect(first).toBe(second);
		const scripts = document.querySelectorAll<HTMLScriptElement>(
			"#test-dedupe",
		);
		expect(scripts).toHaveLength(1);
		const script = scripts[0];
		expect(script.getAttribute("src")).toBe("/test/a.js");
		expect(script.async).toBe(true);
		expect(script.defer).toBe(true);

		script.dispatchEvent(new Event("load"));
		await expect(first).resolves.toBeUndefined();
	});

	it("已存在同 id 的 script 时直接 resolve 且不重复插入", async () => {
		const existing = document.createElement("script");
		existing.id = "test-existing";
		document.head.appendChild(existing);

		await expect(
			loadScript("/test/b.js", "test-existing"),
		).resolves.toBeUndefined();
		expect(
			document.querySelectorAll("#test-existing"),
		).toHaveLength(1);
	});

	it("加载失败时移除 script 节点并允许重试", async () => {
		const first = loadScript("/test/fail.js", "test-retry");
		const failedScript = document.getElementById(
			"test-retry",
		) as HTMLScriptElement;
		expect(failedScript).not.toBeNull();

		failedScript.dispatchEvent(new Event("error"));
		await expect(first).rejects.toThrow("Failed to load /test/fail.js");
		expect(document.getElementById("test-retry")).toBeNull();

		const retry = loadScript("/test/fail.js", "test-retry");
		expect(retry).not.toBe(first);
		const retryScript = document.getElementById(
			"test-retry",
		) as HTMLScriptElement;
		expect(retryScript).not.toBeNull();
		retryScript.dispatchEvent(new Event("load"));
		await expect(retry).resolves.toBeUndefined();
	});

	it("SSR 环境直接 resolve", async () => {
		vi.stubGlobal("document", undefined);
		await expect(
			loadScript("/test/ssr.js", "test-ssr"),
		).resolves.toBeUndefined();
	});
});

describe("运行时加载器", () => {
	it("loadCubism4Runtime 并行加载 core + pixi，随后加载 cubism4", async () => {
		const runtime = loadCubism4Runtime();
		await Promise.resolve();

		const core = document.getElementById("cubism-core");
		const pixi = document.getElementById("pixi-js");
		expect(core).not.toBeNull();
		expect(pixi).not.toBeNull();
		expect(document.getElementById("pixi-live2d-display")).toBeNull();

		core?.dispatchEvent(new Event("load"));
		pixi?.dispatchEvent(new Event("load"));
		await flushAsync();

		const wrapper = document.getElementById(
			"pixi-live2d-display",
		) as HTMLScriptElement;
		expect(wrapper).not.toBeNull();
		expect(wrapper.getAttribute("src")).toBe(
			"/cdn/live2d/cubism4.min.js",
		);
		wrapper.dispatchEvent(new Event("load"));
		await expect(runtime).resolves.toBeUndefined();
	});

	it("loadCubism2Runtime 加载 l2d.js", async () => {
		const runtime = loadCubism2Runtime();
		const script = document.getElementById(
			"pio-l2d-script",
		) as HTMLScriptElement;
		expect(script).not.toBeNull();
		expect(script.getAttribute("src")).toBe("/pio/static/l2d.js");
		script.dispatchEvent(new Event("load"));
		await expect(runtime).resolves.toBeUndefined();
	});
});

describe("createMoc3GzipMiddleware", () => {
	const originalText = "compressed-moc3-data";
	let gzPayload: Buffer;

	beforeEach(() => {
		gzPayload = gzipSync(new TextEncoder().encode(originalText));
	});

	function makeContext(
		overrides: Partial<Live2DLoaderContext> = {},
	): Live2DLoaderContext {
		return {
			url: "https://example.com/pio/models/miku/miku.moc3",
			type: "arraybuffer",
			...overrides,
		};
	}

	it(".moc3 命中 .gz 并解压写入 context.result，短路 next()", async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(new Uint8Array(gzPayload), { status: 200 }),
		);
		vi.stubGlobal("fetch", fetchMock);

		const middleware = createMoc3GzipMiddleware();
		const next = vi.fn(async () => {});
		const context = makeContext({ settings: { resolveURL: (u) => u } });

		await middleware(context, next);

		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(fetchMock).toHaveBeenCalledWith(
			"https://example.com/pio/models/miku/miku.moc3.gz",
		);
		expect(next).not.toHaveBeenCalled();
		expect(context.result).toBeInstanceOf(ArrayBuffer);
		const decoded = new TextDecoder().decode(
			context.result as ArrayBuffer,
		);
		expect(decoded).toBe(originalText);
	});

	it(".gz 返回 404 时静默回退 next()", async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValue(new Response(null, { status: 404 }));
		vi.stubGlobal("fetch", fetchMock);

		const middleware = createMoc3GzipMiddleware();
		const next = vi.fn(async () => {});
		const context = makeContext();

		await middleware(context, next);

		expect(fetchMock).toHaveBeenCalledWith(
			"https://example.com/pio/models/miku/miku.moc3.gz",
		);
		expect(next).toHaveBeenCalledTimes(1);
		expect(context.result).toBeUndefined();
	});

	it("fetch 抛错时回退 next()", async () => {
		const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
		vi.stubGlobal("fetch", fetchMock);

		const middleware = createMoc3GzipMiddleware();
		const next = vi.fn(async () => {});
		const context = makeContext();

		await middleware(context, next);

		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(next).toHaveBeenCalledTimes(1);
		expect(context.result).toBeUndefined();
	});

	it("非 .moc3 请求直接透传", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const middleware = createMoc3GzipMiddleware();
		const next = vi.fn(async () => {});
		const context = makeContext({
			url: "https://example.com/pio/models/miku/miku.model3.json",
		});

		await middleware(context, next);

		expect(fetchMock).not.toHaveBeenCalled();
		expect(next).toHaveBeenCalledTimes(1);
	});

	it("非 arraybuffer 请求直接透传", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const middleware = createMoc3GzipMiddleware();
		const next = vi.fn(async () => {});
		const context = makeContext({ type: "json" });

		await middleware(context, next);

		expect(fetchMock).not.toHaveBeenCalled();
		expect(next).toHaveBeenCalledTimes(1);
	});

	it("已以 .gz 结尾的地址不重复拼接 .gz", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const middleware = createMoc3GzipMiddleware();
		const next = vi.fn(async () => {});
		const context = makeContext({
			url: "https://example.com/pio/models/miku/miku.moc3.gz",
		});

		await middleware(context, next);

		expect(fetchMock).not.toHaveBeenCalled();
		expect(next).toHaveBeenCalledTimes(1);
	});

	it("相对 URL 经 settings.resolveURL 转换后再请求 .gz", async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(new Uint8Array(gzPayload), { status: 200 }),
		);
		vi.stubGlobal("fetch", fetchMock);

		const middleware = createMoc3GzipMiddleware();
		const next = vi.fn(async () => {});
		const context = makeContext({
			url: "miku.moc3",
			settings: {
				resolveURL: (url) =>
					`https://cdn.example.com/models/${url}`,
			},
		});

		await middleware(context, next);

		expect(fetchMock).toHaveBeenCalledWith(
			"https://cdn.example.com/models/miku.moc3.gz",
		);
		expect(next).not.toHaveBeenCalled();
		expect(context.result).toBeInstanceOf(ArrayBuffer);
	});

	it("不支持 DecompressionStream 时回退 next()", async () => {
		vi.stubGlobal("DecompressionStream", undefined);
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const middleware = createMoc3GzipMiddleware();
		const next = vi.fn(async () => {});
		const context = makeContext();

		await middleware(context, next);

		expect(fetchMock).not.toHaveBeenCalled();
		expect(next).toHaveBeenCalledTimes(1);
	});
});

describe("registerMoc3GzipMiddleware", () => {
	it("幂等注册，插到管线头部且不重复新增", () => {
		const baseLoader = vi.fn(async () => {});
		const loader: Live2DLoaderLike = {
			middlewares: [baseLoader],
		};

		expect(registerMoc3GzipMiddleware(loader)).toBe(true);
		expect(loader.middlewares).toHaveLength(2);
		expect(loader.middlewares[1]).toBe(baseLoader);
		expect(loader.middlewares[0]).not.toBe(baseLoader);

		expect(registerMoc3GzipMiddleware(loader)).toBe(false);
		expect(loader.middlewares).toHaveLength(2);
	});

	it("loader 为空或 middlewares 非数组时安全返回 false", () => {
		expect(registerMoc3GzipMiddleware(undefined)).toBe(false);
		expect(registerMoc3GzipMiddleware(null)).toBe(false);
		expect(
			registerMoc3GzipMiddleware(
				{} as unknown as Live2DLoaderLike,
			),
		).toBe(false);
	});
});

describe("看板娘本地存储封装", () => {
	beforeEach(() => {
		if (typeof window !== "undefined") {
			window.localStorage.clear();
		}
	});

	afterEach(() => {
		if (typeof window !== "undefined") {
			window.localStorage.clear();
		}
	});

	it("无记录时默认展开，写入/读取与旧键协议一致", () => {
		expect(readPioMinimized()).toBe(false);

		writePioMinimized(true);
		expect(window.localStorage.getItem(PIO_STORAGE_KEY)).toBe("0");
		expect(readPioMinimized()).toBe(true);

		writePioMinimized(false);
		expect(window.localStorage.getItem(PIO_STORAGE_KEY)).toBe("1");
		expect(readPioMinimized()).toBe(false);
	});

	it("旧键 posterGirl 值为 0 时识别为收起状态", () => {
		window.localStorage.setItem("posterGirl", "0");
		expect(readPioMinimized()).toBe(true);
		window.localStorage.setItem("posterGirl", "1");
		expect(readPioMinimized()).toBe(false);
	});

	it("localStorage 抛异常时安全回退且不抛出", () => {
		vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
			throw new Error("storage denied");
		});
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new Error("storage denied");
		});

		expect(readPioMinimized()).toBe(false);
		expect(() => writePioMinimized(true)).not.toThrow();
	});

	it("SSR 环境（window 未定义）安全返回", () => {
		vi.stubGlobal("window", undefined);
		expect(readPioMinimized()).toBe(false);
		expect(() => writePioMinimized(true)).not.toThrow();
	});
});

describe("scheduleLive2DLoad", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubGlobal("navigator", { webdriver: false });
	});

	afterEach(() => {
		vi.clearAllTimers();
	});

	it("navigator.webdriver 为 true 时直接跳过，不注册定时器与监听", () => {
		vi.stubGlobal("navigator", { webdriver: true });
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const addSpy = vi.spyOn(document, "addEventListener");
		const onReady = vi.fn();

		const cancel = scheduleLive2DLoad(onReady);

		expect(addSpy).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
		expect(() => cancel()).not.toThrow();
		vi.advanceTimersByTime(10000);
		expect(onReady).not.toHaveBeenCalled();
	});

	it("默认 3000ms 兜底延迟触发一次", () => {
		const onReady = vi.fn();

		const cancel = scheduleLive2DLoad(onReady);

		expect(vi.getTimerCount()).toBe(1);
		vi.advanceTimersByTime(2999);
		expect(onReady).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(onReady).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(0);

		vi.advanceTimersByTime(5000);
		expect(onReady).toHaveBeenCalledTimes(1);
		cancel();
	});

	it("首次用户交互后缩短至 1000ms 并移除交互监听", () => {
		const removeSpy = vi.spyOn(document, "removeEventListener");
		const onReady = vi.fn();

		const cancel = scheduleLive2DLoad(onReady);

		vi.advanceTimersByTime(500);
		document.dispatchEvent(new Event("mousemove"));

		expect(removeSpy).toHaveBeenCalledTimes(4);
		vi.advanceTimersByTime(999);
		expect(onReady).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(onReady).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(0);
		cancel();
	});

	it("支持 touchstart/scroll/keydown 等交互事件加速", () => {
		for (const eventName of ["touchstart", "scroll", "keydown"]) {
			const onReady = vi.fn();
			const cancel = scheduleLive2DLoad(onReady);
			document.dispatchEvent(new Event(eventName));
			vi.advanceTimersByTime(1000);
			expect(onReady).toHaveBeenCalledTimes(1);
			cancel();
		}
	});

	it("cancel() 清理定时器与事件监听，回调不再触发", () => {
		const onReady = vi.fn();

		const cancel = scheduleLive2DLoad(onReady);
		cancel();

		expect(vi.getTimerCount()).toBe(0);
		document.dispatchEvent(new Event("keydown"));
		vi.advanceTimersByTime(10000);
		expect(onReady).not.toHaveBeenCalled();
	});

	it("SSR 环境返回空操作 cancel", () => {
		vi.stubGlobal("window", undefined);
		const onReady = vi.fn();

		const cancel = scheduleLive2DLoad(onReady);

		expect(vi.getTimerCount()).toBe(0);
		expect(() => cancel()).not.toThrow();
		expect(onReady).not.toHaveBeenCalled();
	});
});
