import { Controller, Get } from '@nestjs/common';
import { AppService } from './app.service.js';

import { ProjectStatusService } from './project-status.service.js';

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    private readonly projectStatusService: ProjectStatusService,
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('status')
  async getProjectStatus(): Promise<string> {
    return this.projectStatusService.getStatus();
  }
}
