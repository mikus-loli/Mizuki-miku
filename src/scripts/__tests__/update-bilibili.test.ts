import { describe, expect, it } from "vitest";

import { formatBilibiliCoverUrl } from "../../../scripts/update-bilibili.mjs";

/**
 * Bilibili 封面 URL 格式化回归测试
 *
 * 背景：旧逻辑先拼 coverMirror 前缀，再对已带前缀的字符串做 WebP 改写并再次拼接
 * coverMirror，导致同时开启 coverMirror 与 useWebp 时产生双重前缀坏链。
 */

const ORIGINAL = "https://i0.hdslb.com/bfs/archive/abc.jpg";
const MIRROR = "https://mirror.example.com/";

describe("formatBilibiliCoverUrl", () => {
	it("http:// 自动升级为 https://", () => {
		expect(
			formatBilibiliCoverUrl(
				"http://i0.hdslb.com/bfs/archive/abc.jpg",
				"",
				false,
			),
		).toBe(ORIGINAL);
	});

	it("仅开启 coverMirror 时只拼接一次镜像前缀", () => {
		expect(formatBilibiliCoverUrl(ORIGINAL, MIRROR, false)).toBe(
			`${MIRROR}${ORIGINAL}`,
		);
	});

	it("仅开启 useWebp 时在原图路径后追加 @220w_280h.webp", () => {
		expect(formatBilibiliCoverUrl(ORIGINAL, "", true)).toBe(
			"https://i0.hdslb.com/bfs/archive/abc.jpg@220w_280h.webp",
		);
	});

	it("同时开启 coverMirror 与 useWebp 时前缀只出现一次，参数附在原图路径后", () => {
		const result = formatBilibiliCoverUrl(ORIGINAL, MIRROR, true);
		expect(result).toBe(
			`${MIRROR}https://i0.hdslb.com/bfs/archive/abc.jpg@220w_280h.webp`,
		);
		expect(result.split(MIRROR).length - 1).toBe(1);
		expect(result.includes(`${MIRROR}${MIRROR}`)).toBe(false);
		// WebP 参数必须作用于原始图片路径，而不是镜像主机路径
		expect(result).not.toContain("mirror.example.com/bfs/archive/abc.jpg");
	});

	it("已有 @ 参数时不重复追加", () => {
		const withAt = "https://i0.hdslb.com/bfs/archive/abc.jpg@100w_100h.webp";
		expect(formatBilibiliCoverUrl(withAt, "", true)).toBe(withAt);
		expect(formatBilibiliCoverUrl(withAt, MIRROR, true)).toBe(
			`${MIRROR}${withAt}`,
		);
	});

	it("空封面返回空串", () => {
		expect(formatBilibiliCoverUrl("", MIRROR, true)).toBe("");
		expect(formatBilibiliCoverUrl(undefined as unknown as string, MIRROR, true)).toBe("");
	});

	it("非法 URL 降级不抛错", () => {
		expect(formatBilibiliCoverUrl("not-a-url", MIRROR, true)).toBe(
			`${MIRROR}not-a-url`,
		);
		expect(formatBilibiliCoverUrl("not-a-url", "", true)).toBe("not-a-url");
	});

	it("带 ?url= query 型镜像前缀（如 images.weserv.nl）与 http/useWebp 组合正确", () => {
		const queryMirror = "https://images.weserv.nl/?url=";
		const result = formatBilibiliCoverUrl(
			"http://i0.hdslb.com/bfs/archive/abc.jpg",
			queryMirror,
			true,
		);
		expect(result).toBe(
			"https://images.weserv.nl/?url=https://i0.hdslb.com/bfs/archive/abc.jpg@220w_280h.webp",
		);
		expect(result.split(queryMirror).length - 1).toBe(1);
		expect(result).not.toContain("images.weserv.nl/@220w_280h.webp");
	});

	it("带路径前缀镜像与 useWebp 组合只拼接一次镜像前缀", () => {
		const pathMirror = "https://mirror.example.com/proxy/";
		expect(formatBilibiliCoverUrl(ORIGINAL, pathMirror, true)).toBe(
			`${pathMirror}https://i0.hdslb.com/bfs/archive/abc.jpg@220w_280h.webp`,
		);
	});

	it("含 query 参数的原始封面 URL 会在 pathname 末尾而非 query 末尾追加 WebP 参数", () => {
		const withQuery = "http://i0.hdslb.com/bfs/archive/abc.jpg?x=1&y=2";
		expect(formatBilibiliCoverUrl(withQuery, "", true)).toBe(
			"https://i0.hdslb.com/bfs/archive/abc.jpg@220w_280h.webp?x=1&y=2",
		);
		expect(formatBilibiliCoverUrl(withQuery, MIRROR, true)).toBe(
			`${MIRROR}https://i0.hdslb.com/bfs/archive/abc.jpg@220w_280h.webp?x=1&y=2`,
		);
	});

	it("默认参数等价于 coverMirror='' 且 useWebp=true", () => {
		expect(
			formatBilibiliCoverUrl("http://i0.hdslb.com/bfs/archive/abc.jpg"),
		).toBe("https://i0.hdslb.com/bfs/archive/abc.jpg@220w_280h.webp");
	});
});
