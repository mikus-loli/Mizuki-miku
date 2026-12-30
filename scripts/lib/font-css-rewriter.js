import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadFontConfig } from "./font-config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT_DIR = path.resolve(__dirname, "../..");

export function escapeRegExp(text) {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWoff2Reference(cssContent, woff2File) {
	return new RegExp(
		`url\\(["']?/assets/font/${escapeRegExp(woff2File)}["']?\\)`,
	).test(cssContent);
}

function buildTtfPattern(baseName) {
	return new RegExp(
		`url\\(["']?/assets/font/${escapeRegExp(baseName)}\\.ttf["']?\\)\\s*format\\(["']truetype["']\\)`,
		"g",
	);
}

function findCssFiles(dir, cssFiles = []) {
	if (!fs.existsSync(dir)) {
		return cssFiles;
	}
	const files = fs.readdirSync(dir).sort();
	for (const file of files) {
		const filePath = path.join(dir, file);
		const stat = fs.statSync(filePath);
		if (stat.isDirectory()) {
			findCssFiles(filePath, cssFiles);
		} else if (file.endsWith(".css")) {
			cssFiles.push(filePath);
		}
	}
	return cssFiles;
}

/**
 * 更新 dist 中的 CSS，将 ttf 引用替换为 woff2（子集优化后）或保持 fallback。
 * @param {{ rootDir?: string, fonts?: Array<{type?: string, files: string[], enableCompress?: boolean}>, config?: object }} [options]
 */
export async function updateCssFontReferences(options = {}) {
	try {
		const rootDir = options.rootDir ?? DEFAULT_ROOT_DIR;
		const fonts =
			options.fonts ??
			(options.config ?? loadFontConfig(rootDir)).fonts;
		const distDir = path.join(rootDir, "dist");
		const publicFontDir = path.join(rootDir, "public/assets/font");

		const cssFiles = findCssFiles(distDir);

		if (cssFiles.length === 0) {
			console.log("⚠ No CSS files found in dist");
			return;
		}

		const processedBaseNames = new Set();

		for (const fontConfig of fonts) {
			for (const fontFile of fontConfig.files) {
				const ext = path.extname(fontFile).toLowerCase();
				const baseName = path.basename(fontFile, ext);
				const woff2File = `${baseName}.woff2`;

				const distWoff2 = path.join(
					rootDir,
					"dist/assets/font",
					woff2File,
				);
				const publicWoff2 = path.join(publicFontDir, woff2File);
				const hasWoff2 =
					fs.existsSync(distWoff2) || fs.existsSync(publicWoff2);

				if (!hasWoff2) {
					console.log(
						`⚠ No woff2 found for ${baseName}, keeping ttf reference`,
					);
					continue;
				}

				processedBaseNames.add(baseName);
				const ttfPattern = buildTtfPattern(baseName);

				for (const cssFile of cssFiles) {
					let cssContent = fs.readFileSync(cssFile, "utf-8");
					const originalContent = cssContent;

					if (fontConfig.enableCompress) {
						cssContent = cssContent.replace(
							ttfPattern,
							() =>
								`url("/assets/font/${woff2File}") format("woff2")`,
						);
					} else if (
						fs.existsSync(publicWoff2) &&
						!hasWoff2Reference(cssContent, woff2File)
					) {
						cssContent = cssContent.replace(
							ttfPattern,
							() =>
								`url("/assets/font/${woff2File}") format("woff2"), url("/assets/font/${baseName}.ttf") format("truetype")`,
						);
					}

					if (cssContent !== originalContent) {
						fs.writeFileSync(cssFile, cssContent);
						console.log(`✓ Updated CSS: ${cssFile} (${baseName})`);
					}
				}
			}
		}

		// 处理未在 config 中配置但用户直接放在 font 目录的 woff2
		if (!fs.existsSync(publicFontDir)) {
			return;
		}
		const publicFiles = fs.readdirSync(publicFontDir).sort();
		for (const file of publicFiles) {
			if (file.endsWith(".woff2")) {
				const baseName = path.basename(file, ".woff2");
				if (processedBaseNames.has(baseName)) {
					continue;
				}
				const ttfFile = `${baseName}.ttf`;
				const ttfPattern = buildTtfPattern(baseName);

				for (const cssFile of cssFiles) {
					let cssContent = fs.readFileSync(cssFile, "utf-8");
					if (
						cssContent.match(ttfPattern) &&
						!hasWoff2Reference(cssContent, file)
					) {
						cssContent = cssContent.replace(
							ttfPattern,
							() =>
								`url("/assets/font/${file}") format("woff2"), url("/assets/font/${ttfFile}") format("truetype")`,
						);
						fs.writeFileSync(cssFile, cssContent);
						console.log(
							`✓ Updated CSS: ${cssFile} (${baseName} - woff2 fallback)`,
						);
					}
				}
			}
		}
	} catch (error) {
		console.error("⚠ CSS font reference update failed:", error.message);
	}
}
