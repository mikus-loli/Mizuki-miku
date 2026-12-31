/**
 * 文章列表 list/grid 布局模式单一真源。
 *
 * 统一负责：
 * - 读取/写入布局偏好（localStorage 为主，兼容旧的 sessionStorage 数据）；
 * - 将布局模式应用到主网格、右侧边栏和文章列表容器；
 * - 幂等绑定 layoutChange、astro:page-load、storage 与 Swup 换页钩子。
 */

import { siteConfig } from "../config";
import { onSwupReady, type SwupInstance } from "../utils/swup-ready";

export type LayoutMode = "list" | "grid";

export const POST_LIST_LAYOUT_STORAGE_KEY = "postListLayout";
export const LAYOUT_CHANGE_EVENT = "layoutChange";

export interface ApplyLayoutOptions {
	/** 是否更新 #main-grid 的 data-layout-mode。 */
	updateMainGrid?: boolean;
	/** 是否更新 .right-sidebar-container 的隐藏类。 */
	updateSidebar?: boolean;
	/** 是否更新 #post-list-container 的布局类。 */
	updatePostList?: boolean;
}

export interface BindLayoutModeOptions {
	/** 配置中的默认布局模式，未持久化时回退到它。 */
	defaultMode?: LayoutMode | string;
	/** Swup 轮询间隔（毫秒），默认 50。 */
	swupIntervalMs?: number;
	/** Swup 最长等待时间（毫秒），默认 2000。 */
	swupTimeoutMs?: number;
}

interface LayoutChangeDetail {
	layout?: unknown;
}

interface SyncState {
	cleanup: () => void;
	defaultMode: LayoutMode;
	handleApply: () => void;
	handleSwupNavigate: () => void;
	registerSwup: (swup: SwupInstance) => void;
	swupOwner: SwupInstance | null;
	swupReadyCancel: (() => void) | null;
}

const GRID_CLASSES = [
	"grid-mode",
	"grid",
	"grid-cols-1",
	"lg:grid-cols-2",
	"gap-6",
] as const;
const LIST_CLASSES = ["list-mode", "flex", "flex-col"] as const;

let activeSync: SyncState | null = null;

function isLayoutMode(value: unknown): value is LayoutMode {
	return value === "list" || value === "grid";
}

function readStorageValue(getter: () => Storage | undefined): string | null {
	try {
		const storage = getter();
		if (!storage) {
			return null;
		}
		return storage.getItem(POST_LIST_LAYOUT_STORAGE_KEY);
	} catch {
		return null;
	}
}

function writeStorageValue(setter: () => Storage | undefined, value: string): void {
	try {
		const storage = setter();
		if (storage) {
			storage.setItem(POST_LIST_LAYOUT_STORAGE_KEY, value);
		}
	} catch {
		// 存储不可用时忽略
	}
}

/**
 * 将任意值收敛为合法布局模式。
 */
export function normalizeLayoutMode(
	value: unknown,
	fallback?: unknown,
): LayoutMode {
	if (isLayoutMode(value)) {
		return value;
	}
	if (isLayoutMode(fallback)) {
		return fallback;
	}
	const configDefault = siteConfig.postListLayout?.defaultMode;
	return isLayoutMode(configDefault) ? configDefault : "list";
}

/**
 * 读取站点配置中的默认布局模式。
 */
export function getDefaultLayoutMode(): LayoutMode {
	return normalizeLayoutMode(siteConfig.postListLayout?.defaultMode);
}

/**
 * 读取已持久化的布局模式（不包含配置默认值兜底），没有合法记录时返回 null。
 */
export function getStoredLayoutMode(): LayoutMode | null {
	const localValue = readStorageValue(() => localStorage);
	if (isLayoutMode(localValue)) {
		return localValue;
	}
	const sessionValue = readStorageValue(() => sessionStorage);
	if (isLayoutMode(sessionValue)) {
		return sessionValue;
	}
	return null;
}

/**
 * 读取当前布局模式：优先 localStorage，其次旧 sessionStorage，最后回退默认值。
 */
export function getLayoutMode(defaultMode?: LayoutMode | string): LayoutMode {
	const stored = getStoredLayoutMode();
	if (stored) {
		return stored;
	}
	return normalizeLayoutMode(defaultMode);
}

/**
 * 将布局模式应用到 DOM。幂等且不写入内联 grid 样式。
 */
export function applyPostListLayout(
	mode: LayoutMode | string,
	options: ApplyLayoutOptions = {},
): LayoutMode {
	const next = normalizeLayoutMode(mode);
	if (typeof document === "undefined") {
		return next;
	}

	const {
		updateMainGrid = true,
		updateSidebar = true,
		updatePostList = true,
	} = options;

	if (updateMainGrid) {
		const mainGrid = document.getElementById("main-grid");
		if (mainGrid) {
			mainGrid.setAttribute("data-layout-mode", next);
		}
	}

	if (updateSidebar) {
		const rightSidebar = document.querySelector(
			".right-sidebar-container",
		);
		if (rightSidebar) {
			if (next === "grid") {
				rightSidebar.classList.add("hidden-in-grid-mode");
			} else {
				rightSidebar.classList.remove("hidden-in-grid-mode");
			}
		}
	}

	if (updatePostList) {
		const postListContainer =
			document.getElementById("post-list-container");
		if (postListContainer) {
			postListContainer.classList.remove("list-mode", "grid-mode");
			if (next === "grid") {
				postListContainer.classList.add(...GRID_CLASSES);
				postListContainer.classList.remove(...LIST_CLASSES);
			} else {
				postListContainer.classList.add(...LIST_CLASSES);
				postListContainer.classList.remove(...GRID_CLASSES);
			}
		}
	}

	return next;
}

