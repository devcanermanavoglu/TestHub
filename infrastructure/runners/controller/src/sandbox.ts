/** Builds the `docker run` argument list for one sandboxed run. Pure, unit-tested. */
export interface SandboxLimits {
  memoryMb: number;
  cpus: number;
  pids: number;
}

export interface SandboxSpec {
  runId: string;
  image: string;
  command: string[];
  envFile: string;
  limits: SandboxLimits;
  network: string;
  /** volume: named Docker volume + subpath; bind: host directory */
  workspace: { mode: 'volume'; volume: string } | { mode: 'bind'; hostDir: string };
  shmMb: number;
}

export const RUN_ID_RE = /^[a-z0-9][a-z0-9-]{7,63}$/;

export function dockerRunArgs(s: SandboxSpec): string[] {
  if (!RUN_ID_RE.test(s.runId)) throw new Error('invalid run id');
  const mount =
    s.workspace.mode === 'volume'
      ? `type=volume,src=${s.workspace.volume},dst=/work,volume-subpath=${s.runId}`
      : `type=bind,src=${s.workspace.hostDir}/${s.runId},dst=/work`;
  return [
    'run',
    '--rm',
    '--name',
    `testhub-run-${s.runId}`,
    '--label',
    'testhub.sandbox=1',
    '--user=1000:1000',
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    `--pids-limit=${s.limits.pids}`,
    `--memory=${s.limits.memoryMb}m`,
    `--memory-swap=${s.limits.memoryMb}m`,
    `--cpus=${s.limits.cpus}`,
    `--shm-size=${s.shmMb}m`,
    '--tmpfs=/tmp:rw,nosuid,nodev,size=512m',
    `--network=${s.network}`,
    '--env=HOME=/tmp',
    '--env-file',
    s.envFile,
    '--mount',
    mount,
    '--workdir=/work',
    s.image,
    ...s.command,
  ];
}
