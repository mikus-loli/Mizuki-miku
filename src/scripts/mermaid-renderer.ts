/**
 * Mermaid 图表客户端渲染器
 *
 * 单一可缓存模块：仅在页面存在 Mermaid 图表时才按需加载 mermaid.min.js，
 * 并通过 AbortController 统一管理缩放、全屏与页面生命周期监听，避免监听器泄漏。
 */

interface MermaidApi {
	initialize: (config: Record<string, unknown>) => void;
	render: (id: string, code: string) => Promise<{ svg: string }>;
}

type MermaidWindow = Window & {
	mermaid?: MermaidApi;
	renderMermaidDiagrams?: () => void;
};

interface ZoomState {
	element: Element;
	svg: Element;
	wrapper: HTMLDivElement;
	controls: HTMLDivElement;
	controller: AbortController;
}

const MERMAID_SRC = "/cdn/mermaid/mermaid.min.js";
const MAX_RETRIES = 3;
const RETRY_DELAY = 1000;

const zoomStates = new WeakMap<Element, ZoomState>();
const activeZoomStates = new Set<ZoomState>();

let themeObserver: MutationObserver | null = null;
let lifecycleController: AbortController | null = null;
let fullscreenOverlay: HTMLDivElement | null = null;
let fullscreenController: AbortController | null = null;
let systemInitialized = false;
let currentTheme: string | null = null;
let isRendering = false;
let pendingRender = false;
let retryCount = 0;
let renderTimer: ReturnType<typeof setTimeout> | null = null;
let deferredTimer: ReturnType<typeof setTimeout> | null = null;
let deferredIdleHandle: number | null = null;
let mermaidLoadPromise: Promise<void> | null = null;
let mermaidScriptElement: HTMLScriptElement | null = null;

function getMermaid(): MermaidApi | undefined {
	return (window as MermaidWindow).mermaid;
}

function injectFullscreenStyles(): void {
	if (document.getElementById("mermaid-fullscreen-style")) {
		return;
	}

	const style = document.createElement("style");
	style.id = "mermaid-fullscreen-style";
	style.textContent = `
		:where(.mermaid[data-mermaid-code]) { position: relative; }
		.mermaid-fullscreen-btn {
			position: absolute;
			top: 10px;
			right: 10px;
			height: 36px;
			width: 36px;
			display: inline-flex;
			align-items: center;
			justify-content: center;
			opacity: 0;
			transition: opacity 0.2s ease;
			z-index: 3;
		}
		.mermaid:hover .mermaid-fullscreen-btn,
		.mermaid:focus-within .mermaid-fullscreen-btn {
			opacity: 1;
		}
		.mermaid-fullscreen-overlay {
			position: fixed;
			inset: 0;
			display: flex;
			align-items: center;
			justify-content: center;
			padding: clamp(12px, 3vw, 28px);
			backdrop-filter: blur(6px);
			z-index: 9999;
			background: var(--mermaid-fs-backdrop, rgba(15, 23, 42, 0.9));
		}
		.mermaid-fullscreen-stage {
			position: relative;
			width: min(1200px, 96vw);
			max-height: 90vh;
			padding: clamp(12px, 2vw, 18px);
			background: var(--mermaid-fs-surface, #0f172a);
			border: 1px solid var(--mermaid-fs-border, rgba(255,255,255,0.08));
			border-radius: 16px;
			box-shadow: 0 20px 80px rgba(0, 0, 0, 0.35);
			overflow: hidden;
		}
		.mermaid-fullscreen-stage svg {
			width: 100%;
			height: auto;
			min-height: 320px;
		}
		.mermaid-fullscreen-close {
			position: absolute;
			top: 10px;
			right: 10px;
			z-index: 4;
		}
		.mermaid-fullscreen-overlay .mermaid-zoom-controls {
			position: absolute;
			left: 12px;
			bottom: 12px;
			display: flex;
			gap: 8px;
		}
		body.mermaid-fullscreen-open { overflow: hidden; }
		`;
	document.head.appendChild(style);
}

