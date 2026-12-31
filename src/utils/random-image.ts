/**
 * 随机选图助手
 *
 * Banner 与全屏壁纸的单图模式共用：
 * - 空数组返回 null，单张图片直接返回；
 * - 多张图片时尽量避开上一次选中的下标（通过 sessionStorage 记录）；
 * - 存储不可用或传入的随机值异常时安全回退，不会死循环。
 */

export interface RandomImageStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
}

export interface PickRandomImageOptions {
	/** 记录上一次下标时使用的 sessionStorage key。 */
	storageKey?: string;
	/** 自定义存储实现，默认使用 sessionStorage。 */
	storage?: RandomImageStorage | null;
	/** 自定义随机数源，默认 Math.random。 */
	random?: () => number;
}

function getDefaultStorage(): RandomImageStorage | null {
	try {
		return typeof sessionStorage === "undefined" ? null : sessionStorage;
	} catch {
		return null;
	}
}

function readLastIndex(
	storage: RandomImageStorage | null,
	storageKey: string | undefined,
	length: number,
): number {
	if (!storage || !storageKey) {
		return -1;
	}
	try {
		const raw = storage.getItem(storageKey);
		if (raw === null) {
			return -1;
		}
		const parsed = Number.parseInt(raw, 10);
		if (Number.isInteger(parsed) && parsed >= 0 && parsed < length) {
			return parsed;
		}
	} catch {
		// 存储不可用时忽略历史下标
	}
	return -1;
}

function writeIndex(
	storage: RandomImageStorage | null,
	storageKey: string | undefined,
	index: number,
): void {
	if (!storage || !storageKey) {
		return;
	}
	try {
		storage.setItem(storageKey, String(index));
	} catch {
		// 写入失败不影响本次选图
	}
}

/**
 * 从图片列表中随机选取一张。
 */
export function pickRandomImage(
	images: readonly string[] | null | undefined,
	options: PickRandomImageOptions = {},
): string | null {
	if (!images || images.length === 0) {
		return null;
	}
	if (images.length === 1) {
		return images[0] ?? null;
	}

	const { storageKey, storage = getDefaultStorage(), random = Math.random } =
		options;
	const lastIndex = readLastIndex(storage, storageKey, images.length);

	const candidates: number[] = [];
	for (let index = 0; index < images.length; index++) {
		if (index !== lastIndex) {
			candidates.push(index);
		}
	}

	const rawRandom = random();
	const normalizedRandom = Number.isFinite(rawRandom)
		? Math.min(Math.max(rawRandom, 0), 0.999999999)
		: 0;
	const chosenIndex =
		candidates[Math.floor(normalizedRandom * candidates.length)] ??
		candidates[0] ??
		0;

	writeIndex(storage, storageKey, chosenIndex);
	return images[chosenIndex] ?? null;
}
