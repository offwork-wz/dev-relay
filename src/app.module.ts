import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

import { ProjectStatusService } from './project-status.service.js';
import { DiscordService } from './discord.service.js';

@Module({
  imports: [],
  controllers: [AppController],
  providers: [AppService, ProjectStatusService, DiscordService],
})
export class AppModule {}