function getThemePalette(): {
	isDark: boolean;
	primary: string;
	surface: string;
	text: string;
	muted: string;
	backdrop: string;
} {
	const htmlElement = document.documentElement;
	const isDark = htmlElement.classList.contains("dark");
	const styles = getComputedStyle(htmlElement);
	const primary =
		styles.getPropertyValue("--primary")?.trim() ||
		(isDark ? "#7dd3fc" : "#2563eb");
	const surface =
		styles.getPropertyValue("--card-bg")?.trim() ||
		styles.getPropertyValue("--surface")?.trim() ||
		(isDark ? "#0b1220" : "#ffffff");
	const text =
		styles.getPropertyValue("--text-color")?.trim() ||
		styles.getPropertyValue("--foreground")?.trim() ||
		(isDark ? "#e5e7eb" : "#0f172a");
	const muted =
		styles.getPropertyValue("--muted")?.trim() ||
		styles.getPropertyValue("--muted-foreground")?.trim() ||
		(isDark ? "#1f2937" : "#e5e7eb");
	const backdrop = isDark
		? "rgba(8, 15, 30, 0.9)"
		: "rgba(255, 255, 255, 0.94)";

	return { isDark, primary, surface, text, muted, backdrop };
}

/**
 * 关闭全屏弹窗，并终止全屏遮罩与全屏舞台上的全部监听器。
 */
export function closeFullscreen(): void {
	if (fullscreenController) {
		fullscreenController.abort();
		fullscreenController = null;
	}

	if (fullscreenOverlay) {
		const stage = fullscreenOverlay.querySelector(
			".mermaid-fullscreen-stage",
		);
		if (stage) {
			detachZoomControls(stage);
		}
		fullscreenOverlay.remove();
		fullscreenOverlay = null;
	}

	document.body?.classList.remove("mermaid-fullscreen-open");
}

/**
 * 打开全屏弹窗。每次打开使用独立 AbortController 管理 keydown 与缩放监听。
 */
export function openFullscreen(svgElement: Element): void {
	const palette = getThemePalette();
	injectFullscreenStyles();

	closeFullscreen();

	const controller = new AbortController();
	const { signal } = controller;

	const overlay = document.createElement("div");
	overlay.className = "mermaid-fullscreen-overlay";
	overlay.style.setProperty("--mermaid-fs-backdrop", palette.backdrop);
	overlay.style.setProperty("--mermaid-fs-surface", palette.surface);
	overlay.style.setProperty(
		"--mermaid-fs-border",
		palette.isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)",
	);

	const closeButton = document.createElement("button");
	closeButton.className =
		"mermaid-fullscreen-close btn-regular rounded-lg h-10 w-10";
	closeButton.title = "关闭全屏";
	closeButton.textContent = "✕";
	closeButton.addEventListener("click", closeFullscreen, { signal });

	const stage = document.createElement("div");
	stage.className = "mermaid-fullscreen-stage";

	const clonedSvg = svgElement.cloneNode(true) as Element;
	stage.appendChild(clonedSvg);
	overlay.appendChild(stage);
	overlay.appendChild(closeButton);

	overlay.addEventListener(
		"click",
		(ev) => {
			if (ev.target === overlay) {
				closeFullscreen();
			}
		},
		{ signal },
	);

	const escHandler = (ev: KeyboardEvent) => {
		if (ev.key === "Escape") {
			closeFullscreen();
		}
	};
	// 不使用 { once: true }，避免按下任意非 Escape 键后 Esc 监听被销毁
	window.addEventListener("keydown", escHandler, { signal });

	document.body.appendChild(overlay);
	document.body.classList.add("mermaid-fullscreen-open");
	fullscreenOverlay = overlay;
	fullscreenController = controller;

	// 为全屏内的图表添加缩放控制（其监听器挂在 stage 上，关闭时一并销毁）
	attachZoomControls(stage, clonedSvg);
}

