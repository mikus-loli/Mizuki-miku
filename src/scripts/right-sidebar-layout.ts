// 右侧边栏布局管理器
// 用于在网格模式下隐藏右侧边栏
// 布局模式的读取/写入/应用统一委托给 layout-mode.ts

import {
	applyPostListLayout,
	bindLayoutModeSync,
	getDefaultLayoutMode,
	getLayoutMode,
} from "./layout-mode";

/**
 * 初始化页面布局
 * @param _pageType - 页面类型（projects, skills等）
 */
function initPageLayout(_pageType: string): void {
	// 幂等绑定 layoutChange / storage / astro:page-load / Swup 钩子
	bindLayoutModeSync({ defaultMode: getDefaultLayoutMode() });
	applyPostListLayout(getLayoutMode());
}

/**
 * 隐藏右侧边栏（grid 模式）
 */
function hideRightSidebar(): void {
	applyPostListLayout("grid");
}

/**
 * 显示右侧边栏（list 模式）
 */
function showRightSidebar(): void {
	applyPostListLayout("list");
}

// 页面加载完成后初始化
function initialize(): void {
	const pageType: string =
		document.documentElement.getAttribute("data-page-type") || "projects";
	initPageLayout(pageType);
}

if (document.readyState === "loading") {
	document.addEventListener("DOMContentLoaded", initialize, { once: true });
} else {
	initialize();
}

// 同时也挂载到 window 对象，以便在浏览器环境中直接调用
window.rightSidebarLayout = {
	initPageLayout,
	hideRightSidebar,
	showRightSidebar,
};
