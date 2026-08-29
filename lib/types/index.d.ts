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
import { type ChildProcess } from 'node:child_process';
export declare const name = "agent-sound-alert";
export declare const inject: string[];
/** Settings namespace（小写 kebab-case）。 */
export declare const NS = "agent-sound-alert";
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
export declare const Config: z<Schemastery.ObjectS<{
    enabled: z<boolean, boolean>;
    onCompleted: z<boolean, boolean>;
    soundCompleted: z<string, string>;
    onApproval: z<boolean, boolean>;
    soundApproval: z<string, string>;
    approvalDebounceMs: z<number, number>;
    onError: z<boolean, boolean>;
    soundError: z<string, string>;
    onAborted: z<boolean, boolean>;
    soundAborted: z<string, string>;
    onMaxTokens: z<boolean, boolean>;
    includeSubagents: z<boolean, boolean>;
    volume: z<number, number>;
    verbose: z<boolean, boolean>;
}>, Schemastery.ObjectT<{
    enabled: z<boolean, boolean>;
    onCompleted: z<boolean, boolean>;
    soundCompleted: z<string, string>;
    onApproval: z<boolean, boolean>;
    soundApproval: z<string, string>;
    approvalDebounceMs: z<number, number>;
    onError: z<boolean, boolean>;
    soundError: z<string, string>;
    onAborted: z<boolean, boolean>;
    soundAborted: z<string, string>;
    onMaxTokens: z<boolean, boolean>;
    includeSubagents: z<boolean, boolean>;
    volume: z<number, number>;
    verbose: z<boolean, boolean>;
}>>;
/** 内建缺省——必须与 schema defaults 一致。 */
export declare const DEFAULTS: SoundAlertConfig;
/** 把（可能残缺/未加载的）设置段解析为全量配置。 */
export declare function resolveConfig(section: SoundAlertSettings | undefined): SoundAlertConfig;
/** 解析音效配置为可播放路径：系统音效名 / 绝对路径；none/off 或不存在返回 null。 */
export declare function resolveSound(input: string): string | null;
export declare const MAX_CONCURRENT_PLAYERS = 3;
export type PlayerProcess = Pick<ChildProcess, 'once' | 'unref' | 'kill'>;
export type PlayerSpawner = (command: string, args: string[], options: {
    stdio: 'ignore';
}) => PlayerProcess;
/** 日志与工具回执不暴露自定义音频文件的绝对路径。 */
export declare function soundLabel(sound: string): string;
/** 可注入播放器的入口仅用于测试；正式装载使用 apply。 */
export declare function applyWithSpawner(ctx: Context, spawnPlayer?: PlayerSpawner): void;
export declare function apply(ctx: Context): void;