function ensureFullscreenButton(element: Element): void {
	if (element.querySelector(".mermaid-fullscreen-btn")) {
		return;
	}

	const state = zoomStates.get(element);
	const listenerOptions = state
		? { signal: state.controller.signal }
		: undefined;

	const btn = document.createElement("button");
	btn.type = "button";
	btn.className = "mermaid-fullscreen-btn btn-regular rounded-lg h-9 w-9";
	btn.title = "全屏查看";
	btn.setAttribute("aria-label", "全屏查看 Mermaid 图表");
	btn.innerHTML = "⛶";
	btn.addEventListener(
		"click",
		(ev) => {
			ev.stopPropagation();
			const svg = element.querySelector("svg");
			if (!svg) {
				return;
			}
			openFullscreen(svg);
		},
		listenerOptions,
	);
	element.appendChild(btn);
}

function hasThemeChanged(): boolean {
	const isDark = document.documentElement.classList.contains("dark");
	const newTheme = isDark ? "dark" : "default";

	if (currentTheme !== newTheme) {
		currentTheme = newTheme;
		return true;
	}
	return false;
}

function waitForMermaid(timeout = 10000): Promise<MermaidApi> {
	return new Promise((resolve, reject) => {
		const startTime = Date.now();

		function check(): void {
			const mermaid = getMermaid();
			if (mermaid && typeof mermaid.initialize === "function") {
				resolve(mermaid);
			} else if (Date.now() - startTime > timeout) {
				reject(
					new Error(
						"Mermaid library failed to load within timeout",
					),
				);
			} else {
				setTimeout(check, 100);
			}
		}

		check();
	});
}

function cleanupMutationObserver(): void {
	if (themeObserver) {
		themeObserver.disconnect();
		themeObserver = null;
	}
}

function setupMutationObserver(): void {
	cleanupMutationObserver();

	themeObserver = new MutationObserver((mutations) => {
		for (const mutation of mutations) {
			if (
				mutation.type === "attributes" &&
				mutation.attributeName === "class"
			) {
				const target = mutation.target as HTMLElement;
				const wasDark = mutation.oldValue
					? mutation.oldValue.includes("dark")
					: false;
				const isDark = target.classList.contains("dark");

				if (wasDark !== isDark && hasThemeChanged()) {
					// 延迟渲染，避免主题切换时的闪烁
					scheduleRender(150);
				}
			}
		}
	});

	themeObserver.observe(document.documentElement, {
		attributes: true,
		attributeFilter: ["class"],
		attributeOldValue: true,
	});
}

/**
 * 解除某个容器上的缩放控制监听并还原 DOM。
 */
export function detachZoomControls(element: Element): void {
	const state = zoomStates.get(element);
	if (!state) {
		return;
	}

	zoomStates.delete(element);
	activeZoomStates.delete(state);
	state.controller.abort();
	state.controls.remove();

	if (state.svg.parentNode === state.wrapper) {
		const wrapperParent = state.wrapper.parentNode;
		if (wrapperParent) {
			wrapperParent.insertBefore(state.svg, state.wrapper);
		}
	}
	state.wrapper.remove();
}

/**
 * 解除页面上所有缩放控制监听（用于页面切换前清理）。
 */
export function detachAllZoomControls(): void {
	for (const state of Array.from(activeZoomStates)) {
		detachZoomControls(state.element);
	}
}

/**
 * 为图表容器绑定缩放/平移控制。
 * 每次重新绑定都会先 abort 旧控制器并清理旧 resize 定时器，绝不叠加监听。
 */
