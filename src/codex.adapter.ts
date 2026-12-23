import { execFile } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { Injectable } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';

const timeoutMs = 120_000;

type AnalysisResult =
  | { status: 'success'; answer: string; sessionId: string }
  | { status: 'busy' | 'timeout' }
  | { status: 'invalid-config'; setting: 'CODEX_EXECUTABLE' | 'STATUS_PROJECT_PATH' }
  | { status: 'failed'; code?: string | number };

type CodexEvent = {
  type?: string;
  thread_id?: string;
  item?: { type?: string; text?: string };
};

@Injectable()
export class CodexAdapter implements OnModuleDestroy {
  private active?: AbortController;
  private readonly sessions = new Map<string, { cwd: string; id: string }>();

  resetSession(scope: string): boolean {
    if (this.active) {
      return false;
    }

    this.sessions.delete(scope);
    return true;
  }

  async analyze(task: string, scope: string): Promise<AnalysisResult> {
    if (this.active) {
      return { status: 'busy' };
    }

    const executable = process.env.CODEX_EXECUTABLE;
    const projectPath = process.env.STATUS_PROJECT_PATH;
    if (!executable || !isAbsolute(executable)) {
      return { status: 'invalid-config', setting: 'CODEX_EXECUTABLE' };
    }
    if (!projectPath || !isAbsolute(projectPath)) {
      return { status: 'invalid-config', setting: 'STATUS_PROJECT_PATH' };
    }

    const controller = new AbortController();
    this.active = controller;

    try {
      const executableInfo = await stat(executable, { throwIfNoEntry: false });
      if (!executableInfo?.isFile()) {
        return { status: 'invalid-config', setting: 'CODEX_EXECUTABLE' };
      }

      const projectInfo = await stat(projectPath, { throwIfNoEntry: false });
      if (!projectInfo?.isDirectory()) {
        return { status: 'invalid-config', setting: 'STATUS_PROJECT_PATH' };
      }
      const cwd = await realpath(projectPath);

      const session = this.sessions.get(scope);
      const sessionId = session?.cwd === cwd ? session.id : undefined;
      const result = await this.run(executable, cwd, task, controller.signal, sessionId);
      if (result.status === 'success') {
        this.sessions.set(scope, { cwd, id: result.sessionId });
      }
      return result;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return { status: 'failed', code };
    } finally {
      this.active = undefined;
    }
  }

  async edit(task: string, worktree: string): Promise<AnalysisResult> {
    if (this.active) {
      return { status: 'busy' };
    }

    const executable = process.env.CODEX_EXECUTABLE;
    if (!executable || !isAbsolute(executable)) {
      return { status: 'invalid-config', setting: 'CODEX_EXECUTABLE' };
    }

    const controller = new AbortController();
    this.active = controller;
    try {
      const executableInfo = await stat(executable, { throwIfNoEntry: false });
      if (!executableInfo?.isFile()) {
        return { status: 'invalid-config', setting: 'CODEX_EXECUTABLE' };
      }
      return await this.run(executable, worktree, task, controller.signal, undefined, true);
    } catch (error) {
      return { status: 'failed', code: (error as NodeJS.ErrnoException).code };
    } finally {
      this.active = undefined;
    }
  }

  onModuleDestroy(): void {
    this.active?.abort();
  }

  private run(
    executable: string,
    cwd: string,
    task: string,
    signal: AbortSignal,
    sessionId?: string,
    workspaceWrite = false,
  ): Promise<AnalysisResult> {
    const env: NodeJS.ProcessEnv = {};
    for (const key of [
      'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC',
      'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
      'TEMP', 'TMP', 'TMPDIR', 'CODEX_HOME',
    ]) {
      if (process.env[key] !== undefined) {
        env[key] = process.env[key];
      }
    }

    return new Promise((resolve) => {
      const child = execFile(
        executable,
        [
          '--ask-for-approval', 'never',
          'exec',
          ...this.sandboxArgs(workspaceWrite),
          ...(workspaceWrite ? ['--ephemeral'] : []),
          '--ignore-user-config',
          '--ignore-rules',
          '--disable', 'hooks',
          '--disable', 'plugins',
          '--disable', 'apps',
          '-c', 'web_search="disabled"',
          '-c', 'mcp_servers={}',
          '--json',
          ...(sessionId ? ['resume', sessionId] : []),
          '-',
        ],
        {
          cwd,
          env,
          signal,
          shell: false,
          windowsHide: true,
          killSignal: 'SIGKILL',
          timeout: timeoutMs,
          maxBuffer: 2 * 1024 * 1024,
        },
        (error, stdout) => {
          if (error) {
            resolve(error.killed && error.code == null && !signal.aborted
              ? { status: 'timeout' }
              : { status: 'failed', code: error.code ?? undefined });
            return;
          }

          try {
            const response = this.finalResponse(stdout);
            if (!response || (sessionId && response.sessionId !== sessionId)) {
              resolve({ status: 'failed', code: 'INVALID_CODEX_OUTPUT' });
              return;
            }
            resolve({ status: 'success', ...response });
          } catch {
            resolve({ status: 'failed', code: 'INVALID_CODEX_OUTPUT' });
          }
        },
      );

      // A failed launch can close stdin before the prompt is written.
      // The execFile callback reports the process failure.
      child.stdin?.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_DESTROYED') {
          resolve({ status: 'failed', code: error.code ?? undefined });
          child.kill('SIGKILL');
        }
      });

      child.stdin?.end(
        (workspaceWrite
          ? 'Apply the approved task only inside this isolated workspace. Return a final summary. Do not commit or push. '
          : 'Analyze the registered project only. Use read-only inspection of its source code. Do not make changes. ') +
        'Do not access secrets, environment files, credentials, or files outside this project. ' +
        'Do not contact external services. Return only the result.\n\n' +
        'Analysis request:\n' + task,
      );
    });
  }

  private sandboxArgs(workspaceWrite: boolean): string[] {
    const parent = workspaceWrite ? ':workspace' : ':read-only';
    return [
      '-c', 'default_permissions="devrelay"',
      '-c', `permissions.devrelay.extends="${parent}"`,
      '-c', 'permissions.devrelay.filesystem={ ' +
        '":root" = "deny", ":minimal" = "read", ":tmpdir" = "deny", ":slash_tmp" = "deny", ' +
        `glob_scan_max_depth = 4, ":workspace_roots" = { "." = "${workspaceWrite ? 'write' : 'read'}", ` +
        '".env" = "deny", ".env.*" = "deny", "*.env" = "deny", ' +
        '"**/.env" = "deny", "**/.env.*" = "deny", "**/*.env" = "deny" } }',
      '-c', 'permissions.devrelay.network.enabled=false',
      ...(process.platform === 'win32' ? ['-c', 'windows.sandbox=mxc'] : []),
    ];
  }

  private finalResponse(stdout: string): { answer: string; sessionId: string } | undefined {
    let answer: string | undefined;
    let sessionId: string | undefined;
    let completed = false;

    for (const line of stdout.split(/\r?\n/)) {
      if (!line.trim()) {
        continue;
      }

      const event = JSON.parse(line) as CodexEvent;
      if (event.type === 'thread.started' && typeof event.thread_id === 'string' &&
          /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(event.thread_id)) {
        sessionId = event.thread_id;
      }
      if (event.type === 'item.completed' && event.item?.type === 'agent_message') {
        answer = event.item.text?.trim();
      }
      if (event.type === 'turn.completed') {
        completed = true;
      }
    }

    return completed && answer && sessionId ? { answer, sessionId } : undefined;
  }
}
