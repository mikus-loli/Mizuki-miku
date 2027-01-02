import type { PioConfig } from "@/types/config";

export type { PioConfig };

export interface PioProps {
	config?: Partial<PioConfig>;
}

export type Live2DPosition = "left" | "right";

export type Live2DHitArea =
	| "body"
	| "Body"
	| "head"
	| "Head"
	| (string & {});

export interface Live2DLoaderSettings {
	resolveURL?: (url: string) => string;
}

export interface Live2DLoaderContext {
	url: string;
	type: string;
	settings?: Live2DLoaderSettings;
	target?: unknown;
	result?: unknown;
}

export type Live2DLoaderNext = (error?: unknown) => Promise<void>;

export type Live2DLoaderMiddleware = (
	context: Live2DLoaderContext,
	next: Live2DLoaderNext,
) => Promise<void>;

export interface Live2DLoaderLike {
	middlewares: Live2DLoaderMiddleware[];
	load?: (context: Live2DLoaderContext) => Promise<unknown>;
}

export interface Live2DDestroyOptions {
	children?: boolean;
	texture?: boolean;
	baseTexture?: boolean;
}

export interface Live2DScaleLike {
	x: number;
	y: number;
	set?: (x: number, y?: number) => void;
}

export interface Live2DFocusControllerLike {
	x: number;
	y: number;
	targetX: number;
	targetY: number;
	vx: number;
	vy: number;
}

export interface Live2DInternalModelLike {
	settings?: {
		expressions?: unknown[];
	};
	motionManager?: {
		definitions?: {
			expression?: unknown[];
		};
		expressionManager?: unknown;
	};
	focusController?: Live2DFocusControllerLike;
}

export interface Live2DModelLike {
	width: number;
	height: number;
	x: number;
	y?: number;
	autoUpdate?: boolean;
	scale: Live2DScaleLike;
	internalModel?: Live2DInternalModelLike;
	focus?: (x: number, y: number, instant?: boolean) => void;
	registerInteraction?: (manager: unknown) => void;
	unregisterInteraction?: () => void;
	on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
	motion?: (group: string, index?: number, priority?: number) => unknown;
	expression?: (name?: string) => Promise<boolean | void> | boolean | void;
	destroy?: (options?: Live2DDestroyOptions) => void;
}

export interface PixiStageLike {
	addChild: (child: Live2DModelLike) => unknown;
	removeChild: (child: Live2DModelLike) => unknown;
}

export interface PixiApplicationLike {
	stage: PixiStageLike;
	renderer?: {
		resize?: (width: number, height: number) => void;
		plugins?: {
			interaction?: unknown;
		};
	};
	stop?: () => void;
	start?: () => void;
	destroy?: (
		removeView?: boolean,
		stageOptions?: Live2DDestroyOptions,
	) => void;
}

export interface PixiLive2DRuntimeLike {
	Live2DModel?: {
		from: (source: string) => Promise<Live2DModelLike>;
	};
	Live2DLoader?: Live2DLoaderLike;
}

export interface PixiRuntimeLike {
	Application: new (options: {
		view: HTMLCanvasElement;
		width: number;
		height: number;
		transparent: boolean;
		autoStart: boolean;
	}) => PixiApplicationLike;
	live2d?: PixiLive2DRuntimeLike;
}

export interface Live2DRuntimeWindow extends Window {
	PIXI?: PixiRuntimeLike;
	loadlive2d?: (canvasId: string, modelUrl: string) => void;
}

export interface Live2DLoadModelOptions {
	position: Live2DPosition;
	width: number;
	height: number;
	onHit?: (hitAreas: Live2DHitArea[]) => void;
	onExpressionsChange?: (hasExpressions: boolean) => void;
}
