import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { AttachmentBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { ChatInputCommandInteraction } from 'discord.js';
import { CodexAdapter } from './codex.adapter.js';
import { ProjectStatusService } from './project-status.service.js';

@Injectable()
export class DiscordService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(DiscordService.name);
    private readonly client = new Client({ intents: [GatewayIntentBits.Guilds] });

    constructor(
        private readonly projectStatusService: ProjectStatusService,
        private readonly codexAdapter: CodexAdapter,
    ) {}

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
            if (!interaction.isChatInputCommand() || (interaction.commandName !== 'status' && interaction.commandName !== 'ai')) {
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
                if (interaction.commandName === 'ai') {
                    await this.replyToAnalysis(interaction);
                    return;
                }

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
                this.logger.error('Discord 명령 응답 실패', error);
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
                await guild.commands.create(
                    new SlashCommandBuilder()
                        .setName('ai')
                        .setDescription('등록된 프로젝트를 Codex로 분석해')
                        .addSubcommand((command) =>
                            command
                                .setName('analyze')
                                .setDescription('프로젝트를 읽기 전용으로 분석해')
                                .addStringOption((option) =>
                                    option
                                        .setName('task')
                                        .setDescription('분석하고 싶은 내용')
                                        .setRequired(true)
                                        .setMaxLength(2000),
                                ),
                        )
                        .addSubcommand((command) =>
                            command.setName('new').setDescription('다음 분석을 새 대화로 시작해'),
                        ),
                );
                this.logger.log(`Discord /ai analyze registered in ${guild.name}`);
            } catch (error) {
                this.logger.error('Discord 명령 등록 실패', error);
            }
        });

        await this.client.login(token);
    }

    private async replyToAnalysis(interaction: ChatInputCommandInteraction): Promise<void> {
        const scope = JSON.stringify([interaction.guildId, interaction.channelId, interaction.user.id]);
        if (interaction.options.getSubcommand() === 'new') {
            const reset = this.codexAdapter.resetSession(scope);
            await interaction.editReply(reset
                ? '다음 분석은 새 대화에서 시작해.'
                : '분석이 끝난 뒤 다시 요청해 줘.');
            return;
        }

        const task = interaction.options.getString('task', true).trim();
        if (!task) {
            await interaction.editReply('분석할 내용을 입력해 줘.');
            return;
        }

        const result = await this.codexAdapter.analyze(task, scope);
        switch (result.status) {
            case 'busy':
                await interaction.editReply('이미 분석 중이야. 끝난 뒤 다시 요청해 줘.');
                return;
            case 'timeout':
                await interaction.editReply('분석 제한 시간(2분)이 지났어.');
                return;
            case 'invalid-config':
                this.logger.error(`Codex 분석 설정 오류 (${result.setting})`);
                await interaction.editReply(`서버의 ${result.setting} 설정을 확인해 줘.`);
                return;
            case 'failed':
                this.logger.error(`Codex 분석 실패 (${result.code ?? 'no final answer'})`);
                await interaction.editReply('Codex 분석에 실패했어. 서버 로그를 확인해 줘.');
                return;
            case 'success':
                if (result.answer.length <= 2000) {
                    await interaction.editReply({
                        content: result.answer,
                        allowedMentions: { parse: [] },
                    });
                } else {
                    await interaction.editReply({
                        content: '분석 결과를 첨부했어.',
                        files: [new AttachmentBuilder(Buffer.from(result.answer), { name: 'analysis.txt' })],
                    });
                }
        }
    }

    async onModuleDestroy(): Promise<void> {
        await this.client.destroy();
    }
    
}