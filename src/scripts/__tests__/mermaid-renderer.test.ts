import type { Element, Properties, Root } from "hast";
import { visit } from "unist-util-visit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { rehypeMermaid } from "../../plugins/rehype-mermaid.mjs";
import {
	attachZoomControls,
	closeFullscreen,
	initMermaidSystem,
	openFullscreen,
	renderMermaidDiagrams,
	resetMermaidForTests,
} from "../mermaid-renderer";

function getClassList(node: Element): string[] {
	const properties: Properties = node.properties ?? {};
	const className = properties.className ?? properties.class;
	if (Array.isArray(className)) {
		return className.map(String);
	}
	if (typeof className === "string") {
		return className.split(/\s+/).filter(Boolean);
	}
	return [];
}

function getMermaidCode(node: Element): string | undefined {
	const code =
		node.properties?.["data-mermaid-code"] ??
		node.properties?.dataMermaidCode;
	return typeof code === "string" ? code : undefined;
}

function createMermaidContainer(code: string): Element {
	return {
		type: "element",
		tagName: "div",
		properties: {
			className: ["mermaid-container"],
			"data-mermaid-code": code,
		},
		children: [],
	};
}

function createSvgElement(): SVGSVGElement {
	return document.createElementNS("http://www.w3.org/2000/svg", "svg");
}

const MOCK_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g></g></svg>';

function createMermaidDomElement(code: string): HTMLDivElement {
	const el = document.createElement("div");
	el.className = "mermaid";
	el.setAttribute("data-mermaid-code", code);
	el.textContent = code;
	return el;
}

