import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rmdir } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { Injectable, Logger } from '@nestjs/common';
import { CodexAdapter } from './codex.adapter.js';

const execFileAsync = promisify(execFile);
const approvalMs = 120_000;

type FixRequest = {
  id: string;
  scope: string;
  root: string;
  commit: string;
  task: string;
  expiresAt: number;
};

@Injectable()
export class ProjectFixService {
  private readonly logger = new Logger(ProjectFixService.name);
  private pending?: FixRequest;
  private running = false;

  constructor(private readonly codex: CodexAdapter) {}

  async prepare(task: string, scope: string): Promise<FixRequest> {
    const project = process.env.STATUS_PROJECT_PATH;
    if (!project || !isAbsolute(project)) {
      throw new Error('STATUS_PROJECT_PATH must be absolute');
    }

    const root = await realpath(project);
    const gitRoot = await this.git(root, ['rev-parse', '--show-toplevel']);
    if (await realpath(gitRoot.trim()) !== root) {
      throw new Error('STATUS_PROJECT_PATH must be a repository root');
    }
    const commit = (await this.git(root, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
    const request = { id: randomUUID(), scope, root, commit, task, expiresAt: Date.now() + approvalMs };
    this.pending = request;
    return request;
  }

  take(id: string, scope: string): FixRequest | undefined {
    const request = this.pending;
    if (!request || request.id !== id || request.scope !== scope) {
      return;
    }

    this.pending = undefined;
    return request.expiresAt > Date.now() ? request : undefined;
  }

  async execute(request: FixRequest) {
    if (this.running) {
      return { status: 'busy' as const };
    }

    this.running = true;
    let folder: string | undefined;
    let worktree: string | undefined;
    let created = false;
    try {
      folder = await mkdtemp(join(dirname(request.root), '.devrelay-fix-'));
      worktree = join(folder, 'worktree');
      await this.git(request.root, ['worktree', 'add', '--detach', worktree, request.commit]);
      created = true;

      const result = await this.codex.edit(request.task, worktree);
      if (result.status !== 'success') {
        return result;
      }

      await this.git(worktree, ['add', '--intent-to-add', '--all', '--', '.']);
      const diff = await this.git(worktree, ['diff', '--no-ext-diff', '--no-textconv', '--binary', request.commit, '--']);
      return { ...result, diff };
    } finally {
      try {
        if (created && worktree) {
          await this.git(request.root, ['worktree', 'remove', '--force', worktree]);
        }
        if (folder) {
          await rmdir(folder);
        }
      } catch (error) {
        this.logger.error(`임시 수정 작업 공간 정리 실패 (${request.id})`, error);
      } finally {
        this.running = false;
      }
    }
  }

  private async git(cwd: string, args: string[]): Promise<string> {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      timeout: 15_000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
    });
    return stdout;
  }
}