export function attachZoomControls(
	element: Element,
	svgElement: Element,
): AbortController {
	// 先清理同容器上的旧绑定
	detachZoomControls(element);

	const controller = new AbortController();
	const { signal } = controller;
	let resizeTimer: ReturnType<typeof setTimeout> | null = null;

	const wrapper = document.createElement("div");
	wrapper.className = "mermaid-zoom-wrapper";

	const svgParent = svgElement.parentNode;
	wrapper.appendChild(svgElement);
	if (svgParent) {
		svgParent.appendChild(wrapper);
	} else {
		element.appendChild(wrapper);
	}

	let scale = 1;
	let tx = 0;
	let ty = 0;
	const MIN_SCALE = 0.2;
	const MAX_SCALE = 6;

	function applyTransform(): void {
		wrapper.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
	}

	const controls = document.createElement("div");
	controls.className = "mermaid-zoom-controls";
	controls.innerHTML = `
		<button class="btn-regular rounded-lg h-10 w-10 active:scale-90" data-action="zoom-in" title="Zoom in">+</button>
		<button class="btn-regular rounded-lg h-10 w-10 active:scale-90" data-action="zoom-out" title="Zoom out">−</button>
		<button class="btn-regular rounded-lg h-10 w-10 active:scale-90" data-action="reset" title="Reset">⤾</button>
	`;
	element.appendChild(controls);

	controls.addEventListener(
		"click",
		(ev) => {
			const target = ev.target as HTMLElement | null;
			const action = target?.getAttribute?.("data-action");
			if (!action) {
				return;
			}

			switch (action) {
				case "zoom-in":
					scale = Math.min(MAX_SCALE, +(scale * 1.2).toFixed(3));
					applyTransform();
					break;
				case "zoom-out":
					scale = Math.max(MIN_SCALE, +(scale / 1.2).toFixed(3));
					applyTransform();
					break;
				case "reset":
					scale = 1;
					tx = 0;
					ty = 0;
					applyTransform();
					break;
			}
		},
		{ signal },
	);

	let isPanning = false;
	let startX = 0;
	let startY = 0;
	let startTx = 0;
	let startTy = 0;

	wrapper.style.touchAction = "none";

	wrapper.addEventListener(
		"pointerdown",
		(ev) => {
			if (ev.button !== 0) {
				return;
			}
			isPanning = true;
			try {
				wrapper.setPointerCapture(ev.pointerId);
			} catch {
				// 忽略不支持 pointer capture 的环境
			}
			startX = ev.clientX;
			startY = ev.clientY;
			startTx = tx;
			startTy = ty;
		},
		{ signal },
	);

	wrapper.addEventListener(
		"pointermove",
		(ev) => {
			if (!isPanning) {
				return;
			}
			const dx = ev.clientX - startX;
			const dy = ev.clientY - startY;
			tx = startTx + dx / scale;
			ty = startTy + dy / scale;
			applyTransform();
		},
		{ signal },
	);

	wrapper.addEventListener(
		"pointerup",
		(ev) => {
			isPanning = false;
			try {
				wrapper.releasePointerCapture(ev.pointerId);
			} catch {
				// 忽略不支持 pointer capture 的环境
			}
		},
		{ signal },
	);

	wrapper.addEventListener(
		"pointercancel",
		() => {
			isPanning = false;
		},
		{ signal },
	);

	// 鼠标滚轮缩放
	element.addEventListener(
		"wheel",
		(ev: WheelEvent) => {
			ev.preventDefault();
			const delta = -ev.deltaY;
			const zoomFactor = delta > 0 ? 1.12 : 1 / 1.12;
			const prevScale = scale;
			scale = Math.min(
				MAX_SCALE,
				Math.max(MIN_SCALE, +(scale * zoomFactor).toFixed(3)),
			);

			const rect = wrapper.getBoundingClientRect();
			const cx = ev.clientX - rect.left;
			const cy = ev.clientY - rect.top;

			const worldX = cx / prevScale - tx;
			const worldY = cy / prevScale - ty;

			tx = cx / scale - worldX;
			ty = cy / scale - worldY;

			applyTransform();
		},
		{ passive: false, signal },
	);

	// 双击重置
	wrapper.addEventListener(
		"dblclick",
		() => {
			scale = 1;
			tx = 0;
			ty = 0;
			applyTransform();
		},
		{ signal },
	);

	applyTransform();

	window.addEventListener(
		"resize",
		() => {
			if (resizeTimer !== null) {
				clearTimeout(resizeTimer);
			}
			resizeTimer = setTimeout(() => {
				resizeTimer = null;
				applyTransform();
			}, 200);
		},
		{ signal },
	);

	// 控制器被外部 abort 时也清理 resize 定时器
	signal.addEventListener("abort", () => {
		if (resizeTimer !== null) {
			clearTimeout(resizeTimer);
			resizeTimer = null;
		}
	});

	const state: ZoomState = {
		element,
		svg: svgElement,
		wrapper,
		controls,
		controller,
	};
	zoomStates.set(element, state);
	activeZoomStates.add(state);

	return controller;
}

