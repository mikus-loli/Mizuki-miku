/**
 * MobileTOC 自定义钩子
 * 处理移动端目录的状态管理和交互逻辑
 */

import type { HeadingData, TOCConfig, TOCItem } from "../types";
import { generateTOCItems as generateTOCItemsFromHeadings } from "../utils/toc-utils";

export type { TOCConfig, TOCItem } from "../types";
export { getTOCConfig, scrollToHeading } from "../utils/toc-utils";

export interface PostItem {
	title: string;
	url: string;
	category?: string;
	pinned?: boolean;
}

/**
 * 生成目录项
 * 移动端按绝对标题级别过滤，且仅 H1 显示徽章，与桌面端相对深度行为不同，
 * 通过共享 generateTOCItems 的显式参数保留原行为。
 */
export function generateTOCItems(config: TOCConfig): TOCItem[] {
	const headings: HeadingData[] = [];
	document
		.querySelectorAll("h1, h2, h3, h4, h5, h6")
		.forEach((heading) => {
			if (!heading.id) {
				return;
			}

			headings.push({
				id: heading.id,
				text: (heading.textContent || "").replace(/#+\s*$/, ""),
				level: parseInt(heading.tagName.charAt(1), 10),
			});
		});

	return generateTOCItemsFromHeadings(headings, config, {
		baseLevel: 1,
		nonTopBadge: "",
	});
}

/**
 * 生成文章列表项（首页使用）
 */
export function generatePostItems(): PostItem[] {
	const postCards = document.querySelectorAll(".card-base");
	const items: PostItem[] = [];

	postCards.forEach((card) => {
		const titleLink = card.querySelector(
			'a[href*="/posts/"].transition.group',
		);
		const categoryLink = card.querySelector(
			'a[href*="/categories/"].link-lg',
		);
		const pinnedIcon = titleLink?.querySelector('svg[data-icon="mdi:pin"]');

		if (titleLink) {
			const href = titleLink.getAttribute("href");
			const title =
				titleLink.textContent?.replace(/\s+/g, " ").trim() || "";
			const category = categoryLink?.textContent?.trim() || "";
			const pinned = !!pinnedIcon;

			if (href && title) {
				items.push({ title, url: href, category, pinned });
			}
		}
	});

	return items;
}

/**
 * 检查是否为首页
 */
export function checkIsHomePage(): boolean {
	const pathname = window.location.pathname;
	return pathname === "/" || pathname === "" || /^\/\d+\/?$/.test(pathname);
}

/**
 * 更新活动标题（基于滚动位置）
 */
export function updateActiveHeading(): string {
	const headings = document.querySelectorAll("h1, h2, h3, h4, h5, h6");
	const scrollTop = window.scrollY;
	const offset = 100;

	let currentActiveId = "";
	headings.forEach((heading) => {
		if (heading.id) {
			const elementTop = (heading as HTMLElement).offsetTop - offset;
			if (scrollTop >= elementTop) {
				currentActiveId = heading.id;
			}
		}
	});

	return currentActiveId;
}
