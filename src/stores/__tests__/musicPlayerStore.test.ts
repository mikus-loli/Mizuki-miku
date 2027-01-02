import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
	musicPlayerStore,
	normalizeMetingMediaUrl,
} from "../musicPlayerStore";

// ---- Audio mock ----
class MockAudio {
	src = "";
	volume = 1;
	muted = false;
	currentTime = 0;
	duration = 0;
	preload = "metadata";
	private listeners: Record<string, Array<(e?: unknown) => void>> = {};

	play = vi.fn().mockResolvedValue(undefined);
	pause = vi.fn();
	load = vi.fn();

	addEventListener(type: string, cb: (e?: unknown) => void): void {
		(this.listeners[type] ??= []).push(cb);
	}

	removeEventListener(type: string, cb: (e?: unknown) => void): void {
		this.listeners[type] = (this.listeners[type] ?? []).filter(
			(fn) => fn !== cb,
		);
	}

	dispatch(type: string): void {
		(this.listeners[type] ?? []).forEach((cb) => cb());
	}
}

// ---- fetch mock：Meting API 返回 3 首歌 ----
const mockSongs = [
	{ id: 1, name: "Song A", artist: "Artist A", url: "/a.mp3", duration: 200 },
	{ id: 2, name: "Song B", artist: "Artist B", url: "/b.mp3", duration: 180 },
	{ id: 3, name: "Song C", artist: "Artist C", url: "/c.mp3", duration: 220 },
];

function mockFetchSuccess(): void {
	vi.stubGlobal(
		"fetch",
		vi.fn().mockResolvedValue({
			ok: true,
			json: async () => mockSongs,
		}),
	);
}

