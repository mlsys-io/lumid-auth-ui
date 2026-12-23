// Run by scripts/test-workflow.mjs via src/workflow/workflow.test.ts.
import { ANY_HW, cpuName, hwBody, hwCardTypes, hwMatches, hwMost, hwOptions, hwRoomWords, serverName, shortModel, siteName, type HwServer } from "./sbx-hardware";

type Check = { name: string; run: () => void };
const checks: Check[] = [];
const check = (name: string, run: () => void) => checks.push({ name, run });
function eq(actual: unknown, expected: unknown) {
	if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
const srv = (o: Partial<HwServer>): HwServer => ({ server: "x", site: "nus", cpu_model: "AMD EPYC 9554 64-Core Processor", vcpu_free: 100, mem_mib_free: 400_000,
	gpu_vcpu_free: 32, gpu_mem_mib_free: 128_000, gpu_model: null, gpus_total: 0, gpus_free_whole: 0, slices_free: 0, max_slices_per_box: 0, card_mem_mib: 0, ...o });
const S0 = srv({ server: "s0", gpu_model: "H200 NVL", gpus_total: 4, gpus_free_whole: 4, slices_free: 32, max_slices_per_box: 8, card_mem_mib: 143_771 });
const LY0 = srv({ server: "luyao0", site: "gpu-office", cpu_model: "Intel(R) Xeon(R) CPU E5-2680 v4 @ 2.40GHz", gpu_model: "GEFORCE RTX 4090", gpus_total: 2, gpus_free_whole: 0, slices_free: 1, max_slices_per_box: 1, card_mem_mib: 24_564 });
const CPU = srv({ server: "cpu-1", site: "nus", vcpu_free: 1 });
const ALL = [S0, LY0, CPU];

check("menus narrow each other", () => {
	eq(hwOptions(ALL, ANY_HW, "none", "site", 2, 4).map((o) => o.value), ["gpu-office", "nus"]);
	eq(hwOptions(ALL, { ...ANY_HW, site: "nus" }, "none", "server", 2, 4), [{ value: "cpu-1", room: false }, { value: "s0", room: true }]);
	eq(hwOptions(ALL, { ...ANY_HW, site: "nus" }, "card1", "server", 2, 4), [{ value: "s0", room: true }]);
	eq(hwOptions(ALL, ANY_HW, "card3", "gpuModel", 2, 4), [{ value: "GEFORCE RTX 4090", room: false }, { value: "H200 NVL", room: true }]);
});
check("a GPU model left over from before does not narrow a CPU box", () => {
	eq(hwMatches(ALL, { ...ANY_HW, gpuModel: "H200 NVL" }, "none").length, 3);
});
check("how many cards and slices one box may ask for", () => {
	eq(hwMost(ALL, ANY_HW), { cards: 4, slices: 17 });
	eq(hwMost(ALL, { ...ANY_HW, site: "gpu-office" }), { cards: 2, slices: 3 });
	eq(hwMost(ALL, { ...ANY_HW, server: "cpu-1" }), { cards: 0, slices: 0 });
});
check("room words", () => {
	eq(hwRoomWords(ALL, ANY_HW, "none", 2, 4), "Room now on s0, luyao0.");
	eq(hwRoomWords(ALL, { ...ANY_HW, server: "luyao0" }, "card1", 2, 4), "luyao0 is full for this size right now.");
	eq(hwRoomWords(ALL, { ...ANY_HW, server: "cpu-1" }, "card1", 2, 4), "No server has all of this. Set one of the menus back to Any.");
});
check("names, card types and the create fields", () => {
	eq([cpuName(LY0.cpu_model), cpuName(S0.cpu_model), shortModel("GEFORCE RTX 4090"), siteName("nus"), siteName("gpu-office"), serverName("rms-stage1-01maekpa5j6a42knzj47veg62c"), serverName("s0")],
		["Intel Xeon E5-2680 v4, 2.40GHz", "AMD EPYC 9554 64-Core", "RTX 4090", "NUS", "Office", "cloud-g62c", "s0"]);
	eq(hwCardTypes(ALL, { ...ANY_HW, site: "nus" }).map((t) => [t.label, t.units, t.wholeFree]), [["H200 NVL", 17, true]]);
	eq(hwBody(ANY_HW), {});
	eq(hwBody({ site: "nus", server: "s0", cpu: "c", gpuModel: "H200 NVL" }), { site: "nus", server: "s0", cpu_model: "c" });
});

export function run(): number {
	let failed = 0;
	for (const c of checks) {
		try { c.run(); } catch (e) { failed++; console.error(`FAIL sbx-hardware: ${c.name}: ${(e as Error).message}`); }
	}
	return failed;
}
export const caseCount = checks.length;