function cancelDeferredInitialize(): void {
	if (deferredTimer !== null) {
		clearTimeout(deferredTimer);
		deferredTimer = null;
	}
	if (deferredIdleHandle !== null) {
		if ("cancelIdleCallback" in window) {
			window.cancelIdleCallback(deferredIdleHandle);
		}
		deferredIdleHandle = null;
	}
}

function cancelScheduledRender(): void {
	if (renderTimer !== null) {
		clearTimeout(renderTimer);
		renderTimer = null;
	}
}

function scheduleRender(delay = 100): void {
	cancelDeferredInitialize();
	cancelScheduledRender();
	renderTimer = setTimeout(() => {
		renderTimer = null;
		void renderMermaidDiagrams();
	}, delay);
}

function setupEventListeners(): void {
	if (lifecycleController) {
		return;
	}

	const controller = new AbortController();
	lifecycleController = controller;
	const { signal } = controller;

	// 监听页面切换
	document.addEventListener(
		"astro:page-load",
		() => {
			currentTheme = null;
			retryCount = 0;
			if (themeObserver === null) {
				setupMutationObserver();
			}
			if (hasMermaidDiagrams()) {
				scheduleRender(100);
			}
		},
		{ signal },
	);

	// 页面切换前清理主题观察器、全屏状态与所有缩放监听
	document.addEventListener(
		"astro:before-swap",
		() => {
			cancelScheduledRender();
			cancelDeferredInitialize();
			closeFullscreen();
			detachAllZoomControls();
			cleanupMutationObserver();
		},
		{ signal },
	);

	// 加密文章解密后新增 .mermaid[data-mermaid-code]，按需重新渲染
	document.addEventListener(
		"password:decrypted",
		() => {
			if (hasMermaidDiagrams()) {
				scheduleRender(50);
			}
		},
		{ signal },
	);

	// Swup 页面切换后重新设置 Observer（幂等）
	document.addEventListener(
		"astro:after-swap",
		() => {
			if (themeObserver === null) {
				setupMutationObserver();
			}
		},
		{ signal },
	);
}

function initializeMermaidConfig(isDark: boolean): void {
	const mermaid = getMermaid();
	if (!mermaid) {
		return;
	}

	const theme = isDark ? "dark" : "default";
	mermaid.initialize({
		startOnLoad: false,
		theme,
		themeVariables: {
			fontFamily: "inherit",
			fontSize: "16px",
			// 强制应用主题变量
			primaryColor: isDark ? "#ffffff" : "#000000",
			primaryTextColor: isDark ? "#ffffff" : "#000000",
			primaryBorderColor: isDark ? "#ffffff" : "#000000",
			lineColor: isDark ? "#ffffff" : "#000000",
			secondaryColor: isDark ? "#333333" : "#f0f0f0",
			tertiaryColor: isDark ? "#555555" : "#e0e0e0",
		},
		securityLevel: "strict",
		errorLevel: "warn",
		logLevel: "error",
	});
}

async function ensureMermaidLibrary(): Promise<MermaidApi> {
	if (!getMermaid()) {
		await loadMermaid();
	}
	return waitForMermaid();
}

/**
 * 渲染页面中所有 Mermaid 图表。
 * 若 mermaid.min.js 尚未加载（例如加密文章解密后新增了图表），会按需加载后再渲染。
 */
