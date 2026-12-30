import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { isMainModule } from "../../../scripts/compress-fonts.js";
import {
	DEFAULT_LANG,
	loadFontConfig,
	parseConfigText,
} from "../../../scripts/lib/font-config.js";
import { updateCssFontReferences } from "../../../scripts/lib/font-css-rewriter.js";
import {
	collectText,
	extractStringsFromSource,
	getAsciiCharset,
} from "../../../scripts/lib/font-text-collector.js";

function createTempProject(): string {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "compress-fonts-"));
	const write = (rel: string, content: string) => {
		const target = path.join(root, rel);
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, content);
	};

	write(
		"src/config.ts",
		`const SITE_LANG = "zh_CN";
export const siteConfig = {
	font: {
		asciiFont: {
			localFonts: ["ascii.ttf"],
			enableCompress: true,
		},
		cjkFont: {
			localFonts: ["cjk.ttf"],
			enableCompress: true,
		},
	},
};
`,
	);
	write(
		"src/data/anime.ts",
		`export default [{ title: "轻音少女", description: "治愈系日常" }];`,
	);
	write(
		"src/data/bangumi-data.json",
		JSON.stringify([
			{
				title: "番剧标题",
				description: "番剧简介文本",
				studio: "制作公司",
				genre: ["奇幻", "冒险"],
				cover: "/assets/anime/cover.webp",
				link: "https://example.com/ignored",
			},
		]),
	);
	write(
		"src/data/bilibili-data.json",
		JSON.stringify([
			{
				title: "哔哩番剧",
				description: "描述内容",
				studio: "工作室",
				genre: ["日常"],
			},
		]),
	);
	write(
		"src/components/widgets/music-player/constants.ts",
		`export const LOCAL_PLAYLIST = [{ title: "口笛", artist: "歌手" }];`,
	);
	write(
		"src/i18n/languages/zh_CN.ts",
		`export default { title: "站点标题" };`,
	);
	write(
		"src/content/posts/demo.md",
		`---
title: "示例文章"
tags:
  - 标签
---
正文内容 https://example.com
`,
	);

	return root;
}

const tempRoots: string[] = [];

afterEach(() => {
	while (tempRoots.length > 0) {
		const root = tempRoots.pop();
		if (root && fs.existsSync(root)) {
			fs.rmSync(root, { recursive: true, force: true });
		}
	}
	vi.restoreAllMocks();
});

describe("font-config", () => {
	it("parseConfigText 单参数解析 lang、asciiFont/cjkFont 并过滤未启用或空 localFonts", () => {
		const singleArgParse = parseConfigText as unknown as (
			configContent: string,
		) => ReturnType<typeof loadFontConfig>;

		const configText = `const SITE_LANG = "ja";
export const siteConfig = {
	font: {
		asciiFont: {
			localFonts: ["ascii.ttf"],
			enableCompress: true,
		},
		cjkFont: {
			localFonts: ["cjk.ttf"],
			enableCompress: false,
		},
	},
};
`;
		const parsed = singleArgParse(configText);
		expect(parsed.lang).toBe("ja");
		expect(parsed.fontConfigFound).toBe(true);
		expect(parsed.fonts).toEqual([
			{
				type: "asciiFont",
				files: ["ascii.ttf"],
				enableCompress: true,
			},
		]);
	});

	it("loadFontConfig 仅读盘一次，且缺省配置回退 DEFAULT_LANG 与空列表", () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "font-cfg-"));
		tempRoots.push(root);
		const configPath = path.join(root, "src/config.ts");
		fs.mkdirSync(path.dirname(configPath), { recursive: true });
		fs.writeFileSync(configPath, `export const siteConfig = {};\n`);

		const readSpy = vi.spyOn(fs, "readFileSync");
		const cfg = loadFontConfig(root);

		expect(readSpy).toHaveBeenCalledTimes(1);
		expect(cfg.lang).toBe(DEFAULT_LANG);
		expect(cfg.fontConfigFound).toBe(false);
		expect(cfg.fonts).toEqual([]);
	});
});

