import z from '@deepseek-ai/schemastery';
import { settingsNamespace } from '@deepseek-ai/dsh-settings';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
export const name = 'agent-sound-alert';
export const inject = ['settings', 'tools'];
/** Settings namespace（小写 kebab-case）。 */
export const NS = 'agent-sound-alert';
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
export const DEFAULTS = {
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
export function resolveConfig(section) {
    const s = section ?? {};
    const bool = (v, d) => (typeof v === 'boolean' ? v : d);
    const str = (v, d) => typeof v === 'string' && v.trim() !== '' ? v.trim() : d;
    const num = (v, d, lo, hi) => typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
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
export function resolveSound(input) {
    const value = input.trim();
    if (value === '' || value.toLowerCase() === 'none' || value.toLowerCase() === 'off')
        return null;
    if (value.startsWith('/')) {
        try {
            return statSync(value).isFile() ? value : null;
        }
        catch {
            return null;
        }
    }
    const sys = `/System/Library/Sounds/${value}.aiff`;
    return existsSync(sys) ? sys : null;
}
export const MAX_CONCURRENT_PLAYERS = 3;
const defaultSpawner = (command, args, options) => spawn(command, args, options);
/** 日志与工具回执不暴露自定义音频文件的绝对路径。 */
export function soundLabel(sound) {
    const value = sound.trim();
    return value.startsWith('/') ? '自定义音频文件' : value;
}
function createSoundPlayer(spawnPlayer) {
    const activePlayers = new Set();
    const stop = () => {
        for (const child of activePlayers) {
            try {
                child.kill();
            }
            catch {
                /* 子进程已经退出 */
            }
        }
        activePlayers.clear();
    };
    const play = (sound, volume, log, why) => {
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
            const remove = () => {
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
        }
        catch (err) {
            log(`afplay 启动异常: ${String(err)}`);
            return false;
        }
    };
    return { play, stop };
}
/** 可注入播放器的入口仅用于测试；正式装载使用 apply。 */
export function applyWithSpawner(ctx, spawnPlayer = defaultSpawner) {
    const player = createSoundPlayer(spawnPlayer);
    ctx.settings.register(settingsNamespace(NS), Config, { applies: 'live' });
    ctx.effect(() => player.stop, '@dsh-external/dsh-agent-sound-alert: stop active players');
    const getConfig = () => resolveConfig(ctx.settings.get(settingsNamespace(NS)));
    const log = (message) => {
        try {
            if (getConfig().verbose)
                console.info(`[agent-sound-alert] ${message}`);
        }
        catch {
            /* settings 未就绪时静默 */
        }
    };
    // 审批去抖：一次 turn 可能连续发起多个工具审批，同会话短窗内只响一次。
    const lastApprovalAt = new Map();
    // 单实例事件源：宿主进程内的会话事件 firehose，天然覆盖所有会话与标签页。
    // ctx.on 生命周期跟随 fiber，热重载/卸载时 cordis 自动退订。
    ctx.on('session/event', (session, event) => {
        let cfg;
        try {
            cfg = getConfig();
        }
        catch {
            return;
        }
        if (!cfg.enabled)
            return;
        if (!cfg.includeSubagents && session.header.origin === 'subagent')
            return;
        if (event.type === 'approval/asked') {
            if (!cfg.onApproval)
                return;
            const now = Date.now();
            if (now - (lastApprovalAt.get(session.id) ?? 0) < cfg.approvalDebounceMs)
                return;
            if (lastApprovalAt.size > 200)
                lastApprovalAt.clear();
            lastApprovalAt.set(session.id, now);
            player.play(cfg.soundApproval, cfg.volume, log, `审批询问（${event.data.toolName}）`);
            return;
        }
        if (event.type !== 'turn/end')
            return;
        const reason = event.data.reason;
        switch (reason.kind) {
            case 'completed':
                if (cfg.onCompleted)
                    player.play(cfg.soundCompleted, cfg.volume, log, '回合完成，等待输入');
                break;
            case 'max-tokens':
                if (cfg.onMaxTokens)
                    player.play(cfg.soundCompleted, cfg.volume, log, '输出达到 token 上限');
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
    ctx.effect(() => ctx.tools.register(defineTool({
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
            render: (_args, value) => [{ type: 'text', text: String(value) }],
        },
        async execute(args) {
            const cfg = getConfig();
            const k = (args.kind ?? 'completed').toLowerCase();
            const sound = k === 'completed'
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
            if (!path)
                return `音效不可用：${label}（可填系统音效名或音频绝对路径）`;
            const played = player.play(sound, cfg.volume, log, `试音（${k}）`);
            if (!played)
                return `未播放 ${k}：当前音效播放器繁忙，请稍后重试`;
            return `已播放 ${k} → ${label}（音量 ${cfg.volume}）`;
        },
    })), '@dsh-external/dsh-agent-sound-alert: test tool');
    log('已启动：session/event（turn/end + approval/asked）→ afplay 系统音效');
}
export function apply(ctx) {
    applyWithSpawner(ctx);
}
//# sourceMappingURL=index.js.map