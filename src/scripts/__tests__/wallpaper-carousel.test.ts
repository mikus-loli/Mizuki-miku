import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pickRandomImage, type RandomImageStorage } from "../../utils/random-image";
import {
	destroyWallpaperCarousel,
	initWallpaperCarousel,
} from "../wallpaper-carousel";

function mountCarouselDom(options: {
	desktop?: string[];
	mobile?: string[];
	defaultMode?: string;
	intervalSeconds?: number;
}): HTMLElement {
	const {
		desktop = ["/a.jpg", "/b.jpg"],
		mobile = ["/c.jpg", "/d.jpg"],
		defaultMode = "banner",
		intervalSeconds = 5,
	} = options;
	const renderGroup = (
		group: string,
		items: string[],
		containerClass: string,
	): string =>
		items.length === 0
			? ""
			: `<div data-carousel-group="${group}" class="${containerClass}">
				${items
					.map(
						(_, index) =>
							`<img data-src="/${group}-${index}.jpg" data-carousel-item="${index}" style="opacity:${index === 0 ? 1 : 0}" />`,
					)
					.join("")}
			</div>`;

	document.body.innerHTML = `
		<div data-fullscreen-wallpaper
			data-default-wallpaper-mode="${defaultMode}"
			data-carousel-interval="${intervalSeconds}">
			${renderGroup("desktop", desktop, "hidden md:block")}
			${renderGroup("mobile", mobile, "block md:hidden")}
		</div>
	`;
	return document.querySelector<HTMLElement>("[data-fullscreen-wallpaper]")!;
}

function setDocumentHidden(hidden: boolean): void {
	Object.defineProperty(document, "hidden", {
		configurable: true,
		get: () => hidden,
	});
}

function getDesktopItems(): HTMLImageElement[] {
	return Array.from(
		document.querySelectorAll<HTMLImageElement>(
			'[data-carousel-group="desktop"] [data-carousel-item]',
		),
	);
}

function spyTimers(): {
	setSpy: ReturnType<typeof vi.spyOn>;
	clearSpy: ReturnType<typeof vi.spyOn>;
} {
	const setSpy = vi.spyOn(globalThis, "setInterval");
	const clearSpy = vi.spyOn(globalThis, "clearInterval");
	return { setSpy, clearSpy };
}

beforeEach(() => {
	vi.clearAllTimers();
	vi.useFakeTimers();
	localStorage.clear();
	sessionStorage.clear();
	document.body.innerHTML = "";
	destroyWallpaperCarousel();
	setDocumentHidden(false);
});
afterEach(() => {
	destroyWallpaperCarousel();
	vi.clearAllTimers();
	window.__wallpaper_cleanup = null;
	delete window.__wallpaper_cleanup;
	document.body.innerHTML = "";
	localStorage.clear();
	sessionStorage.clear();
	vi.clearAllTimers();
	vi.useRealTimers();
});