export async function renderMermaidDiagrams(): Promise<void> {
	if (isRendering) {
		pendingRender = true;
		return;
	}

	const mermaidElements = Array.from(
		document.querySelectorAll<HTMLElement>(".mermaid[data-mermaid-code]"),
	);

	if (mermaidElements.length === 0) {
		window.dispatchEvent(
			new CustomEvent("mermaid:render:done", {
				detail: { count: 0 },
			}),
		);
		return;
	}

	isRendering = true;
	window.dispatchEvent(new CustomEvent("mermaid:render:start"));

	try {
		await ensureMermaidLibrary();

		// 延迟检测主题，确保 DOM 已经更新
		await new Promise((resolve) => setTimeout(resolve, 100));

		const isDark = document.documentElement.classList.contains("dark");
		initializeMermaidConfig(isDark);

		// 分批渲染，避免一次性阻塞主线程
		const BATCH_SIZE = 3;
		let index = 0;

		const renderBatch = async (): Promise<void> => {
			const batch = mermaidElements.slice(index, index + BATCH_SIZE);
			if (batch.length === 0) {
				return;
			}

			await Promise.all(
				batch.map(async (element, localIndex) => {
					const globalIndex = index + localIndex;
					let attempts = 0;
					const maxAttempts = 3;

					while (attempts < maxAttempts) {
						try {
							const code =
								element.getAttribute("data-mermaid-code");

							if (!code) {
								break;
							}

							// 换页途中节点已离屏，跳过后续 DOM 写入与监听绑定
							if (!element.isConnected) {
								break;
							}

							// 清理旧缩放绑定，避免重渲染叠加监听
							detachZoomControls(element);

							// 显示加载状态
							element.innerHTML =
								'<div class="mermaid-loading">Rendering diagram...</div>';

							const mermaid = getMermaid();
							if (!mermaid) {
								throw new Error("Mermaid not available");
							}

							// 渲染图表
							const { svg } = await mermaid.render(
								`mermaid-${Date.now()}-${globalIndex}-${attempts}`,
								code,
							);

							// 异步渲染期间可能已换页：节点离屏时不再写入 DOM/绑定缩放监听
							if (!element.isConnected) {
								break;
							}

							const parser = new DOMParser();
							const doc = parser.parseFromString(
								svg,
								"image/svg+xml",
							);
							const svgElement = doc.documentElement;

							element.innerHTML = "";
							element.appendChild(svgElement);

							// 添加响应式支持
							const insertedSvg = element.querySelector("svg");
							if (insertedSvg) {
								insertedSvg.setAttribute("width", "100%");
								insertedSvg.removeAttribute("height");
								insertedSvg.style.maxWidth = "100%";
								insertedSvg.style.height = "auto";
								//Todo 需要根据实际情况
								insertedSvg.style.minHeight = "300px";

								// 强制应用样式
								if (isDark) {
									svgElement.style.filter =
										"brightness(0.9) contrast(1.1)";
								} else {
									svgElement.style.filter = "none";
								}
								attachZoomControls(element, insertedSvg);
								ensureFullscreenButton(element);
							}

							// 渲染成功，跳出重试循环
							break;
						} catch (error) {
							attempts++;
							console.warn(
								`Mermaid rendering attempt ${attempts} failed for element ${globalIndex}:`,
								error,
							);

							if (attempts >= maxAttempts) {
								console.error(
									`Failed to render Mermaid diagram after ${maxAttempts} attempts:`,
									error,
								);
								element.innerHTML = `
									<div class="mermaid-error">
										<p>Failed to render diagram after ${maxAttempts} attempts.</p>
										<button onclick="location.reload()" style="margin-top: 8px; padding: 4px 8px; background: var(--primary); color: white; border: none; border-radius: 4px; cursor: pointer;">
											Retry Page
										</button>
									</div>
								`;
							} else {
								// 等待一段时间后重试
								await new Promise((resolve) =>
									setTimeout(resolve, 500 * attempts),
								);
							}
						}
					}
				}),
			);

			index += BATCH_SIZE;

			if (index < mermaidElements.length) {
				// 在空闲时间继续渲染下一批，避免长时间阻塞主线程
				await new Promise<void>((resolve) => {
					if ("requestIdleCallback" in window) {
						window.requestIdleCallback(() => resolve());
					} else {
						setTimeout(resolve, 50);
					}
				});
				await renderBatch();
			}
		};

		await renderBatch();
		retryCount = 0; // 重置重试计数
		window.dispatchEvent(
			new CustomEvent("mermaid:render:done", {
				detail: { count: mermaidElements.length },
			}),
		);
	} catch (error) {
		console.error("Error in renderMermaidDiagrams:", error);
		window.dispatchEvent(new CustomEvent("mermaid:render:done"));

		// 如果渲染失败，尝试重新渲染
		if (retryCount < MAX_RETRIES) {
			retryCount++;
			scheduleRender(RETRY_DELAY * retryCount);
		}
	} finally {
		isRendering = false;
		if (pendingRender) {
			pendingRender = false;
			scheduleRender(0);
		}
	}
}