describe("extractStringsFromSource", () => {
	it("提取双引号、单引号、模板字符串及其转义字符", () => {
		const source = [
			'const a = "Hello\\nWorld";',
			"const b = '单引号\\t内容';",
			"const c = `模板\\\"字符`;",
		].join("\n");
		const textSet = new Set<string>();
		extractStringsFromSource(source, textSet);
		const text = [...textSet].join("");

		for (const expected of [
			"H",
			"e",
			"l",
			"o",
			"W",
			"r",
			"d",
			"单",
			"引",
			"号",
			"内",
			"容",
			"模",
			"板",
			"字",
			"符",
		]) {
			expect(text).toContain(expected);
		}
		// 转义换行/制表符被还原成真实字符
		expect(text).toContain("\n");
		expect(text).toContain("\t");
		// 转义后的引号字符被还原并计入，包裹字符串的引号本身不计入
		expect(textSet.has('"')).toBe(true);
		expect(textSet.has("'")).toBe(false);
	});
});

describe("getAsciiCharset", () => {
	it("精确覆盖 ASCII 32-126 且无重复字符", () => {
		const charset = getAsciiCharset();
		expect(charset.length).toBe(95);
		expect(new Set(charset).size).toBe(95);
		expect(charset).toContain(" ");
		expect(charset).toContain("~");
		expect(charset).toContain("0");
		expect(charset).toContain("A");
		expect(charset).toContain("z");
		for (let i = 32; i <= 126; i++) {
			expect(charset).toContain(String.fromCharCode(i));
		}
	});
});

describe("collectText", () => {
	it("连续运行两次结果完全一致且不发起任何网络请求", async () => {
		const root = createTempProject();
		tempRoots.push(root);
		const fetchSpy = vi.spyOn(globalThis, "fetch");

		const first = await collectText({ rootDir: root, env: {} });
		const second = await collectText({ rootDir: root, env: {} });

		expect(first).toBe(second);
		expect(fetchSpy).toHaveBeenCalledTimes(0);

		// 本地 JSON 与源码中的展示字段均被收集
		for (const char of "番剧标题简介文本制作公司轻音少女哔哩口笛站点示例文章标签") {
			expect(first).toContain(char);
		}
		// 链接/图片字段不参与收集
		expect(first).not.toContain(":");
		expect(first).not.toContain("@");
	});

	it("对缺失、空数组、畸形 JSON 数据文件容错且支持外部 CONTENT_DIR", async () => {
		const root = createTempProject();
		tempRoots.push(root);

		// 删除 bilibili-data.json，写入畸形 bangumi-data.json
		fs.rmSync(path.join(root, "src/data/bilibili-data.json"));
		fs.writeFileSync(
			path.join(root, "src/data/bangumi-data.json"),
			"{ invalid json",
		);

		const extContentDir = fs.mkdtempSync(
			path.join(os.tmpdir(), "font-ext-content-"),
		);
		tempRoots.push(extContentDir);
		fs.writeFileSync(
			path.join(extContentDir, "ext.md"),
			"---\ntitle: 外部正文\n---\n同步专属字样",
		);

		const text = await collectText({
			rootDir: root,
			env: {
				ENABLE_CONTENT_SYNC: "true",
				CONTENT_DIR: extContentDir,
			},
		});

		for (const char of "外部正文同步专属字样") {
			expect(text).toContain(char);
		}

		// 空数组 JSON 同样不报错
		fs.writeFileSync(path.join(root, "src/data/bangumi-data.json"), "[]");
		const textWithEmptyJson = await collectText({
			rootDir: root,
			env: {
				ENABLE_CONTENT_SYNC: "true",
				CONTENT_DIR: path.join(root, "non-existent-content-dir"),
			},
		});
		expect(textWithEmptyJson).toContain("轻");
	});
});

