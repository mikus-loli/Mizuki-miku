/**
 * 文章加密/解密（Node 构建端 + 浏览器 WebCrypto 端互通）。
 *
 * 加密负载格式：
 *   { v: 2, alg: "PBKDF2-SHA256/AES-256-GCM", iter: 300000,
 *     salt: "<base64 16B>", iv: "<base64 12B>", ct: "<base64 ciphertext||authTag>" }
 *
 * - 构建端使用 node:crypto：PBKDF2-SHA256 派生 256 位密钥，AES-256-GCM 加密，
 *   密文末尾拼接 16 字节 GCM authTag，与 WebCrypto AES-GCM 的密文格式一致。
 * - 浏览器端使用 globalThis.crypto.subtle 解密，口令错误或密文被篡改时
 *   GCM 认证标签校验失败，抛出 PostCryptoError（code: "DECRYPT_FAILED"）。
 * - 会话态缓存只保存由口令派生的原始 AES 密钥（按密文指纹隔离），
 *   不在 sessionStorage 中保存明文口令；同标签页刷新后仍可自动解锁。
 */

export const POST_PAYLOAD_VERSION = 2;
export const POST_PAYLOAD_ALGORITHM = "PBKDF2-SHA256/AES-256-GCM";
export const PBKDF2_ITERATIONS = 300000;
export const POST_SESSION_KEY_PREFIX = "mizuki:post-key:";

const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const AES_KEY_LENGTH = 32;
const GCM_TAG_LENGTH = 16;
const MIN_PBKDF2_ITERATIONS = 10_000;
const MAX_PBKDF2_ITERATIONS = 5_000_000;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

export type PostCryptoErrorCode =
	| "INVALID_INPUT"
	| "INVALID_PAYLOAD"
	| "DECRYPT_FAILED"
	| "CRYPTO_UNAVAILABLE";

export class PostCryptoError extends Error {
	readonly code: PostCryptoErrorCode;

	constructor(
		code: PostCryptoErrorCode,
		message: string,
		options?: ErrorOptions,
	) {
		super(message, options);
		this.name = "PostCryptoError";
		this.code = code;
	}
}

export interface EncryptedPostPayload {
	v: typeof POST_PAYLOAD_VERSION;
	alg: typeof POST_PAYLOAD_ALGORITHM;
	iter: number;
	salt: string;
	iv: string;
	ct: string;
}

interface NodeCipher {
	update: (data: Uint8Array) => Uint8Array;
	final: () => Uint8Array;
	getAuthTag: () => Uint8Array;
}

interface NodeCryptoModule {
	randomBytes: (size: number) => Uint8Array;
	pbkdf2Sync: (
		password: string,
		salt: Uint8Array,
		iterations: number,
		keylen: number,
		digest: string,
	) => Uint8Array;
	createCipheriv: (
		algorithm: string,
		key: Uint8Array,
		iv: Uint8Array,
	) => NodeCipher;
}

interface NodeProcessLike {
	getBuiltinModule?: (specifier: string) => unknown;
}

function getNodeCrypto(): NodeCryptoModule {
	const nodeProcess = (
		globalThis as { process?: NodeProcessLike }
	).process;
	const nodeCrypto = nodeProcess?.getBuiltinModule?.("node:crypto") as
		| Partial<NodeCryptoModule>
		| undefined;

	if (
		!nodeCrypto ||
		typeof nodeCrypto.randomBytes !== "function" ||
		typeof nodeCrypto.pbkdf2Sync !== "function" ||
		typeof nodeCrypto.createCipheriv !== "function"
	) {
		throw new PostCryptoError(
			"CRYPTO_UNAVAILABLE",
			"node:crypto is unavailable; encryptPostContent requires Node.js 22+",
		);
	}

	return nodeCrypto as NodeCryptoModule;
}

function getSubtle(): SubtleCrypto {
	const subtle = globalThis.crypto?.subtle;
	if (!subtle) {
		throw new PostCryptoError(
			"CRYPTO_UNAVAILABLE",
			"WebCrypto SubtleCrypto is unavailable; encrypted posts require a secure context (HTTPS or localhost)",
		);
	}
	return subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
	let binary = "";
	const chunkSize = 0x8000;
	for (let index = 0; index < bytes.length; index += chunkSize) {
		binary += String.fromCharCode(
			...bytes.subarray(index, index + chunkSize),
		);
	}
	return btoa(binary);
}