afterEach(() => {
	resetMermaidForTests();
	document.body.innerHTML = "";
	document.documentElement.className = "";
	document
		.querySelectorAll('script[src*="/cdn/mermaid/"]')
		.forEach((script) => script.remove());
	delete (window as unknown as { mermaid?: unknown }).mermaid;
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("rehypeMermaid", () => {
	it("不再内联 script，并保留 3 个 .mermaid[data-mermaid-code]", () => {
		const tree: Root = {
			type: "root",
			children: [
				createMermaidContainer("graph TD; A-->B"),
				createMermaidContainer("graph LR; C-->D"),
				createMermaidContainer("sequenceDiagram; E->>F"),
			],
		};

		rehypeMermaid()(tree);

		let scriptCount = 0;
		const diagramNodes: Element[] = [];
		const containerNodes: Element[] = [];

		visit(tree, "element", (node) => {
			if (node.tagName === "script") {
				scriptCount++;
			}
			const classes = getClassList(node);
			if (classes.includes("mermaid-diagram-container")) {
				containerNodes.push(node);
			}
			if (
				node.tagName === "div" &&
				classes.includes("mermaid") &&
				getMermaidCode(node) !== undefined
			) {
				diagramNodes.push(node);
			}
		});

		expect(scriptCount).toBe(0);
		expect(containerNodes).toHaveLength(3);
		expect(diagramNodes).toHaveLength(3);
		expect(diagramNodes.map((n) => getMermaidCode(n))).toEqual(
			[
				"graph TD; A-->B",
				"graph LR; C-->D",
				"sequenceDiagram; E->>F",
			],
		);

		for (const container of containerNodes) {
			expect(container.children).toHaveLength(1);
			expect(getClassList(container.children[0] as Element)).toContain(
				"mermaid-wrapper",
			);
		}
	});
});

describe("attachZoomControls", () => {
	it("重复绑定同一容器会 abort 旧监听，resize 时只执行 1 次回调", () => {
		const container = document.createElement("div");
		container.className = "mermaid";
		const svg = createSvgElement();
		container.appendChild(svg);
		document.body.appendChild(container);

		const windowAddSpy = vi.spyOn(window, "addEventListener");
		const containerAddSpy = vi.spyOn(container, "addEventListener");

		const first = attachZoomControls(container, svg);
		const second = attachZoomControls(container, svg);
		const third = attachZoomControls(container, svg);

		expect(first.signal.aborted).toBe(true);
		expect(second.signal.aborted).toBe(true);
		expect(third.signal.aborted).toBe(false);

		const resizeCalls = (
			windowAddSpy.mock.calls as unknown[][]
		).filter((call) => call[0] === "resize");
		expect(resizeCalls).toHaveLength(3);
		const resizeSignals = resizeCalls.map(
			(call) =>
				(call[2] as AddEventListenerOptions | undefined)?.signal,
		);
		expect(resizeSignals[0]?.aborted).toBe(true);
		expect(resizeSignals[1]?.aborted).toBe(true);
		expect(resizeSignals[2]?.aborted).toBe(false);

		const wheelCalls = (
			containerAddSpy.mock.calls as unknown[][]
		).filter((call) => call[0] === "wheel");
		expect(wheelCalls).toHaveLength(3);
		const wheelSignals = wheelCalls.map(
			(call) =>
				(call[2] as AddEventListenerOptions | undefined)?.signal,
		);
		expect(wheelSignals[0]?.aborted).toBe(true);
		expect(wheelSignals[1]?.aborted).toBe(true);
		expect(wheelSignals[2]?.aborted).toBe(false);

		// DOM 不重复嵌套
		expect(
			container.querySelectorAll(".mermaid-zoom-wrapper"),
		).toHaveLength(1);
		expect(
			container.querySelectorAll(".mermaid-zoom-controls"),
		).toHaveLength(1);

		const timeoutSpy = vi.spyOn(globalThis, "setTimeout");
		window.dispatchEvent(new Event("resize"));
		const resizeTimers = (
			timeoutSpy.mock.calls as unknown[][]
		).filter((call) => call[1] === 200);
		expect(resizeTimers).toHaveLength(1);
	});
});

describe("全屏弹窗", () => {
	it("按非 Escape 键后 Escape 仍可关闭，关闭后 keydown/resize 监听全部销毁", () => {
		const svg = createSvgElement();
		const windowAddSpy = vi.spyOn(window, "addEventListener");

		openFullscreen(svg);

		const overlay = document.querySelector(".mermaid-fullscreen-overlay");
		expect(overlay).not.toBeNull();
		expect(
			document.body.classList.contains("mermaid-fullscreen-open"),
		).toBe(true);

		const capturedCalls = (
			windowAddSpy.mock.calls as unknown[][]
		).filter(
			(call) => call[0] === "keydown" || call[0] === "resize",
		);
		expect(capturedCalls.length).toBeGreaterThanOrEqual(2);

		const signals = capturedCalls.map(
			(call) =>
				(call[2] as AddEventListenerOptions | undefined)?.signal,
		);
		expect(signals.every((signal) => signal && !signal.aborted)).toBe(
			true,
		);

		// 按非 Escape 键不应销毁全屏 Esc 监听
		window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
		expect(
			document.querySelector(".mermaid-fullscreen-overlay"),
		).not.toBeNull();

		window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
		expect(
			document.querySelector(".mermaid-fullscreen-overlay"),
		).toBeNull();
		expect(
			document.body.classList.contains("mermaid-fullscreen-open"),
		).toBe(false);

		expect(signals.every((signal) => signal?.aborted)).toBe(true);

		// 关闭后再触发 resize 不应再有残留回调
		const timeoutSpy = vi.spyOn(globalThis, "setTimeout");
		window.dispatchEvent(new Event("resize"));
		expect(timeoutSpy).not.toHaveBeenCalled();
	});

	it("closeFullscreen 可重复调用且不抛错", () => {
		closeFullscreen();
		closeFullscreen();
		expect(
			document.querySelector(".mermaid-fullscreen-overlay"),
		).toBeNull();
	});

	it("点击遮罩、关闭按钮或 astro:before-swap 换页均可彻底销毁全屏监听与 resizeTimer", () => {
		vi.useFakeTimers();
		initMermaidSystem();

		const scenarios = [
			() => {
				const overlay = document.querySelector<HTMLElement>(
					".mermaid-fullscreen-overlay",
				);
				expect(overlay).not.toBeNull();
				overlay!.dispatchEvent(
					new MouseEvent("click", { bubbles: true }),
				);
			},
			() => {
				const closeBtn = document.querySelector<HTMLElement>(
					".mermaid-fullscreen-close",
				);
				expect(closeBtn).not.toBeNull();
				closeBtn!.click();
			},
			() => {
				document.dispatchEvent(new Event("astro:before-swap"));
			},
		];

		for (const triggerClose of scenarios) {
			const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");
			const windowAddSpy = vi.spyOn(window, "addEventListener");
			openFullscreen(createSvgElement());

			const capturedSignals = (
				windowAddSpy.mock.calls as unknown[][]
			)
				.filter(
					(call) => call[0] === "keydown" || call[0] === "resize",
				)
				.map(
					(call) =>
						(call[2] as AddEventListenerOptions | undefined)
							?.signal,
				);
			expect(capturedSignals.length).toBeGreaterThanOrEqual(2);

			// 触发一次 resize 生成待执行的 200ms 定时器
			window.dispatchEvent(new Event("resize"));
			triggerClose();

			expect(
				document.querySelector(".mermaid-fullscreen-overlay"),
			).toBeNull();
			expect(
				capturedSignals.every((signal) => signal?.aborted),
			).toBe(true);
			expect(clearTimeoutSpy).toHaveBeenCalled();

			windowAddSpy.mockClear();
			clearTimeoutSpy.mockClear();
		}
	});
});

describe("按需加载、解密兼容与生命周期", () => {
	it("无 Mermaid 图表的页面始终挂载 window.renderMermaidDiagrams 且不下载 mermaid.min.js", () => {
		vi.useFakeTimers();
		initMermaidSystem();

		expect(typeof window.renderMermaidDiagrams).toBe("function");
		vi.advanceTimersByTime(5000);

		const scripts = document.head.querySelectorAll(
			'script[src="/cdn/mermaid/mermaid.min.js"]',
		);
		expect(scripts).toHaveLength(0);
	});

	it("加密文章解密后调用 window.renderMermaidDiagrams 可按需加载、初始化并渲染", async () => {
		vi.useFakeTimers();
		initMermaidSystem();

		expect(
			document.head.querySelectorAll(
				'script[src="/cdn/mermaid/mermaid.min.js"]',
			),
		).toHaveLength(0);

		// 模拟 PasswordProtection.astro 解密后插入 .mermaid[data-mermaid-code]
		const diagram = createMermaidDomElement("graph TD; Secret-->Unlocked");
		document.body.appendChild(diagram);

		const initializeMock = vi.fn();
		const renderMock = vi.fn().mockResolvedValue({
			svg: MOCK_SVG,
		});

		const donePromise = new Promise<CustomEvent>((resolve) => {
			window.addEventListener(
				"mermaid:render:done",
				(ev) => resolve(ev as CustomEvent),
				{ once: true },
			);
		});

		window.renderMermaidDiagrams?.();

		const scripts = document.head.querySelectorAll<HTMLScriptElement>(
			'script[src="/cdn/mermaid/mermaid.min.js"]',
		);
		expect(scripts).toHaveLength(1);

		// 模拟 mermaid.min.js 加载完成
		(window as unknown as { mermaid?: unknown }).mermaid = {
			initialize: initializeMock,
			render: renderMock,
		};
		scripts[0].onload?.(new Event("load"));

		await vi.advanceTimersByTimeAsync(150);
		const doneEvent = await donePromise;

		expect(doneEvent.detail).toEqual({ count: 1 });
		expect(initializeMock).toHaveBeenCalledTimes(1);
		expect(renderMock).toHaveBeenCalledTimes(1);
		expect(diagram.querySelector("svg")).not.toBeNull();
		expect(diagram.querySelector(".mermaid-zoom-controls")).not.toBeNull();
		expect(diagram.querySelector(".mermaid-fullscreen-btn")).not.toBeNull();
	});

	it("解密后派发 password:decrypted 事件可按需加载并渲染 Mermaid 图表且监听不重复绑定", async () => {
		vi.useFakeTimers();
		const docAddSpy = vi.spyOn(document, "addEventListener");

		initMermaidSystem();
		initMermaidSystem();

		const decryptedListeners = (
			docAddSpy.mock.calls as unknown[][]
		).filter((call) => call[0] === "password:decrypted");
		expect(decryptedListeners).toHaveLength(1);

		expect(
			document.head.querySelectorAll(
				'script[src="/cdn/mermaid/mermaid.min.js"]',
			),
		).toHaveLength(0);

		const diagram = createMermaidDomElement("graph TD; Secret-->Unlocked");
		document.body.appendChild(diagram);

		const initializeMock = vi.fn();
		const renderMock = vi.fn().mockResolvedValue({ svg: MOCK_SVG });
		const donePromise = new Promise<CustomEvent>((resolve) => {
			window.addEventListener(
				"mermaid:render:done",
				(ev) => resolve(ev as CustomEvent),
				{ once: true },
			);
		});

		document.dispatchEvent(
			new CustomEvent("password:decrypted", {
				detail: { container: diagram },
			}),
		);
		await vi.advanceTimersByTimeAsync(60);

		const scripts = document.head.querySelectorAll<HTMLScriptElement>(
			'script[src="/cdn/mermaid/mermaid.min.js"]',
		);
		expect(scripts).toHaveLength(1);

		(window as unknown as { mermaid?: unknown }).mermaid = {
			initialize: initializeMock,
			render: renderMock,
		};
		scripts[0].onload?.(new Event("load"));

		await vi.advanceTimersByTimeAsync(200);
		const doneEvent = await donePromise;

		expect(doneEvent.detail).toEqual({ count: 1 });
		expect(renderMock).toHaveBeenCalledTimes(1);
		expect(diagram.querySelector("svg")).not.toBeNull();
	});

	it("并发调用去重不重复插入 script，加载失败移除脚本并允许后续重试", async () => {
		vi.useFakeTimers();
		vi.spyOn(console, "error").mockImplementation(() => {});

		const diagram = createMermaidDomElement("graph LR; A-->B");
		document.body.appendChild(diagram);

		const firstCall = renderMermaidDiagrams();
		const secondCall = renderMermaidDiagrams();

		const scriptsAfterConcurrent =
			document.head.querySelectorAll<HTMLScriptElement>(
				'script[src="/cdn/mermaid/mermaid.min.js"]',
			);
		expect(scriptsAfterConcurrent).toHaveLength(1);

		// 第一次加载失败，应移除失败 script 并允许重试
		scriptsAfterConcurrent[0].onerror?.(new Event("error"));
		await Promise.all([firstCall, secondCall]);

		expect(
			document.head.querySelectorAll(
				'script[src="/cdn/mermaid/mermaid.min.js"]',
			),
		).toHaveLength(0);

		const initializeMock = vi.fn();
		const renderMock = vi.fn().mockResolvedValue({
			svg: MOCK_SVG,
		});

		// 推进定时器触发自动重试（pendingRender 会立即调度 scheduleRender(0)）
		await vi.advanceTimersByTimeAsync(10);

		const retryScripts = document.head.querySelectorAll<HTMLScriptElement>(
			'script[src="/cdn/mermaid/mermaid.min.js"]',
		);
		expect(retryScripts).toHaveLength(1);

		(window as unknown as { mermaid?: unknown }).mermaid = {
			initialize: initializeMock,
			render: renderMock,
		};
		retryScripts[0].onload?.(new Event("load"));
		await vi.advanceTimersByTimeAsync(150);

		expect(initializeMock).toHaveBeenCalledTimes(1);
		expect(renderMock).toHaveBeenCalledTimes(1);
		expect(diagram.querySelector("svg")).not.toBeNull();
	});

	it("initMermaidSystem 幂等且已移除 visibilitychange 无条件重渲染", () => {
		const docAddSpy = vi.spyOn(document, "addEventListener");

		initMermaidSystem();
		initMermaidSystem();
		initMermaidSystem();

		const pageLoadCalls = (docAddSpy.mock.calls as unknown[][]).filter(
			(call) => call[0] === "astro:page-load",
		);
		const beforeSwapCalls = (docAddSpy.mock.calls as unknown[][]).filter(
			(call) => call[0] === "astro:before-swap",
		);
		const visibilityCalls = (docAddSpy.mock.calls as unknown[][]).filter(
			(call) => call[0] === "visibilitychange",
		);

		expect(pageLoadCalls).toHaveLength(1);
		expect(beforeSwapCalls).toHaveLength(1);
		expect(visibilityCalls).toHaveLength(0);
	});

	it("astro:before-swap → astro:page-load 换页后清理旧缩放监听并恢复主题 MutationObserver", async () => {
		vi.useFakeTimers();

		const initializeMock = vi.fn();
		const renderMock = vi.fn().mockResolvedValue({
			svg: MOCK_SVG,
		});
		(window as unknown as { mermaid?: unknown }).mermaid = {
			initialize: initializeMock,
			render: renderMock,
		};

		const diagram1 = createMermaidDomElement("graph TD; P1-->P2");
		document.body.appendChild(diagram1);

		initMermaidSystem();
		const initialRender = renderMermaidDiagrams();
		await vi.advanceTimersByTimeAsync(150);
		await initialRender;
		expect(renderMock).toHaveBeenCalledTimes(1);

		const oldSvg = diagram1.querySelector("svg")!;
		const zoomController = attachZoomControls(diagram1, oldSvg);
		expect(zoomController.signal.aborted).toBe(false);

		// 模拟换页：仅派发 astro:before-swap -> astro:page-load（无 astro:after-swap）
		document.dispatchEvent(new Event("astro:before-swap"));
		expect(zoomController.signal.aborted).toBe(true);

		// swap 期间 MutationObserver 已断开，切换 class 不应调度渲染
		renderMock.mockClear();
		document.documentElement.classList.add("dark");
		await Promise.resolve();
		await vi.advanceTimersByTimeAsync(250);
		expect(renderMock).not.toHaveBeenCalled();
		document.documentElement.classList.remove("dark");

		document.body.innerHTML = "";
		const diagram2 = createMermaidDomElement("graph TD; Next-->Page");
		document.body.appendChild(diagram2);

		renderMock.mockClear();
		initializeMock.mockClear();

		document.dispatchEvent(new Event("astro:page-load"));
		await vi.advanceTimersByTimeAsync(250);
		expect(renderMock).toHaveBeenCalledTimes(1);
		expect(initializeMock).toHaveBeenLastCalledWith(
			expect.objectContaining({ theme: "default" }),
		);

		// 换页后切换 dark 主题，验证 MutationObserver 已重新连接并触发重渲染
		renderMock.mockClear();
		initializeMock.mockClear();
		document.documentElement.classList.add("dark");
		await Promise.resolve();
		await vi.advanceTimersByTimeAsync(300);

		expect(renderMock).toHaveBeenCalledTimes(1);
		expect(initializeMock).toHaveBeenLastCalledWith(
			expect.objectContaining({ theme: "dark" }),
		);
	});
});
