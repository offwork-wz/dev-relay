import{ execFile } from 'node:child_process'
import { Injectable } from '@nestjs/common';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

@Injectable()
export class ProjectStatusService {
    async getStatus(): Promise<string> {
        const projectPath = process.env.STATUS_PROJECT_PATH;
        if(!projectPath) {
            throw new Error('STATUS_PROEJCT_PATH is required');
        }

        const { stdout } = await execFileAsync(
            'git',
            ['status', '--short', '--branch'],
            { cwd: projectPath, timeout: 5_000, shell: false },
        )
        return stdout.trimEnd();
    }
}