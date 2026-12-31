import { createCipheriv, pbkdf2Sync, randomBytes, webcrypto } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
	decryptPostContent,
	encryptPostContent,
	extractMermaidCodes,
	forgetPostContentSessionKey,
	parsePostPayload,
	PBKDF2_ITERATIONS,
	POST_PAYLOAD_ALGORITHM,
	POST_PAYLOAD_VERSION,
	POST_SESSION_KEY_PREFIX,
	PostCryptoError,
	restoreMermaidCodes,
	sanitizeDecryptedContent,
	tryDecryptPostContentFromSession,
	unlockPostContent,
} from "../post-crypto";

// 使用 Node 自带的 WebCrypto 保证 jsdom 环境下与浏览器端一致
if (!globalThis.crypto?.subtle) {
	vi.stubGlobal("crypto", webcrypto);
}

function tamperBase64Field(
	payload: string,
	field: "salt" | "iv" | "ct",
): string {
	const parsed = JSON.parse(payload) as Record<string, string>;
	const bytes = new Uint8Array(Buffer.from(parsed[field], "base64"));
	bytes[bytes.length - 1] ^= 0x01;
	parsed[field] = Buffer.from(bytes).toString("base64");
	return JSON.stringify(parsed);
}

beforeEach(() => {
	sessionStorage.clear();
});

afterEach(() => {
	sessionStorage.clear();
	vi.restoreAllMocks();
});

describe("post-crypto 加密负载格式", () => {
	it("产出 v2 / PBKDF2-SHA256/AES-256-GCM 负载，salt 16B、iv 12B、ct 含 16B authTag", () => {
		const plaintext = "<h2>标题</h2><p>hello</p>";
		const payload = encryptPostContent(plaintext, "secret");
		const parsed = parsePostPayload(payload);

		expect(parsed.v).toBe(POST_PAYLOAD_VERSION);
		expect(parsed.alg).toBe(POST_PAYLOAD_ALGORITHM);
		expect(parsed.iter).toBe(PBKDF2_ITERATIONS);
		expect(parsed.iter).toBe(300000);
		expect(Buffer.from(parsed.salt, "base64")).toHaveLength(16);
		expect(Buffer.from(parsed.iv, "base64")).toHaveLength(12);
		expect(Buffer.from(parsed.ct, "base64").length).toBeGreaterThanOrEqual(
			16,
		);
		expect(payload).not.toContain("MIZUKI-VERIFY:");
		expect(payload).not.toContain(plaintext);
	});
});

