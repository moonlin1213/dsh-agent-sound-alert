/**
 * @dsh-external/dsh-agent-sound-alert — Agent 停止音效提醒。
 *
 * 监听宿主进程内的会话事件 firehose（`session/event`，天然覆盖所有会话与
 * 标签页），在 agent 停下来时用 macOS `afplay` 播放系统音效：
 *
 * - `turn/end` completed       → 完成/等待你的回复（Glass，可关）
 * - `approval/asked`           → 工具审批询问，按会话去抖（Tink，可关）
 * - `turn/end` error | blocked → 错误/阻塞（Basso，可关）
 * - `turn/end` aborted(hook/legacy) → 异常中断如循环熔断（Sosumi，可关；
 *   用户手动停止 user/parent/disposed 不打扰）
 * - `turn/end` max-tokens      → 输出截断（默认关：auto-continue 通常会续跑）
 *
 * 子代理（subagent）会话默认不提醒（父代理的停止才是关键节点），可配置开启。
 *
 * 配置：web 设置页「插件配置」命名空间 `agent-sound-alert`（applies live，
 * 即时生效）。音效值可填 macOS 系统音效名（/System/Library/Sounds/<名>.aiff
 * 里的 Basso/Glass/Hero/Ping/Pop/Purr/Sosumi/Submarine/Tink 等）或任意音频
 * 文件绝对路径；填 `none` 关闭该类提醒。附 `agent_sound_alert_test` 工具
 * 供会话内试音。
 */
import type { Context } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import { settingsNamespace } from '@deepseek-ai/dsh-settings';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
// Type-only: `session/event` firehose 与 approval 事件类型的 Context 增强。
import type {} from '@deepseek-ai/dsh-session';
import type {} from '@deepseek-ai/dsh-user-approval';

export const name = 'agent-sound-alert';
export const inject = ['settings', 'tools'];

/** Settings namespace（小写 kebab-case）。 */
export const NS = 'agent-sound-alert';

/** 线格式：全部字段可选（设置可能未写入/部分写入），缺省由 schema 与 DEFAULTS 双侧兜底。 */
export interface SoundAlertSettings {
  /** 总开关。 */
  enabled?: boolean;
  /** 回合完成/等待输入时提醒。 */
  onCompleted?: boolean;
  /** 完成音效（系统音效名或绝对路径，none 关闭）。 */
  soundCompleted?: string;
  /** 工具审批询问时提醒。 */
  onApproval?: boolean;
  /** 审批音效。 */
  soundApproval?: string;
  /** 同一会话两次审批提醒的最小间隔（ms）。 */
  approvalDebounceMs?: number;
  /** 回合出错/被阻塞时提醒。 */
  onError?: boolean;
  /** 错误音效。 */
  soundError?: string;
  /** 异常中断（hook 熔断等；不含用户手动停止）时提醒。 */
  onAborted?: boolean;
  /** 中断音效。 */
  soundAborted?: string;
  /** 输出达到 token 上限时提醒（默认关，auto-continue 通常会续跑）。 */
  onMaxTokens?: boolean;
  /** 子代理（subagent）会话也提醒。 */
  includeSubagents?: boolean;
  /** 音量 0-1（afplay -v）。 */
  volume?: number;
  /** 输出 [agent-sound-alert] 宿主日志。 */
  verbose?: boolean;
}

/** 全量生效配置（内建缺省 + 用户覆盖）。 */
export type SoundAlertConfig = Required<SoundAlertSettings>;

/** 设置 UI 的 wire schema；默认值必须与 DEFAULTS 一致。 */
export const Config = z.object({
  enabled: z.boolean().default(true),
  onCompleted: z.boolean().default(true),
  soundCompleted: z.string().default('Glass'),
  onApproval: z.boolean().default(true),
  soundApproval: z.string().default('Tink'),
  approvalDebounceMs: z.natural().default(2500),
  onError: z.boolean().default(true),
  soundError: z.string().default('Basso'),
  onAborted: z.boolean().default(true),
  soundAborted: z.string().default('Sosumi'),
  onMaxTokens: z.boolean().default(false),
  includeSubagents: z.boolean().default(false),
  volume: z.number().min(0).max(1).default(0.7),
  verbose: z.boolean().default(true),
});

/** 内建缺省——必须与 schema defaults 一致。 */
export const DEFAULTS: SoundAlertConfig = {
  enabled: true,
  onCompleted: true,
  soundCompleted: 'Glass',
  onApproval: true,
  soundApproval: 'Tink',
  approvalDebounceMs: 2500,
  onError: true,
  soundError: 'Basso',
  onAborted: true,
  soundAborted: 'Sosumi',
  onMaxTokens: false,
  includeSubagents: false,
  volume: 0.7,
  verbose: true,
};

