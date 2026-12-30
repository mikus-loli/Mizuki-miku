import { DEFAULT_THEME, WALLPAPER_BANNER } from "@constants/constants";
import { parseFileName } from "@utils/album-scanner";
import {
	getDefaultHue,
	getHue,
	getStoredTheme,
	getStoredWallpaperMode,
	setHue,
	setWallpaperMode,
} from "@utils/setting-utils";
import {
	WIDGET_COMPONENT_MAP,
	widgetManager,
} from "@utils/widget-manager";
import { afterEach, describe, expect, it, vi } from "vitest";

import { siteConfig } from "@/config";

describe("parseFileName", () => {
	it("无下划线文件名：整体作为 baseName，无标签", () => {
		expect(parseFileName("IMG0001.jpg")).toEqual({
			baseName: "IMG0001",
			tags: [],
		});
	});

	it("单下划线文件名：第一段作为 baseName，其余作为标签", () => {
		expect(parseFileName("IMG_0001.jpg")).toEqual({
			baseName: "IMG",
			tags: ["0001"],
		});
	});

	it("多下划线文件名：第一段作为 baseName，其余作为标签", () => {
		expect(parseFileName("photo_travel_2025.jpg")).toEqual({
			baseName: "photo",
			tags: ["travel", "2025"],
		});
	});

	it("首字符下划线文件名：baseName 不为空且标签不含空串", () => {
		const result = parseFileName("_foo.jpg");
		expect(result.baseName).not.toBe("");
		expect(result.tags).toEqual(["foo"]);
	});

	it("连续下划线文件名：过滤空字符串标签", () => {
		expect(parseFileName("a__b.jpg")).toEqual({
			baseName: "a",
			tags: ["b"],
		});
		expect(parseFileName("a_.jpg")).toEqual({
			baseName: "a",
			tags: [],
		});
	});

	it("全下划线文件名：baseName 不为空且标签为空", () => {
		const result = parseFileName("___.jpg");
		expect(result.baseName).not.toBe("");
		expect(result.tags).toEqual([]);
	});
});

describe("WIDGET_COMPONENT_MAP", () => {
	it("包含 music-sidebar 映射且 getComponentPath 返回非空路径", () => {
		expect(WIDGET_COMPONENT_MAP["music-sidebar"]).toBeTruthy();
		expect(widgetManager.getComponentPath("music-sidebar")).toBeTruthy();
	});
});

describe("setting-utils 在 localStorage 抛出 SecurityError 时的容错", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		document.documentElement.style.removeProperty("--hue");
		document.documentElement.classList.remove(
			"dark",
			"is-theme-transitioning",
		);
		document.documentElement.removeAttribute("data-theme");
	});

	it("读取失败时安全回退默认值，写入失败不抛出", () => {
		const securityError = new DOMException(
			"Storage access denied",
			"SecurityError",
		);
		vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
			throw securityError;
		});
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw securityError;
		});
		const warnSpy = vi
			.spyOn(console, "warn")
			.mockImplementation(() => {});

		expect(getHue()).toBe(getDefaultHue());
		expect(getStoredTheme()).toBe(DEFAULT_THEME);
		expect(getStoredWallpaperMode()).toBe(
			siteConfig.wallpaperMode.defaultMode,
		);

		expect(() => setHue(280)).not.toThrow();
		expect(document.documentElement.style.getPropertyValue("--hue")).toBe(
			"280",
		);
		expect(() => setWallpaperMode(WALLPAPER_BANNER)).not.toThrow();
		expect(warnSpy).toHaveBeenCalled();
	});
});