describe("post-crypto Node 加密 + WebCrypto 解密往返", () => {
	it.each([
		["纯中文", "你好，世界！加密文章正文。"],
		[
			"HTML 标签",
			'<div class="custom-md"><h2 id="a">章节</h2><p>段落 &amp; "引号"</p></div>',
		],
		["emoji 与多语言", "🚀🔐 こんにちは café naïve — ✅"],
		[
			"长正文",
			Array.from(
				{ length: 400 },
				(_, i) => `<h2 id="h${i}">标题 ${i}</h2><p>段落 ${i} 内容 🎉</p>`,
			).join("\n"),
		],
		["空字符串", ""],
	])("往返一致：%s", async (_name, plaintext) => {
		const password = "p@ssw0rd-中文-🔑";
		const payload = encryptPostContent(plaintext, password);
		await expect(decryptPostContent(payload, password)).resolves.toBe(
			plaintext,
		);
	});

	it("相同明文与密码每次加密生成不同 salt/iv 与密文", () => {
		const first = parsePostPayload(encryptPostContent("same", "pw"));
		const second = parsePostPayload(encryptPostContent("same", "pw"));

		expect(first.salt).not.toBe(second.salt);
		expect(first.iv).not.toBe(second.iv);
		expect(first.ct).not.toBe(second.ct);
	});

	it("错误密码解密失败并抛出 DECRYPT_FAILED", async () => {
		const payload = encryptPostContent("secret body", "correct-password");

		await expect(
			decryptPostContent(payload, "wrong-password"),
		).rejects.toMatchObject({
			name: "PostCryptoError",
			code: "DECRYPT_FAILED",
		});
		await expect(decryptPostContent(payload, "")).rejects.toMatchObject({
			code: "INVALID_INPUT",
		});
	});

	it("篡改密文、authTag、IV 或 salt 均解密失败", async () => {
		const payload = encryptPostContent("tamper me", "pw");

		// 篡改密文首字节（ciphertext 部分）
		const parsedCt = JSON.parse(payload) as Record<string, string>;
		const rawCt = Buffer.from(parsedCt.ct, "base64");
		rawCt[0] ^= 0x01;
		parsedCt.ct = rawCt.toString("base64");
		await expect(
			decryptPostContent(JSON.stringify(parsedCt), "pw"),
		).rejects.toMatchObject({ code: "DECRYPT_FAILED" });

		// 仅翻转 authTag 最后 16 字节中的一个 bit
		const parsedTag = JSON.parse(payload) as Record<string, string>;
		const rawTag = Buffer.from(parsedTag.ct, "base64");
		rawTag[rawTag.length - 1] ^= 0x80;
		parsedTag.ct = rawTag.toString("base64");
		await expect(
			decryptPostContent(JSON.stringify(parsedTag), "pw"),
		).rejects.toMatchObject({ code: "DECRYPT_FAILED" });

		// 篡改 IV 失败
		await expect(
			decryptPostContent(tamperBase64Field(payload, "iv"), "pw"),
		).rejects.toMatchObject({ code: "DECRYPT_FAILED" });

		// 篡改 salt 失败
		await expect(
			decryptPostContent(tamperBase64Field(payload, "salt"), "pw"),
		).rejects.toMatchObject({ code: "DECRYPT_FAILED" });
	});

	it("超大正文（≥ 128KB）加密与解密往返不爆栈且内容一致", async () => {
		const chunk = "<p>超长加密文章正文测试 🚀 0123456789abcdef</p>\n";
		const largePlaintext = chunk.repeat(4000);
		expect(Buffer.byteLength(largePlaintext, "utf8")).toBeGreaterThanOrEqual(
			128 * 1024,
		);

		const payload = encryptPostContent(largePlaintext, "large-doc-pw");
		await expect(
			decryptPostContent(payload, "large-doc-pw"),
		).resolves.toBe(largePlaintext);
	});

	it("非零 byteOffset 的 Uint8Array 切片不引入前置/尾随脏字节", async () => {
		const sliceWithOffset = (bytes: Uint8Array): Uint8Array => {
			const backing = new Uint8Array(bytes.length + 17);
			backing.fill(0xee);
			backing.set(bytes, 7);
			return backing.subarray(7, 7 + bytes.length);
		};

		const origGetBuiltinModule = process.getBuiltinModule.bind(process);
		vi.spyOn(process, "getBuiltinModule").mockImplementation(((
			specifier: string,
		) => {
			if (specifier !== "node:crypto") {
				return origGetBuiltinModule(specifier);
			}
			return {
				randomBytes: (size: number) =>
					sliceWithOffset(randomBytes(size)),
				pbkdf2Sync: (
					password: string,
					salt: Uint8Array,
					iterations: number,
					keylen: number,
					digest: string,
				) =>
					sliceWithOffset(
						pbkdf2Sync(password, salt, iterations, keylen, digest),
					),
				createCipheriv: (
					algorithm: string,
					key: Uint8Array,
					iv: Uint8Array,
				) => {
					const cipher = createCipheriv(
						algorithm as "aes-256-gcm",
						key,
						iv,
					);
					return {
						update: (data: Uint8Array) =>
							sliceWithOffset(cipher.update(data)),
						final: () => sliceWithOffset(cipher.final()),
						getAuthTag: () => sliceWithOffset(cipher.getAuthTag()),
					};
				},
			};
		}) as typeof process.getBuiltinModule);

		const plaintext = "<h2>非零偏移测试</h2><p>slice safety ✅</p>";
		const payload = encryptPostContent(plaintext, "offset-pw");
		await expect(decryptPostContent(payload, "offset-pw")).resolves.toBe(
			plaintext,
		);
	});

	it("非法或损坏的 JSON 负载抛出 INVALID_PAYLOAD", () => {
		const valid = parsePostPayload(encryptPostContent("x", "pw"));

		for (const bad of [
			"",
			"not-json",
			'{"v":2',
			"null",
			"[]",
			"{}",
			JSON.stringify({ ...valid, v: 1 }),
			JSON.stringify({ ...valid, alg: "AES-CBC" }),
			JSON.stringify({ ...valid, iter: 1 }),
			JSON.stringify({ ...valid, iter: 5_000_001 }),
			JSON.stringify({ ...valid, iter: 300000.5 }),
			JSON.stringify({ ...valid, salt: "!!!!" }),
			JSON.stringify({ ...valid, salt: "AAA" }),
			JSON.stringify({ ...valid, iv: "AAAA" }),
			JSON.stringify({ ...valid, ct: "AAAA" }),
			JSON.stringify({
				...valid,
				ct: Buffer.alloc(15, 1).toString("base64"),
			}),
		]) {
			expect(() => parsePostPayload(bad)).toThrow(PostCryptoError);
			expect(() => parsePostPayload(bad)).toThrow(
				expect.objectContaining({ code: "INVALID_PAYLOAD" }),
			);
		}
	});

	it("无 crypto.subtle 上下文时抛出 CRYPTO_UNAVAILABLE 且会话尝试不崩溃", async () => {
		const payload = encryptPostContent("https-only", "pw");
		const origCrypto = globalThis.crypto;
		vi.stubGlobal("crypto", {});

		try {
			await expect(
				decryptPostContent(payload, "pw"),
			).rejects.toMatchObject({
				name: "PostCryptoError",
				code: "CRYPTO_UNAVAILABLE",
			});
			await expect(
				unlockPostContent(payload, "pw"),
			).rejects.toMatchObject({
				name: "PostCryptoError",
				code: "CRYPTO_UNAVAILABLE",
			});
			await expect(
				tryDecryptPostContentFromSession(payload),
			).resolves.toBeNull();
			await expect(
				forgetPostContentSessionKey(payload),
			).resolves.toBeUndefined();
		} finally {
			vi.stubGlobal("crypto", origCrypto);
		}
	});
});

