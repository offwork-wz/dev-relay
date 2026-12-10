import { execFile } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { Injectable } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';

const timeoutMs = 120_000;

type AnalysisResult =
  | { status: 'success'; answer: string }
  | { status: 'busy' | 'timeout' }
  | { status: 'invalid-config'; setting: 'CODEX_EXECUTABLE' | 'STATUS_PROJECT_PATH' }
  | { status: 'failed'; code?: string | number };

type CodexEvent = {
  type?: string;
  item?: { type?: string; text?: string };
};

@Injectable()
export class CodexAdapter implements OnModuleDestroy {
  private active?: AbortController;

  async analyze(task: string): Promise<AnalysisResult> {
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

      return await this.run(executable, cwd, task, controller.signal);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return { status: 'failed', code };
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
          '--sandbox', 'read-only',
          ...(process.platform === 'win32' ? ['-c', 'windows.sandbox=mxc'] : []),
          '--ignore-user-config',
          '--ignore-rules',
          '--disable', 'hooks',
          '--disable', 'plugins',
          '--disable', 'apps',
          '-c', 'web_search="disabled"',
          '-c', 'mcp_servers={}',
          '--ephemeral',
          '--json',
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
            const answer = this.finalAnswer(stdout);
            resolve(answer ? { status: 'success', answer } : { status: 'failed' });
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
        'Analyze the registered project only. Use read-only inspection of its source code. ' +
        'Do not access secrets, environment files, credentials, or files outside this project. ' +
        'Do not make changes or contact external services. Return only the analysis.\n\n' +
        'Analysis request:\n' + task,
      );
    });
  }

  private finalAnswer(stdout: string): string | undefined {
    let answer: string | undefined;
    let completed = false;

    for (const line of stdout.split(/\r?\n/)) {
      if (!line.trim()) {
        continue;
      }

      const event = JSON.parse(line) as CodexEvent;
      if (event.type === 'item.completed' && event.item?.type === 'agent_message') {
        answer = event.item.text?.trim();
      }
      if (event.type === 'turn.completed') {
        completed = true;
      }
    }

    return completed ? answer : undefined;
  }
}
