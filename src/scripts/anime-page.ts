/**
 * 动漫列表页交互脚本。
 *
 * 拆自 anime.astro 的原内联脚本，负责：
 * 1. 列表/网格布局切换与 FLIP 过渡动画（含右侧边栏与主网格联动）；
 * 2. 状态筛选按钮的 FLIP 动画、无限滚动懒加载；
 * 3. 通过 onSwupReady 订阅 Swup 换页并幂等重初始化。
 */

import { onSwupReady } from "../utils/swup-ready";

const CONTAINER_ID = "anime-list-container";
const SENTINEL_ID = "infinite-scroll-sentinel";
const LAZY_STORE_ID = "anime-lazy-store";
const LAYOUT_NO_TRANSITION_CLASS = "anime-layout-no-transition";
const SWUP_REINIT_DELAY = 150;
const SWUP_READY_OPTIONS = { intervalMs: 100, timeoutMs: 5000 } as const;
const MAX_INIT_RETRIES = 10;
const LAZY_BATCH_SIZE = 24;
const STAGGER_LIMIT = 20;

type SwupInstance = NonNullable<Window["swup"]>;
type FilterListenerEntry = [Element, string, EventListener];

interface AnimePageWindow extends Window {
	__animeInitFilterButtons?: () => void;
	__animeInitLayout?: () => void;
	__animeSwupHooksBound?: boolean;
	__animeLayoutListenerBound?: boolean;
	__animeFilterObserver?: IntersectionObserver | null;
	animeFilterEventListeners?: FilterListenerEntry[];
	__animePageSwupRegistered?: boolean;
	__animePageSwupOwner?: SwupInstance | null;
	__animePageSwupCleanup?: (() => void) | null;
	__animeLayoutRetryTimer?: ReturnType<typeof setTimeout> | null;
	__animeLayoutFallbackTimer?: ReturnType<typeof setTimeout> | null;
}

function getWindow(): AnimePageWindow | null {
	return typeof window === "undefined"
		? null
		: (window as AnimePageWindow);
}

/**
 * 读取由 anime.astro 挂在容器上的 data-has-right-sidebars 配置。
 */
function pageHasRightSidebars(container: Element): boolean {
	const root =
		container.closest<HTMLElement>("[data-anime-page]") ??
		document.querySelector<HTMLElement>("[data-anime-page]");
	return root?.dataset.hasRightSidebars === "true";
}