/** 把（可能残缺/未加载的）设置段解析为全量配置。 */
export function resolveConfig(section: SoundAlertSettings | undefined): SoundAlertConfig {
  const s = section ?? {};
  const bool = (v: boolean | undefined, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
  const str = (v: string | undefined, d: string): string =>
    typeof v === 'string' && v.trim() !== '' ? v.trim() : d;
  const num = (v: number | undefined, d: number, lo: number, hi: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  return {
    enabled: bool(s.enabled, DEFAULTS.enabled),
    onCompleted: bool(s.onCompleted, DEFAULTS.onCompleted),
    soundCompleted: str(s.soundCompleted, DEFAULTS.soundCompleted),
    onApproval: bool(s.onApproval, DEFAULTS.onApproval),
    soundApproval: str(s.soundApproval, DEFAULTS.soundApproval),
    approvalDebounceMs: num(s.approvalDebounceMs, DEFAULTS.approvalDebounceMs, 0, 600000),
    onError: bool(s.onError, DEFAULTS.onError),
    soundError: str(s.soundError, DEFAULTS.soundError),
    onAborted: bool(s.onAborted, DEFAULTS.onAborted),
    soundAborted: str(s.soundAborted, DEFAULTS.soundAborted),
    onMaxTokens: bool(s.onMaxTokens, DEFAULTS.onMaxTokens),
    includeSubagents: bool(s.includeSubagents, DEFAULTS.includeSubagents),
    volume: num(s.volume, DEFAULTS.volume, 0, 1),
    verbose: bool(s.verbose, DEFAULTS.verbose),
  };
}

/** 解析音效配置为可播放路径：系统音效名 / 绝对路径；none/off 或不存在返回 null。 */
export function resolveSound(input: string): string | null {
  const value = input.trim();
  if (value === '' || value.toLowerCase() === 'none' || value.toLowerCase() === 'off') return null;
  if (value.startsWith('/')) {
    try {
      return statSync(value).isFile() ? value : null;
    } catch {
      return null;
    }
  }
  const sys = `/System/Library/Sounds/${value}.aiff`;
  return existsSync(sys) ? sys : null;
}

export const MAX_CONCURRENT_PLAYERS = 3;

export type PlayerProcess = Pick<ChildProcess, 'once' | 'unref' | 'kill'>;
export type PlayerSpawner = (
  command: string,
  args: string[],
  options: { stdio: 'ignore' },
) => PlayerProcess;

const defaultSpawner: PlayerSpawner = (command, args, options) => spawn(command, args, options);

/** 日志与工具回执不暴露自定义音频文件的绝对路径。 */
export function soundLabel(sound: string): string {
  const value = sound.trim();
  return value.startsWith('/') ? '自定义音频文件' : value;
}

function createSoundPlayer(spawnPlayer: PlayerSpawner) {
  const activePlayers = new Set<PlayerProcess>();

  const stop = (): void => {
    for (const child of activePlayers) {
      try {
        child.kill();
      } catch {
        /* 子进程已经退出 */
      }
    }
    activePlayers.clear();
  };

  const play = (sound: string, volume: number, log: (m: string) => void, why: string): boolean => {
    const path = resolveSound(sound);
    const label = soundLabel(sound);
    if (!path) {
      log(`跳过（音效不可用: ${label}）— ${why}`);
      return false;
    }
    if (activePlayers.size >= MAX_CONCURRENT_PLAYERS) {
      log(`跳过（已有 ${MAX_CONCURRENT_PLAYERS} 个音效正在播放）— ${why}`);
      return false;
    }
    try {
      const child = spawnPlayer('afplay', ['-v', volume.toFixed(2), path], { stdio: 'ignore' });
      activePlayers.add(child);
      const remove = (): void => {
        activePlayers.delete(child);
      };
      child.once('error', (err) => {
        remove();
        log(`afplay 启动失败: ${String(err)}`);
      });
      child.once('exit', remove);
      child.unref();
      log(`${why} → ${label}`);
      return true;
    } catch (err) {
      log(`afplay 启动异常: ${String(err)}`);
      return false;
    }
  };

  return { play, stop };
}

/** 可注入播放器的入口仅用于测试；正式装载使用 apply。 */
export function applyWithSpawner(ctx: Context, spawnPlayer: PlayerSpawner = defaultSpawner): void {
  const player = createSoundPlayer(spawnPlayer);
  ctx.settings.register(settingsNamespace(NS), Config, { applies: 'live' });
  ctx.effect(() => player.stop, '@dsh-external/dsh-agent-sound-alert: stop active players');

  const getConfig = (): SoundAlertConfig =>
    resolveConfig(ctx.settings.get(settingsNamespace(NS)) as SoundAlertSettings | undefined);

  const log = (message: string): void => {
    try {
      if (getConfig().verbose) console.info(`[agent-sound-alert] ${message}`);
    } catch {
      /* settings 未就绪时静默 */
    }
  };

  // 审批去抖：一次 turn 可能连续发起多个工具审批，同会话短窗内只响一次。
  const lastApprovalAt = new Map<string, number>();

  // 单实例事件源：宿主进程内的会话事件 firehose，天然覆盖所有会话与标签页。
  // ctx.on 生命周期跟随 fiber，热重载/卸载时 cordis 自动退订。
  ctx.on('session/event', (session, event) => {
    let cfg: SoundAlertConfig;
    try {
      cfg = getConfig();
    } catch {
      return;
    }
    if (!cfg.enabled) return;
    if (!cfg.includeSubagents && session.header.origin === 'subagent') return;

    if (event.type === 'approval/asked') {
      if (!cfg.onApproval) return;
      const now = Date.now();
      if (now - (lastApprovalAt.get(session.id) ?? 0) < cfg.approvalDebounceMs) return;
      if (lastApprovalAt.size > 200) lastApprovalAt.clear();
      lastApprovalAt.set(session.id, now);
      player.play(cfg.soundApproval, cfg.volume, log, `审批询问（${event.data.toolName}）`);
      return;
    }

    if (event.type !== 'turn/end') return;
    const reason = event.data.reason;
    switch (reason.kind) {
      case 'completed':
        if (cfg.onCompleted) player.play(cfg.soundCompleted, cfg.volume, log, '回合完成，等待输入');
        break;
      case 'max-tokens':
        if (cfg.onMaxTokens) player.play(cfg.soundCompleted, cfg.volume, log, '输出达到 token 上限');
        break;
      case 'error':
      case 'blocked':
        if (cfg.onError)
          player.play(cfg.soundError, cfg.volume, log, reason.kind === 'error' ? '回合出错中断' : '回合被阻塞');
        break;
      case 'aborted': {
        // user/parent/disposed 是用户或系统主动取消，不打扰；
        // hook（循环熔断/策略钩子）与 legacy（粗粒度旧记录）属异常中断，提醒。
        const cause = reason.reason.kind;
        if ((cause === 'hook' || cause === 'legacy') && cfg.onAborted) {
          player.play(cfg.soundAborted, cfg.volume, log, `回合异常中断（${cause}）`);
        }
        break;
      }
      default:
        // interrupted（崩溃恢复标记，重载回放）等不提醒。
        break;
    }
  });

  // 试音工具：会话里说「试一下提醒音效」即可验证各类声音。
  ctx.effect(
    () =>
      ctx.tools.register(
        defineTool({
          name: 'agent_sound_alert_test',
          description: '试播 agent 停止提醒音效：completed/approval/error/aborted 或指定 macOS 系统音效名',
          parameters: {
            kind: {
              type: 'string',
              description: 'completed|approval|error|aborted，或系统音效名（如 Glass）',
            },
          },
          output: {
            schema: { type: 'string' },
            render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value) }],
          },
          async execute(args: { kind?: string }) {
            const cfg = getConfig();
            const k = (args.kind ?? 'completed').toLowerCase();
            const sound =
              k === 'completed'
                ? cfg.soundCompleted
                : k === 'approval'
                  ? cfg.soundApproval
                  : k === 'error'
                    ? cfg.soundError
                    : k === 'aborted'
                      ? cfg.soundAborted
                      : (args.kind ?? 'Glass');
            const path = resolveSound(sound);
            const label = soundLabel(sound);
            if (!path) return `音效不可用：${label}（可填系统音效名或音频绝对路径）`;
            const played = player.play(sound, cfg.volume, log, `试音（${k}）`);
            if (!played) return `未播放 ${k}：当前音效播放器繁忙，请稍后重试`;
            return `已播放 ${k} → ${label}（音量 ${cfg.volume}）`;
          },
        }),
      ),
    '@dsh-external/dsh-agent-sound-alert: test tool',
  );

  log('已启动：session/event（turn/end + approval/asked）→ afplay 系统音效');
}

export function apply(ctx: Context): void {
  applyWithSpawner(ctx);
}