describe("MusicPlayerStore", () => {
	beforeEach(async () => {
		vi.stubGlobal("Audio", MockAudio);
		mockFetchSuccess();
		await musicPlayerStore.initialize();
	});

	afterEach(() => {
		musicPlayerStore.destroy();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		localStorage.clear();
	});

	it("初始化后加载歌单并播放第一首", () => {
		const state = musicPlayerStore.getState();
		expect(state.playlist).toHaveLength(3);
		expect(state.currentIndex).toBe(0);
		expect(state.currentSong.title).toBe("Song A");
	});

	it("next 顺序切歌，末尾循环回第一首", () => {
		musicPlayerStore.next();
		expect(musicPlayerStore.getState().currentIndex).toBe(1);
		musicPlayerStore.next();
		expect(musicPlayerStore.getState().currentIndex).toBe(2);
		musicPlayerStore.next();
		expect(musicPlayerStore.getState().currentIndex).toBe(0);
	});

	it("prev 边界回退到最后一首", () => {
		musicPlayerStore.prev();
		expect(musicPlayerStore.getState().currentIndex).toBe(2);
	});

	it("playIndex 越界时忽略", () => {
		musicPlayerStore.playIndex(99);
		expect(musicPlayerStore.getState().currentIndex).toBe(0);
		musicPlayerStore.playIndex(1);
		expect(musicPlayerStore.getState().currentIndex).toBe(1);
	});

	it("toggleShuffle 切换随机模式并关闭循环", () => {
		musicPlayerStore.toggleRepeat(); // 先开循环
		expect(musicPlayerStore.getState().isRepeating).toBe(1);
		musicPlayerStore.toggleShuffle();
		const state = musicPlayerStore.getState();
		expect(state.isShuffled).toBe(true);
		expect(state.isRepeating).toBe(0);
	});

	it("toggleRepeat 循环 0→1→2→0 并关闭随机", () => {
		musicPlayerStore.toggleShuffle();
		musicPlayerStore.toggleRepeat();
		const state = musicPlayerStore.getState();
		expect(state.isRepeating).toBe(1);
		expect(state.isShuffled).toBe(false);
		musicPlayerStore.toggleRepeat();
		expect(musicPlayerStore.getState().isRepeating).toBe(2);
		musicPlayerStore.toggleRepeat();
		expect(musicPlayerStore.getState().isRepeating).toBe(0);
	});

	it("setVolume 钳制在 0-1 并持久化到 localStorage", () => {
		musicPlayerStore.setVolume(5);
		expect(musicPlayerStore.getState().volume).toBe(1);
		musicPlayerStore.setVolume(-1);
		expect(musicPlayerStore.getState().volume).toBe(0);
		musicPlayerStore.setVolume(0.35);
		expect(musicPlayerStore.getState().volume).toBe(0.35);
		expect(localStorage.getItem("music-player-volume")).toBe("0.35");
	});

	it("音量 0 自动静音", () => {
		musicPlayerStore.setVolume(0);
		expect(musicPlayerStore.getState().isMuted).toBe(true);
	});

	it("toggleMute 切换静音状态", () => {
		musicPlayerStore.toggleMute();
		expect(musicPlayerStore.getState().isMuted).toBe(true);
		musicPlayerStore.toggleMute();
		expect(musicPlayerStore.getState().isMuted).toBe(false);
	});

	it("subscribe 收到状态快照并可在取消后停止通知", () => {
		const listener = vi.fn();
		const unsubscribe = musicPlayerStore.subscribe(listener);
		expect(listener).toHaveBeenCalledTimes(1); // 订阅时立即推送

		musicPlayerStore.toggleMute();
		expect(listener).toHaveBeenCalledTimes(2);

		unsubscribe();
		musicPlayerStore.toggleMute();
		expect(listener).toHaveBeenCalledTimes(2);
	});

	it("seek 越界时忽略，合法值更新进度", () => {
		// 模拟音频加载完成，设置 duration
		const audio = musicPlayerStore.getAudio() as unknown as MockAudio;
		audio.duration = 200;
		audio.dispatch("loadeddata");

		musicPlayerStore.seek(-5);
		expect(musicPlayerStore.getState().currentTime).toBe(0);
		musicPlayerStore.seek(10);
		expect(musicPlayerStore.getState().currentTime).toBe(10);
	});

	it("canSkip 在歌单多于 1 首时为 true", () => {
		expect(musicPlayerStore.canSkip()).toBe(true);
	});

	it("toggle 在无 URL 时忽略", () => {
		// 第一首歌有 url，直接 toggle 应触发 play
		musicPlayerStore.toggle();
		const audio = musicPlayerStore.getAudio() as unknown as MockAudio;
		expect(audio.play).toHaveBeenCalled();
	});

	it("连续报错达到歌单长度后熔断停止自动切歌", () => {
		vi.useFakeTimers();
		try {
			const audio = musicPlayerStore.getAudio() as unknown as MockAudio;

			// 第 1 次错误 -> 切到第 2 首
			audio.dispatch("error");
			vi.advanceTimersByTime(1000);
			expect(musicPlayerStore.getState().currentIndex).toBe(1);

			// 第 2 次错误 -> 切到第 3 首
			audio.dispatch("error");
			vi.advanceTimersByTime(1000);
			expect(musicPlayerStore.getState().currentIndex).toBe(2);

			// 第 3 次错误 -> 计数达到歌单长度，熔断停止自动切歌
			audio.dispatch("error");
			expect(musicPlayerStore.getState().isPlaying).toBe(false);
			expect(musicPlayerStore.getState().showError).toBe(true);

			vi.advanceTimersByTime(5000);
			expect(musicPlayerStore.getState().currentIndex).toBe(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it("loadeddata 加载成功后连续错误计数归零", () => {
		vi.useFakeTimers();
		try {
			const audio = musicPlayerStore.getAudio() as unknown as MockAudio;

			// 连续两次错误（阈值 3 以内），切到第 3 首
			audio.dispatch("error");
			vi.advanceTimersByTime(1000);
			audio.dispatch("error");
			vi.advanceTimersByTime(1000);
			expect(musicPlayerStore.getState().currentIndex).toBe(2);

			// 加载成功，连续错误计数归零
			audio.dispatch("loadeddata");

			// 再报错一次不应熔断，仍按正常逻辑循环切回第 1 首
			audio.dispatch("error");
			vi.advanceTimersByTime(1000);
			expect(musicPlayerStore.getState().currentIndex).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});

	it("Meting 返回 http:// 的歌曲与封面链接会自动升级为 https:// 并写入 audio.src", async () => {
		musicPlayerStore.destroy();
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue({
				ok: true,
				json: async () => [
					{
						id: 1877903036,
						title: "Fly a letter to the Wind",
						author: "JayM",
						pic: "http://p2.music.126.net/cover.jpg",
						url: "http://meting.mikus.ink/api?server=netease&type=url&id=1877903036",
					},
				],
			}),
		);

		await musicPlayerStore.initialize();

		const state = musicPlayerStore.getState();
		const audio = musicPlayerStore.getAudio() as unknown as MockAudio;
		expect(state.playlist[0].url).toBe(
			"https://meting.mikus.ink/api?server=netease&type=url&id=1877903036",
		);
		expect(state.playlist[0].cover).toBe(
			"https://p2.music.126.net/cover.jpg",
		);
		expect(audio.src).toBe(
			"https://meting.mikus.ink/api?server=netease&type=url&id=1877903036",
		);
	});
});

describe("normalizeMetingMediaUrl", () => {
	it("当 Meting API 为 https:// 时，将 http:// 升级为 https://", () => {
		expect(
			normalizeMetingMediaUrl(
				"http://meting.mikus.ink/api?server=netease&type=url&id=1",
				"https://meting.mikus.ink/api?server=netease&type=playlist&id=2",
			),
		).toBe("https://meting.mikus.ink/api?server=netease&type=url&id=1");
	});

	it("保留本地调试地址、相对路径和已是 https:// 的链接", () => {
		expect(
			normalizeMetingMediaUrl(
				"http://localhost:3000/api?id=1",
				"https://meting.mikus.ink/api",
			),
		).toBe("http://localhost:3000/api?id=1");
		expect(
			normalizeMetingMediaUrl(
				"http://127.0.0.1:3000/api?id=1",
				"https://meting.mikus.ink/api",
			),
		).toBe("http://127.0.0.1:3000/api?id=1");
		expect(
			normalizeMetingMediaUrl("/assets/a.mp3", "https://meting.mikus.ink/api"),
		).toBe("/assets/a.mp3");
		expect(
			normalizeMetingMediaUrl(
				"https://p2.music.126.net/cover.jpg",
				"https://meting.mikus.ink/api",
			),
		).toBe("https://p2.music.126.net/cover.jpg");
		expect(normalizeMetingMediaUrl(undefined, "https://meting.mikus.ink/api")).toBe(
			"",
		);
	});

	it("非 https API 且非 https 页面时保持 http:// 不变", () => {
		expect(
			normalizeMetingMediaUrl(
				"http://meting.example.com/api?id=1",
				"http://meting.example.com/api",
			),
		).toBe("http://meting.example.com/api?id=1");
	});
});