function updateAnimeListLayout(layout: string, shouldAnimate = true): void {
	const animeListContainer = document.getElementById(CONTAINER_ID);
	if (!animeListContainer) {
		return;
	}
	animeListContainer.dataset.currentLayout = layout;

	const animeItems = Array.from(
		document.querySelectorAll<HTMLElement>("[data-anime-status]"),
	);
	const visibleItems = animeItems.filter((item) => item.offsetParent !== null);
	const firstPositions = new Map<
		HTMLElement,
		{ left: number; top: number; width: number; height: number }
	>();
	if (shouldAnimate) {
		visibleItems.forEach((item) => {
			const rect = item.getBoundingClientRect();
			firstPositions.set(item, {
				left: rect.left,
				top: rect.top,
				width: rect.width,
				height: rect.height,
			});
		});
	}

	// 用容器 class 代替向 <head> 动态注入带 !important 的 <style> 节点，
	// 对应规则位于 anime.astro 的全局样式中。
	animeListContainer.classList.add(LAYOUT_NO_TRANSITION_CLASS);
	animeListContainer.classList.remove(
		"anime-list-mode",
		"anime-grid-mode",
	);
	animeListContainer.classList.remove(
		"grid-cols-1",
		"md:grid-cols-2",
		"lg:grid-cols-3",
	);
	const hasRightSidebars = pageHasRightSidebars(animeListContainer);
	if (layout === "grid") {
		animeListContainer.classList.add("anime-grid-mode");
		if (hasRightSidebars) {
			const rightSidebar =
				document.querySelector<HTMLElement>(".right-sidebar-container");
			if (rightSidebar) {
				rightSidebar.style.display = "none";
				rightSidebar.classList.add("hidden-in-grid-mode");
			}
		}
		const mainGrid = document.getElementById("main-grid");
		if (mainGrid) {
			mainGrid.style.gridTemplateColumns = "17.5rem 1fr";
			mainGrid.classList.add("two-column-layout");
		}
	} else {
		animeListContainer.classList.add("anime-list-mode");
		animeListContainer.classList.add("grid-cols-1", "lg:grid-cols-2");
		if (hasRightSidebars) {
			const rightSidebar =
				document.querySelector<HTMLElement>(".right-sidebar-container");
			if (rightSidebar) {
				rightSidebar.style.display = "";
				rightSidebar.classList.remove("hidden-in-grid-mode");
			}
		}
		const mainGrid = document.getElementById("main-grid");
		if (mainGrid) {
			mainGrid.style.gridTemplateColumns = "";
			mainGrid.classList.remove("two-column-layout");
		}
	}

	void animeListContainer.offsetHeight;
	if (!shouldAnimate) {
		animeListContainer.classList.remove(LAYOUT_NO_TRANSITION_CLASS);
		return;
	}

	requestAnimationFrame(() => {
		animeListContainer.classList.remove(LAYOUT_NO_TRANSITION_CLASS);

		visibleItems.forEach((item) => {
			const first = firstPositions.get(item);
			if (!first) {
				return;
			}
			const last = item.getBoundingClientRect();

			const deltaX = Math.round(first.left - last.left);
			const deltaY = Math.round(first.top - last.top);
			const deltaW = first.width / last.width;
			const deltaH = first.height / last.height;

			if (
				Math.abs(deltaX) < 1 &&
				Math.abs(deltaY) < 1 &&
				Math.abs(deltaW - 1) < 0.01 &&
				Math.abs(deltaH - 1) < 0.01
			) {
				return;
			}

			item.style.willChange = "transform";
			item.style.transition = "none";
			item.style.transformOrigin = "top left";
			item.style.transform = `translate(${deltaX}px, ${deltaY}px) scale(${deltaW}, ${deltaH})`;
		});

		void animeListContainer.offsetHeight;
		requestAnimationFrame(() => {
			visibleItems.forEach((item) => {
				item.style.transition =
					"transform 0.5s cubic-bezier(0.25, 0.8, 0.25, 1)";
				item.style.transform = "";
			});
			setTimeout(() => {
				visibleItems.forEach((item) => {
					item.style.transition = "";
					item.style.transformOrigin = "";
					item.style.transform = "";
					item.style.willChange = "";
				});
			}, 500);
		});
	});
}

function initAnimeLayout(): boolean {
	const animeListContainer = document.getElementById(CONTAINER_ID);
	if (!animeListContainer) {
		return false;
	}
	const currentLayout = localStorage.getItem("postListLayout") || "list";
	updateAnimeListLayout(currentLayout, false);
	requestAnimationFrame(() => {
		animeListContainer.classList.remove("opacity-0");
	});
	return true;
}

function clearLayoutTimers(win: AnimePageWindow): void {
	if (win.__animeLayoutRetryTimer) {
		clearTimeout(win.__animeLayoutRetryTimer);
		win.__animeLayoutRetryTimer = null;
	}
	if (win.__animeLayoutFallbackTimer) {
		clearTimeout(win.__animeLayoutFallbackTimer);
		win.__animeLayoutFallbackTimer = null;
	}
}

function tryInitAnimeLayout(): void {
	const win = getWindow();
	if (!win) {
		return;
	}
	clearLayoutTimers(win);

	let retryCount = 0;
	const maxRetries = MAX_INIT_RETRIES;

	const tryInit = (): void => {
		win.__animeLayoutRetryTimer = null;
		if (initAnimeLayout()) {
			return;
		}
		if (retryCount < maxRetries) {
			retryCount++;
			const delay = Math.min(100 * Math.pow(1.5, retryCount), 1000);
			win.__animeLayoutRetryTimer = setTimeout(tryInit, delay);
		} else {
			win.__animeLayoutFallbackTimer = setTimeout(() => {
				win.__animeLayoutFallbackTimer = null;
				const animeListContainer =
					document.getElementById(CONTAINER_ID);
				if (animeListContainer) {
					const currentLayout =
						localStorage.getItem("postListLayout") || "list";
					updateAnimeListLayout(currentLayout, false);
					animeListContainer.classList.remove("opacity-0");
				}
			}, 2000);
		}
	};

	tryInit();
}

