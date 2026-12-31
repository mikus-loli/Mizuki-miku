/**
 * 全屏壁纸轮播/单图控制器。
 *
 * 原先位于 FullscreenWallpaper.astro 的内联脚本，现由 Vite 打包：
 * - 仅在 wallpaperMode === "fullscreen" 时加载图片并启动定时器；
 * - 页面隐藏时暂停，恢复可见时继续；
 * - 重复初始化不会叠加定时器或事件监听；
 * - 单图/未激活模式下不触发图片加载；
 * - 单图模式通过共享 random-image 助手选图，并防止重复追加节点。
 */

import { pickRandomImage } from "../utils/random-image";

export interface WallpaperCarouselOptions {
	/** 轮播间隔（秒），默认读取 root.dataset.carouselInterval 或 5。 */
	intervalSeconds?: number;
	/** sessionStorage 中记录当前帧下标的 key。 */
	storageKey?: string;
}

interface GroupState {
	items: HTMLImageElement[];
	currentIndex: number;
	timer: ReturnType<typeof setInterval> | null;
	active: boolean;
	imagesLoaded: boolean;
}

const DEFAULT_ROOT_SELECTOR = "[data-fullscreen-wallpaper]";
const DEFAULT_STORAGE_KEY = "mizuki_wallpaper_index";
const DEFAULT_INTERVAL_SECONDS = 5;

let activeCleanup: (() => void) | null = null;
let activeRoot: HTMLElement | null = null;

function safeSessionGet(key: string): string | null {
	try {
		return typeof sessionStorage === "undefined"
			? null
			: sessionStorage.getItem(key);
	} catch {
		return null;
	}
}

function safeSessionSet(key: string, value: string): void {
	try {
		if (typeof sessionStorage !== "undefined") {
			sessionStorage.setItem(key, value);
		}
	} catch {
		// 存储不可用时忽略
	}
}

function readWallpaperMode(root: HTMLElement): string {
	try {
		const stored = localStorage.getItem("wallpaperMode");
		if (stored) {
			return stored;
		}
	} catch {
		// 存储不可用时使用默认值
	}
	return root.dataset.defaultWallpaperMode || "banner";
}

function parseIntervalSeconds(
	root: HTMLElement,
	override?: number,
): number {
	const candidate = override ?? Number(root.dataset.carouselInterval ?? "");
	if (Number.isFinite(candidate) && candidate > 0) {
		return candidate;
	}
	return DEFAULT_INTERVAL_SECONDS;
}

function parseJsonStringArray(raw: string | undefined): string[] {
	if (!raw) {
		return [];
	}
	try {
		const parsed: unknown = JSON.parse(raw);
		if (Array.isArray(parsed)) {
			return parsed.filter((item): item is string => typeof item === "string");
		}
	} catch {
		// 非法 JSON 视为空列表
	}
	return [];
}

/**
 * 销毁当前轮播实例。
 */
export function destroyWallpaperCarousel(): void {
	if (activeCleanup) {
		const cleanup = activeCleanup;
		activeCleanup = null;
		activeRoot = null;
		cleanup();
	}
}

/**
 * 初始化全屏壁纸轮播（或单图模式），返回幂等清理函数。
 */