function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
	const copy = new Uint8Array(bytes);
	return copy.buffer;
}

function base64ToBytes(value: string): Uint8Array {
	const binary = atob(value);
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index++) {
		bytes[index] = binary.charCodeAt(index);
	}
	return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
	let hex = "";
	for (const byte of bytes) {
		hex += byte.toString(16).padStart(2, "0");
	}
	return hex;
}

function decodeBase64Field(value: unknown, field: string): Uint8Array {
	if (
		typeof value !== "string" ||
		value.length === 0 ||
		value.length % 4 !== 0 ||
		!BASE64_PATTERN.test(value)
	) {
		throw new PostCryptoError(
			"INVALID_PAYLOAD",
			`Invalid base64 field: ${field}`,
		);
	}

	try {
		return base64ToBytes(value);
	} catch (error) {
		throw new PostCryptoError(
			"INVALID_PAYLOAD",
			`Invalid base64 field: ${field}`,
			{ cause: error },
		);
	}
}

/**
 * 解析并校验加密负载，失败时抛出 PostCryptoError（INVALID_PAYLOAD）。
 */
export function parsePostPayload(payload: string): EncryptedPostPayload {
	if (typeof payload !== "string" || payload.trim().length === 0) {
		throw new PostCryptoError(
			"INVALID_PAYLOAD",
			"Encrypted payload is empty",
		);
	}

	let raw: unknown;
	try {
		raw = JSON.parse(payload);
	} catch (error) {
		throw new PostCryptoError(
			"INVALID_PAYLOAD",
			"Encrypted payload is not valid JSON",
			{ cause: error },
		);
	}

	if (typeof raw !== "object" || raw === null) {
		throw new PostCryptoError(
			"INVALID_PAYLOAD",
			"Encrypted payload must be an object",
		);
	}

	const record = raw as Record<string, unknown>;

	if (record.v !== POST_PAYLOAD_VERSION) {
		throw new PostCryptoError(
			"INVALID_PAYLOAD",
			`Unsupported payload version: ${String(record.v)}`,
		);
	}

	if (record.alg !== POST_PAYLOAD_ALGORITHM) {
		throw new PostCryptoError(
			"INVALID_PAYLOAD",
			`Unsupported payload algorithm: ${String(record.alg)}`,
		);
	}

	const iterations = record.iter;
	if (
		typeof iterations !== "number" ||
		!Number.isInteger(iterations) ||
		iterations < MIN_PBKDF2_ITERATIONS ||
		iterations > MAX_PBKDF2_ITERATIONS
	) {
		throw new PostCryptoError(
			"INVALID_PAYLOAD",
			"Invalid PBKDF2 iteration count",
		);
	}

	const salt = decodeBase64Field(record.salt, "salt");
	const iv = decodeBase64Field(record.iv, "iv");
	const ciphertext = decodeBase64Field(record.ct, "ct");

	if (salt.length !== SALT_LENGTH) {
		throw new PostCryptoError(
			"INVALID_PAYLOAD",
			"Invalid salt length",
		);
	}
	if (iv.length !== IV_LENGTH) {
		throw new PostCryptoError("INVALID_PAYLOAD", "Invalid iv length");
	}
	if (ciphertext.length < GCM_TAG_LENGTH) {
		throw new PostCryptoError(
			"INVALID_PAYLOAD",
			"Invalid ciphertext length",
		);
	}

	return {
		v: POST_PAYLOAD_VERSION,
		alg: POST_PAYLOAD_ALGORITHM,
		iter: iterations,
		salt: record.salt as string,
		iv: record.iv as string,
		ct: record.ct as string,
	};
}

/**
 * 构建端加密文章 HTML。
 * 每次调用生成新的随机 16B salt 与 12B IV。
 */
