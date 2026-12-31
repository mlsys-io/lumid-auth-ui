// A realistic roster for tests and the live-data preview (?sbxfixture=1 on the panel). Shape: api/sbxRoster.ts.
import { parseRoster, type SbxNode } from "../api/sbxRoster";

const card = (index: number, in_use: boolean, shared = false, healthy = true) => ({ index, memory_mib: 24576, in_use, shared, healthy });

export const ROSTER_FIXTURE_RAW = {
	v: 1,
	nodes: [
		{ supplier: "onprem-home", site: "home", hostname: "mini4", zone: "home-1", state: "active", heartbeat_age_s: 4, runtime: "gvisor",
			vcpu_total: 16, vcpu_committed: 2, mem_mib_total: 65536, mem_mib_committed: 4096, slots_free: 3, live_sandboxes: 1,
			gpu: { free: 1, driver: "615.71.09", cards: [card(0, true), card(1, false)] } },
		{ supplier: "onprem-home", site: "home", hostname: "mini2", zone: "home-1", state: "active", heartbeat_age_s: 6, runtime: "firecracker",
			vcpu_total: 12, vcpu_committed: 9, mem_mib_total: 32768, mem_mib_committed: 20480, slots_free: 1, live_sandboxes: 4, gpu: null },
		{ supplier: "onprem-office", site: "office", hostname: "luyao4", zone: "office-1", state: "active", heartbeat_age_s: 3, runtime: "firecracker",
			vcpu_total: 64, vcpu_committed: 20, mem_mib_total: 262144, mem_mib_committed: 81920, slots_free: 6, live_sandboxes: 5,
			gpu: { free: 2, driver: "580.65", cards: [card(0, true, true), card(1, false, true), card(2, false, true), card(3, true)] } },
		{ supplier: "onprem-office", site: "office", hostname: "luyao2", zone: "office-1", state: "cordoned", heartbeat_age_s: 9, runtime: "gvisor",
			vcpu_total: 32, vcpu_committed: 0, mem_mib_total: 131072, mem_mib_committed: 0, slots_free: 8, live_sandboxes: 0, gpu: null },
		{ supplier: "onprem-nus", site: "nus", hostname: "c1", zone: "nus-1", state: "active", heartbeat_age_s: 5, runtime: "gvisor",
			vcpu_total: 24, vcpu_committed: 6, mem_mib_total: 98304, mem_mib_committed: 12288, slots_free: 5, live_sandboxes: 2, gpu: null },
		{ supplier: "onprem-nus", site: "nus", hostname: "s0", zone: "nus-1", state: "lost", heartbeat_age_s: 4000, runtime: "unknown",
			vcpu_total: 48, vcpu_committed: 4, mem_mib_total: 196608, mem_mib_committed: 8192, slots_free: 2, live_sandboxes: 1,
			gpu: { free: 1, driver: "550.1", cards: [card(0, false), card(1, false, false, false)] } },
		{ supplier: "upcloud", site: "cloud", hostname: "sbx-up-1", zone: "sg-sin1", state: "active", heartbeat_age_s: 2, runtime: "gvisor",
			vcpu_total: 8, vcpu_committed: 6, mem_mib_total: 16384, mem_mib_committed: 12288, slots_free: 0, live_sandboxes: 6, gpu: null },
	],
};

export const ROSTER_FIXTURE: SbxNode[] = parseRoster(ROSTER_FIXTURE_RAW)?.nodes ?? [];

/** One server per GPU card size sbx sells (broker #120 per-card `product` / `units`): a home mini (24 GB, 3 units; its model left unnamed, as an older agent sends it), an
 *  office RTX 5080 (16 GB, 2), h0's H100 NVL (95830 MiB, 11) and s0's H200 NVL (143771 MiB, 17). For the whole-card tests. */
const sized = (host: string, site: string, product: string, memory_mib: number, units: number) => ({
	supplier: `onprem-${site}`, site, hostname: `rms-${host}`, host, zone: `${site}-1`, state: "active", heartbeat_age_s: 3, runtime: "gvisor",
	vcpu_total: 32, vcpu_committed: 0, mem_mib_total: 131072, mem_mib_committed: 0, slots_free: 8, live_sandboxes: 0,
	gpu: { free: 1, driver: "615.71.09", slices_total: units, slices_free: units, cards: [{ index: 0, memory_mib, in_use: false, shared: false, healthy: true, product, units }] },
});
export const ROSTER_GPU_SIZES_RAW = {
	v: 1,
	nodes: [
		sized("mini3", "home", "", 24465, 3),
		sized("luyao5", "office", "NVIDIA GeForce RTX 5080", 16302, 2),
		sized("h0", "nus", "NVIDIA H100 NVL", 95830, 11),
		sized("s0", "nus", "NVIDIA H200 NVL", 143771, 17),
	],
};
export const ROSTER_GPU_SIZES: SbxNode[] = parseRoster(ROSTER_GPU_SIZES_RAW)?.nodes ?? [];