function initFilterButtons(): void {
	const win = getWindow();
	if (!win) {
		return;
	}
	win.__animeFilterObserver?.disconnect();
	win.__animeFilterObserver = null;

	const filterTags = Array.from(
		document.querySelectorAll<HTMLElement>(".anime-filter-tag"),
	);
	const sentinel = document.getElementById(SENTINEL_ID);
	const listContainer = document.getElementById(CONTAINER_ID);
	const lazyStore = document.getElementById(
		LAZY_STORE_ID,
	) as HTMLTemplateElement | null;

	const previousListeners = win.animeFilterEventListeners ?? [];
	previousListeners.forEach(([element, type, handler]) => {
		element.removeEventListener(type, handler);
	});

	const listeners: FilterListenerEntry[] = [];
	win.animeFilterEventListeners = listeners;

	filterTags.forEach((tag) => {
		const clickHandler: EventListener = (event) => {
			const clickedTag = event.currentTarget as HTMLElement;
			if (clickedTag.classList.contains("anime-active")) {
				return;
			}

			filterTags.forEach((t) => t.classList.remove("anime-active"));
			clickedTag.classList.add("anime-active");

			if (
				lazyStore &&
				lazyStore.content.children.length > 0 &&
				listContainer
			) {
				const fragment = document.createDocumentFragment();
				while (lazyStore.content.firstChild) {
					const node = lazyStore.content.firstChild;
					fragment.appendChild(node);
				}
				listContainer.appendChild(fragment);
			}

			if (sentinel) {
				sentinel.style.display = "none";
			}
			if (!listContainer) {
				return;
			}
			const initialHidden =
				listContainer.querySelectorAll(".initial-hidden");
			initialHidden.forEach((el) => {
				el.classList.remove("hidden", "initial-hidden");
			});

			const status = clickedTag.getAttribute("data-status");
			const animeItems = Array.from(listContainer.children).filter(
				(item) => item.hasAttribute("data-anime-status"),
			) as HTMLElement[];
			const itemsToHide: HTMLElement[] = [];
			const itemsToShow: HTMLElement[] = [];
			const itemsToKeep: HTMLElement[] = [];
			animeItems.forEach((item) => {
				const itemStatus = item.getAttribute("data-anime-status");
				const shouldShow = status === "all" || itemStatus === status;
				const isCurrentlyVisible =
					!item.classList.contains("anime-hidden");

				if (shouldShow) {
					isCurrentlyVisible
						? itemsToKeep.push(item)
						: itemsToShow.push(item);
				} else if (isCurrentlyVisible) {
					itemsToHide.push(item);
				}
			});
			const firstPositions = new Map<
				HTMLElement,
				{ left: number; top: number }
			>();
			itemsToKeep.forEach((item) => {
				const rect = item.getBoundingClientRect();
				firstPositions.set(item, {
					left: rect.left,
					top: rect.top,
				});
			});
			const runAnimation = () => {
				itemsToHide.forEach((item) => {
					item.classList.add("anime-hidden");
					item.classList.remove("anime-fade-out");
				});
				itemsToShow.forEach((item) => {
					item.classList.remove("anime-hidden");
					item.classList.add("anime-fade-in");
					item.style.transition = "none";
				});
				itemsToKeep.forEach((item) => {
					const first = firstPositions.get(item);
					if (!first) {
						return;
					}

					const rect = item.getBoundingClientRect();
					const deltaX = Math.round(first.left - rect.left);
					const deltaY = Math.round(first.top - rect.top);

					if (deltaX !== 0 || deltaY !== 0) {
						item.style.willChange = "transform";
						item.style.transition = "none";
						item.style.transform = `translate(${deltaX}px, ${deltaY}px)`;
					}
				});
				requestAnimationFrame(() => {
					itemsToKeep.forEach((item) => {
						item.style.transition =
							"transform 0.5s cubic-bezier(0.4, 0, 0.2, 1)";
						item.style.transform = "";
					});

					itemsToShow.forEach((item, index) => {
						item.style.transition = "";
						item.style.willChange = "opacity, transform";

						const delay =
							index < STAGGER_LIMIT ? index * 30 : 0;
						item.style.transitionDelay = `${delay}ms`;

						requestAnimationFrame(() => {
							item.classList.remove("anime-fade-in");
							item.classList.add("anime-fade-in-active");
						});
					});

					setTimeout(
						() => {
							[...itemsToKeep, ...itemsToShow].forEach((item) => {
								item.classList.remove("anime-fade-in-active");
								item.style.transition = "";
								item.style.transform = "";
								item.style.opacity = "";
								item.style.willChange = "";
								item.style.transitionDelay = "";
							});
						},
						600 +
							(itemsToShow.length > 0
								? Math.min(itemsToShow.length, STAGGER_LIMIT) *
									30
								: 0),
					);
				});
			};
			if (itemsToHide.length > 0) {
				itemsToHide.forEach((item) =>
					item.classList.add("anime-fade-out"),
				);
				setTimeout(runAnimation, 200);
			} else {
				runAnimation();
			}
		};

		tag.addEventListener("click", clickHandler);
		listeners.push([tag, "click", clickHandler]);
	});

	if (
		sentinel &&
		lazyStore &&
		listContainer &&
		typeof IntersectionObserver !== "undefined"
	) {
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries[0].isIntersecting) {
					if (lazyStore.content.children.length === 0) {
						sentinel.style.display = "none";
						observer.disconnect();
						return;
					}

					const fragment = document.createDocumentFragment();
					let movedCount = 0;
					while (
						lazyStore.content.firstChild &&
						movedCount < LAZY_BATCH_SIZE
					) {
						const node = lazyStore.content.firstChild;
						if (node.nodeType === 1) {
							(node as Element).classList.add(
								"anime-fade-in-active",
							);
						}
						fragment.appendChild(node);
						movedCount++;
					}

					requestAnimationFrame(() => {
						listContainer.appendChild(fragment);
						if (lazyStore.content.children.length === 0) {
							sentinel.style.display = "none";
							observer.disconnect();
						}
					});
				}
			},
			{ rootMargin: "200px" },
		);
		observer.observe(sentinel);
		win.__animeFilterObserver = observer;
	} else if (sentinel) {
		sentinel.style.display = "none";
	}
}