export function encryptPostContent(
	plaintext: string,
	password: string,
): string {
	if (typeof plaintext !== "string") {
		throw new PostCryptoError(
			"INVALID_INPUT",
			"plaintext must be a string",
		);
	}
	if (typeof password !== "string" || password.length === 0) {
		throw new PostCryptoError(
			"INVALID_INPUT",
			"password must be a non-empty string",
		);
	}

	const nodeCrypto = getNodeCrypto();
	const salt = nodeCrypto.randomBytes(SALT_LENGTH);
	const iv = nodeCrypto.randomBytes(IV_LENGTH);
	const key = nodeCrypto.pbkdf2Sync(
		password,
		salt,
		PBKDF2_ITERATIONS,
		AES_KEY_LENGTH,
		"sha256",
	);

	const cipher = nodeCrypto.createCipheriv("aes-256-gcm", key, iv);
	const encrypted = cipher.update(new TextEncoder().encode(plaintext));
	const finalPart = cipher.final();
	const authTag = cipher.getAuthTag();

	// WebCrypto AES-GCM 期望 ciphertext 与 16B authTag 拼接为同一段数据
	const combined = new Uint8Array(
		encrypted.length + finalPart.length + authTag.length,
	);
	combined.set(encrypted, 0);
	combined.set(finalPart, encrypted.length);
	combined.set(authTag, encrypted.length + finalPart.length);

	const payload: EncryptedPostPayload = {
		v: POST_PAYLOAD_VERSION,
		alg: POST_PAYLOAD_ALGORITHM,
		iter: PBKDF2_ITERATIONS,
		salt: bytesToBase64(salt),
		iv: bytesToBase64(iv),
		ct: bytesToBase64(combined),
	};

	return JSON.stringify(payload);
}

async function deriveRawKey(
	subtle: SubtleCrypto,
	password: string,
	salt: Uint8Array,
	iterations: number,
): Promise<Uint8Array> {
	const baseKey = await subtle.importKey(
		"raw",
		bytesToArrayBuffer(new TextEncoder().encode(password)),
		"PBKDF2",
		false,
		["deriveBits"],
	);
	const bits = await subtle.deriveBits(
		{
			name: "PBKDF2",
			salt: bytesToArrayBuffer(salt),
			iterations,
			hash: "SHA-256",
		},
		baseKey,
		AES_KEY_LENGTH * 8,
	);
	return new Uint8Array(bits);
}

async function decryptWithRawKey(
	parsed: EncryptedPostPayload,
	rawKey: Uint8Array,
): Promise<string> {
	if (rawKey.length !== AES_KEY_LENGTH) {
		throw new PostCryptoError(
			"INVALID_PAYLOAD",
			"Invalid AES key length",
		);
	}

	const subtle = getSubtle();
	const iv = base64ToBytes(parsed.iv);
	const ciphertext = base64ToBytes(parsed.ct);

	try {
		const key = await subtle.importKey(
			"raw",
			bytesToArrayBuffer(rawKey),
			{ name: "AES-GCM" },
			false,
			["decrypt"],
		);
		const decrypted = await subtle.decrypt(
			{ name: "AES-GCM", iv: bytesToArrayBuffer(iv) },
			key,
			bytesToArrayBuffer(ciphertext),
		);
		return new TextDecoder().decode(decrypted);
	} catch (error) {
		throw new PostCryptoError(
			"DECRYPT_FAILED",
			"Failed to decrypt post content: incorrect password or tampered payload",
			{ cause: error },
		);
	}
}

/**
 * 浏览器端使用口令解密。口令错误或密文/认证标签被篡改时抛出
 * PostCryptoError（code: "DECRYPT_FAILED"）。
 */
export async function decryptPostContent(
	payload: string,
	password: string,
): Promise<string> {
	if (typeof password !== "string" || password.length === 0) {
		throw new PostCryptoError(
			"INVALID_INPUT",
			"password must be a non-empty string",
		);
	}

	const parsed = parsePostPayload(payload);
	const subtle = getSubtle();
	const salt = base64ToBytes(parsed.salt);
	const rawKey = await deriveRawKey(subtle, password, salt, parsed.iter);
	return decryptWithRawKey(parsed, rawKey);
}

function getSessionStorage(): Storage | null {
	try {
		if (typeof sessionStorage === "undefined") {
			return null;
		}
		return sessionStorage;
	} catch {
		return null;
	}
}

async function fingerprintPayload(payload: string): Promise<string> {
	const subtle = getSubtle();
	const digest = await subtle.digest(
		"SHA-256",
		new TextEncoder().encode(payload),
	);
	return bytesToHex(new Uint8Array(digest));
}

async function readPostSessionKey(payload: string): Promise<string | null> {
	const storage = getSessionStorage();
	if (!storage) {
		return null;
	}
	try {
		const fingerprint = await fingerprintPayload(payload);
		return storage.getItem(POST_SESSION_KEY_PREFIX + fingerprint);
	} catch {
		return null;
	}
}

