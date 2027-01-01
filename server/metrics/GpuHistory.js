import { UnitHistory } from "./UnitHistory.js";
export { deviceReadings } from "./UnitHistory.js";

// Legacy callers require both readings. UnitHistory also supports partial
// devices, storing missing sensors as gaps in its separate series.
export class GpuHistory extends UnitHistory {
  record(id, at, usage, temperature, powerPct, devices) {
    if (!Number.isFinite(usage) || !Number.isFinite(temperature)) return false;
    return super.record(id, at, usage, temperature, powerPct, devices);
  }
}