export interface SetLayoutModeOptions {
	/** 是否派发 layoutChange 事件，默认 true。 */
	notify?: boolean;
	/** 是否将布局应用到当前 DOM，默认 true。 */
	apply?: boolean;
}

/**
 * 写入布局模式并立即应用、通知监听者。
 */
export function setLayoutMode(
	mode: LayoutMode | string,
	options: SetLayoutModeOptions = {},
): LayoutMode {
	const next = normalizeLayoutMode(mode);
	writeStorageValue(() => localStorage, next);
	writeStorageValue(() => sessionStorage, next);
	if (options.apply !== false) {
		applyPostListLayout(next);
	}
	if (options.notify !== false && typeof window !== "undefined") {
		window.dispatchEvent(
			new CustomEvent<LayoutChangeDetail>(LAYOUT_CHANGE_EVENT, {
				detail: { layout: next },
			}),
		);
	}
	return next;
}

/**
 * 幂等绑定布局同步逻辑，返回清理函数。
 * 重复调用不会叠加监听器或 Swup 钩子。
 */
export function bindLayoutModeSync(
	options: BindLayoutModeOptions = {},
): () => void {
	if (typeof window === "undefined" || typeof document === "undefined") {
		return () => {};
	}

	const defaultMode =
		options.defaultMode === undefined
			? getDefaultLayoutMode()
			: normalizeLayoutMode(options.defaultMode);

	if (activeSync) {
		// 后续调用未显式提供默认值时保留已有配置，避免覆盖先前的显式默认值
		if (options.defaultMode !== undefined) {
			activeSync.defaultMode = defaultMode;
		}

		const currentSwup = window.swup;
		if (currentSwup?.hooks && activeSync.swupOwner !== currentSwup) {
			if (activeSync.swupOwner?.hooks) {
				activeSync.swupOwner.hooks.off(
					"content:replace",
					activeSync.handleSwupNavigate,
				);
				activeSync.swupOwner.hooks.off(
					"page:view",
					activeSync.handleSwupNavigate,
				);
			}
			activeSync.swupReadyCancel?.();
			activeSync.swupReadyCancel = null;
			activeSync.registerSwup(currentSwup);
		}

		activeSync.handleApply();
		return activeSync.cleanup;
	}

	const handleApply = (): void => {
		applyPostListLayout(getLayoutMode(activeSync?.defaultMode ?? defaultMode));
	};

	const handleLayoutChange = (event: Event): void => {
		const detail = (event as CustomEvent<LayoutChangeDetail>).detail;
		if (typeof detail?.layout === "string") {
			applyPostListLayout(detail.layout);
		}
	};

	const handleStorage = (event: StorageEvent): void => {
		if (
			event.key === POST_LIST_LAYOUT_STORAGE_KEY ||
			event.key === null
		) {
			handleApply();
		}
	};

	const handlePageLoad = (): void => {
		handleApply();
	};

	const handleSwupNavigate = (): void => {
		handleApply();
	};

	const registerSwup = (swup: SwupInstance): void => {
		if (activeSync) {
			if (activeSync.swupOwner === swup) {
				return;
			}
			if (activeSync.swupOwner?.hooks) {
				activeSync.swupOwner.hooks.off(
					"content:replace",
					handleSwupNavigate,
				);
				activeSync.swupOwner.hooks.off("page:view", handleSwupNavigate);
			}
			swup.hooks.on("content:replace", handleSwupNavigate);
			swup.hooks.on("page:view", handleSwupNavigate);
			activeSync.swupOwner = swup;
		}
	};

	const cleanup = (): void => {
		if (activeSync?.cleanup !== cleanup) {
			return;
		}
		window.removeEventListener(LAYOUT_CHANGE_EVENT, handleLayoutChange);
		window.removeEventListener("storage", handleStorage);
		document.removeEventListener("astro:page-load", handlePageLoad);

		activeSync.swupReadyCancel?.();
		activeSync.swupReadyCancel = null;
		if (activeSync.swupOwner?.hooks) {
			activeSync.swupOwner.hooks.off(
				"content:replace",
				handleSwupNavigate,
			);
			activeSync.swupOwner.hooks.off("page:view", handleSwupNavigate);
		}
		activeSync = null;
	};

	activeSync = {
		cleanup,
		defaultMode,
		handleApply,
		handleSwupNavigate,
		registerSwup,
		swupOwner: null,
		swupReadyCancel: null,
	};

	window.addEventListener(LAYOUT_CHANGE_EVENT, handleLayoutChange);
	window.addEventListener("storage", handleStorage);
	document.addEventListener("astro:page-load", handlePageLoad);

	handleApply();

	const existingSwup = window.swup;
	if (existingSwup?.hooks) {
		registerSwup(existingSwup);
	} else {
		activeSync.swupReadyCancel = onSwupReady(
			(swup) => {
				if (!activeSync) {
					return;
				}
				activeSync.swupReadyCancel = null;
				activeSync.registerSwup(swup);
			},
			{
				intervalMs: options.swupIntervalMs ?? 50,
				timeoutMs: options.swupTimeoutMs ?? 2000,
			},
		);
	}

	return cleanup;
}

/**
 * 清理当前布局同步绑定（供测试或特殊场景使用）。
 */
export function clearLayoutModeSync(): void {
	activeSync?.cleanup();
}