export function initWallpaperCarousel(
	rootArg?: Element | null,
	options: WallpaperCarouselOptions = {},
): () => void {
	if (typeof document === "undefined" || typeof window === "undefined") {
		return () => {};
	}

	const root =
		rootArg instanceof HTMLElement
			? rootArg
			: document.querySelector<HTMLElement>(DEFAULT_ROOT_SELECTOR);
	if (!root) {
		return () => {};
	}

	if (activeCleanup && activeRoot === root) {
		return activeCleanup;
	}
	destroyWallpaperCarousel();

	const intervalSeconds = parseIntervalSeconds(
		root,
		options.intervalSeconds,
	);
	const storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;

	const parsedSavedIndex = Number.parseInt(
		safeSessionGet(storageKey) ?? "0",
		10,
	);
	const savedIndex = Number.isFinite(parsedSavedIndex) ? parsedSavedIndex : 0;

	const collectItems = (
		groupName: string,
		fallbackSelector: string,
	): HTMLImageElement[] => {
		const byData = Array.from(
			root.querySelectorAll<HTMLImageElement>(
				`[data-carousel-group="${groupName}"] [data-carousel-item]`,
			),
		);
		if (byData.length > 0) {
			return byData;
		}
		return Array.from(
			root.querySelectorAll<HTMLImageElement>(fallbackSelector),
		);
	};

	const groups = [
		collectItems("desktop", ".hidden.md\\:block [data-carousel-item]"),
		collectItems("mobile", ".block.md\\:hidden [data-carousel-item]"),
	];

	const isCarousel = groups.some((items) => items.length > 0);

	let currentMode = readWallpaperMode(root);

	const states: GroupState[] = groups.map((items) => {
		const safeIndex =
			savedIndex >= 0 && savedIndex < items.length ? savedIndex : 0;
		return {
			items,
			currentIndex: safeIndex,
			timer: null,
			active: items.length > 1,
			imagesLoaded: false,
		};
	});

	const applyIndex = (state: GroupState): void => {
		state.items.forEach((item, index) => {
			item.style.opacity = index === state.currentIndex ? "1" : "0";
		});
	};

	const loadCarouselSources = (): void => {
		states.forEach((state) => {
			if (state.imagesLoaded) {
				return;
			}
			state.items.forEach((item) => {
				const src = item.dataset.src;
				if (src && !item.getAttribute("src")) {
					item.src = src;
				}
			});
			state.imagesLoaded = true;
			applyIndex(state);
		});
	};

	const buildSingleImage = (
		src: string,
		alt: string,
		wrapperClass: string,
		positionClass: string,
		blurAmount: number,
	): HTMLDivElement => {
		const wrapper = document.createElement("div");
		wrapper.className = wrapperClass;
		wrapper.style.transform = "translateZ(0)";

		const img = document.createElement("img");
		img.src = src;
		img.alt = alt;
		img.className = `absolute inset-0 w-full h-full object-cover transition-opacity duration-1000 ${positionClass}`;
		img.decoding = "async";
		img.loading = "lazy";
		img.style.transform = "translateZ(0)";
		img.style.backfaceVisibility = "hidden";
		img.style.willChange = "opacity";
		if (blurAmount > 0) {
			img.style.filter = `blur(${blurAmount}px)`;
		}
		img.style.opacity = "1";

		wrapper.appendChild(img);
		return wrapper;
	};

	const ensureSingleImages = (): void => {
		const container = root.querySelector<HTMLElement>(
			"#wallpaper-single-container",
		);
		if (!container) {
			return;
		}
		if (container.dataset.singleReady === "1" || container.querySelector("img")) {
			container.dataset.singleReady = "1";
			return;
		}
		container.dataset.singleReady = "1";

		const desktopImages = parseJsonStringArray(root.dataset.desktopImages);
		const mobileImages = parseJsonStringArray(root.dataset.mobileImages);
		const positionClass = root.dataset.positionClass || "object-center";
		const blurAmount = Number(root.dataset.blurAmount ?? "0") || 0;

		const desktopSrc = pickRandomImage(desktopImages, {
			storageKey: "wallpaper_desktop_index",
		});
		const mobileSrc = pickRandomImage(mobileImages, {
			storageKey: "wallpaper_mobile_index",
		});

		if (desktopSrc) {
			container.appendChild(
				buildSingleImage(
					desktopSrc,
					"desktop wallpaper",
					"hidden lg:block w-full h-full relative",
					positionClass,
					blurAmount,
				),
			);
		}
		if (mobileSrc) {
			container.appendChild(
				buildSingleImage(
					mobileSrc,
					"mobile wallpaper",
					"block lg:hidden w-full h-full relative",
					positionClass,
					blurAmount,
				),
			);
		}
	};

	const switchNextImage = (state: GroupState): void => {
		if (state.items.length <= 1) {
			return;
		}
		const nextIndex = (state.currentIndex + 1) % state.items.length;
		const currentItem = state.items[state.currentIndex];
		const nextItem = state.items[nextIndex];
		if (currentItem) {
			currentItem.style.opacity = "0";
		}
		if (nextItem) {
			nextItem.style.opacity = "1";
		}
		state.currentIndex = nextIndex;
		safeSessionSet(storageKey, String(nextIndex));
	};

	const stop = (): void => {
		states.forEach((state) => {
			if (state.timer !== null) {
				clearInterval(state.timer);
				state.timer = null;
			}
		});
	};

	const start = (): void => {
		if (currentMode !== "fullscreen" || document.hidden) {
			return;
		}
		states.forEach((state) => {
			if (!state.active || state.timer !== null) {
				return;
			}
			state.timer = setInterval(() => {
				if (!state.items[0] || !document.body.contains(state.items[0])) {
					stop();
					return;
				}
				switchNextImage(state);
			}, intervalSeconds * 1000);
		});
	};

	const activate = (): void => {
		if (isCarousel) {
			loadCarouselSources();
			states.forEach(applyIndex);
		} else {
			ensureSingleImages();
		}
		start();
	};

	const deactivate = (): void => {
		stop();
	};

	const handleVisibilityChange = (): void => {
		if (document.hidden) {
			stop();
		} else if (currentMode === "fullscreen") {
			start();
		}
	};

	const handleModeChange = (event: Event): void => {
		const detail = (event as CustomEvent<{ mode?: string }>).detail;
		const mode = detail?.mode ?? readWallpaperMode(root);
		currentMode = mode;
		if (mode === "fullscreen") {
			activate();
		} else {
			deactivate();
		}
	};

	let destroyed = false;
	const cleanup = (): void => {
		if (destroyed) {
			return;
		}
		destroyed = true;
		stop();
		document.removeEventListener(
			"visibilitychange",
			handleVisibilityChange,
		);
		window.removeEventListener(
			"wallpaper-mode-change",
			handleModeChange as EventListener,
		);
		if (window.__wallpaper_cleanup === cleanup) {
			window.__wallpaper_cleanup = null;
		}
		if (activeCleanup === cleanup) {
			activeCleanup = null;
			activeRoot = null;
		}
	};

	activeCleanup = cleanup;
	activeRoot = root;
	window.__wallpaper_cleanup = cleanup;

	document.addEventListener("visibilitychange", handleVisibilityChange);
	window.addEventListener(
		"wallpaper-mode-change",
		handleModeChange as EventListener,
	);

	if (currentMode === "fullscreen") {
		activate();
	}

	return cleanup;
}