describe("wallpaper-carousel 启停与生命周期", () => {
	it("非 fullscreen 模式不加载图片、不启动定时器", () => {
		localStorage.setItem("wallpaperMode", "banner");
		const root = mountCarouselDom({ defaultMode: "banner" });

		const { setSpy } = spyTimers();
		initWallpaperCarousel();

		const items = getDesktopItems();
		expect(items[0].getAttribute("src")).toBeNull();
		expect(items[1].getAttribute("src")).toBeNull();
		expect(setSpy).not.toHaveBeenCalled();
		expect(root).toBeTruthy();
	});

	it("fullscreen 模式懒加载 data-src 并启动轮播，定时切换下标", () => {
		localStorage.setItem("wallpaperMode", "fullscreen");
		mountCarouselDom({ intervalSeconds: 5 });

		const { setSpy } = spyTimers();
		initWallpaperCarousel();

		const items = getDesktopItems();
		expect(items[0].getAttribute("src")).toBe("/desktop-0.jpg");
		expect(items[1].getAttribute("src")).toBe("/desktop-1.jpg");
		expect(items[0].style.opacity).toBe("1");
		// desktop 与 mobile 两组各注册一个定时器
		expect(setSpy).toHaveBeenCalledTimes(2);

		vi.advanceTimersByTime(5000);
		expect(items[0].style.opacity).toBe("0");
		expect(items[1].style.opacity).toBe("1");
		expect(sessionStorage.getItem("mizuki_wallpaper_index")).toBe("1");
	});

	it("页面隐藏时暂停计时，恢复可见时继续", () => {
		localStorage.setItem("wallpaperMode", "fullscreen");
		mountCarouselDom({ intervalSeconds: 5 });
		const { setSpy, clearSpy } = spyTimers();
		initWallpaperCarousel();

		expect(setSpy).toHaveBeenCalledTimes(2);

		setDocumentHidden(true);
		document.dispatchEvent(new Event("visibilitychange"));
		expect(clearSpy).toHaveBeenCalledTimes(2);

		// 隐藏期间推进时间不应切换图片
		const items = getDesktopItems();
		vi.advanceTimersByTime(15000);
		expect(items[0].style.opacity).toBe("1");
		expect(items[1].style.opacity).toBe("0");

		setDocumentHidden(false);
		document.dispatchEvent(new Event("visibilitychange"));
		expect(setSpy).toHaveBeenCalledTimes(4);

		vi.advanceTimersByTime(5000);
		expect(items[1].style.opacity).toBe("1");
	});

	it("重复初始化同一容器返回同一清理函数，不叠加定时器或监听", () => {
		localStorage.setItem("wallpaperMode", "fullscreen");
		mountCarouselDom({ intervalSeconds: 5 });
		const addDocSpy = vi.spyOn(document, "addEventListener");
		const addWinSpy = vi.spyOn(window, "addEventListener");

		const { setSpy, clearSpy } = spyTimers();
		const cleanup1 = initWallpaperCarousel();
		const cleanup2 = initWallpaperCarousel();
		const cleanup3 = initWallpaperCarousel();

		expect(cleanup2).toBe(cleanup1);
		expect(cleanup3).toBe(cleanup1);
		expect(setSpy).toHaveBeenCalledTimes(2);

		const visibilityAdds = addDocSpy.mock.calls.filter(
			([type]) => type === "visibilitychange",
		);
		const modeAdds = addWinSpy.mock.calls.filter(
			([type]) => type === "wallpaper-mode-change",
		);
		expect(visibilityAdds).toHaveLength(1);
		expect(modeAdds).toHaveLength(1);

		cleanup1();
		expect(clearSpy).toHaveBeenCalledTimes(2);
		addDocSpy.mockRestore();
		addWinSpy.mockRestore();
	});

	it("切换到 fullscreen 时才开始加载图片并启停，切回其他模式停止", () => {
		localStorage.setItem("wallpaperMode", "banner");
		mountCarouselDom({ defaultMode: "banner" });
		const { setSpy, clearSpy } = spyTimers();
		initWallpaperCarousel();

		const items = getDesktopItems();
		expect(items[0].getAttribute("src")).toBeNull();
		expect(setSpy).not.toHaveBeenCalled();

		localStorage.setItem("wallpaperMode", "fullscreen");
		window.dispatchEvent(
			new CustomEvent("wallpaper-mode-change", {
				detail: { mode: "fullscreen" },
			}),
		);
		expect(items[0].getAttribute("src")).toBe("/desktop-0.jpg");
		expect(setSpy).toHaveBeenCalledTimes(2);

		localStorage.setItem("wallpaperMode", "none");
		window.dispatchEvent(
			new CustomEvent("wallpaper-mode-change", {
				detail: { mode: "none" },
			}),
		);
		expect(clearSpy).toHaveBeenCalledTimes(2);
	});

	it("单图模式仅在激活时随机选图并防重入不重复追加", () => {
		localStorage.setItem("wallpaperMode", "fullscreen");
		document.body.innerHTML = `
			<div data-fullscreen-wallpaper
				data-default-wallpaper-mode="banner"
				data-desktop-images='["/desk-1.jpg","/desk-2.jpg"]'
				data-mobile-images='["/mob-1.jpg"]'
				data-position-class="object-center"
				data-blur-amount="1">
				<div id="wallpaper-single-container"></div>
			</div>
		`;
		const { setSpy } = spyTimers();
		initWallpaperCarousel();

		const container = document.getElementById("wallpaper-single-container")!;
		expect(container.querySelectorAll("img")).toHaveLength(2);

		// 重复初始化/模式事件不重复追加
		initWallpaperCarousel();
		window.dispatchEvent(
			new CustomEvent("wallpaper-mode-change", {
				detail: { mode: "fullscreen" },
			}),
		);
		expect(container.querySelectorAll("img")).toHaveLength(2);
		expect(setSpy).not.toHaveBeenCalled();
	});

	it("非 fullscreen 时单图模式不创建图片节点", () => {
		localStorage.setItem("wallpaperMode", "none");
		document.body.innerHTML = `
			<div data-fullscreen-wallpaper
				data-default-wallpaper-mode="banner"
				data-desktop-images='["/desk-1.jpg"]'
				data-mobile-images='["/mob-1.jpg"]'>
				<div id="wallpaper-single-container"></div>
			</div>
		`;
		initWallpaperCarousel();

		const container = document.getElementById("wallpaper-single-container")!;
		expect(container.querySelectorAll("img")).toHaveLength(0);
	});

	it("未写入 localStorage 时遵循 data-default-wallpaper-mode='fullscreen'", () => {
		mountCarouselDom({ defaultMode: "fullscreen", intervalSeconds: 5 });
		const { setSpy } = spyTimers();

		initWallpaperCarousel();

		const items = getDesktopItems();
		expect(items[0].getAttribute("src")).toBe("/desktop-0.jpg");
		expect(setSpy).toHaveBeenCalledTimes(2);
	});

	it("banner → fullscreen → none → fullscreen → banner 完整切换与 10 次连续事件不叠加定时器和监听", () => {
		localStorage.setItem("wallpaperMode", "banner");
		mountCarouselDom({ defaultMode: "banner", intervalSeconds: 5 });
		const addWinSpy = vi.spyOn(window, "addEventListener");
		const addDocSpy = vi.spyOn(document, "addEventListener");
		const { setSpy, clearSpy } = spyTimers();
		const activeIntervals = () =>
			setSpy.mock.calls.length - clearSpy.mock.calls.length;

		initWallpaperCarousel();
		const items = getDesktopItems();
		expect(items[0].getAttribute("src")).toBeNull();
		expect(activeIntervals()).toBe(0);

		const switchTo = (mode: string) => {
			localStorage.setItem("wallpaperMode", mode);
			window.dispatchEvent(
				new CustomEvent("wallpaper-mode-change", { detail: { mode } }),
			);
		};

		// 完整链路：banner → fullscreen → none → fullscreen → banner
		switchTo("fullscreen");
		expect(items[0].getAttribute("src")).toBe("/desktop-0.jpg");
		expect(activeIntervals()).toBe(2);

		switchTo("none");
		expect(activeIntervals()).toBe(0);

		switchTo("fullscreen");
		expect(activeIntervals()).toBe(2);

		switchTo("banner");
		expect(activeIntervals()).toBe(0);

		// 连续 10 次切换，定时器与监听数量不叠加
		for (let i = 0; i < 10; i++) {
			const mode = i % 2 === 0 ? "fullscreen" : "banner";
			switchTo(mode);
			expect(activeIntervals()).toBe(mode === "fullscreen" ? 2 : 0);
		}

		expect(
			addWinSpy.mock.calls.filter(
				([type]) => type === "wallpaper-mode-change",
			),
		).toHaveLength(1);
		expect(
			addDocSpy.mock.calls.filter(
				([type]) => type === "visibilitychange",
			),
		).toHaveLength(1);

		setSpy.mockRestore();
		clearSpy.mockRestore();
		addWinSpy.mockRestore();
		addDocSpy.mockRestore();
	});

	it("localStorage 抛出 SecurityError 时仍应按 wallpaper-mode-change 的 detail.mode 启动轮播", () => {
		mountCarouselDom({ defaultMode: "banner", intervalSeconds: 5 });
		const { setSpy, clearSpy } = spyTimers();
		const securityError = new DOMException(
			"Storage access denied",
			"SecurityError",
		);
		const getSpy = vi
			.spyOn(Storage.prototype, "getItem")
			.mockImplementation(() => {
				throw securityError;
			});

		initWallpaperCarousel();
		expect(setSpy).not.toHaveBeenCalled();

		window.dispatchEvent(
			new CustomEvent("wallpaper-mode-change", {
				detail: { mode: "fullscreen" },
			}),
		);
		expect(getDesktopItems()[0].getAttribute("src")).toBe("/desktop-0.jpg");
		expect(setSpy.mock.calls.length - clearSpy.mock.calls.length).toBe(2);

		// 受限存储下切后台暂停、切回前台仍应依据内存态 currentMode 恢复轮播
		setDocumentHidden(true);
		document.dispatchEvent(new Event("visibilitychange"));
		expect(setSpy.mock.calls.length - clearSpy.mock.calls.length).toBe(0);

		setDocumentHidden(false);
		document.dispatchEvent(new Event("visibilitychange"));
		expect(setSpy.mock.calls.length - clearSpy.mock.calls.length).toBe(2);

		getSpy.mockRestore();
		setSpy.mockRestore();
		clearSpy.mockRestore();
	});
});

