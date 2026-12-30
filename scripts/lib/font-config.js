import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_LANG = "zh_CN";

/**
 * 解析 src/config.ts 文本，提取语言、字体压缩配置及相关功能开关。
 * 纯函数：不读盘，便于单测。
 */
export function parseConfigText(configContent) {
	const langMatch = configContent.match(/const SITE_LANG = ["'](.+?)["']/);
	const lang = langMatch ? langMatch[1] : DEFAULT_LANG;

	// 功能开关：番剧页面 / 番剧模式 / 音乐播放器
	const featureMatch = configContent.match(
		/featurePages:\s*\{([\s\S]*?)\}/,
	);
	const animeEnabledMatch = featureMatch
		? featureMatch[1].match(/anime:\s*(true|false)/)
		: null;
	const animeEnabled = animeEnabledMatch
		? animeEnabledMatch[1] === "true"
		: true;

	const animeModeMatch = configContent.match(
		/anime:\s*\{[\s\S]*?mode:\s*["']([^"']+)["']/,
	);
	const animeMode = animeModeMatch ? animeModeMatch[1] : "bangumi";

	const musicMatch = configContent.match(
		/musicPlayerConfig:\s*MusicPlayerConfig\s*=\s*\{([\s\S]*?)\n\};/,
	);
	const musicEnableMatch = configContent.match(
		/musicPlayerConfig:\s*MusicPlayerConfig\s*=\s*\{[\s\S]*?enable:\s*(true|false)/,
	);
	const musicEnable = musicEnableMatch
		? musicEnableMatch[1] === "true"
		: true;
	const musicModeMatch = musicMatch
		? musicMatch[1].match(/mode:\s*["']([^"']+)["']/)
		: null;
	const musicMode = musicModeMatch ? musicModeMatch[1] : "meting";

	const fonts = [];
	const fontConfigMatch = configContent.match(/font:\s*\{([\s\S]*?)\n\t\},/);
	if (fontConfigMatch) {
		const fontConfigStr = fontConfigMatch[1];
		const fontTypes = ["asciiFont", "cjkFont"];

		for (const fontType of fontTypes) {
			const regex = new RegExp(`${fontType}:\\s*\\{([\\s\\S]*?)\\}`, "m");
			const match = fontConfigStr.match(regex);
			if (!match) {
				continue;
			}

			const fontConfig = match[1];
			const compressMatch = fontConfig.match(
				/enableCompress:\s*(true|false)/,
			);
			const enableCompress = compressMatch
				? compressMatch[1] === "true"
				: false;

			const localFontsMatch = fontConfig.match(
				/localFonts:\s*\[(.*?)\]/s,
			);
			let localFonts = [];
			if (localFontsMatch?.[1].trim()) {
				localFonts =
					localFontsMatch[1]
						.match(/["']([^"']+)["']/g)
						?.map((s) => s.replace(/["']/g, "")) || [];
			}

			if (enableCompress && localFonts.length > 0) {
				fonts.push({
					type: fontType,
					files: localFonts,
					enableCompress,
				});
			}
		}
	}

	return {
		lang,
		fonts,
		animeEnabled,
		animeMode,
		musicPlayer: {
			enable: musicEnable,
			mode: musicMode,
		},
		fontConfigFound: Boolean(fontConfigMatch),
	};
}

/**
 * 读取一次 src/config.ts 并返回解析结果。
 * @param {string} [rootDir] 项目根目录
 */
export function loadFontConfig(rootDir = path.resolve(__dirname, "../..")) {
	const configPath = path.join(rootDir, "src/config.ts");
	const configContent = fs.readFileSync(configPath, "utf-8");
	return parseConfigText(configContent);
}

/**
 * 兼容旧 API：返回 { lang, fonts }。
 */
export function getConfig(rootDir) {
	const config = loadFontConfig(rootDir);
	if (!config.fontConfigFound) {
		console.log("⚠ Font config not found, using default settings");
	}
	return { lang: config.lang, fonts: config.fonts };
}
