<script lang="ts">
	import { onSwupReady } from "@utils/swup-ready";
	import { onDestroy, onMount } from "svelte";

	import { pioConfig } from "@/config";

	import { Live2DEngine } from "./live2d-engine";
	import {
		readPioMinimized,
		scheduleLive2DLoad,
		writePioMinimized,
	} from "./live2d-loader";
	import type { PioProps } from "./types";

	const DEFAULT_TOUCH_DIALOGS = [
		"你在干什么？",
		"再摸我就报警了！",
		"HENTAI!",
		"不可以这样欺负我啦！",
	];
	const EXPRESSION_DIALOGS = [" 变个脸给你看 ~", " 哼 ~", " 略略略 ~"];
	const DIALOG_HIDE_DELAY = 3000;
	const DRAG_THRESHOLD = 3;
	const WELCOME_FALLBACK = "欢迎来到本站！";

	const { config = {} }: PioProps = $props();

	const mode = $derived(config?.mode ?? pioConfig.mode ?? "fixed");
	const position = $derived(config?.position ?? pioConfig.position ?? "left");
	const models = $derived(
		config?.models ?? pioConfig.models ?? ["/pio/models/pio/model.json"],
	);
	const dialogConfig = $derived(config?.dialog ?? pioConfig.dialog ?? {});
	const canvasWidth = $derived(config?.width ?? pioConfig.width ?? 280);
	const canvasHeight = $derived(config?.height ?? pioConfig.height ?? 250);
	const minResolution = $derived(
		config?.minResolution ?? pioConfig.minResolution ?? { width: 1280 },
	);
	const minWidth = $derived(minResolution.width ?? 1280);
	const minHeight = $derived(minResolution.height);

	let pioContainer = $state<HTMLDivElement | null>(null);
	let pioCanvas = $state<HTMLCanvasElement | null>(null);
	let isViewportEligible = $state(false);
	let isMinimized = $state(false);
	let isLoaded = $state(false);
	let isLoading = $state(false);
	let hasExpressions = $state(false);
	let dialogText = $state("");
	let dialogVisible = $state(false);
	let currentModelIndex = $state(0);
	let isDragging = $state(false);
	let dragLeft = $state<number | null>(null);
	let dragTop = $state<number | null>(null);

	const containerStyle = $derived.by(() => {
		const parts = [`width: ${canvasWidth}px`, `height: ${canvasHeight}px`];
		if (mode === "draggable" && dragLeft !== null && dragTop !== null) {
			parts.push(
				`left: ${dragLeft}px`,
				`top: ${dragTop}px`,
				"bottom: auto",
				"right: auto",
			);
		}
		return parts.join("; ");
	});

	let engine: Live2DEngine | null = null;
	let mediaQuery: MediaQueryList | null = null;
	let dialogTimer: ReturnType<typeof setTimeout> | null = null;
	let swupCleanupFns: (() => void)[] = [];
	let loadScheduleCancel: (() => void) | null = null;
	let dragAbortController: AbortController | null = null;
	let dragStartOffset = { x: 0, y: 0 };
	let suppressCanvasClick = false;
	let loadRequestId = 0;

	function pickRandom(items: string[]): string | undefined {
		if (items.length === 0) {
			return undefined;
		}
		return items[Math.floor(Math.random() * items.length)];
	}

	function clearDialogTimer(): void {
		if (dialogTimer !== null) {
			clearTimeout(dialogTimer);
			dialogTimer = null;
		}
	}

	function hideDialog(): void {
		clearDialogTimer();
		dialogVisible = false;
	}

	function showDialog(
		text: string | string[] | undefined,
		fallback = "",
	): void {
		const resolved = Array.isArray(text) ? pickRandom(text) : text;
		const message = resolved || fallback;
		if (!message) {
			return;
		}
		dialogText = message;
		dialogVisible = true;
		clearDialogTimer();
		dialogTimer = setTimeout(() => {
			dialogVisible = false;
			dialogTimer = null;
		}, DIALOG_HIDE_DELAY);
	}

	function buildWelcomeText(): string {
		if (typeof document !== "undefined" && document.referrer) {
			try {
				const referrer = new URL(document.referrer);
				if (
					referrer.hostname &&
					referrer.origin !== window.location.origin
				) {
					return `欢迎来自 “${referrer.hostname}” 的朋友！`;
				}
			} catch {
				// 无效 referrer 走默认欢迎语
			}
		}
		const welcome = dialogConfig.welcome;
		if (Array.isArray(welcome)) {
			return pickRandom(welcome) ?? WELCOME_FALLBACK;
		}
		if (typeof welcome === "string" && welcome) {
			return welcome;
		}
		return WELCOME_FALLBACK;
	}

	function showWelcome(): void {
		showDialog(buildWelcomeText(), WELCOME_FALLBACK);
	}

	function isExpandedAndEligible(): boolean {
		return isViewportEligible && !isMinimized;
	}

	function isPageVisible(): boolean {
		return (
			typeof document === "undefined" ||
			document.visibilityState !== "hidden"
		);
	}

	function checkResolution(): boolean {
		const width = window.innerWidth;
		const height = window.innerHeight;
		return (
			width >= minWidth &&
			(minHeight === undefined || height >= minHeight)
		);
	}

	function syncPlayback(): void {
		if (!engine) {
			return;
		}
		if (isExpandedAndEligible() && isPageVisible()) {
			engine.resume();
		} else {
			engine.pause();
		}
	}

	function cancelScheduledLoad(): void {
		loadScheduleCancel?.();
		loadScheduleCancel = null;
	}

	async function loadCurrentModel(
		options: { showWelcome?: boolean } = {},
	): Promise<void> {
		if (!engine) {
			return;
		}
		const modelUrl = models[currentModelIndex] ?? models[0];
		if (!modelUrl) {
			return;
		}
		const requestId = ++loadRequestId;
		isLoading = true;
		try {
			await engine.loadModel(modelUrl, {
				position,
				width: canvasWidth,
				height: canvasHeight,
				onExpressionsChange: (next) => {
					if (requestId === loadRequestId) {
						hasExpressions = next;
					}
				},
			});
			if (requestId !== loadRequestId) {
				return;
			}
			isLoaded = true;
			syncPlayback();
			if (options.showWelcome !== false) {
				showWelcome();
			}
		} catch (error) {
			if (requestId !== loadRequestId) {
				return;
			}
			console.error("[Pio] Failed to load Live2D model:", error);
		} finally {
			if (requestId === loadRequestId) {
				isLoading = false;
			}
		}
	}

	function scheduleLoadIfNeeded(): void {
		if (!engine || isLoaded || isLoading || !isExpandedAndEligible()) {
			return;
		}
		if (loadScheduleCancel) {
			return;
		}
		loadScheduleCancel = scheduleLive2DLoad(() => {
			loadScheduleCancel = null;
			if (!isExpandedAndEligible() || isLoaded || isLoading) {
				return;
			}
			void loadCurrentModel();
		});
	}

	function updateVisibility(): void {
		const eligible = checkResolution();
		if (eligible === isViewportEligible) {
			return;
		}
		isViewportEligible = eligible;
		syncPlayback();
		if (eligible) {
			scheduleLoadIfNeeded();
		} else {
			cancelScheduledLoad();
		}
	}

	function handleVisibilityChange(): void {
		if (!engine) {
			return;
		}
		if (isPageVisible()) {
			syncPlayback();
			scheduleLoadIfNeeded();
		} else {
			engine.pause();
		}
	}

	function setupResizeListener(): void {
		mediaQuery = window.matchMedia(`(min-width: ${minWidth}px)`);
		mediaQuery.addEventListener("change", updateVisibility);
		if (minHeight !== undefined) {
			window.addEventListener("resize", updateVisibility);
		}
	}

	function cleanupResizeListener(): void {
		if (typeof window === "undefined") {
			return;
		}
		mediaQuery?.removeEventListener("change", updateVisibility);
		mediaQuery = null;
		if (minHeight !== undefined) {
			window.removeEventListener("resize", updateVisibility);
		}
	}

	function setupSwupHooks(): void {
		if (typeof window === "undefined") {
			return;
		}
		swupCleanupFns.push(
			onSwupReady(
				(swup) => {
					swup.hooks.on("visit:start", hideDialog);
					swup.hooks.on("animation:out:start", hideDialog);
					swupCleanupFns.push(() => {
						swup.hooks.off("visit:start", hideDialog);
						swup.hooks.off("animation:out:start", hideDialog);
					});
				},
				{ intervalMs: 100, timeoutMs: 5000 },
			),
		);
	}

	function showTouchDialog(): void {
		showDialog(
			dialogConfig.touch ?? DEFAULT_TOUCH_DIALOGS,
			DEFAULT_TOUCH_DIALOGS[0],
		);
	}

	function handleCanvasClick(): void {
		if (suppressCanvasClick) {
			suppressCanvasClick = false;
			return;
		}
		showTouchDialog();
	}

	function handleCanvasKeydown(event: KeyboardEvent): void {
		if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			showTouchDialog();
		}
	}

	function goHome(): void {
		const swup = window.swup;
		if (typeof swup?.navigate === "function") {
			swup.navigate("/");
			return;
		}
		window.location.href = "/";
	}

	function switchModel(): void {
		if (models.length <= 1) {
			return;
		}
		currentModelIndex = (currentModelIndex + 1) % models.length;
		const skinTips = dialogConfig.skin;
		const tip = Array.isArray(skinTips) ? skinTips[1] : undefined;
		showDialog(tip, "新衣服真漂亮~");
		if (!isExpandedAndEligible()) {
			return;
		}
		cancelScheduledLoad();
		void loadCurrentModel({ showWelcome: false });
	}

	async function handleExpressionClick(): Promise<void> {
		await engine?.nextExpression();
		showDialog(EXPRESSION_DIALOGS);
	}

	function openAboutLink(): void {
		if (!dialogConfig.link) {
			return;
		}
		window.open(dialogConfig.link, "_blank", "noopener,noreferrer");
	}

	function minimizePio(): void {
		if (isMinimized) {
			return;
		}
		isMinimized = true;
		writePioMinimized(true);
		cancelScheduledLoad();
		engine?.pause();
		hideDialog();
	}

	function handleClose(): void {
		minimizePio();
	}

	function restorePio(): void {
		hideDialog();
		isMinimized = false;
		writePioMinimized(false);
		syncPlayback();
		if (isLoaded) {
			showWelcome();
			return;
		}
		if (!isLoading) {
			cancelScheduledLoad();
			void loadCurrentModel();
		}
	}

	function handlePointerDown(
		event: PointerEvent,
		container: HTMLDivElement | null = pioContainer,
	): void {
		if (mode !== "draggable" || event.button !== 0 || !container) {
			return;
		}
		const target =
			event.target instanceof Element ? event.target : null;
		if (target?.closest(".pio-action, .pio-dialog, .pio-show")) {
			return;
		}
		const rect = container.getBoundingClientRect();
		const originX = event.clientX;
		const originY = event.clientY;
		dragStartOffset = {
			x: originX - rect.left,
			y: originY - rect.top,
		};
		suppressCanvasClick = false;
		isDragging = true;
		let dragMoved = false;
		dragAbortController?.abort();
		const controller = new AbortController();
		dragAbortController = controller;
		const { signal } = controller;
		const onMove = (moveEvent: PointerEvent): void => {
			if (
				!dragMoved &&
				Math.hypot(
					moveEvent.clientX - originX,
					moveEvent.clientY - originY,
				) > DRAG_THRESHOLD
			) {
				dragMoved = true;
			}
			const maxLeft = Math.max(0, window.innerWidth - canvasWidth);
			const maxTop = Math.max(0, window.innerHeight - canvasHeight);
			dragLeft = Math.min(
				Math.max(0, moveEvent.clientX - dragStartOffset.x),
				maxLeft,
			);
			dragTop = Math.min(
				Math.max(0, moveEvent.clientY - dragStartOffset.y),
				maxTop,
			);
		};
		const onEnd = (): void => {
			isDragging = false;
			if (dragMoved) {
				suppressCanvasClick = true;
			}
			dragAbortController = null;
			controller.abort();
		};
		window.addEventListener("pointermove", onMove, { signal });
		window.addEventListener("pointerup", onEnd, { signal });
		window.addEventListener("pointercancel", onEnd, { signal });
	}

	function dragContainer(node: HTMLDivElement): { destroy: () => void } {
		const onPointerDown = (event: PointerEvent): void => {
			handlePointerDown(event, node);
		};
		node.addEventListener("pointerdown", onPointerDown);
		return {
			destroy: () => {
				node.removeEventListener("pointerdown", onPointerDown);
			},
		};
	}

	onMount(() => {
		if (!pioConfig.enable) {
			return;
		}
		isMinimized = readPioMinimized();
		isViewportEligible = checkResolution();
		if (pioCanvas) {
			engine = new Live2DEngine(pioCanvas);
		}
		document.addEventListener("visibilitychange", handleVisibilityChange);
		setupSwupHooks();
		setupResizeListener();
		syncPlayback();
		if (isExpandedAndEligible()) {
			scheduleLoadIfNeeded();
		}
	});

	onDestroy(() => {
		cancelScheduledLoad();
		clearDialogTimer();
		cleanupResizeListener();
		if (typeof document !== "undefined") {
			document.removeEventListener(
				"visibilitychange",
				handleVisibilityChange,
			);
		}
		dragAbortController?.abort();
		dragAbortController = null;
		swupCleanupFns.forEach((fn) => fn());
		swupCleanupFns = [];
		engine?.destroy();
		engine = null;
	});