describe("random-image 选图助手", () => {
	function createMemoryStorage(initial: Record<string, string> = {}): {
		data: Record<string, string>;
		storage: RandomImageStorage;
	} {
		const data = { ...initial };
		return {
			data,
			storage: {
				getItem: (key) => data[key] ?? null,
				setItem: (key, value) => {
					data[key] = value;
				},
			},
		};
	}

	it("空列表返回 null，单张图片直接返回且不写存储", () => {
		const { data, storage } = createMemoryStorage();
		expect(pickRandomImage([], { storage, storageKey: "k" })).toBeNull();
		expect(pickRandomImage(undefined)).toBeNull();
		expect(
			pickRandomImage(["only.jpg"], { storage, storageKey: "k" }),
		).toBe("only.jpg");
		expect(data).toEqual({});
	});

	it("多张图片时避开上一次选中的下标并记录新下标", () => {
		const { storage } = createMemoryStorage({ k: "0" });
		const next = pickRandomImage(["a.jpg", "b.jpg", "c.jpg"], {
			storage,
			storageKey: "k",
			random: () => 0,
		});
		// 候选为 [1, 2]，random=0 选 1
		expect(next).toBe("b.jpg");
	});

	it("历史下标越界或存储异常时安全回退", () => {
		const { data, storage } = createMemoryStorage({ k: "99" });
		const value = pickRandomImage(["a.jpg", "b.jpg"], {
			storage,
			storageKey: "k",
			random: () => 0.99,
		});
		expect(value).toBe("b.jpg");
		expect(data.k).toBe("1");

		const broken: RandomImageStorage = {
			getItem: () => {
				throw new Error("denied");
			},
			setItem: () => {
				throw new Error("denied");
			},
		};
		expect(
			pickRandomImage(["a.jpg", "b.jpg"], {
				storage: broken,
				storageKey: "k",
				random: () => 0,
			}),
		).toBe("a.jpg");

		expect(
			pickRandomImage(["a.jpg", "b.jpg"], {
				storage: null,
				random: () => Number.NaN,
			}),
		).toBe("a.jpg");
	});
});