describe("post-crypto 会话态缓存（不存明文密码）", () => {
	it("unlockPostContent 只在 sessionStorage 缓存派生密钥，不出现明文口令", async () => {
		const password = "plain-text-password-should-never-be-stored";
		const payload = encryptPostContent("cached content", password);

		await expect(unlockPostContent(payload, password)).resolves.toBe(
			"cached content",
		);

		const entries: Array<[string, string]> = [];
		for (let i = 0; i < sessionStorage.length; i++) {
			const key = sessionStorage.key(i);
			if (key) {
				entries.push([key, sessionStorage.getItem(key) ?? ""]);
			}
		}

		expect(entries).toHaveLength(1);
		const [storageKey, storageValue] = entries[0];
		expect(storageKey.startsWith(POST_SESSION_KEY_PREFIX)).toBe(true);
		expect(storageValue).not.toContain(password);
		expect(Buffer.from(storageValue, "base64")).toHaveLength(32);
		expect(JSON.stringify(entries)).not.toContain(password);

		// 同标签页刷新后仅凭会话密钥即可自动解锁
		await expect(
			tryDecryptPostContentFromSession(payload),
		).resolves.toBe("cached content");
	});

	it("错误口令不写入缓存；缓存密钥与密文不匹配时返回 null 并清除", async () => {
		const payload = encryptPostContent("abc", "right");
		await expect(unlockPostContent(payload, "wrong")).rejects.toMatchObject(
			{ code: "DECRYPT_FAILED" },
		);
		expect(sessionStorage.length).toBe(0);

		await unlockPostContent(payload, "right");
		const storedKey = sessionStorage.key(0);
		expect(storedKey).toBeTruthy();
		sessionStorage.setItem(
			storedKey!,
			Buffer.alloc(32, 7).toString("base64"),
		);

		await expect(
			tryDecryptPostContentFromSession(payload),
		).resolves.toBeNull();
		expect(sessionStorage.getItem(storedKey!)).toBeNull();

		// 损坏的非 Base64 与错误长度缓存均返回 null 并清除
		for (const corrupted of ["not-base64!!!", Buffer.alloc(16, 1).toString("base64")]) {
			sessionStorage.setItem(storedKey!, corrupted);
			await expect(
				tryDecryptPostContentFromSession(payload),
			).resolves.toBeNull();
			expect(sessionStorage.getItem(storedKey!)).toBeNull();
		}
	});

	it("forgetPostContentSessionKey 清除指定密文缓存，且 sessionStorage 不可用时不抛错", async () => {
		const payload = encryptPostContent("bye", "pw");
		await unlockPostContent(payload, "pw");
		expect(sessionStorage.length).toBe(1);

		await forgetPostContentSessionKey(payload);
		expect(sessionStorage.length).toBe(0);
		await expect(
			tryDecryptPostContentFromSession(payload),
		).resolves.toBeNull();

		const getItemSpy = vi
			.spyOn(Storage.prototype, "getItem")
			.mockImplementation(() => {
				throw new Error("storage disabled");
			});
		const setItemSpy = vi
			.spyOn(Storage.prototype, "setItem")
			.mockImplementation(() => {
				throw new Error("quota exceeded");
			});

		await expect(
			tryDecryptPostContentFromSession(payload),
		).resolves.toBeNull();
		await expect(unlockPostContent(payload, "pw")).resolves.toBe("bye");
		await expect(forgetPostContentSessionKey(payload)).resolves.toBeUndefined();

		getItemSpy.mockRestore();
		setItemSpy.mockRestore();
	});
});

