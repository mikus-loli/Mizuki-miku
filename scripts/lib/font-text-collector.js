import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadFontConfig } from "./font-config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT_DIR = path.resolve(__dirname, "../..");

const STRING_PATTERNS = [
	// 双引号字符串
	/"([^"\\]|\\.|\\n|\\t)*"/g,
	// 单引号字符串
	/'([^'\\]|\\.|\\n|\\t)*'/g,
	// 模板字符串
	/`([^`\\]|\\.|\\n|\\t)*`/g,
];

// 仅用于提取文本的字段，跳过图片/链接等非展示字段
const SKIP_JSON_KEYS = new Set([
	"cover",
	"url",
	"link",
	"image",
	"images",
	"imageUrl",
	"avatar",
	"icon",
	"href",
	"src",
]);

export function readFilesRecursively(dir, fileList = []) {
	if (!fs.existsSync(dir)) {
		return fileList;
	}
	const files = fs.readdirSync(dir).sort();

	for (const file of files) {
		const filePath = path.join(dir, file);
		const stat = fs.statSync(filePath);
		if (stat.isDirectory()) {
			readFilesRecursively(filePath, fileList);
		} else {
			fileList.push(filePath);
		}
	}

	return fileList;
}

/**
 * 从 JS/TS 源码中提取字符串字面量字符，统一替换原本 4 份复制粘贴的正则块。
 * @param {string} content
 * @param {Set<string>} textSet
 */
export function extractStringsFromSource(content, textSet) {
	for (const pattern of STRING_PATTERNS) {
		// 每次使用新 RegExp 实例，避免共享全局正则的 lastIndex 副作用
		const matches = content.match(new RegExp(pattern.source, pattern.flags));
		if (!matches) {
			continue;
		}

		for (const match of matches) {
			let text = match;
			if (
				(text.startsWith('"') && text.endsWith('"')) ||
				(text.startsWith("'") && text.endsWith("'")) ||
				(text.startsWith("`") && text.endsWith("`"))
			) {
				text = text.slice(1, -1);
			}

			text = text
				.replace(/\\n/g, "\n")
				.replace(/\\t/g, "\t")
				.replace(/\\"/g, '"')
				.replace(/\\'/g, "'");

			for (const char of text) {
				textSet.add(char);
			}
		}
	}

	// 简单正则作为补充，覆盖引号嵌套等边界情况
	const stringMatches = content.match(/["'`]([^"'`]+)["'`]/g);
	if (stringMatches) {
		for (const match of stringMatches) {
			const text = match.slice(1, -1);
			for (const char of text) {
				textSet.add(char);
			}
		}
	}
}

/**
 * 提取 Markdown/MDX 中的文本内容（frontmatter + 正文）。
 */
export function extractText(content, ext) {
	let text = content;
	let frontmatterText = "";

	if (ext === ".md" || ext === ".mdx") {
		const frontmatterMatch = content.match(/^---[\s\S]*?---/m);
		if (frontmatterMatch) {
			const frontmatter = frontmatterMatch[0];

			const unquotedMatches = frontmatter.match(
				/^\s*\w+:\s*([^'"\n]+)$/gm,
			);
			if (unquotedMatches) {
				unquotedMatches.forEach((match) => {
					const value = match.replace(/^\s*\w+:\s*/, "").trim();
					if (!value.match(/^(true|false|\d{4}-\d{2}-\d{2}|\d+)$/)) {
						frontmatterText += `${value} `;
					}
				});
			}

			const quotedMatches = frontmatter.match(/:\s*['"]([^'"]+)['"]/g);
			if (quotedMatches) {
				quotedMatches.forEach((match) => {
					const value = match.replace(/:\s*['"]([^'"]+)['"]/, "$1");
					frontmatterText += `${value} `;
				});
			}

			const listMatches = frontmatter.match(/^\s*-\s*([^\n]+)$/gm);
			if (listMatches) {
				listMatches.forEach((match) => {
					const value = match.replace(/^\s*-\s*/, "").trim();
					frontmatterText += `${value} `;
				});
			}
		}

		text = text.replace(/^---[\s\S]*?---\s*/m, "");
		text = text.replace(/```[\s\S]*?```/g, "");
		text = text.replace(/`[^`]+`/g, "");
	}

	text = text.replace(/<[^>]*>/g, " ");
	text = text.replace(/[#*_~`[\]()]/g, " ");
	text = text.replace(/https?:\/\/[^\s]+/g, "");
	text = text.replace(/\s+/g, " ").trim();

	return `${frontmatterText} ${text}`.trim();
}

/**
 * ASCII 32-126 单次生成并按字符排序去重。
 */
export function getAsciiCharset() {
	const chars = new Set();
	for (let i = 32; i <= 126; i++) {
		chars.add(String.fromCharCode(i));
	}
	return Array.from(chars).sort().join("");
}

function addChars(text, textSet) {
	if (typeof text !== "string") {
		return;
	}
	for (const char of text) {
		textSet.add(char);
	}
}

/**
 * 递归收集 JSON 数据中的展示文本字段（跳过图片/链接字段）。
 */
export function collectStringsFromJson(value, textSet) {
	if (typeof value === "string") {
		addChars(value, textSet);
		return;
	}
	if (Array.isArray(value)) {
		for (const item of value) {
			collectStringsFromJson(item, textSet);
		}
		return;
	}
	if (value && typeof value === "object") {
		for (const [key, val] of Object.entries(value)) {
			if (SKIP_JSON_KEYS.has(key)) {
				continue;
			}
			collectStringsFromJson(val, textSet);
		}
	}
}

function collectJsonFileText(filePath, textSet, label) {
	if (!fs.existsSync(filePath)) {
		console.log(
			`ℹ ${label} data file not found, skipping ${label} text collection`,
		);
		return;
	}
	try {
		const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8"));
		collectStringsFromJson(parsed, textSet);
		console.log(`✓ Collected ${label} text from local data file`);
	} catch (error) {
		console.log(
			`⚠ Failed to parse ${label} data file: ${error.message}, skipping`,
		);
	}
}

function collectSourceFileText(filePath, textSet) {
	if (!fs.existsSync(filePath)) {
		return;
	}
	const content = fs.readFileSync(filePath, "utf-8");
	extractStringsFromSource(content, textSet);
}

/**
 * 收集所有用于 CJK 字体子集的文字，完全离线且确定性。
 * @param {{ rootDir?: string, env?: NodeJS.ProcessEnv, config?: object }} [options]
 * @returns {Promise<string>} 排序去重后的字符集
 */
export async function collectText(options = {}) {
	const rootDir =
		typeof options === "string"
			? options
			: (options.rootDir ?? DEFAULT_ROOT_DIR);
	const env =
		typeof options === "string" ? process.env : (options.env ?? process.env);
	const config = options.config ?? loadFontConfig(rootDir);
	const { lang } = config;

	const textSet = new Set();

	// 1. 读取 src/data 目录下的 JS/TS 源码
	const dataDir = path.join(rootDir, "src/data");
	const dataFiles = readFilesRecursively(dataDir);
	for (const file of dataFiles) {
		if (file.endsWith(".ts") || file.endsWith(".js")) {
			collectSourceFileText(file, textSet);
		}
	}

	// 1b. 本地番剧数据（静态 JSON，不存在时安全跳过）
	collectJsonFileText(
		path.join(dataDir, "bangumi-data.json"),
		textSet,
		"Bangumi",
	);
	collectJsonFileText(
		path.join(dataDir, "bilibili-data.json"),
		textSet,
		"Bilibili",
	);

	// 2. 音乐播放器本地播放列表 constants 文件
	collectSourceFileText(
		path.join(rootDir, "src/components/widgets/music-player/constants.ts"),
		textSet,
	);

	// 3. src/config.ts
	collectSourceFileText(path.join(rootDir, "src/config.ts"), textSet);

	// 4. 对应语言的 i18n 文件
	collectSourceFileText(
		path.join(rootDir, `src/i18n/languages/${lang}.ts`),
		textSet,
	);

	// 5. content 目录（根据环境变量决定路径）
	let contentDir;
	if (env.ENABLE_CONTENT_SYNC === "true" && env.CONTENT_DIR) {
		contentDir = path.resolve(process.cwd(), env.CONTENT_DIR);
		console.log(`ℹ Using external content directory: ${env.CONTENT_DIR}`);
	} else {
		contentDir = path.join(rootDir, "src/content");
	}

	if (!fs.existsSync(contentDir)) {
		console.log(`⚠ Content directory does not exist: ${contentDir}`);
		console.log("  Skipping content text collection");
	} else {
		const contentFiles = readFilesRecursively(contentDir);
		for (const file of contentFiles) {
			const ext = path.extname(file);
			if ([".md", ".mdx", ".ts", ".js"].includes(ext)) {
				const content = fs.readFileSync(file, "utf-8");
				const text = extractText(content, ext);
				for (const char of text) {
					if (
						char.match(
							/[\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af\u3000-\u303f\uff00-\uffef]/,
						)
					) {
						textSet.add(char);
					}
				}
			}
		}
	}

	// 6. 常用标点符号和数字 + 英文字母
	addChars("0123456789，。！？；：\"\"''（）【】《》、·—…「」『』", textSet);
	addChars("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz", textSet);

	// 7. 漏网之鱼
	for (const term of ["示例", "歌曲", "艺术家"]) {
		addChars(term, textSet);
	}

	return Array.from(textSet).sort().join("");
}
