import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
	TOCConfig as MobileTOCConfig,
	TOCItem as MobileTOCItem,
} from "../hooks/useMobileTOC";
import {
	generateTOCItems as generateMobileTOCItems,
	getTOCConfig as getMobileTOCConfig,
	scrollToHeading as mobileScrollToHeading,
} from "../hooks/useMobileTOC";
import type { HeadingData, TOCConfig, TOCItem } from "../types";
import {
	getKatakanaBadge,
	JAPANESE_KATAKANA,
	KATAKANA_COUNT,
} from "../utils/japanese-katakana";
import {
	escapeHTML,
	extractHeadings,
	generateTOCItems,
	getMinLevel,
	getTOCConfig,
} from "../utils/toc-utils";

function createConfig(overrides: Partial<TOCConfig> = {}): TOCConfig {
	return {
		enable: true,
		mode: "sidebar",
		depth: 3,
		useJapaneseBadge: false,
		...overrides,
	};
}

function appendHeading(tag: string, id: string, text: string): HTMLElement {
	const heading = document.createElement(tag);
	if (id) {
		heading.id = id;
	}
	heading.textContent = text;
	document.body.appendChild(heading);
	return heading;
}

beforeEach(() => {
	document.body.innerHTML = "";
	window.siteConfig = {};
});

afterEach(() => {
	document.body.innerHTML = "";
	window.siteConfig = {};
	vi.restoreAllMocks();
});

describe("共享 generateTOCItems（utils/toc-utils）", () => {
	it("空标题返回空数组且最小级别默认为 1", () => {
		expect(getMinLevel([])).toBe(1);
		expect(generateTOCItems([], createConfig())).toEqual([]);
	});

	it("按最小标题级别计算相对深度", () => {
		const headings: HeadingData[] = [
			{ id: "a", text: "一级", level: 2 },
			{ id: "b", text: "二级", level: 3 },
			{ id: "c", text: "三级", level: 4 },
			{ id: "d", text: "二级", level: 3 },
		];

		expect(getMinLevel(headings)).toBe(2);
		const items = generateTOCItems(headings, createConfig({ depth: 4 }));
		expect(items.map(({ id, level, depth }) => ({ id, level, depth }))).toEqual([
			{ id: "a", level: 2, depth: 0 },
			{ id: "b", level: 3, depth: 1 },
			{ id: "c", level: 4, depth: 2 },
			{ id: "d", level: 3, depth: 1 },
		]);
	});

	it("过滤超过 maxDepth 的标题", () => {
		const headings: HeadingData[] = [
			{ id: "a", text: "一级", level: 2 },
			{ id: "b", text: "二级", level: 3 },
			{ id: "c", text: "三级", level: 4 },
			{ id: "d", text: "四级", level: 5 },
		];

		const depth2 = generateTOCItems(headings, createConfig({ depth: 2 }));
		expect(depth2.map((item) => item.id)).toEqual(["a", "b"]);

		const depth3 = generateTOCItems(headings, createConfig({ depth: 3 }));
		expect(depth3.map((item) => item.id)).toEqual(["a", "b", "c"]);
	});

	it("按配置生成数字徽章或日语片假名徽章，仅顶级标题带徽章", () => {
		const headings: HeadingData[] = [
			{ id: "top-1", text: "一", level: 2 },
			{ id: "sub", text: "小节", level: 3 },
			{ id: "top-2", text: "二", level: 2 },
			{ id: "top-3", text: "三", level: 2 },
		];

		const numeric = generateTOCItems(
			headings,
			createConfig({ useJapaneseBadge: false }),
		);
		expect(numeric.map((item) => item.badge)).toEqual([
			"1",
			undefined,
			"2",
			"3",
		]);

		const japanese = generateTOCItems(
			headings,
			createConfig({ useJapaneseBadge: true }),
		);
		expect(japanese.map((item) => item.badge)).toEqual([
			"ア",
			undefined,
			"イ",
			"ウ",
		]);
	});

	it("日语徽章超出片假名表后回退为数字", () => {
		const headings: HeadingData[] = Array.from(
			{ length: KATAKANA_COUNT + 1 },
			(_, index) => ({
				id: `h-${index}`,
				text: `标题 ${index}`,
				level: 1,
			}),
		);

		const items = generateTOCItems(
			headings,
			createConfig({ depth: 6, useJapaneseBadge: true }),
		);

		expect(KATAKANA_COUNT).toBe(46);
		expect(getKatakanaBadge(0, false)).toBe("1");
		expect(items[KATAKANA_COUNT - 1].badge).toBe(
			JAPANESE_KATAKANA[KATAKANA_COUNT - 1],
		);
		expect(items[KATAKANA_COUNT].badge).toBe(String(KATAKANA_COUNT + 1));
	});

	it("支持显式传入基准级别与非顶级徽章值", () => {
		const headings: HeadingData[] = [
			{ id: "h2", text: "二级", level: 2 },
			{ id: "h3", text: "三级", level: 3 },
		];

		const items = generateTOCItems(headings, createConfig({ depth: 3 }), {
			baseLevel: 1,
			nonTopBadge: "",
		});

		expect(items.map(({ id, depth, badge }) => ({ id, depth, badge }))).toEqual(
			[
				{ id: "h2", depth: 1, badge: "" },
				{ id: "h3", depth: 2, badge: "" },
			],
		);
	});
});

