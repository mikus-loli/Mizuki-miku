export {};

declare global {
	interface HTMLElementTagNameMap {
		"table-of-contents": HTMLElement & {
			init?: () => void;
			regenerateTOC?: () => void;
		};
	}

	/**
	 * Swup hooks interface for type-safe swup access
	 */
	interface Swup {
		hooks: {
			on: (event: string, handler: (...args: unknown[]) => void) => void;
			off: (event: string, handler: (...args: unknown[]) => void) => void;
		};
		navigate?: (url: string, options?: { history?: boolean }) => void;
		preload?: (url: string) => Promise<void>;
	}

	/**
	 * Site config TOC section interface
	 */
	interface SiteConfigTOC {
		enable?: boolean;
		mode?: "float" | "sidebar";
		depth?: number;
		useJapaneseBadge?: boolean;
	}

	/**
	 * Site config interface for type-safe global siteConfig access
	 */
	interface SiteConfigWindow {
		lang?: string;
		toc?: SiteConfigTOC;
		wallpaperMode?: {
			defaultMode?: "banner" | "fullscreen" | "none";
		};
	}

	interface Window {
		swup: Swup | undefined;
		closeAnnouncement: () => void;
		pagefind: {
			search: (query: string) => Promise<{
				results: {
					data: () => Promise<SearchResult>;
				}[];
			}>;
		};

		loadPagefind?: () => Promise<void>;
		toggleFloatingTOC?: () => void;
		mobileTOCInit?: () => void;
		initSemifullScrollDetection?: () => void;
		semifullScrollHandler?: (() => void) | null;
		iconifyLoaded?: boolean;

		CardTOC?: {
			manager: {
				init?: () => void;
				cleanup?: () => void;
			} | null;
		};

		tocInternalNavigation?: boolean;
		__iconifyLoader?: {
			load: (options?: { timeout?: number; retryCount?: number }) => Promise<void>;
			addToPreloadQueue: (icons: string | string[]) => void;
			onLoad: (callback: () => void) => void;
			isLoaded: boolean;
			isLoading: boolean;
			preloadIcons: (icons: string[]) => Promise<void>;
		};
		__iconifyLoaderInitialized?: boolean;
		/** Profile 卡片站点统计：多实例共享同一把请求锁。 */
		__siteStatsFetching?: boolean;
		/** GridScripts 内联配置与单实例守卫。 */
		__mizukiGridConfig?: {
			navbarTransparentMode?: string;
			defaultWallpaperMode?: string;
			defaultPostListLayout?: string;
			BANNER_HEIGHT?: number;
		};
		__mizukiGridEarlyInit?: boolean;
		__mizukiGridScriptsInitialized?: boolean;
		/** Banner 单图模式的图片配置（一次性内联脚本 → 打包模块）。 */
		__mizukiBannerSingle?: {
			desktopImages: string[];
			mobileImages: string[];
			position?: string;
		};
		/** LastModified 计时器与生命周期守卫。 */
		__lastModifiedTimer?: number | null;
		__lastModifiedLifecycleBound?: boolean;
		/** SiteStats 单实例定时器。 */
		__siteStatsUpdateTimer?: number | null;
		/** IconifyLoader 组件的注入参数（is:inline 配置块 → 打包模块）。 */
		__iconifyLoaderOptions?: {
			preloadIcons?: string[];
			timeout?: number;
			retryCount?: number;
		};
		/** Iconify API 端点配置，供 iconify-icon 运行时读取。 */
		IconifyProviders?: Record<string, { resources: string[] }>;
		__wallpaper_cleanup?: (() => void) | null;
		loadIconify?: () => Promise<void>;
		preloadIcons?: (icons: string[]) => void;
		onIconifyReady?: (callback: () => void) => void;
		siteConfig: SiteConfigWindow;
		hljs?: {
			highlightElement: (block: HTMLElement) => void;
		};
		renderMermaidDiagrams?: () => void;

		__mizukiSidebarResizeHandler?: () => void;
		__mizukiSidebarSwupHooked?: boolean;
		__mizukiSidebarManagerInitialized?: boolean;
		__mizukiRightSidebarResizeHandler?: () => void;
		__mizukiRightSidebarSwupHooked?: boolean;
		__mizukiRightSidebarManagerInitialized?: boolean;
		/** 悬浮控件按钮的 MutationObserver 缓存（FloatingControls 使用）。 */
		__floatingControlObservers?: Map<string, MutationObserver>;
		/** 首页 Banner 轮播：清理函数与当前帧索引（跨实例复用）。 */
		__bannerCarouselCleanup?: (() => void) | null;
		__bannerCarouselIndex?: { mobile: number; desktop: number };
		/** PostPage 的文章列表 swup 监听只挂一次。 */
		_postListSwupListenerAttached?: boolean;
		/** 打字机动画：跨 SwupScriptsPlugin 重复执行内联模块脚本共享的全局实例表与监听守卫。 */
		__mizukiTypewriterState?: {
			instances: WeakMap<
				HTMLElement,
				{
					isDestroyed: () => boolean;
					destroy: () => void;
				}
			>;
			afterSwapHandler?: EventListener;
		};


		panelManager?: {
			init?: () => void;
			cleanup?: () => void;
			togglePanel?: (id: string) => void;
		};
		themeOptimizer?: {
			init?: () => void;
			forceApplyThemeTransitionStyles?: () => void;
			hideCodeBlocksDuringTransition?: boolean;
		};
		CodeBlockCollapser?: {
			new (): {
				init: () => void;
				cleanup?: () => void;
			};
		};
		codeBlockCollapser?: {
			init?: () => void;
			cleanup?: () => void;
		};
		rightSidebarLayout?: {
			init?: () => void;
			cleanup?: () => void;
			initPageLayout?: (pageType: string) => void;
			hideRightSidebar?: () => void;
			showRightSidebar?: () => void;
		};
		sakuraInitialized?: boolean;
	}

	interface Fancybox {
		unbind: (selector: string) => void;
		bind: (selector: string, options: object) => void;
	}

	var Fancybox: Fancybox | undefined;
}

interface SearchResult {
	url: string;
	meta: {
		title: string;
	};
	excerpt: string;
	content?: string;
	word_count?: number;
	filters?: Record<string, unknown>;
	anchors?: {
		element: string;
		id: string;
		text: string;
		location: number;
	}[];
	weighted_locations?: {
		weight: number;
		balanced_score: number;
		location: number;
	}[];
	locations?: number[];
	raw_content?: string;
	raw_url?: string;
	sub_results?: SearchResult[];
}

export { SearchResult };