</script>

{#if pioConfig.enable}
	<div
		class="pio-container"
		class:left={position === "left"}
		class:right={position !== "left"}
		class:loaded={isLoaded}
		class:ineligible={!isViewportEligible}
		class:minimized={isMinimized}
		class:draggable={mode === "draggable"}
		class:dragging={isDragging}
		style={containerStyle}
		bind:this={pioContainer}
		use:dragContainer
		data-swup-persist="pio-live2d"
	>
		{#if isViewportEligible && isMinimized}
			<button
				type="button"
				class="pio-show"
				aria-label="展开看板娘"
				title="展开看板娘"
				onclick={restorePio}
			>
				<img src="/pio/static/avatar.jpg" alt="" draggable="false" />
			</button>
		{/if}

		<div
			class="pio-dialog"
			class:active={dialogVisible && isViewportEligible && !isMinimized}
		>
			<span class="pio-dialog-text">{dialogText}</span>
		</div>

		<div class="pio-action">
			<button
				type="button"
				class="pio-btn pio-home"
				aria-label="返回首页"
				title="返回首页"
				onmouseenter={() =>
					showDialog(dialogConfig.home, "点击这里回到首页！")}
				onclick={goHome}
			>
				<svg
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M3 10.5 12 3l9 7.5" />
					<path d="M5 9.5V21h14V9.5" />
					<path d="M9 21v-6h6v6" />
				</svg>
			</button>

			{#if models.length > 1}
				<button
					type="button"
					class="pio-btn pio-skin"
					aria-label="切换模型"
					title="切换模型"
					onmouseenter={() => {
						const skinTips = dialogConfig.skin;
						showDialog(
							Array.isArray(skinTips) ? skinTips[0] : undefined,
							"想看看我的新衣服吗？",
						);
					}}
					onclick={switchModel}
				>
					<svg
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path
							d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"
						/>
					</svg>
				</button>
			{/if}

			{#if hasExpressions}
				<button
					type="button"
					class="pio-btn pio-express"
					aria-label="切换表情"
					title="切换表情"
					onmouseenter={() => showDialog(" 点我换个表情吧！")}
					onclick={handleExpressionClick}
				>
					<svg
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<circle cx="12" cy="12" r="10" />
						<path d="M8 14s1.5 2 4 2 4-2 4-2" />
						<path d="M9 9h.01" />
						<path d="M15 9h.01" />
					</svg>
				</button>
			{/if}

			{#if dialogConfig.link}
				<button
					type="button"
					class="pio-btn pio-info"
					aria-label="关于本站"
					title="关于本站"
					onmouseenter={() => showDialog("想了解更多关于我的信息吗？")}
					onclick={openAboutLink}
				>
					<svg
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<circle cx="12" cy="12" r="10" />
						<path d="M12 16v-4" />
						<path d="M12 8h.01" />
					</svg>
				</button>
			{/if}

			<button
				type="button"
				class="pio-btn pio-close"
				aria-label="收起看板娘"
				title="收起看板娘"
				onmouseenter={() =>
					showDialog(dialogConfig.close, "QWQ 下次再见吧~")}
				onclick={handleClose}
			>
				<svg
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M18 6 6 18" />
					<path d="m6 6 12 12" />
				</svg>
			</button>
		</div>

		<canvas
			id="pio"
			class="pio-canvas"
			bind:this={pioCanvas}
			width={canvasWidth}
			height={canvasHeight}
			role="button"
			tabindex="0"
			aria-label="Live2D 看板娘"
			onclick={handleCanvasClick}
			onkeydown={handleCanvasKeydown}
		></canvas>
	</div>
{/if}

<style>
	.pio-container {
		position: fixed;
		bottom: 0;
		z-index: 52;
		overflow: visible;
		pointer-events: none;
		color: var(--content-meta);
		user-select: none;
	}

	.pio-container.left {
		left: 0;
	}

	.pio-container.right {
		right: 0;
	}

	.pio-container.loaded {
		pointer-events: auto;
	}

	.pio-container.ineligible {
		display: none;
	}

	.pio-container.minimized {
		pointer-events: none;
	}

	.pio-container.minimized .pio-canvas,
	.pio-container.minimized .pio-dialog,
	.pio-container.minimized .pio-action {
		display: none;
	}

	.pio-container.draggable .pio-canvas {
		cursor: grab;
		touch-action: none;
	}

	.pio-container.dragging .pio-canvas {
		cursor: grabbing;
	}

	.pio-canvas {
		display: block;
		pointer-events: none;
	}

	.pio-container.loaded .pio-canvas {
		pointer-events: auto;
	}

	.pio-dialog {
		position: absolute;
		bottom: calc(100% + 0.5em);
		z-index: 1;
		min-width: 12em;
		max-width: 18em;
		padding: 0.65rem 0.9rem;
		font-size: 0.8rem;
		line-height: 1.5;
		word-break: break-all;
		color: var(--deep-text);
		background: var(--card-bg);
		border: 1px solid var(--line-divider);
		border-radius: var(--radius-large);
		box-shadow: 0 8px 24px color-mix(in srgb, var(--page-bg) 70%, transparent);
		opacity: 0;
		visibility: hidden;
		pointer-events: none;
		transition:
			opacity 0.3s ease,
			visibility 0.3s ease;
	}

	.pio-dialog.active {
		opacity: 1;
		visibility: visible;
		pointer-events: auto;
	}

	.pio-container.left .pio-dialog {
		left: 1em;
	}

	.pio-container.right .pio-dialog {
		right: 1em;
	}

	.pio-action {
		position: absolute;
		top: 3em;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		opacity: 0;
		pointer-events: none;
		transition: opacity 0.25s ease;
	}

	.pio-container.left .pio-action {
		right: 0;
	}

	.pio-container.right .pio-action {
		left: 0;
	}

	.pio-container:hover .pio-action,
	.pio-container:focus-within .pio-action {
		opacity: 1;
		pointer-events: auto;
	}

	.pio-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 1.75rem;
		height: 1.75rem;
		padding: 0;
		color: var(--primary);
		cursor: pointer;
		background: color-mix(in srgb, var(--card-bg) 92%, transparent);
		border: 1px solid var(--line-divider);
		border-radius: 9999px;
		box-shadow: 0 2px 8px color-mix(in srgb, var(--page-bg) 70%, transparent);
		transition:
			transform 0.2s ease,
			background-color 0.2s ease,
			border-color 0.2s ease;
	}

	.pio-btn:hover,
	.pio-btn:focus-visible {
		background: color-mix(in srgb, var(--primary) 14%, var(--card-bg));
		border-color: color-mix(
			in srgb,
			var(--primary) 45%,
			var(--line-divider)
		);
		outline: none;
		transform: scale(1.08);
	}

	.pio-btn svg {
		display: block;
		width: 1rem;
		height: 1rem;
	}

	.pio-show {
		position: absolute;
		bottom: 1em;
		width: 3em;
		height: 3em;
		padding: 0;
		overflow: hidden;
		cursor: pointer;
		background: var(--card-bg);
		border: 2px solid color-mix(in srgb, var(--primary) 60%, var(--card-bg));
		border-radius: 9999px;
		box-shadow: 0 4px 16px color-mix(in srgb, var(--page-bg) 70%, transparent);
		pointer-events: auto;
		transition:
			transform 0.3s ease,
			box-shadow 0.3s ease;
	}

	.pio-container.left .pio-show {
		left: 1em;
	}

	.pio-container.right .pio-show {
		right: 1em;
	}

	.pio-show img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
		pointer-events: none;
	}

	.pio-show:hover,
	.pio-show:focus-visible {
		outline: none;
		transform: translateY(-0.25em) scale(1.06);
		box-shadow: 0 8px 20px color-mix(in srgb, var(--primary) 30%, transparent);
	}
</style>