describe("password:decrypted 事件驱动解密与 Mermaid 渲染", () => {
	it("unlockPostContent 解密并派发 password:decrypted 事件驱动 Mermaid 渲染，sessionStorage 无明文密码", async () => {
		const password = "event-password";
		const payload = encryptPostContent(
			'<h2>密文标题</h2><div class="mermaid" data-mermaid-code="graph TD; A-->B"></div>',
			password,
		);
		const container = document.createElement("div");
		container.id = "decrypted-content";
		document.body.appendChild(container);

		const events: CustomEvent[] = [];
		const listener = (event: Event) => {
			events.push(event as CustomEvent);
		};
		document.addEventListener("password:decrypted", listener);

		const plaintext = await unlockPostContent(payload, password);
		container.innerHTML = plaintext;

		document.dispatchEvent(
			new CustomEvent("password:decrypted", {
				detail: { container },
			}),
		);

		expect(events).toHaveLength(1);
		expect(events[0].detail.container).toBe(container);
		expect(container.querySelector("h2")?.textContent).toBe("密文标题");
		expect(container.querySelector(".mermaid")).not.toBeNull();

		// 解密后会话缓存只保存派生密钥，不包含明文口令
		expect(sessionStorage.length).toBe(1);
		for (let index = 0; index < sessionStorage.length; index++) {
			const key = sessionStorage.key(index) ?? "";
			expect(key).not.toContain(password);
			expect(sessionStorage.getItem(key) ?? "").not.toContain(password);
		}

		document.removeEventListener("password:decrypted", listener);
		container.remove();
	});
});