function bindLayoutChangeListener(): void {
	const win = getWindow();
	if (!win || win.__animeLayoutListenerBound) {
		return;
	}
	win.__animeLayoutListenerBound = true;
	window.addEventListener("layoutChange", (event) => {
		const detail = (event as CustomEvent<{ layout?: string }>).detail;
		if (detail?.layout) {
			updateAnimeListLayout(detail.layout);
		}
	});
}

function hasAnimePageRoot(): boolean {
	return (
		document.getElementById(CONTAINER_ID) !== null ||
		document.querySelector("[data-anime-page]") !== null
	);
}

function setupSwupListeners(): void {
	const win = getWindow();
	if (!win) {
		return;
	}
	const currentSwup = window.swup ?? null;
	if (
		win.__animePageSwupRegistered &&
		win.__animePageSwupOwner === currentSwup
	) {
		return;
	}

	// 清理上一次（可能属于旧 Swup 实例）的注册，保证幂等
	win.__animePageSwupCleanup?.();
	win.__animePageSwupCleanup = null;
	win.__animePageSwupRegistered = false;
	win.__animePageSwupOwner = null;
	win.__animeSwupHooksBound = false;

	const handleNavigation = (): void => {
		if (!hasAnimePageRoot()) {
			return;
		}
		tryInitAnimeLayout();
		setTimeout(() => initFilterButtons(), SWUP_REINIT_DELAY);
	};

	const registerHooks = (swup: SwupInstance): void => {
		swup.hooks.on("content:replace", handleNavigation);
		swup.hooks.on("page:view", handleNavigation);
		win.__animePageSwupOwner = swup;
		win.__animeSwupHooksBound = true;
	};

	win.__animePageSwupRegistered = true;
	const cancel = onSwupReady(registerHooks, SWUP_READY_OPTIONS);
	win.__animePageSwupCleanup = () => {
		cancel();
		const owner = win.__animePageSwupOwner;
		if (owner?.hooks) {
			owner.hooks.off("content:replace", handleNavigation);
			owner.hooks.off("page:view", handleNavigation);
		}
	};
}

function initAnimePage(): void {
	const win = getWindow();
	if (!win) {
		return;
	}
	win.__animeInitFilterButtons = initFilterButtons;
	win.__animeInitLayout = tryInitAnimeLayout;

	bindLayoutChangeListener();

	const start = (): void => {
		tryInitAnimeLayout();
		initFilterButtons();
	};

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", start, { once: true });
	} else {
		start();
	}

	setupSwupListeners();
}

initAnimePage();

export {
	initAnimeLayout,
	initAnimePage,
	initFilterButtons,
	tryInitAnimeLayout,
	updateAnimeListLayout,
};