function initializeThemeState(): void {
	const isDark = document.documentElement.classList.contains("dark");
	currentTheme = isDark ? "dark" : "default";
}

// 加载 Mermaid 库（按需，去重）
function loadMermaid(): Promise<void> {
	if (getMermaid() !== undefined) {
		return Promise.resolve();
	}

	if (mermaidLoadPromise) {
		return mermaidLoadPromise;
	}

	const promise = new Promise<void>((resolve, reject) => {
		const script = document.createElement("script");
		script.src = MERMAID_SRC;
		script.async = true;

		script.onload = () => {
			mermaidLoadPromise = null;
			resolve();
		};

		script.onerror = () => {
			mermaidLoadPromise = null;
			if (mermaidScriptElement === script) {
				mermaidScriptElement = null;
			}
			script.remove();
			reject(new Error("Failed to load Mermaid library"));
		};

		mermaidScriptElement = script;
		document.head.appendChild(script);
	});

	mermaidLoadPromise = promise;
	return promise;
}

// 检查页面中是否有 Mermaid 图表
function hasMermaidDiagrams(): boolean {
	return (
		document.querySelectorAll(".mermaid, pre code.language-mermaid")
			.length > 0
	);
}

// 延迟初始化，避免阻塞 LCP
function deferredInitialize(): void {
	if ("requestIdleCallback" in window) {
		deferredIdleHandle = window.requestIdleCallback(
			() => {
				deferredIdleHandle = null;
				void renderMermaidDiagrams();
			},
			{ timeout: 3000 },
		);
	} else {
		deferredTimer = setTimeout(() => {
			deferredTimer = null;
			void renderMermaidDiagrams();
		}, 200);
	}
}

/**
 * 初始化 Mermaid 渲染系统（幂等）。
 * 始终挂载 window.renderMermaidDiagrams，仅在存在图表时按需加载 mermaid.min.js。
 */
export function initMermaidSystem(): void {
	(window as MermaidWindow).renderMermaidDiagrams = () => {
		void renderMermaidDiagrams();
	};

	if (systemInitialized) {
		return;
	}
	systemInitialized = true;

	// 设置监听器与主题观察器
	setupMutationObserver();
	setupEventListeners();
	initializeThemeState();

	// 只有在页面有 Mermaid 图表时才延迟加载库
	if (hasMermaidDiagrams()) {
		deferredInitialize();
	}
}

/**
 * 重置模块状态，仅供单元测试使用。
 */
export function resetMermaidForTests(): void {
	cancelScheduledRender();
	cancelDeferredInitialize();

	if (lifecycleController) {
		lifecycleController.abort();
		lifecycleController = null;
	}

	cleanupMutationObserver();
	closeFullscreen();
	detachAllZoomControls();

	if (mermaidScriptElement) {
		mermaidScriptElement.remove();
		mermaidScriptElement = null;
	}

	document.getElementById("mermaid-fullscreen-style")?.remove();

	delete (window as MermaidWindow).renderMermaidDiagrams;

	mermaidLoadPromise = null;
	systemInitialized = false;
	isRendering = false;
	pendingRender = false;
	retryCount = 0;
	currentTheme = null;
}