describe("updateCssFontReferences", () => {
	function setupDist(root: string, css: string) {
		const publicFontDir = path.join(root, "public/assets/font");
		fs.mkdirSync(publicFontDir, { recursive: true });
		fs.writeFileSync(path.join(publicFontDir, "loli.woff2"), "woff2");
		const cssFile = path.join(root, "dist/_astro/index.css");
		fs.mkdirSync(path.dirname(cssFile), { recursive: true });
		fs.writeFileSync(cssFile, css);
		return cssFile;
	}

	const CSS = `@font-face{font-family:"x";src:url("/assets/font/loli.ttf") format("truetype")}`;

	it("enableCompress=true 时将 ttf 引用替换为 woff2", async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "font-css-"));
		tempRoots.push(root);
		const cssFile = setupDist(root, CSS);

		await updateCssFontReferences({
			rootDir: root,
			fonts: [
				{
					type: "cjkFont",
					files: ["loli.ttf"],
					enableCompress: true,
				},
			],
		});

		const result = fs.readFileSync(cssFile, "utf-8");
		expect(result).toContain('url("/assets/font/loli.woff2") format("woff2")');
		expect(result).not.toContain("loli.ttf");
	});

	it("fallback 模式保留 woff2 与 ttf 双引用且不重复注入 woff2", async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "font-css-"));
		tempRoots.push(root);
		const cssFile = setupDist(root, CSS);

		await updateCssFontReferences({
			rootDir: root,
			fonts: [
				{
					type: "cjkFont",
					files: ["loli.ttf"],
					enableCompress: false,
				},
			],
		});

		const result = fs.readFileSync(cssFile, "utf-8");
		expect(result).toBe(
			`@font-face{font-family:"x";src:url("/assets/font/loli.woff2") format("woff2"), url("/assets/font/loli.ttf") format("truetype")}`,
		);
	});

	it("未在配置中的 public/*.woff2 附加 fallback 且重复执行幂等", async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "font-css-"));
		tempRoots.push(root);
		const cssFile = setupDist(root, CSS);

		await updateCssFontReferences({ rootDir: root, fonts: [] });
		await updateCssFontReferences({ rootDir: root, fonts: [] });

		const result = fs.readFileSync(cssFile, "utf-8");
		expect(result).toBe(
			`@font-face{font-family:"x";src:url("/assets/font/loli.woff2") format("woff2"), url("/assets/font/loli.ttf") format("truetype")}`,
		);
	});

	it("public/assets/font 目录不存在时不报错不崩溃", async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "font-css-"));
		tempRoots.push(root);
		const cssFile = path.join(root, "dist/empty.css");
		fs.mkdirSync(path.dirname(cssFile), { recursive: true });
		fs.writeFileSync(cssFile, CSS);
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

		await updateCssFontReferences({ rootDir: root, fonts: [] });

		expect(errSpy).not.toHaveBeenCalled();
		expect(fs.readFileSync(cssFile, "utf-8")).toBe(CSS);
	});

	it("对含正则特殊字符的 baseName 安全匹配", async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "font-css-"));
		tempRoots.push(root);
		const cssFile = path.join(root, "dist/empty.css");
		fs.mkdirSync(path.dirname(cssFile), { recursive: true });
		const fontCss = `@font-face{src:url("/assets/font/a+b.ttf") format("truetype")}`;
		fs.writeFileSync(cssFile, fontCss);
		fs.mkdirSync(path.join(root, "dist/assets/font"), {
			recursive: true,
		});
		fs.writeFileSync(
			path.join(root, "dist/assets/font/a+b.woff2"),
			"woff2",
		);

		await updateCssFontReferences({
			rootDir: root,
			fonts: [
				{
					type: "cjkFont",
					files: ["a+b.ttf"],
					enableCompress: true,
				},
			],
		});

		expect(fs.readFileSync(cssFile, "utf-8")).toContain(
			'url("/assets/font/a+b.woff2") format("woff2")',
		);
	});
});

describe("isMainModule", () => {
	it("正确识别直接执行、软链接执行、非入口及空 argv1", () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "font-main-"));
		tempRoots.push(root);
		const scriptFile = path.join(root, "entry.js");
		const otherFile = path.join(root, "other.js");
		const symlinkFile = path.join(root, "entry-link.js");
		fs.writeFileSync(scriptFile, "");
		fs.writeFileSync(otherFile, "");
		fs.symlinkSync(scriptFile, symlinkFile);

		const metaUrl = pathToFileURL(scriptFile).href;
		expect(isMainModule(metaUrl, scriptFile)).toBe(true);
		expect(isMainModule(metaUrl, symlinkFile)).toBe(true);
		expect(isMainModule(metaUrl, otherFile)).toBe(false);
		expect(isMainModule(metaUrl, undefined)).toBe(false);

		const ghostFile = path.join(root, "ghost.js");
		expect(isMainModule(pathToFileURL(ghostFile).href, ghostFile)).toBe(
			true,
		);
	});
});