async function storePostSessionKey(
	payload: string,
	rawKey: Uint8Array,
): Promise<boolean> {
	const storage = getSessionStorage();
	if (!storage) {
		return false;
	}
	try {
		const fingerprint = await fingerprintPayload(payload);
		storage.setItem(
			POST_SESSION_KEY_PREFIX + fingerprint,
			bytesToBase64(rawKey),
		);
		return true;
	} catch {
		return false;
	}
}

/**
 * 使用口令解锁并缓存派生会话密钥（不保存明文口令）。
 * 解密的失败语义与 decryptPostContent 一致。
 */
export async function unlockPostContent(
	payload: string,
	password: string,
): Promise<string> {
	if (typeof password !== "string" || password.length === 0) {
		throw new PostCryptoError(
			"INVALID_INPUT",
			"password must be a non-empty string",
		);
	}

	const parsed = parsePostPayload(payload);
	const subtle = getSubtle();
	const salt = base64ToBytes(parsed.salt);
	const rawKey = await deriveRawKey(subtle, password, salt, parsed.iter);
	const plaintext = await decryptWithRawKey(parsed, rawKey);
	await storePostSessionKey(payload, rawKey);
	return plaintext;
}

/**
 * 尝试用同标签页会话缓存的派生密钥解密。没有缓存、密钥失效或解密失败时
 * 返回 null（失败密钥会被清除），不会抛错。
 */
export async function tryDecryptPostContentFromSession(
	payload: string,
): Promise<string | null> {
	let parsed: EncryptedPostPayload;
	try {
		parsed = parsePostPayload(payload);
	} catch {
		return null;
	}

	const storedKey = await readPostSessionKey(payload);
	if (!storedKey) {
		return null;
	}

	try {
		const rawKey = base64ToBytes(storedKey);
		if (rawKey.length !== AES_KEY_LENGTH) {
			throw new PostCryptoError(
				"INVALID_PAYLOAD",
				"Stored session key has invalid length",
			);
		}
		return await decryptWithRawKey(parsed, rawKey);
	} catch {
		await forgetPostContentSessionKey(payload);
		return null;
	}
}

/**
 * 清除某篇密文对应的会话密钥缓存。
 */
export async function forgetPostContentSessionKey(
	payload: string,
): Promise<void> {
	const storage = getSessionStorage();
	if (!storage) {
		return;
	}
	try {
		const fingerprint = await fingerprintPayload(payload);
		storage.removeItem(POST_SESSION_KEY_PREFIX + fingerprint);
	} catch {
		// sessionStorage 或 WebCrypto 不可用时忽略
	}
}

export interface DOMPurifyLike {
	sanitize: (dirty: string, config?: Record<string, unknown>) => string;
}

/**
 * 净化前从原始解密 HTML 中按顺序提取每个 `.mermaid` 节点的
 * `data-mermaid-code` 原始属性值。
 *
 * Mermaid 代码中常含 `-->`（如 `A-->B`），DOMPurify 默认 `SAFE_FOR_XML: true`
 * 会把包含 `-->` 的属性值整体删除，需要在净化后回填。
 */
export function extractMermaidCodes(rawContent: string): Array<string | null> {
	const doc = new DOMParser().parseFromString(rawContent, "text/html");
	return Array.from(doc.querySelectorAll(".mermaid")).map((node) =>
		node.getAttribute("data-mermaid-code"),
	);
}

/**
 * 净化解密后的文章 HTML：保留 KaTeX MathML 需要的 `semantics` / `annotation`
 * 标签及 `style` / `target` / `encoding` 属性；不开启 `script` 标签。
 */
export function sanitizeDecryptedContent(
	rawContent: string,
	purify: DOMPurifyLike,
): string {
	return purify.sanitize(rawContent, {
		ADD_TAGS: ["semantics", "annotation"],
		ADD_ATTR: ["style", "target", "encoding"],
	});
}

/**
 * 净化后的 DOM 写入容器后，按节点顺序通过 `setAttribute` 安全回填
 * `data-mermaid-code`（不执行任何脚本，也不解析回填值）。
 */
export function restoreMermaidCodes(
	container: ParentNode,
	mermaidCodes: Array<string | null>,
): void {
	const mermaidNodes = Array.from(container.querySelectorAll(".mermaid"));
	mermaidNodes.forEach((node, index) => {
		const code = mermaidCodes[index];
		if (typeof code === "string") {
			node.setAttribute("data-mermaid-code", code);
		}
	});
}