describe("sanitizeDecryptedContent / restoreMermaidCodes（DOMPurify SAFE_FOR_XML 兼容）", () => {
	it("使用真实 DOMPurify 保留含 --> 的 data-mermaid-code，同时拦截 script/onerror 并保留 MathML 与外链 target", async () => {
		const fs = await import("node:fs");
		const path = await import("node:path");
		const { JSDOM } = await import("jsdom");
		const domPurifySource = fs.readFileSync(
			path.resolve(process.cwd(), "public/assets/js/dompurify.min.js"),
			"utf8",
		);
		const { window: purifyWindow } = new JSDOM(
			"<!doctype html><html><body></body></html>",
			{ runScripts: "outside-only" },
		);
		purifyWindow.eval(domPurifySource);
		const purify = (
			purifyWindow as unknown as {
				DOMPurify: {
					sanitize: (
						dirty: string,
						config?: Record<string, unknown>,
					) => string;
					removeAllHooks: () => void;
				};
			}
		).DOMPurify;
		purify.removeAllHooks();

		const rawContent = `
			<h2 id="s1">章节</h2>
			<div class="mermaid" data-mermaid-code="graph TD; A-->B"></div>
			<div class="mermaid" data-mermaid-code="sequenceDiagram; Alice->>Bob: Hi"></div>
			<a href="https://example.com" target="_blank" rel="noopener">外链</a>
			<math><semantics><annotation encoding="application/x-tex">x^2</annotation></semantics></math>
			<script>window.__xss = true</script>
			<img src="x.png" onerror="window.__xss = true">
			<div class="mermaid" data-mermaid-code='graph LR; C-->D"><script>alert(1)</script>'></div>
		`;

		const codes = extractMermaidCodes(rawContent);
		expect(codes).toEqual([
			"graph TD; A-->B",
			"sequenceDiagram; Alice->>Bob: Hi",
			'graph LR; C-->D"><script>alert(1)</script>',
		]);

		const container = document.createElement("div");
		container.innerHTML = sanitizeDecryptedContent(rawContent, purify);
		restoreMermaidCodes(container, codes);

		const mermaids = Array.from(container.querySelectorAll(".mermaid"));
		expect(mermaids).toHaveLength(3);
		expect(
			mermaids.map((el) => el.getAttribute("data-mermaid-code")),
		).toEqual(codes);
		expect(
			container
				.querySelector('a[target="_blank"]')
				?.getAttribute("target"),
		).toBe("_blank");
		expect(container.querySelector("semantics annotation")).not.toBeNull();
		expect(
			container.querySelector("annotation")?.getAttribute("encoding"),
		).toBe("application/x-tex");
		// script 被拦截、onerror 被剥离，回填值只作为属性文本存在
		expect(container.querySelector("script")).toBeNull();
		expect(container.querySelector("[onerror]")).toBeNull();
		expect(container.querySelectorAll(".mermaid script")).toHaveLength(0);
	});

	it("无 Mermaid 节点时原样返回净化 HTML", async () => {
		const fakePurify = {
			sanitize: (dirty: string, config?: Record<string, unknown>) => {
				expect(config).toEqual({
					ADD_TAGS: ["semantics", "annotation"],
					ADD_ATTR: ["style", "target", "encoding"],
				});
				return "<p>clean</p>";
			},
		};
		expect(extractMermaidCodes("<p>x</p>")).toEqual([]);
		expect(sanitizeDecryptedContent("<p>x</p>", fakePurify)).toBe(
			"<p>clean</p>",
		);
	});
});

describe("code-copy 全局 .copy-btn 事件委托（幂等绑定）", () => {
	it("重复调用 initCodeCopy 只绑定一次，点击 .copy-btn 精确触发一次复制", async () => {
		const {
			extractCodeFromButton,
			initCodeCopy,
			resetCodeCopyForTests,
		} = await import("../code-copy");
		resetCodeCopyForTests();

		const addSpy = vi.spyOn(document, "addEventListener");
		initCodeCopy();
		initCodeCopy();

		const clickBindings = (addSpy.mock.calls as unknown[][]).filter(
			(call) => call[0] === "click",
		);
		expect(clickBindings).toHaveLength(1);

		const frame = document.createElement("div");
		frame.innerHTML = `
			<div class="frame">
				<button class="copy-btn" type="button"><span class="copy-btn-icon"></span></button>
				<pre><code><span class="line">const a = 1;</span><span class="line">const b = 2;</span></code></pre>
			</div>
		`;
		document.body.appendChild(frame);

		const button = frame.querySelector(".copy-btn")!;
		expect(extractCodeFromButton(button)).toBe("const a = 1;\nconst b = 2;");

		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText },
		});

		button.querySelector("span")!.dispatchEvent(
			new MouseEvent("click", { bubbles: true }),
		);

		await Promise.resolve();
		await Promise.resolve();

		expect(writeText).toHaveBeenCalledTimes(1);
		expect(writeText).toHaveBeenCalledWith("const a = 1;\nconst b = 2;");

		resetCodeCopyForTests();
		frame.remove();
	});
});
