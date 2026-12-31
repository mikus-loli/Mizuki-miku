// FilterTabs 通用筛选模块
// 配合 astro:page-load / astro:before-swap 生命周期幂等初始化

declare global {
	interface Window {
		__filterTabsPageLifecycle?: AbortController;
	}
}

let pageController: AbortController | null = null;

function initFilterTabs(signal: AbortSignal): void {
	const containers = Array.from(
		document.querySelectorAll<HTMLElement>(".filter-tabs"),
	);

	for (const container of containers) {
		const tabs = Array.from(
			container.querySelectorAll<HTMLElement>(".filter-tabs-item"),
		);
		const filterAttr = tabs[0]?.dataset.filterAttr;
		if (!filterAttr) {
			continue;
		}

		const parent: ParentNode = container.closest(".card-base") ?? document;
		const items = Array.from(
			parent.querySelectorAll<HTMLElement>(`[data-${filterAttr}]`),
		);
		const noResults = parent.querySelector<HTMLElement>("#no-results");
		if (items.length === 0) {
			continue;
		}

		for (const tab of tabs) {
			tab.addEventListener(
				"click",
				() => {
					for (const t of tabs) {
						t.classList.remove("active");
					}
					tab.classList.add("active");

					const activeValue = tab.dataset.filterValue || "all";
					let visibleCount = 0;

					for (const item of items) {
						const itemValue = item.dataset[filterAttr];
						const match =
							activeValue === "all" ||
							(!!itemValue &&
								itemValue.split(",").includes(activeValue));

						if (match) {
							item.classList.remove("filtered-out");
							visibleCount++;
						} else {
							item.classList.add("filtered-out");
						}
					}

					if (noResults) {
						noResults.classList.toggle("hidden", visibleCount > 0);
					}
				},
				{ signal },
			);
		}
	}
}

export function initFilterTabsPage(): void {
	pageController?.abort();

	const controller = new AbortController();
	pageController = controller;
	initFilterTabs(controller.signal);
}

function cleanupFilterTabsPage(): void {
	pageController?.abort();
	pageController = null;
}

export function setupFilterTabs(): void {
	window.__filterTabsPageLifecycle?.abort();

	const controller = new AbortController();
	window.__filterTabsPageLifecycle = controller;
	const { signal } = controller;

	document.addEventListener("astro:page-load", () => initFilterTabsPage(), {
		signal,
	});
	document.addEventListener(
		"astro:before-swap",
		() => cleanupFilterTabsPage(),
		{
			signal,
		},
	);

	if (document.readyState === "loading") {
		document.addEventListener(
			"DOMContentLoaded",
			() => initFilterTabsPage(),
			{
				signal,
				once: true,
			},
		);
	} else {
		initFilterTabsPage();
	}
}
