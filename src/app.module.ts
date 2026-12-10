import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

import { ProjectFixService } from './project-fix.service.js';
import { ProjectStatusService } from './project-status.service.js';
import { CodexAdapter } from './codex.adapter.js';
import { DiscordService } from './discord.service.js';

@Module({
  imports: [],
  controllers: [AppController],
  providers: [AppService, ProjectStatusService, ProjectFixService, CodexAdapter, DiscordService],
})
export class AppModule {}
