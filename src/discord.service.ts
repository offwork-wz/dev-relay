import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { ProjectStatusService } from './project-status.service.js';

@Injectable()
export class DiscordService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(DiscordService.name);
    private readonly client = new Client({ intents: [GatewayIntentBits.Guilds] });

    constructor(private readonly projectStatusService: ProjectStatusService) {}

    async onModuleInit(): Promise<void> {
        const token = process.env.DISCORD_BOT_TOKEN;
        const guildId = process.env.DISCORD_GUILD_ID;
        const allowedUserId = process.env.DISCORD_ALLOWED_USER_ID;

        if (!token || !guildId || !allowedUserId) {
            throw new Error(
                'One or more required environment variables are missing: DISCORD_BOT_TOKEN, DISCORD_GUILD_ID, DISCORD_ALLOWED_USER_ID'
            );
        }

        this.client.on(Events.InteractionCreate, async (interaction) => {
            if (!interaction.isChatInputCommand() || interaction.commandName !== 'status') {
                return;
            }

            try {
                if (interaction.guildId !== guildId || interaction.user.id !== allowedUserId) {
                    await interaction.reply({
                        content: '이 명령을 실행할 권한 없어잉.',
                        flags: MessageFlags.Ephemeral,
                    });
                    return;
                }

                await interaction.deferReply({ flags: MessageFlags.Ephemeral });

                let status: string;
                try {
                    status = await this.projectStatusService.getStatus();
                } catch (error) {
                    this.logger.error('Git status 조회 실패', error);
                    await interaction.editReply('Git status 조회하지 못했어잉.');
                    return;
                }

                const preview = status.length > 1900 ? `${status.slice(0, 1900)}\n... (일부생략)` : status;
                await interaction.editReply({
                    content: `\`\`\`text\n${preview.replaceAll('`', '`\u200b')}\n\`\`\``,
                    allowedMentions: { parse: [] },
                });
            } catch (error) {
                this.logger.error('Discord /status 응답 실패', error);
            }
        });

        this.client.once(Events.ClientReady, async (client) => {
            try {
                const guild = await client.guilds.fetch(guildId);
                await guild.commands.create(
                    new SlashCommandBuilder()
                        .setName('status')
                        .setDescription('등록된 프로젝트의 Git Status 조회해')
                );
                this.logger.log(`Discord /status registered in ${guild.name}`);
            } catch (error) {
                this.logger.error('Discord /status 등록 실패', error);
            }
        });

        await this.client.login(token);
    }

    async onModuleDestroy(): Promise<void> {
        await this.client.destroy();
    }
    
}