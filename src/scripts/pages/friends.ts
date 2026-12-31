// 友链页面交互模块
// 通过 Astro 页面脚本加载，配合 astro:page-load / astro:before-swap 生命周期幂等初始化

declare global {
	interface Window {
		__friendsPageLifecycle?: AbortController;
	}
}

const DEFAULT_COPY_SUCCESS_TEXT = "已复制";

let pageController: AbortController | null = null;

function createCopySuccessMarkup(text: string): string {
	return (
		'<div class="flex items-center gap-1">' +
		'<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">' +
		'<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path>' +
		"</svg>" +
		`<span class="text-xs">${text}</span>` +
		"</div>"
	);
}

export function initFriendsPage(): void {
	pageController?.abort();

	const searchInput = document.getElementById(
		"friend-search",
	) as HTMLInputElement | null;
	const friendsGrid = document.getElementById("friends-grid");
	const noResults = document.getElementById("no-results");
	if (!searchInput || !friendsGrid || !noResults) {
		pageController = null;
		return;
	}

	const controller = new AbortController();
	pageController = controller;
	const { signal } = controller;

	const tagFilters = Array.from(
		document.querySelectorAll<HTMLElement>(".filter-tag"),
	);
	const friendCards = Array.from(
		document.querySelectorAll<HTMLElement>(".friend-card"),
	);
	const copyButtons = Array.from(
		document.querySelectorAll<HTMLButtonElement>(".copy-link-btn"),
	);

	const copySuccessTextElement = document.getElementById(
		"friends-copy-success-text",
	);
	const copySuccessText = copySuccessTextElement
		? (copySuccessTextElement.textContent ?? DEFAULT_COPY_SUCCESS_TEXT)
		: DEFAULT_COPY_SUCCESS_TEXT;

	let currentTag = "all";
	let searchTerm = "";

	const filterFriends = (): void => {
		let visibleCount = 0;
		for (const card of friendCards) {
			const title = (card.getAttribute("data-title") || "").toLowerCase();
			const desc = (card.getAttribute("data-desc") || "").toLowerCase();
			const tags = card.getAttribute("data-tags") || "";

			const matchesSearch =
				!searchTerm ||
				title.includes(searchTerm) ||
				desc.includes(searchTerm);
			const matchesTag =
				currentTag === "all" || tags.split(",").includes(currentTag);

			if (matchesSearch && matchesTag) {
				card.style.display = "";
				visibleCount++;
			} else {
				card.style.display = "none";
			}
		}

		if (visibleCount === 0) {
			noResults.classList.remove("hidden");
			friendsGrid.classList.add("hidden");
		} else {
			noResults.classList.add("hidden");
			friendsGrid.classList.remove("hidden");
		}
	};

	searchInput.addEventListener(
		"input",
		() => {
			searchTerm = searchInput.value.toLowerCase();
			filterFriends();
		},
		{ signal },
	);

	for (const button of tagFilters) {
		button.addEventListener(
			"click",
			() => {
				for (const btn of tagFilters) {
					btn.classList.remove("active");
				}
				button.classList.add("active");

				currentTag = button.getAttribute("data-tag") || "all";
				filterFriends();
			},
			{ signal },
		);
	}

	for (const button of copyButtons) {
		button.addEventListener(
			"click",
			() => {
				const url = button.getAttribute("data-url");
				if (!url) {
					return;
				}

				const clipboard = navigator.clipboard;
				if (!clipboard || typeof clipboard.writeText !== "function") {
					return;
				}

				clipboard
					.writeText(url)
					.then(() => {
						if (signal.aborted) {
							return;
						}
						const originalHTML = button.innerHTML;
						button.innerHTML =
							createCopySuccessMarkup(copySuccessText);
						button.classList.add("text-green-500");
						const timer = setTimeout(() => {
							if (signal.aborted) {
								return;
							}
							button.innerHTML = originalHTML;
							button.classList.remove("text-green-500");
						}, 2000);
						signal.addEventListener(
							"abort",
							() => {
								clearTimeout(timer);
							},
							{ once: true },
						);
					})
					.catch((err: unknown) => {
						console.error("[Friends Page] Copy failed:", err);
					});
			},
			{ signal },
		);
	}
}

function cleanupFriendsPage(): void {
	pageController?.abort();
	pageController = null;
}

export function setupFriendsPage(): void {
	window.__friendsPageLifecycle?.abort();

	const controller = new AbortController();
	window.__friendsPageLifecycle = controller;
	const { signal } = controller;

	document.addEventListener("astro:page-load", () => initFriendsPage(), {
		signal,
	});
	document.addEventListener("astro:before-swap", () => cleanupFriendsPage(), {
		signal,
	});

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", () => initFriendsPage(), {
			signal,
			once: true,
		});
	} else {
		initFriendsPage();
	}
}
