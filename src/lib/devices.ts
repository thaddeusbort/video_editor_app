// Device nickname edits. Pure functions over the project, like culling.ts.
// Devices are created automatically on import (devices.rs in Rust); these
// let the user rename them, add their own, and move clips between them.
//
// Every edit returns the same project object when nothing changed, so the
// caller can tell real edits (which make the project unsaved) from no-ops.
//
// No runtime imports, so this module can run under `node --test` as-is.
import type { Device, Project } from "../types/project";

export function renameDevice(project: Project, deviceId: string, nickname: string): Project {
  const device = project.devices.find((d) => d.id === deviceId);
  if (!device || device.nickname === nickname) return project;
  return {
    ...project,
    devices: project.devices.map((d) => (d.id === deviceId ? { ...d, nickname } : d)),
  };
}

/** Adds a hand-made device (no make/model, so imports never auto-match it). */
export function addDevice(
  project: Project,
  nickname: string,
  id: string = crypto.randomUUID(),
): { project: Project; deviceId: string } {
  const device: Device = { id, nickname, make: null, model: null, clockOffsetSeconds: 0 };
  return { project: { ...project, devices: [...project.devices, device] }, deviceId: id };
}

/** Removes a device; its clips become "unknown device". */
export function removeDevice(project: Project, deviceId: string): Project {
  if (!project.devices.some((d) => d.id === deviceId)) return project;
  return {
    ...project,
    devices: project.devices.filter((d) => d.id !== deviceId),
    clips: project.clips.map((c) =>
      c.deviceNicknameId === deviceId ? { ...c, deviceNicknameId: null } : c,
    ),
  };
}

/** Moves one clip to a device (`null` = unknown device). */
export function assignClipDevice(
  project: Project,
  clipId: string,
  deviceId: string | null,
): Project {
  const clip = project.clips.find((c) => c.id === clipId);
  if (!clip || clip.deviceNicknameId === deviceId) return project;
  if (deviceId !== null && !project.devices.some((d) => d.id === deviceId)) return project;
  return {
    ...project,
    clips: project.clips.map((c) => (c.id === clipId ? { ...c, deviceNicknameId: deviceId } : c)),
  };
}

export interface DeviceCounts {
  total: number;
  kept: number;
}

/** Clip counts per device id; the `null` key counts unknown-device clips. */
export function countClipsByDevice(project: Project): Map<string | null, DeviceCounts> {
  const counts = new Map<string | null, DeviceCounts>();
  for (const clip of project.clips) {
    const key = clip.deviceNicknameId;
    const c = counts.get(key) ?? { total: 0, kept: 0 };
    c.total += 1;
    if (clip.include) c.kept += 1;
    counts.set(key, c);
  }
  return counts;
}