describe("useMobileTOC 共享适配层", () => {
	it("从 useMobileTOC 重导出共享 TOCConfig/TOCItem 类型", () => {
		const config: MobileTOCConfig = createConfig({ depth: 2 });
		const items: MobileTOCItem[] = generateMobileTOCItems(config);
		const sharedConfig: TOCConfig = config;
		const sharedItems: TOCItem[] = items;

		expect(sharedConfig).toEqual(createConfig({ depth: 2 }));
		expect(sharedItems).toEqual([]);
	});

	it("复用共享 TOCItem 类型并保留绝对级别过滤与空徽章兼容", () => {
		appendHeading("h1", "one", "第一章");
		appendHeading("h2", "sec", "小节##");
		appendHeading("h2", "", "无 ID 标题");
		appendHeading("h3", "sub", "子节");
		appendHeading("h4", "deep", "深层");

		const items: TOCItem[] = generateMobileTOCItems(
			createConfig({ depth: 3, useJapaneseBadge: false }),
		);

		expect(items).toEqual([
			{ id: "one", text: "第一章", level: 1, depth: 0, badge: "1" },
			{ id: "sec", text: "小节", level: 2, depth: 1, badge: "" },
			{ id: "sub", text: "子节", level: 3, depth: 2, badge: "" },
		]);
	});

	it("无 H1 时按绝对级别过滤，区别于共享的相对深度过滤", () => {
		appendHeading("h2", "sec", "二级");
		appendHeading("h3", "sub", "三级");
		appendHeading("h4", "deep", "四级");

		const mobileItems = generateMobileTOCItems(createConfig({ depth: 3 }));
		expect(mobileItems.map((item) => item.id)).toEqual(["sec", "sub"]);

		const relativeItems = generateTOCItems(
			[
				{ id: "sec", text: "二级", level: 2 },
				{ id: "sub", text: "三级", level: 3 },
				{ id: "deep", text: "四级", level: 4 },
			],
			createConfig({ depth: 3 }),
		);
		expect(relativeItems.map((item) => item.id)).toEqual([
			"sec",
			"sub",
			"deep",
		]);
	});

	it("日语徽章复用共享 46 字片假名表（第 21 个不再是数字）", () => {
		for (let index = 0; index < KATAKANA_COUNT; index++) {
			appendHeading("h1", `h-${index}`, `标题 ${index}`);
		}

		const items = generateMobileTOCItems(
			createConfig({ depth: 6, useJapaneseBadge: true }),
		);

		expect(items).toHaveLength(KATAKANA_COUNT);
		expect(items[0].badge).toBe("ア");
		expect(items[19].badge).toBe(JAPANESE_KATAKANA[19]);
		expect(items[20].badge).toBe(JAPANESE_KATAKANA[20]);
		expect(items[20].badge).toBe("ナ");
		expect(items[20].badge).not.toBe("21");
	});

	it("getTOCConfig 复用共享实现并返回完整 TOCConfig", () => {
		expect(getMobileTOCConfig()).toEqual({
			enable: true,
			mode: "sidebar",
			depth: 3,
			useJapaneseBadge: false,
		});

		window.siteConfig = {
			toc: {
				enable: false,
				mode: "float",
				depth: 4,
				useJapaneseBadge: true,
			},
		};
		const config: TOCConfig = getMobileTOCConfig();
		expect(config).toEqual({
			enable: false,
			mode: "float",
			depth: 4,
			useJapaneseBadge: true,
		});
		expect(getTOCConfig()).toEqual(config);
	});

	it("scrollToHeading 复用共享实现并带偏移量平滑滚动", () => {
		const target = document.createElement("div");
		target.id = "target";
		document.body.appendChild(target);
		const scrollTo = vi
			.spyOn(window, "scrollTo")
			.mockImplementation(() => {});

		mobileScrollToHeading("target", 60);

		expect(scrollTo).toHaveBeenCalledWith({ top: -60, behavior: "smooth" });
	});
});

describe("共享标题提取与 HTML 转义", () => {
	it("extractHeadings 只提取带 id 的标题并去除尾部 #", () => {
		document.body.innerHTML = `
			<div id="post-container">
				<h2 id="a">标题##</h2>
				<h3>无 ID</h3>
				<h4 id="b">其他</h4>
			</div>
		`;

		expect(extractHeadings()).toEqual([
			{ id: "a", text: "标题", level: 2 },
			{ id: "b", text: "其他", level: 4 },
		]);
	});

	it("escapeHTML 转义 innerHTML 特殊字符", () => {
		expect(escapeHTML(`<a href="x">it's & ok</a>`)).toBe(
			"&lt;a href=&quot;x&quot;&gt;it&#39;s &amp; ok&lt;/a&gt;",
		);
	});
});
